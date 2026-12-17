import type { PrismaService } from "../prisma/prisma.service";
import { B2Inventory, type B2Entry } from "../storage/b2-inventory";

const DAY = 86_400_000;
const JOB_LIMIT = 5;
const VERSION_LIMIT = 10;
const INVENTORY_LIMIT = 1000;
const publishedSelect = { id: true, productId: true, storageKey: true, fileSize: true, fileType: true, format: true, processingStatus: true } as const;
const include = { publishedFile: { select: publishedSelect } } as const;

type Job = {
  id: string; status: string; stage: string; createdAt: Date; updatedAt: Date;
  uploadId: string | null; deleteSourceOnSuccess: boolean; sourceStorageKey: string;
  convertedStorageKey: string | null; outputStorageKey: string | null; outputSize: bigint | null;
  targetProductId: string | null; publishedFileId: string | null;
  publishedFile: { id: string; productId: string; storageKey: string; fileSize: bigint; fileType: string; format: string; processingStatus: string } | null;
};

export function permanentCleanupStart(value: string | undefined): Date {
  if (!value || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)) {
    throw new Error("CONVERSION_PERMANENT_CLEANUP_START_AT must be an explicit UTC ISO timestamp");
  }
  const start = new Date(value);
  if (!Number.isFinite(start.getTime())) throw new Error("Invalid cleanup start timestamp");
  return start;
}

/** Require successful application cleanup first: never infer ownership from an orphan key. */
export function retainedModel(job: Job, start: Date, cutoff: number) {
  if (!/^[A-Za-z0-9-]+$/.test(job.id) || job.status !== "COMPLETED" ||
      !job.deleteSourceOnSuccess || job.uploadId || job.createdAt < start ||
      job.updatedAt.getTime() > cutoff || job.sourceStorageKey !== "pending" ||
      job.convertedStorageKey !== null || !job.outputSize || job.outputSize <= 0n ||
      !Number.isSafeInteger(Number(job.outputSize))) return;
  const output = "conversions/" + job.id + "/output/model.glb";
  if (job.stage === "READY" && !job.targetProductId && !job.publishedFileId && job.outputStorageKey === output) {
    return { key: output, size: Number(job.outputSize), stage: job.stage };
  }
  const f = job.publishedFile;
  if (job.stage === "PUBLISHED" && job.outputStorageKey === null && job.targetProductId && job.publishedFileId &&
      f && f.id === job.publishedFileId && f.productId === job.targetProductId &&
      f.fileType === "MODEL" && f.format === "GLB" && f.processingStatus === "COMPLETED" &&
      f.storageKey === "products/" + job.targetProductId + "/models/" + job.id + ".glb" &&
      f.fileSize === job.outputSize) {
    return { key: f.storageKey, size: Number(f.fileSize), stage: job.stage };
  }
}

export function eligibleHiddenVersions(job: Job, versions: B2Entry[], start: Date, cutoff: number) {
  const retained = retainedModel(job, start, cutoff);
  if (!retained || !versions.length) return [];
  const key = versions[0].fileName;
  const prefix = "conversions/" + job.id + "/";
  if (!key.startsWith(prefix) || key === retained.key || key.includes("\\") || key.includes("\0") ||
      key.split("/").some(p => p === "." || p === "..")) return [];
  const suffix = key.slice(prefix.length);
  if (!/^source\/[^/]+$/.test(suffix) && suffix !== "converted/model.glb" &&
      !(job.stage === "PUBLISHED" && suffix === "output/model.glb")) return [];
  if (versions.some(v => v.fileName !== key || (v.action !== "upload" && v.action !== "hide"))) return [];
  const head = versions[0];
  if (head.action !== "hide" || !Number.isFinite(head.uploadTimestamp) || head.uploadTimestamp! > cutoff) return [];
  return versions.filter(v => v.action === "upload" && Boolean(v.fileId) &&
    Number.isFinite(v.uploadTimestamp) && v.uploadTimestamp! >= start.getTime() &&
    v.uploadTimestamp! <= cutoff && Number.isSafeInteger(v.contentLength) && v.contentLength > 0);
}

/** Protect current references in the known catalog, custom request, order and settings fields. */
export function containsConversionReference(value: unknown, key: string, fileId: string): boolean {
  if (typeof value === "string") {
    let s = value;
    const prefix = key.split("/").slice(0, 2).join("/") + "/";
    for (let i = 0; i < 4; i++) {
      if (s.includes(prefix) || s.includes(key) || s.includes(fileId)) return true;
      try { const decoded = decodeURIComponent(s); if (decoded === s) break; s = decoded; } catch { break; }
    }
    return false;
  }
  if (Array.isArray(value)) return value.some(v => containsConversionReference(v, key, fileId));
  if (value && typeof value === "object") return Object.values(value).some(v => containsConversionReference(v, key, fileId));
  return false;
}

async function isReferenced(prisma: PrismaService, jobId: string, entry: B2Entry) {
  const rows = await Promise.all([
    prisma.threeDConversionJob.findMany({ where: { id: { not: jobId } }, select: { sourceStorageKey: true, convertedStorageKey: true, outputStorageKey: true } }),
    prisma.productFile.findMany({ select: { storageKey: true, storageUrl: true } }),
    prisma.productMedia.findMany({ select: { url: true } }),
    prisma.productFileBundleAsset.findMany({ select: { storageKey: true } }),
    prisma.productReview.findMany({ select: { photoUrl: true } }),
    prisma.customRequestMedia.findMany({ select: { storageKey: true, storageUrl: true } }),
    prisma.customRequestPreview.findMany({ select: { url: true } }),
    prisma.category.findMany({ select: { imageUrl: true } }),
    prisma.customBuildCategory.findMany({ select: { imageUrl: true } }),
    prisma.customBuildOption.findMany({ select: { imageUrl: true } }),
    prisma.orderItem.findMany({ select: { saleSnapshot: true, manufacturingCostSnapshot: true } }),
    prisma.customRequest.findMany({ select: { configurationSnapshot: true } }),
    prisma.siteSetting.findMany({ select: { value: true } }),
  ]);
  return containsConversionReference(rows, entry.fileName, entry.fileId!);
}

/** One small pass, no orphan cleanup, no database writes. Fail closed on errors. */
export async function runPermanentConversionCleanup(prisma: PrismaService, afterId?: string) {
  const start = permanentCleanupStart(process.env.CONVERSION_PERMANENT_CLEANUP_START_AT);
  const cutoff = Date.now() - DAY;
  const jobs = await prisma.threeDConversionJob.findMany({
    where: {
      status: "COMPLETED", deleteSourceOnSuccess: true, uploadId: null,
      sourceStorageKey: "pending", convertedStorageKey: null,
      createdAt: { gte: start }, updatedAt: { lte: new Date(cutoff) },
      OR: [{ stage: "READY", targetProductId: null, outputStorageKey: { not: null } },
           { stage: "PUBLISHED", outputStorageKey: null, publishedFileId: { not: null } }],
      ...(afterId ? { id: { gt: afterId } } : {}),
    },
    include, orderBy: { id: "asc" }, take: JOB_LIMIT,
  });
  let cursor = afterId, deleted = 0, bytes = 0;
  if (!jobs.length) return { cursor: undefined, deleted, bytes };
  const api = await B2Inventory.connect();
  for (const job of jobs) {
    if (process.env.CONVERSION_PERMANENT_CLEANUP_ENABLED !== "true") break;
    const keep = retainedModel(job, start, cutoff);
    if (!keep || await api.exactSize(keep.key) !== keep.size) { cursor = job.id; continue; }
    const groups = new Map<string, B2Entry[]>();
    let count = 0;
    for await (const entry of api.entries("conversions/" + job.id + "/", true)) {
      if (++count > INVENTORY_LIMIT) break;
      const group = groups.get(entry.fileName) ?? [];
      group.push(entry); groups.set(entry.fileName, group);
    }
    // Never act on a partial listing.
    if (count > INVENTORY_LIMIT) { cursor = job.id; continue; }
    for (const versions of groups.values()) {
      for (const entry of eligibleHiddenVersions(job, versions, start, cutoff)) {
        if (deleted >= VERSION_LIMIT || process.env.CONVERSION_PERMANENT_CLEANUP_ENABLED !== "true") return { cursor, deleted, bytes };
        // Recheck live retained model and all known references before each delete.
        if (await api.exactSize(keep.key) !== keep.size) throw new Error("Retained model changed");
        if (await isReferenced(prisma, job.id, entry)) continue;
        const fresh = await prisma.threeDConversionJob.findUnique({ where: { id: job.id }, include });
        const nowKeep = fresh && retainedModel(fresh, start, cutoff);
        if (!nowKeep || nowKeep.key !== keep.key || nowKeep.size !== keep.size || nowKeep.stage !== keep.stage ||
            !fresh || !eligibleHiddenVersions(fresh, versions, start, cutoff).some(v => v.fileId === entry.fileId)) {
          throw new Error("Conversion state changed");
        }
        // Native guard re-lists exact key, verifies head hide and version identity.
        await api.purgeHiddenConversionVersion(entry, cutoff);
        deleted++; bytes += entry.contentLength;
      }
    }
    cursor = job.id;
  }
  return { cursor, deleted, bytes };
}
