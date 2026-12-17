import { ThreeDConversionService } from './three-d-conversion.service';

describe('ThreeDConversionService.discardConversionIntermediates', () => {
  const prisma = { threeDConversionJob: { update: jest.fn(), updateMany: jest.fn(), findUnique: jest.fn() } } as any;
  const storage = { delete: jest.fn(), completeMultipartUpload: jest.fn(), getObjectSize: jest.fn(), abortMultipartUpload: jest.fn() } as any;
  let service: ThreeDConversionService;
  const keep = 'products/p1/models/j1.glb';

  const discard = (job: any) => (service as any).discardConversionIntermediates(job, keep);

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.threeDConversionJob.update.mockResolvedValue({});
    storage.delete.mockResolvedValue(undefined);
    service = new ThreeDConversionService(prisma, storage);
  });

  it('claims upload completion atomically and queues only after verifying stored size', async () => {
    const uploading = {
      id: 'j1', status: 'PROCESSING', stage: 'UPLOADING',
      sourceStorageKey: 'conversions/j1/source/model.obj', uploadId: 'upload-1',
      originalSize: null, convertedSize: null, outputSize: null,
    };
    const completing = { ...uploading, stage: 'COMPLETING' };
    const queued = { ...completing, status: 'QUEUED', stage: 'QUEUED', uploadId: null, originalSize: BigInt(1024) };
    prisma.threeDConversionJob.findUnique
      .mockResolvedValueOnce(uploading)
      .mockResolvedValueOnce(completing)
      .mockResolvedValueOnce(queued);
    prisma.threeDConversionJob.updateMany.mockResolvedValue({ count: 1 });
    storage.completeMultipartUpload.mockResolvedValue(undefined);
    storage.getObjectSize.mockResolvedValue(1024);

    const result = await service.complete('j1', {
      key: uploading.sourceStorageKey,
      uploadId: 'upload-1',
      size: 1024,
      parts: [{ PartNumber: 1, ETag: 'etag-1' }],
    });

    expect(prisma.threeDConversionJob.updateMany).toHaveBeenCalledTimes(2);
    expect(prisma.threeDConversionJob.updateMany.mock.calls[0][0]).toMatchObject({
      where: { id: 'j1', status: 'PROCESSING', stage: 'UPLOADING', uploadId: 'upload-1' },
      data: { stage: 'COMPLETING' },
    });
    expect(result).toMatchObject({ id: 'j1', status: 'QUEUED', stage: 'QUEUED' });
  });

  it('serializes completion and published file sizes without JSON errors', () => {
    const job = service.serialize({ id: 'j1', completionSize: 20n, originalSize: 20n, outputSize: 12n, publishedFile: { id: 'file-1', fileSize: 12n } });
    expect(() => JSON.stringify(job)).not.toThrow();
    expect(job).toMatchObject({ completionSize: '20', publishedFile: { fileSize: '12' } });
  });

  it('does not complete storage when another request won the upload claim', async () => {
    const uploading = { id: 'j1', status: 'PROCESSING', stage: 'UPLOADING', sourceStorageKey: 'conversions/j1/source/model.obj', uploadId: 'upload-1' };
    prisma.threeDConversionJob.findUnique.mockResolvedValueOnce(uploading).mockResolvedValueOnce({ ...uploading, stage: 'COMPLETING' });
    prisma.threeDConversionJob.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.complete('j1', { key: uploading.sourceStorageKey, uploadId: 'upload-1', size: 1024, parts: [{ PartNumber: 1, ETag: 'etag' }] })).rejects.toThrow(/already being finalized/);
    expect(storage.completeMultipartUpload).not.toHaveBeenCalled();
  });

  it('returns the job if the worker already claimed a finalized upload', async () => {
    prisma.threeDConversionJob.findUnique.mockResolvedValue({ id: 'j1', status: 'PROCESSING', stage: 'OPTIMIZING', uploadId: null, originalSize: 1024n });
    await expect(service.complete('j1', { key: 'conversions/j1/source/model.obj', uploadId: 'upload-1', size: 1024, parts: [] })).resolves.toMatchObject({ stage: 'OPTIMIZING' });
    expect(storage.completeMultipartUpload).not.toHaveBeenCalled();
  });

  it('rejects a second concurrent completion while the first completion lease is fresh', async () => {
    const completing = {
      id: 'j1', status: 'PROCESSING', stage: 'COMPLETING',
      sourceStorageKey: 'conversions/j1/source/model.obj', uploadId: 'upload-1',
      completionSize: BigInt(1024),
      completionParts: [{ PartNumber: 1, ETag: 'etag-1' }],
      updatedAt: new Date(),
      originalSize: null, convertedSize: null, outputSize: null,
    };
    prisma.threeDConversionJob.findUnique.mockResolvedValue(completing);
    prisma.threeDConversionJob.updateMany.mockResolvedValue({ count: 0 });

    await expect(service.complete('j1', {
      key: completing.sourceStorageKey,
      uploadId: 'upload-1',
      size: 1024,
      parts: [{ PartNumber: 1, ETag: 'etag-1' }],
    })).rejects.toThrow('Conversion upload is already being finalized');

    expect(storage.completeMultipartUpload).not.toHaveBeenCalled();
  });

  it('recovers when storage completed but the database was not advanced to QUEUED', async () => {
    const completing = {
      id: 'j1', status: 'PROCESSING', stage: 'COMPLETING',
      sourceStorageKey: 'conversions/j1/source/model.obj', uploadId: 'upload-1',
      completionSize: BigInt(1024),
      completionParts: [{ PartNumber: 1, ETag: 'etag-1' }],
      updatedAt: new Date(Date.now() - 60_000),
      originalSize: null, convertedSize: null, outputSize: null,
    };
    const queued = { ...completing, status: 'QUEUED', stage: 'QUEUED', uploadId: null, originalSize: BigInt(1024) };
    prisma.threeDConversionJob.findUnique
      .mockResolvedValueOnce(completing)
      .mockResolvedValueOnce(completing)
      .mockResolvedValueOnce(queued);
    prisma.threeDConversionJob.updateMany.mockResolvedValue({ count: 1 });
    storage.completeMultipartUpload.mockRejectedValue(new Error('NoSuchUpload'));
    storage.getObjectSize.mockResolvedValue(1024);

    await expect(service.complete('j1', {
      key: completing.sourceStorageKey,
      uploadId: 'upload-1',
      size: 1024,
      parts: [{ PartNumber: 1, ETag: 'etag-1' }],
    })).resolves.toMatchObject({ status: 'QUEUED' });

    expect(storage.delete).not.toHaveBeenCalled();
    expect(prisma.threeDConversionJob.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ stage: 'COMPLETING', uploadId: 'upload-1' }),
      data: expect.objectContaining({ status: 'QUEUED', stage: 'QUEUED', uploadId: null }),
    }));
  });

  it('removes converted + output copies and clears them on the job', async () => {
    await discard({
      id: 'j1',
      sourceStorageKey: 'conversions/j1/source/a.fbx',
      convertedStorageKey: 'conversions/j1/converted/model.glb',
      outputStorageKey: 'conversions/j1/output/model.glb',
    });

    expect(storage.delete).toHaveBeenCalledWith('conversions/j1/converted/model.glb');
    expect(storage.delete).toHaveBeenCalledWith('conversions/j1/output/model.glb');
    expect(storage.delete).not.toHaveBeenCalledWith(keep);
    expect(prisma.threeDConversionJob.update).toHaveBeenCalledWith({
      where: { id: 'j1' },
      data: { convertedStorageKey: null, outputStorageKey: null, sourceStorageKey: 'pending' },
    });
  });

  it('deletes a direct GLB source (source === converted) only once', async () => {
    await discard({
      id: 'j1',
      sourceStorageKey: 'conversions/j1/source/a.glb',
      convertedStorageKey: 'conversions/j1/source/a.glb',
      outputStorageKey: 'conversions/j1/output/model.glb',
    });

    const deleted = storage.delete.mock.calls.map((c: any[]) => c[0]);
    expect(deleted.filter((k: string) => k === 'conversions/j1/source/a.glb')).toHaveLength(1);
  });

  it('keeps both references if deleting a shared original and converted GLB fails', async () => {
    const source = 'conversions/j1/source/a.glb';
    storage.delete.mockImplementation(async (key: string) => {
      if (key === source) throw new Error('storage down');
    });
    await discard({ id: 'j1', sourceStorageKey: source, convertedStorageKey: source, outputStorageKey: 'conversions/j1/output/model.glb' });
    expect(prisma.threeDConversionJob.update).toHaveBeenCalledWith({
      where: { id: 'j1' }, data: { outputStorageKey: null },
    });
  });

  it('keeps the key on the job when a delete fails so cleanup can retry later', async () => {
    storage.delete.mockImplementation(async (key: string) => {
      if (key.includes('output')) throw new Error('storage down');
    });

    await discard({
      id: 'j1',
      sourceStorageKey: 'pending',
      convertedStorageKey: 'conversions/j1/converted/model.glb',
      outputStorageKey: 'conversions/j1/output/model.glb',
    });

    expect(prisma.threeDConversionJob.update).toHaveBeenCalledWith({
      where: { id: 'j1' },
      data: { convertedStorageKey: null },
    });
  });
});

describe('ThreeDConversionService.discardReplacedCatalogSource', () => {
  const prisma = {
    threeDConversionJob: { update: jest.fn() },
    productFile: { findFirst: jest.fn(), delete: jest.fn() },
  } as any;
  const storage = { exists: jest.fn(), delete: jest.fn() } as any;
  let service: ThreeDConversionService;

  const keep = 'products/p1/models/j1.glb';
  const original = 'products/p1/models/upload-abc.glb';
  const staging = 'conversions/j1/output/model.glb';
  const job = {
    id: 'j1',
    sourceStorageKey: original,
    convertedStorageKey: original,
    outputStorageKey: staging,
  };

  const discard = (overrides: Partial<typeof job> = {}) =>
    (service as any).discardReplacedCatalogSource({ ...job, ...overrides }, 'p1', 'file-new', keep);

  beforeEach(() => {
    jest.resetAllMocks();
    storage.exists.mockResolvedValue(true);
    storage.delete.mockResolvedValue(undefined);
    prisma.productFile.findFirst.mockResolvedValue({ id: 'file-old', storageKey: original, bundleRoot: null });
    prisma.productFile.delete.mockResolvedValue({});
    prisma.threeDConversionJob.update.mockResolvedValue({});
    service = new ThreeDConversionService(prisma, storage);
  });

  it('removes the staging output and the original product file once the optimized model is published', async () => {
    await discard();

    expect(storage.exists).toHaveBeenCalledWith(keep);
    expect(storage.delete).toHaveBeenCalledWith(staging);
    expect(storage.delete).toHaveBeenCalledWith(original);
    expect(storage.delete).not.toHaveBeenCalledWith(keep);
    expect(prisma.productFile.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        productId: 'p1',
        storageKey: original,
        id: { not: 'file-new' },
        fileType: 'MODEL',
        format: 'GLB',
      },
    }));
    expect(prisma.productFile.delete).toHaveBeenCalledWith({ where: { id: 'file-old' } });
    expect(prisma.threeDConversionJob.update).toHaveBeenCalledWith({
      where: { id: 'j1' },
      data: { outputStorageKey: null, convertedStorageKey: null },
    });
  });

  it('deletes nothing when the published optimized model is not in storage', async () => {
    storage.exists.mockResolvedValue(false);

    await discard();

    expect(storage.delete).not.toHaveBeenCalled();
    expect(prisma.productFile.delete).not.toHaveBeenCalled();
  });

  it('leaves a re-run source alone because it matches no product file', async () => {
    prisma.productFile.findFirst.mockResolvedValue(null);
    const converted = 'conversions/earlier/converted/model.glb';

    await discard({ sourceStorageKey: converted, convertedStorageKey: converted });

    expect(storage.delete).toHaveBeenCalledTimes(1);
    expect(storage.delete).toHaveBeenCalledWith(staging);
    expect(storage.delete).not.toHaveBeenCalledWith(converted);
    expect(prisma.productFile.delete).not.toHaveBeenCalled();
  });

  it('never removes a bundle root file', async () => {
    prisma.productFile.findFirst.mockResolvedValue({ id: 'file-old', storageKey: original, bundleRoot: { id: 'bundle-1' } });

    await discard();

    expect(storage.delete).not.toHaveBeenCalledWith(original);
    expect(prisma.productFile.delete).not.toHaveBeenCalled();
  });

  it('keeps the original referenced when its storage delete fails', async () => {
    storage.delete.mockImplementation(async (key: string) => {
      if (key === original) throw new Error('storage down');
    });

    await discard();

    expect(prisma.productFile.delete).not.toHaveBeenCalled();
    expect(prisma.threeDConversionJob.update).toHaveBeenCalledWith({
      where: { id: 'j1' },
      data: { outputStorageKey: null },
    });
  });

  it('never throws, so a cleanup failure cannot roll back a successful publish', async () => {
    prisma.productFile.findFirst.mockRejectedValue(new Error('db down'));

    await expect(discard()).resolves.toBeUndefined();
    expect(storage.delete).not.toHaveBeenCalledWith(keep);
  });
});


describe("uncapped conversion upload sessions", () => {
  it("accepts a 300 MiB input and creates multipart URLs", async () => {
    const prisma = { threeDConversionJob: { create: jest.fn().mockResolvedValue({ id: "large" }), update: jest.fn().mockResolvedValue({}) } } as any;
    const storage = { createMultipartUpload: jest.fn().mockResolvedValue("upload"), presignMultipartPart: jest.fn().mockReturnValue("https://example.com/part") } as any;
    const service = new ThreeDConversionService(prisma, storage);
    const session = await service.start("large.stl", 300 * 1024 * 1024);
    expect(session.parts).toHaveLength(38);
    expect(session.partSize).toBe(8 * 1024 * 1024);
  });
  it("returns a retryable status after a dropped storage connection", async () => {
    const prisma = { threeDConversionJob: {
      create: jest.fn().mockResolvedValue({ id: "j" }), update: jest.fn().mockResolvedValue({}),
    } } as any;
    const storage = {
      createMultipartUpload: jest.fn().mockRejectedValue(new TypeError("fetch failed")),
      delete: jest.fn().mockResolvedValue(undefined),
    } as any;
    const service = new ThreeDConversionService(prisma, storage);
    await expect(service.start("model.glb", 123)).rejects.toMatchObject({ status: 503 });
    expect(prisma.threeDConversionJob.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ stage: "FAILED" }) }));
  });
  it("rejects empty uploads before allocating a storage session", async () => {
    const service = new ThreeDConversionService({} as any, {} as any);
    await expect(service.start("empty.stl", 0)).rejects.toThrow(/non-empty/);
  });
});


describe("storefront LOD publication", () => {
  const hdKey = "conversions/j1/output/model.glb";
  const previewKey = "conversions/j1/output/preview.glb";
  const permanentHd = "products/p1/models/j1.glb";
  const permanentPreview = "products/p1/models/j1-preview.glb";
  const job = {
    id: "j1", status: "COMPLETED", stage: "PUBLISHING",
    originalName: "model.stl", sourceStorageKey: "pending",
    convertedStorageKey: null, outputStorageKey: hdKey,
    outputSize: BigInt(100), deleteSourceOnSuccess: true,
  };
  function setup(hasPreview: boolean) {
    const tx = {
      productFile: { create: jest.fn().mockImplementation(async ({data}) => ({id: data.storageKey === permanentHd ? "hd" : "preview"})) },
      productMedia: { deleteMany: jest.fn().mockResolvedValue({}), create: jest.fn().mockResolvedValue({}) },
      threeDConversionJob: { update: jest.fn().mockResolvedValue({...job, publishedFileId: "hd", stage: "PUBLISHED"}) },
    };
    const prisma = {
      product: { findUnique: jest.fn().mockResolvedValue({id: "p1"}) },
      threeDConversionJob: { updateMany: jest.fn().mockResolvedValue({count: 1}), findUnique: jest.fn().mockResolvedValue(job), update: jest.fn().mockResolvedValue({}) },
      $transaction: jest.fn().mockImplementation(async fn => fn(tx)),
    } as any;
    const storage = {
      copy: jest.fn().mockResolvedValue(undefined),
      getObjectSize: jest.fn().mockImplementation(async key => key === permanentHd ? 100 : 20),
      getPublicAssetUrl: jest.fn().mockImplementation(key => "/api/assets/" + key),
      exists: jest.fn().mockImplementation(async key => key === previewKey && hasPreview),
      delete: jest.fn().mockResolvedValue(undefined),
    } as any;
    const service = new ThreeDConversionService(prisma, storage);
    jest.spyOn(service as any, "notifyStorefrontRevalidation").mockResolvedValue(undefined);
    return {service, prisma, tx, storage};
  }
  it("publishes the preview as primary and retains the full GLB as the job download", async () => {
    const {service, tx, storage} = setup(true);
    await service.publish("j1", "p1");
    expect(storage.copy).toHaveBeenCalledWith(previewKey, permanentPreview);
    expect(tx.productFile.create).toHaveBeenCalledTimes(2);
    expect(tx.productMedia.create).toHaveBeenCalledWith({data: expect.objectContaining({url: "/api/assets/" + permanentPreview, isPrimary: true})});
    expect(tx.productMedia.create).toHaveBeenCalledWith({data: expect.objectContaining({url: "/api/assets/" + permanentHd, isPrimary: false})});
    expect(tx.threeDConversionJob.update).toHaveBeenCalledWith(expect.objectContaining({data: expect.objectContaining({publishedFileId: "hd"})}));
    expect(storage.delete).toHaveBeenCalledWith(previewKey);
    expect(storage.delete).not.toHaveBeenCalledWith(permanentPreview);
  });
  it("keeps the full model as primary when there is no lightweight preview", async () => {
    const {service, tx} = setup(false);
    await service.publish("j1", "p1");
    expect(tx.productFile.create).toHaveBeenCalledTimes(1);
    expect(tx.productMedia.create).toHaveBeenCalledTimes(1);
    expect(tx.productMedia.create).toHaveBeenCalledWith({data: expect.objectContaining({url: "/api/assets/" + permanentHd, isPrimary: true})});
  });
});


describe("standalone optimized source cleanup", () => {
  const original = "conversions/j1/source/model.glb";
  const optimized = "conversions/j1/output/model.glb";
  const converted = "conversions/j1/converted/model.glb";
  const job = {
    id: "j1", status: "COMPLETED", stage: "READY", targetProductId: null,
    sourceStorageKey: original, convertedStorageKey: converted, outputStorageKey: optimized,
    outputSize: BigInt(100), deleteSourceOnSuccess: true,
  };
  const prisma = { threeDConversionJob: { findUnique: jest.fn(), update: jest.fn() } } as any;
  const storage = { getObjectSize: jest.fn(), delete: jest.fn() } as any;
  let service: ThreeDConversionService;
  beforeEach(() => {
    jest.resetAllMocks();
    prisma.threeDConversionJob.findUnique.mockResolvedValue(job);
    prisma.threeDConversionJob.update.mockResolvedValue({});
    storage.getObjectSize.mockResolvedValue(100);
    storage.delete.mockResolvedValue(undefined);
    service = new ThreeDConversionService(prisma, storage);
  });
  it("deletes source and converted intermediate but retains HD and lightweight output", async () => {
    await service.discardReadyIntermediates("j1");
    expect(storage.delete.mock.calls.map(([key]: [string]) => key).sort()).toEqual([original, converted].sort());
    expect(prisma.threeDConversionJob.update).toHaveBeenCalledWith({where: {id: "j1"}, data: {sourceStorageKey: "pending", convertedStorageKey: null}});
  });
  it("deletes a direct GLB source only once", async () => {
    prisma.threeDConversionJob.findUnique.mockResolvedValue({...job, convertedStorageKey: original});
    await service.discardReadyIntermediates("j1");
    expect(storage.delete).toHaveBeenCalledTimes(1);
    expect(storage.delete).toHaveBeenCalledWith(original);
  });
  it("does not delete if the result has not been verified", async () => {
    storage.getObjectSize.mockResolvedValue(99);
    await expect(service.discardReadyIntermediates("j1")).rejects.toThrow(/verified/);
    expect(storage.delete).not.toHaveBeenCalled();
  });
  it("keeps a catalog source until publication or a failed job until retry", async () => {
    prisma.threeDConversionJob.findUnique.mockResolvedValueOnce({...job, targetProductId: "p1"}).mockResolvedValueOnce({...job, status: "FAILED"});
    await service.discardReadyIntermediates("j1");
    await service.discardReadyIntermediates("j1");
    expect(storage.delete).not.toHaveBeenCalled();
  });
});
