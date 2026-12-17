/**
 * Custom request -> manual WhatsApp payment -> shipment tracking against a
 * real PostgreSQL test database. Skipped automatically without TEST_DATABASE_URL.
 */
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

import { CustomBuildService } from './custom-build.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { ShippingService } from '../shipping/shipping.service';
import { ShipmentsService } from '../shipments/shipments.service';

const describeDb = process.env.TEST_DATABASE_URL ? describe : describe.skip;

describeDb('custom request manual fulfilment flow (real DB)', () => {
  jest.setTimeout(60_000);

  const prisma = new PrismaService();
  const notifications = new NotificationsService(prisma);
  const shipping = new ShippingService(prisma);
  const custom = new CustomBuildService(prisma, notifications, {} as any, shipping);
  const shipments = new ShipmentsService(prisma, notifications);

  let userId = '';
  let orderId = '';
  let categoryId = '';

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterAll(async () => {
    if (orderId) await prisma.order.deleteMany({ where: { id: orderId } });
    if (userId) await prisma.user.deleteMany({ where: { id: userId } });
    if (categoryId) await prisma.customBuildCategory.deleteMany({ where: { id: categoryId } });
    await prisma.$disconnect();
  });

  it('persists contact, records payment once, and returns tracking to the customer', async () => {
    const tag = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const user = await prisma.user.create({
      data: { email: `custom-${tag}@audit.dev`, name: 'Custom Customer', emailVerifiedAt: new Date() },
    });
    userId = user.id;
    const address = await prisma.address.create({
      data: {
        userId,
        fullName: 'Custom Customer',
        phone: '9876543210',
        line1: '1 Model Street',
        city: 'Delhi',
        state: 'Delhi',
        postalCode: '110001',
        country: 'IN',
        isDefault: true,
      },
    });
    const category = await prisma.customBuildCategory.create({
      data: {
        slug: `audit-${tag}`,
        name: 'Audit object',
        heightRanges: { create: { minCm: 10, maxCm: 20, priceMinor: 50000 } },
      },
    });
    categoryId = category.id;

    const request = await custom.create(userId, {
      submissionKey: `submit-${tag}`,
      shippingAddressId: address.id,
      title: 'Custom audit object',
      requirements: 'Test reference object',
      category: category.slug,
      sizeCm: 15,
    });
    expect(request.contactPhone).toBe('9876543210');
    expect(request.shippingAddressSnapshot).toMatchObject({ postalCode: '110001' });

    const paid = await custom.confirmManualPayment(request.id, {
      amountMinor: 62500,
      paymentReference: 'AUDIT-UPI',
    });
    orderId = paid.order.id;
    expect(paid.order.payment).toMatchObject({ provider: 'MANUAL', status: 'CAPTURED' });

    const repeated = await custom.confirmManualPayment(request.id, { amountMinor: 62500 });
    expect(repeated.order.id).toBe(orderId);
    expect(repeated.alreadyConfirmed).toBe(true);

    await shipments.update(orderId, {
      status: 'SHIPPED',
      carrier: 'DTDC',
      trackingNumber: 'DTDC-AUDIT-1',
      trackingUrl: 'https://www.dtdc.com/track-your-shipment/',
    });

    const mine = await custom.mineOne(userId, request.id);
    expect(mine.order?.payment).toMatchObject({ provider: 'MANUAL', status: 'CAPTURED' });
    expect(mine.order?.shipment).toMatchObject({
      status: 'SHIPPED',
      carrier: 'DTDC',
      trackingNumber: 'DTDC-AUDIT-1',
    });
  });
});
