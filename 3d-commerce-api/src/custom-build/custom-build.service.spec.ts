import { BadRequestException, ConflictException } from '@nestjs/common';
import { CustomBuildService } from './custom-build.service';

describe('CustomBuildService', () => {
  const prisma = {
    $transaction: jest.fn(),
    $queryRaw: jest.fn(),
    user: { findUnique: jest.fn() },
    customRequest: {
      create: jest.fn(),
      findMany: jest.fn(),
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      update: jest.fn(),
    },
    customRequestQuote: { upsert: jest.fn() },
    customBuildCategory: { findUnique: jest.fn() },
    customBuildHeightRange: { findFirst: jest.fn(), findUnique: jest.fn(), create: jest.fn(), update: jest.fn() },
    address: { findFirst: jest.fn() },
    order: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    whatsAppOrderMessage: { upsert: jest.fn() },
  } as any;
  const notifications = { create: jest.fn() } as any;
  const storage = {} as any;
  const shipping = { quote: jest.fn() } as any;
  let service: CustomBuildService;

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.$transaction.mockImplementation(async (fn: (tx: any) => Promise<any>) => fn(prisma));
    prisma.$queryRaw.mockResolvedValue([{ id: 'locked' }]);
    prisma.address.findFirst.mockResolvedValue({
      id: 'a1', userId: 'u1', fullName: 'Test Customer', phone: '9876543210',
      line1: '1 Test Street', line2: null, city: 'Delhi', state: 'Delhi',
      postalCode: '110001', country: 'IN',
    });
    shipping.quote.mockResolvedValue({ amountMinor: 10000, currency: "INR", ruleId: "flat-1", label: "Flat delivery" });
    service = new CustomBuildService(prisma, notifications, storage, shipping);
  });

  it('creates a custom request with server-owned reference count', async () => {
    jest.spyOn(service as any, 'calculateConfiguredPrice').mockResolvedValue({
      amountMinor: 59900,
      currency: 'INR',
      breakdown: [],
    });
    prisma.user.findUnique.mockResolvedValue({ id: 'u1' });
    const request = { id: 'r1', userId: 'u1', title: 'Custom Person', media: [], quote: null };
    prisma.customRequest.create.mockResolvedValue(request);
    prisma.customRequestQuote.upsert.mockResolvedValue({});
    prisma.customRequest.findUniqueOrThrow.mockResolvedValue(request);
    notifications.create.mockResolvedValue(undefined);

    await expect(service.create('u1', {
      submissionKey: 'submit-1',
      shippingAddressId: 'a1',
      title: ' Custom Person ',
      requirements: '  Person, full body  ',
      dimensions: '15 cm',
      category: 'person',
      bodyType: 'full',
      headType: 'stationary',
      subjectType: 'single',
      sizeCm: 15,
    })).resolves.toBe(request);

    expect(prisma.customRequest.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ referenceFileCount: 0, status: 'SUBMITTED' }),
    }));
  });

  it('allows only the physical-production workflow transitions', async () => {
    prisma.customRequest.findUnique.mockResolvedValue({ id: 'r1', status: 'UNDER_REVIEW' });
    prisma.customRequest.update.mockResolvedValue({ id: 'r1', status: 'IN_PRODUCTION', userId: 'u1' });

    await expect(service.updateStatus('r1', 'IN_PRODUCTION' as any)).resolves.toBeDefined();

    prisma.customRequest.findUnique.mockResolvedValue({ id: 'r1', status: 'UNDER_REVIEW' });
    await expect(service.updateStatus('r1', 'CUSTOMER_REVIEW' as any)).rejects.toBeInstanceOf(BadRequestException);
  });
  it('stores the configured price as integer paise (no float round-trip)', async () => {
    // 1999 paise: (1999 / 100) * 100 === 1998.9999999999998 in JS floating point.
    jest.spyOn(service as any, 'calculateConfiguredPrice').mockResolvedValue({
      amountMinor: 1999,
      currency: 'INR',
      breakdown: [],
    });
    prisma.user.findUnique.mockResolvedValue({ id: 'u1' });
    const request = { id: 'r1', userId: 'u1', title: 'Custom Person', media: [], quote: null };
    prisma.customRequest.create.mockResolvedValue(request);
    prisma.customRequestQuote.upsert.mockResolvedValue({});
    prisma.customRequest.findUniqueOrThrow.mockResolvedValue(request);
    notifications.create.mockResolvedValue(undefined);

    await service.create('u1', {
      submissionKey: 'submit-2',
      shippingAddressId: 'a1',
      title: 'Custom Person',
      requirements: 'Person, full body',
      category: 'person',
      sizeCm: 15,
    } as any);

    const data = prisma.customRequest.create.mock.calls[0][0].data;
    expect(data.priceMinor).toBe(1999);
    expect(Number.isInteger(data.priceMinor)).toBe(true);
    expect(prisma.customRequestQuote.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({ amountMinor: 1999 }),
      update: expect.objectContaining({ amountMinor: 1999 }),
    }));
  });

  it('snapshots the request phone and delivery address', async () => {
    jest.spyOn(service as any, 'calculateConfiguredPrice').mockResolvedValue({
      amountMinor: 59900,
      currency: 'INR',
      breakdown: [],
    });
    prisma.user.findUnique.mockResolvedValue({ id: 'u1', name: 'Test Customer', phone: null });
    const request = { id: 'r1', userId: 'u1', media: [], quote: null };
    prisma.customRequest.create.mockResolvedValue(request);
    prisma.customRequestQuote.upsert.mockResolvedValue({});
    prisma.customRequest.findUniqueOrThrow.mockResolvedValue(request);

    await service.create('u1', {
      submissionKey: 'submit-address', shippingAddressId: 'a1', title: 'Custom Person',
      requirements: 'A model', category: 'person', sizeCm: 15,
    } as any);

    expect(prisma.address.findFirst).toHaveBeenCalledWith({ where: { id: 'a1', userId: 'u1' } });
    expect(prisma.customRequest.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        contactName: 'Test Customer',
        contactPhone: '9876543210',
        shippingAddressSnapshot: expect.objectContaining({ postalCode: '110001', line1: '1 Test Street' }),
      }),
    }));
  });

  it('rejects a delivery address that is not owned by the customer', async () => {
    jest.spyOn(service as any, 'calculateConfiguredPrice').mockResolvedValue({ amountMinor: 59900, currency: 'INR', breakdown: [] });
    prisma.user.findUnique.mockResolvedValue({ id: 'u1' });
    prisma.address.findFirst.mockResolvedValueOnce(null);
    await expect(service.create('u1', {
      submissionKey: 'submit-wrong-address', shippingAddressId: 'other-address', title: 'Custom Person',
      requirements: 'A model', category: 'person', sizeCm: 15,
    } as any)).rejects.toThrow(/Delivery address not found/);
    expect(prisma.customRequest.create).not.toHaveBeenCalled();
  });

  describe('manual custom payment', () => {
    const snapshot = {
      addressId: 'a1', fullName: 'Test Customer', phone: '9876543210', line1: '1 Test Street',
      line2: null, city: 'Delhi', state: 'Delhi', postalCode: '110001', country: 'IN',
    };
    const request = {
      id: 'r1', userId: 'u1', title: 'Custom Person', status: 'UNDER_REVIEW',
      contactPhone: '9876543210', shippingAddressSnapshot: snapshot, order: null,
    };

    it('creates one captured manual-payment order with a pending shipment', async () => {
      prisma.customRequest.findUnique.mockResolvedValue(request);
      prisma.order.create.mockResolvedValue({
        id: 'o1', orderNumber: 'ADV-2026-TEST', totalMinor: 75000, currency: 'INR',
        payment: { provider: 'MANUAL', status: 'CAPTURED', amountMinor: 75000 },
        shipment: { status: 'PENDING' },
      });
      prisma.customRequest.update.mockResolvedValue({ ...request, status: 'IN_PRODUCTION' });
      prisma.customRequestQuote.upsert.mockResolvedValue({});
      prisma.whatsAppOrderMessage.upsert.mockResolvedValue({});

      const result = await service.confirmManualPayment('r1', { amountMinor: 75000, paymentReference: 'UPI-123' });

      expect(result.order.id).toBe('o1');
      expect(prisma.order.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({
          status: 'CONFIRMED', checkoutSource: 'CUSTOM', totalMinor: 75000,
          payment: { create: expect.objectContaining({ provider: 'MANUAL', status: 'CAPTURED', methodDetail: 'UPI-123' }) },
          shipment: { create: { status: 'PENDING' } },
        }),
      }));
      expect(prisma.customRequest.update).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ status: 'IN_PRODUCTION', priceMinor: 75000 }),
      }));
    });

    it('returns the existing paid order when confirmation is repeated with the same amount', async () => {
      const order = { id: 'o1', payment: { provider: 'MANUAL', status: 'CAPTURED', amountMinor: 75000 }, shipment: { status: 'PENDING' } };
      prisma.customRequest.findUnique.mockResolvedValue({ ...request, order });
      await expect(service.confirmManualPayment('r1', { amountMinor: 75000 })).resolves.toEqual(
        expect.objectContaining({ order, alreadyConfirmed: true }),
      );
      expect(prisma.order.create).not.toHaveBeenCalled();
    });

    it('rejects cancelled requests and conflicting paid amounts', async () => {
      prisma.customRequest.findUnique.mockResolvedValue({ ...request, status: 'CANCELLED' });
      await expect(service.confirmManualPayment('r1', { amountMinor: 75000 })).rejects.toThrow(/Cancelled/);

      prisma.customRequest.findUnique.mockResolvedValue({
        ...request,
        order: { id: 'o1', payment: { provider: 'MANUAL', status: 'CAPTURED', amountMinor: 75000 }, shipment: {} },
      });
      await expect(service.confirmManualPayment('r1', { amountMinor: 80000 })).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('height range pricing', () => {
    const ranges = [
      { id: 'h1', minCm: 8, maxCm: 12, priceMinor: 150000 },
      { id: 'h2', minCm: 13, maxCm: 20, priceMinor: 250000 },
    ];
    const category = (slug: string) => ({
      id: 'c1',
      slug,
      name: slug,
      isActive: true,
      currency: 'INR',
      options: [
        { section: 'body', slug: 'full', name: 'Full', priceMinor: 100000 },
        { section: 'frame', slug: 'couple', name: 'Couple', priceMinor: 50000 },
      ],
      heightRanges: ranges,
    });

    it('charges the admin range price for any height inside the range', async () => {
      prisma.customBuildCategory.findUnique.mockResolvedValue(category('object'));
      for (const sizeCm of [8, 10, 12]) {
        await expect(service.quote({ category: 'object', sizeCm })).resolves.toEqual(
          expect.objectContaining({ amountMinor: 150000 }),
        );
      }
      await expect(service.quote({ category: 'object', sizeCm: 13 })).resolves.toEqual(
        expect.objectContaining({ amountMinor: 250000 }),
      );
    });

    it('adds the admin body and frame prices on top of the range price for person builds', async () => {
      prisma.customBuildCategory.findUnique.mockResolvedValue(category('person'));
      await expect(
        service.quote({ category: 'person', bodyType: 'full', subjectType: 'couple', sizeCm: 10 }),
      ).resolves.toEqual(expect.objectContaining({ amountMinor: 150000 + 100000 + 50000 }));
    });

    it('rejects a height that no admin range covers', async () => {
      prisma.customBuildCategory.findUnique.mockResolvedValue(category('object'));
      await expect(service.quote({ category: 'object', sizeCm: 30 })).rejects.toThrow(/No price is configured/);
      await expect(service.quote({ category: 'object', sizeCm: 7 })).rejects.toThrow(/8–12 cm/);
    });

    it('rejects decimal and below-minimum heights even if a caller bypasses the DTO', async () => {
      await expect(service.quote({ category: 'object', sizeCm: 5.5 })).rejects.toThrow(/whole-centimetre/);
      await expect(service.quote({ category: 'object', sizeCm: 4 })).rejects.toThrow(/whole-centimetre/);
    });

    it('refuses to save an overlapping active range', async () => {
      prisma.customBuildHeightRange.findFirst.mockResolvedValue({ minCm: 8, maxCm: 12 });
      await expect(service.updateConfigHeightRange('h2', { minCm: 11 })).rejects.toBeDefined();
      prisma.customBuildHeightRange.findUnique.mockResolvedValue({ id: 'h2', categoryId: 'c1', minCm: 13, maxCm: 20, isActive: true });
      await expect(service.updateConfigHeightRange('h2', { minCm: 11 })).rejects.toThrow(/Overlaps/);
      await expect(service.updateConfigHeightRange('h2', { minCm: 25 })).rejects.toThrow(/Minimum height/);
    });
  });

  describe('checkout', () => {
    const baseRequest = {
      id: 'r1',
      userId: 'u1',
      category: 'person',
      sizeCm: 15,
      priceMinor: 59900,
      priceCurrency: 'INR',
      status: 'SUBMITTED',
      orderId: null as string | null,
    };
    const address = { id: 'a2', userId: 'u1' };

    beforeEach(() => {
      prisma.address.findFirst.mockResolvedValue(address);
      prisma.order.findFirst.mockResolvedValue(null);
      prisma.order.create.mockResolvedValue({ id: 'o-new', status: 'PENDING_PAYMENT' });
      prisma.customRequestQuote.upsert.mockResolvedValue({});
    });

    it('adds 18% GST and configured non-weight delivery before payment', async () => {
      prisma.customRequest.findFirst.mockResolvedValue(baseRequest);
      const totals = await service.checkoutQuote('u1', 'r1', 'a2');
      expect(totals).toEqual(expect.objectContaining({
        currency: 'INR', subtotalMinor: 59900, taxMinor: 10782, shippingMinor: 10000, totalMinor: 80682,
      }));
      expect(shipping.quote).toHaveBeenCalledWith(expect.objectContaining({
        subtotalMinor: 59900,
        excludeWeightBased: true,
        weightGrams: 0,
      }));
    });

    it('blocks payment if no non-weight delivery rule is configured', async () => {
      prisma.customRequest.findFirst.mockResolvedValue(baseRequest);
      shipping.quote.mockResolvedValueOnce({ amountMinor: 0, ruleId: null, currency: 'INR' });
      await expect(service.checkoutQuote('u1', 'r1', 'a2')).rejects.toThrow(/not configured for this address/);
      expect(prisma.order.create).not.toHaveBeenCalled();
    });

    it('refuses to start a second payment once the request is in production', async () => {
      prisma.customRequest.findFirst.mockResolvedValue({ ...baseRequest, status: 'IN_PRODUCTION', orderId: 'o1' });

      await expect(service.checkout('u1', 'r1', 'a2', 'key-1')).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.order.create).not.toHaveBeenCalled();
    });

    it('reuses the unpaid order instead of creating a duplicate', async () => {
      const pending = { id: 'o1', status: 'PENDING_PAYMENT', shippingAddressId: 'a2', totalMinor: 80682 };
      prisma.customRequest.findFirst.mockResolvedValue({ ...baseRequest, orderId: 'o1' });
      prisma.order.findUnique.mockResolvedValue(pending);

      await expect(service.checkout('u1', 'r1', 'a2', 'key-2')).resolves.toEqual({
        requestId: 'r1',
        order: pending,
      });
      expect(prisma.order.create).not.toHaveBeenCalled();
      expect(prisma.order.update).not.toHaveBeenCalled();
    });

    it('moves a reused unpaid order to the shipping address chosen on retry', async () => {
      prisma.customRequest.findFirst.mockResolvedValue({ ...baseRequest, orderId: 'o1' });
      prisma.order.findUnique.mockResolvedValue({ id: 'o1', status: 'PENDING_PAYMENT', shippingAddressId: 'a1' });
      const updated = { id: 'o1', status: 'PENDING_PAYMENT', shippingAddressId: 'a2' };
      prisma.order.update.mockResolvedValue(updated);

      await expect(service.checkout('u1', 'r1', 'a2', 'key-3')).resolves.toEqual({
        requestId: 'r1',
        order: updated,
      });
      expect(prisma.order.update).toHaveBeenCalledWith(expect.objectContaining({
        where: { id: 'o1' },
        data: expect.objectContaining({
          shippingAddressId: 'a2',
          shippingAddressSnapshot: expect.objectContaining({ postalCode: undefined }),
        }),
      }));
      expect(prisma.order.create).not.toHaveBeenCalled();
    });

    it('creates a fresh order when the previous unpaid order was cancelled', async () => {
      prisma.customRequest.findFirst.mockResolvedValue({ ...baseRequest, orderId: 'o1' });
      prisma.order.findUnique.mockResolvedValue({ id: 'o1', status: 'CANCELLED', shippingAddressId: 'a1' });

      await expect(service.checkout('u1', 'r1', 'a2', 'key-4')).resolves.toEqual(
        expect.objectContaining({ requestId: 'r1', order: { id: 'o-new', status: 'PENDING_PAYMENT' } }),
      );
      expect(prisma.order.create).toHaveBeenCalledTimes(1);
    });

    it('rejects an idempotency key belonging to a different request', async () => {
      prisma.customRequest.findFirst.mockResolvedValue(baseRequest);
      prisma.order.findFirst.mockResolvedValue({ id: 'other', status: 'PENDING_PAYMENT', customRequest: { id: 'r2' } });
      await expect(service.checkout('u1', 'r1', 'a2', 'reused-key')).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.order.create).not.toHaveBeenCalled();
    });

    it('locks the custom request before creating a payment order', async () => {
      prisma.customRequest.findFirst.mockResolvedValue(baseRequest);
      await service.checkout('u1', 'r1', 'a2', 'new-key');
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
      expect(prisma.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(prisma.order.create.mock.invocationCallOrder[0]);
    });

    it('refuses checkout when the linked order is already paid', async () => {
      prisma.customRequest.findFirst.mockResolvedValue({ ...baseRequest, orderId: 'o1' });
      prisma.order.findUnique.mockResolvedValue({ id: 'o1', status: 'CONFIRMED', shippingAddressId: 'a1' });

      await expect(service.checkout('u1', 'r1', 'a2', 'key-5')).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.order.create).not.toHaveBeenCalled();
    });
  });
});
