import { PrismaService } from "../prisma/prisma.service";
import { StorageService } from "../storage/storage.service";
import { conversionPreviewKey } from "./three-d-conversion.constants";

/** Only conversion-owned source/intermediate keys. Never deletes catalog assets or READY outputs. */
export async function retryIntermediateCleanup(prisma: PrismaService, storage: StorageService, afterId?: string) {
  const jobs = await prisma.threeDConversionJob.findMany({
    where: { status: "COMPLETED", deleteSourceOnSuccess: true, OR: [
      { stage: "READY", targetProductId: null, outputStorageKey: { not: null } },
      { stage: "PUBLISHED", publishedFileId: { not: null } },
    ], AND: [
      { OR: [{ sourceStorageKey: { not: "pending" } }, { convertedStorageKey: { not: null } }] },
      ...(afterId ? [{ id: { gt: afterId } }] : []),
    ], updatedAt: { lt: new Date(Date.now() - 60 * 60 * 1000) } },
    orderBy: { id: "asc" }, take: 20,
    include: { publishedFile: { select: { storageKey: true, fileSize: true } } },
  });
  if (!jobs.length) return undefined;
  const retained = jobs.map(job => job.stage === "PUBLISHED" ? job.publishedFile?.storageKey : job.outputStorageKey).filter((key): key is string => Boolean(key));
  const sizes = await storage.getObjectSizes(retained);
  for (const job of jobs) {
    const keep = job.stage === "PUBLISHED" ? job.publishedFile?.storageKey : job.outputStorageKey;
    const expected = job.stage === "PUBLISHED" ? job.publishedFile?.fileSize : job.outputSize;
    if (!keep || !expected || sizes.get(keep) !== Number(expected)) continue;
    const targets = new Set([job.sourceStorageKey, job.convertedStorageKey]);
    for (const key of targets) {
      if (!key || key === keep || key === job.outputStorageKey || key === conversionPreviewKey(job.id) ||
          !key.startsWith("conversions/" + job.id + "/") || key.includes("\\") || key.split("/").some(p => p === "." || p === "..")) continue;
      // Re-read current state and references; no catalog or cross-job object is eligible.
      const current = await prisma.threeDConversionJob.findUnique({ where: { id: job.id } });
      if (!current || current.status !== "COMPLETED" || current.stage !== job.stage ||
          current.outputStorageKey !== job.outputStorageKey || current.publishedFileId !== job.publishedFileId ||
          current.sourceStorageKey !== job.sourceStorageKey || current.convertedStorageKey !== job.convertedStorageKey) break;
      const [file, media, shared] = await Promise.all([
        prisma.productFile.findFirst({ where: { storageKey: key }, select: { id: true } }),
        prisma.productMedia.findFirst({ where: { url: storage.getPublicAssetUrl(key) }, select: { id: true } }),
        prisma.threeDConversionJob.findFirst({ where: { id: { not: job.id }, OR: [{ sourceStorageKey: key }, { convertedStorageKey: key }, { outputStorageKey: key }] }, select: { id: true } }),
      ]);
      if (file || media || shared) continue;
      if (await storage.verifyCurrentSize(keep) !== Number(expected)) break;
      const exists = await storage.verifyCurrentSize(key);
      if (exists !== undefined) await storage.delete(key);
      const result = await prisma.threeDConversionJob.updateMany({
        where: { id: job.id, stage: job.stage, status: "COMPLETED", sourceStorageKey: job.sourceStorageKey, convertedStorageKey: job.convertedStorageKey, outputStorageKey: job.outputStorageKey, publishedFileId: job.publishedFileId },
        data: { ...(job.sourceStorageKey === key ? { sourceStorageKey: "pending" } : {}), ...(job.convertedStorageKey === key ? { convertedStorageKey: null } : {}) },
      });
      if (result.count !== 1) break;
      if (job.sourceStorageKey === key) job.sourceStorageKey = "pending";
      if (job.convertedStorageKey === key) job.convertedStorageKey = null;
    }
  }
  return jobs[jobs.length - 1].id;
}
