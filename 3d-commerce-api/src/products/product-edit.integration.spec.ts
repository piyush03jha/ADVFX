import { randomUUID } from 'node:crypto';
import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { AuthService } from '../auth/auth.service';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { ProductsController } from './products.controller';
import { ProductsService } from './products.service';

const integration = process.env.RUN_POSTGRES_INTEGRATION_TESTS === 'true' ? describe : describe.skip;

integration('Admin product PATCH with PostgreSQL', () => {
  const key = randomUUID();
  const material = 'PLA-' + key;
  let db: PrismaService;
  let app: NestFastifyApplication;
  let id: string;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [ProductsController],
      providers: [ProductsService, PrismaService, { provide: StorageService, useValue: {} },
        { provide: AuthService, useValue: { authenticate: async () => ({ role: "ADMIN" }) } }],
    })
      .compile();
    app = module.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    await app.init();
    db = app.get(PrismaService);
    await db.materialPricingRule.create({ data: { material, sizeKey: 'all', pricePerKgMinor: 100000 } });
    const product = await db.product.create({
      data: {
        name: 'Product edit test', slug: key, status: 'ACTIVE',
        variants: { create: [345, 610, 988].map((weightGrams, index) => ({
          name: ['Small', 'Medium', 'Large'][index], weightGrams,
          price: { create: { amountMinor: 0 } },
        })) },
        files: { create: ['optimized', 'preview'].map(label => ({
          originalName: label + '.glb', storageKey: key + '/' + label + '.glb',
          format: 'GLB', fileType: 'MODEL', fileSize: 5000000n, processingStatus: 'COMPLETED',
        })) },
      },
    });
    id = product.id;
  });

  afterAll(async () => {
    if (id) await db.product.delete({ where: { id } });
    if (db) await db.materialPricingRule.deleteMany({ where: { material } });
    await app?.close();
  });

  const patch = (payload: Record<string, string>) => app.inject({
    method: 'PATCH', url: '/products/' + id, headers: { authorization: 'Bearer local-test', prefer: 'return=minimal' }, payload,
  });

  it('saves details and recalculates every weighted size without returning GLB metadata', async () => {
    const details = await patch({ description: 'Wall art', dimensions: '30*18*27', base: 'no' });
    expect(details.statusCode).toBe(200);
    expect(details.json()).toEqual({ id });
    const result = await patch({ material, height: '27', packaging: 'Cushioned Packaging' });
    expect(result.statusCode).toBe(200);
    expect(result.json()).toEqual({ id });
    const saved = await db.product.findUniqueOrThrow({
      where: { id }, include: { files: true, variants: { include: { price: true } } },
    });
    expect(saved).toMatchObject({ material, description: 'Wall art', height: '27' });
    expect(saved.files).toHaveLength(2);
    expect(saved.variants).toHaveLength(3);
    for (const size of saved.variants) {
      expect(size.price?.amountMinor).toBeGreaterThanOrEqual(size.weightGrams! * 100);
      expect(size.price?.isActive).toBe(true);
    }
  });

  it('rejects stale category selections with an actionable message', async () => {
    const result = await patch({ categoryId: randomUUID(), description: 'Must not commit' });
    expect(result.statusCode).toBe(400);
    expect(result.json().message).toContain('Invalid category');
    expect((await db.product.findUniqueOrThrow({ where: { id } })).description).not.toBe('Must not commit');
  });

  it('rolls back all fields if pricing configuration is missing', async () => {
    const result = await patch({ material: randomUUID(), height: '999' });
    expect(result.statusCode).toBe(400);
    expect(result.json().message).toContain('No active material pricing');
    expect((await db.product.findUniqueOrThrow({ where: { id } })).height).not.toBe('999');
  });
});
