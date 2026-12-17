import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { StorageService } from "../src/storage/storage.service";
import { conversionPreviewKey } from "../src/3d-conversion/three-d-conversion.constants";
import { formatBytes } from "../src/3d-conversion/conversion-cleanup";

const prefix = "conversions/";
type Version = { fileName: string; fileId: string; action: string; contentLength: number };
type Bucket = { id: string; name: string };
type Auth = { accountId: string; authorizationToken: string; apiInfo: { storageApi: { apiUrl: string; allowed: { buckets: Bucket[] | null; capabilities: string[]; namePrefix: string | null } } } };
type Page = { files: Version[]; nextFileName: string | null; nextFileId: string | null };

async function json<T>(url: string, authorization: string, body?: object): Promise<T> {
  const response = await fetch(url, {
    method: body ? "POST" : "GET",
    headers: { Authorization: authorization, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error("B2 request failed: HTTP " + response.status + " (" + new URL(url).pathname + ")");
  return await response.json() as T;
}

async function main() {
  if (process.argv.length > 2) throw new Error("This audit is read-only and accepts no arguments");
  const { DATABASE_URL, STORAGE_BUCKET, STORAGE_ACCESS_KEY_ID, STORAGE_SECRET_ACCESS_KEY, STORAGE_ENDPOINT } = process.env;
  if (!DATABASE_URL || !STORAGE_BUCKET || !STORAGE_ACCESS_KEY_ID || !STORAGE_SECRET_ACCESS_KEY ||
      !STORAGE_ENDPOINT || !/^https:\/\/s3\.[a-z0-9-]+\.backblazeb2\.com\/?$/i.test(STORAGE_ENDPOINT.trim())) {
    throw new Error("Configure DATABASE_URL and the existing Backblaze STORAGE_* settings");
  }
  const auth = await json<Auth>("https://api.backblazeb2.com/b2api/v4/b2_authorize_account",
    "Basic " + Buffer.from(STORAGE_ACCESS_KEY_ID + ":" + STORAGE_SECRET_ACCESS_KEY).toString("base64"));
  const api = auth.apiInfo.storageApi;
  if (!/^https:\/\/api[a-z0-9]*\.backblazeb2\.com\/?$/i.test(api.apiUrl)) throw new Error("Unexpected B2 API URL");
  if (!api.allowed.capabilities.includes("listFiles")) throw new Error("Application key needs listFiles");
  if (api.allowed.namePrefix && !prefix.startsWith(api.allowed.namePrefix)) throw new Error("Application key cannot list the entire conversions/ prefix");
  let bucketId = api.allowed.buckets?.find(b => b.name === STORAGE_BUCKET)?.id;
  if (!bucketId) {
    if (!api.allowed.capabilities.includes("listBuckets")) throw new Error("Use a key restricted to the configured bucket, or enable listBuckets");
    const response = await json<{ buckets: Array<{ bucketId: string; bucketName: string }> }>(
      api.apiUrl + "/b2api/v4/b2_list_buckets", auth.authorizationToken,
      { accountId: auth.accountId, bucketName: STORAGE_BUCKET });
    bucketId = response.buckets.find(b => b.bucketName === STORAGE_BUCKET)?.bucketId;
  }
  if (!bucketId) throw new Error("Configured bucket was not found");

  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: DATABASE_URL }) });
  const storage = new StorageService();
  try {
    const [jobs, files, media] = await Promise.all([
      prisma.threeDConversionJob.findMany({ select: { id: true, status: true, stage: true, sourceStorageKey: true, convertedStorageKey: true, outputStorageKey: true } }),
      prisma.productFile.findMany({ select: { storageKey: true } }),
      prisma.productMedia.findMany({ select: { url: true } }),
    ]);
    const jobIds = new Set(jobs.map(j => j.id));
    const refs = new Set<string>();
    const outputs = new Set<string>();
    for (const j of jobs) {
      for (const key of [j.sourceStorageKey, j.convertedStorageKey, j.outputStorageKey, conversionPreviewKey(j.id)]) {
        if (key?.startsWith(prefix)) refs.add(key);
      }
      if (j.status === "COMPLETED" && j.stage === "READY" && j.outputStorageKey?.startsWith(prefix)) outputs.add(j.outputStorageKey);
    }
    for (const f of files) if (f.storageKey.startsWith(prefix)) refs.add(f.storageKey);
    const mediaUrls = new Set(media.map(m => m.url));
    let cursor: { startFileName?: string; startFileId?: string } = {};
    const seenCursors = new Set<string>();
    const seenNames = new Set<string>();
    const visible = new Set<string>();
    let currentBytes = 0, hiddenBytes = 0, currentCount = 0, hiddenCount = 0, hideMarkers = 0, unfinished = 0;
    let reviewBytes = 0, reviewCount = 0;
    const review: Array<{ key: string; bytes: number }> = [];
    const startedAt = new Date().toISOString();
    do {
      const page = await json<Page>(api.apiUrl + "/b2api/v3/b2_list_file_versions", auth.authorizationToken,
        { bucketId, prefix, maxFileCount: 1000, ...cursor });
      for (const v of page.files) {
        if (!v.fileName.startsWith(prefix)) throw new Error("Unexpected object outside conversions/");
        if (v.action === "start") { unfinished++; continue; }
        if (v.action !== "upload" && v.action !== "hide") throw new Error("Unexpected B2 version action: " + v.action);
        const latest = !seenNames.has(v.fileName);
        seenNames.add(v.fileName);
        if (v.action === "hide") { hideMarkers++; continue; }
        if (!Number.isSafeInteger(v.contentLength) || v.contentLength < 0) throw new Error("Invalid B2 size");
        if (!latest) { hiddenCount++; hiddenBytes += v.contentLength; continue; }
        currentCount++;
        currentBytes += v.contentLength;
        visible.add(v.fileName);
        const jobId = v.fileName.split("/")[1];
        if (!jobIds.has(jobId) && !refs.has(v.fileName) && !mediaUrls.has(storage.getPublicAssetUrl(v.fileName))) {
          reviewCount++;
          reviewBytes += v.contentLength;
          if (review.length < 100) review.push({ key: v.fileName, bytes: v.contentLength });
        }
      }
      if (!page.nextFileName) { cursor = {}; break; }
      if (!page.nextFileId) throw new Error("Incomplete B2 pagination cursor");
      const marker = JSON.stringify([page.nextFileName, page.nextFileId]);
      if (seenCursors.has(marker)) throw new Error("Repeated B2 pagination cursor");
      seenCursors.add(marker);
      cursor = { startFileName: page.nextFileName, startFileId: page.nextFileId };
    } while (cursor.startFileName);
    console.log("READ ONLY — no files or database rows changed");
    console.log("Bucket: " + STORAGE_BUCKET + " / " + prefix + " (scan started " + startedAt + ")");
    console.table({
      totalUploadedVersions: { count: currentCount + hiddenCount, bytes: currentBytes + hiddenBytes, size: formatBytes(currentBytes + hiddenBytes) },
      currentVisible: { count: currentCount, bytes: currentBytes, size: formatBytes(currentBytes) },
      hiddenOrSuperseded: { count: hiddenCount, bytes: hiddenBytes, size: formatBytes(hiddenBytes) },
      reviewOnlyNoKnownJobOrCatalogReference: { count: reviewCount, bytes: reviewBytes, size: formatBytes(reviewBytes) },
    });
    console.log("Hide markers: " + hideMarkers + "; unfinished upload markers: " + unfinished + " (part bytes excluded)");
    if (review.length) console.table(review);
    if (reviewCount > review.length) console.log("Only first 100 review candidates shown.");
    const missing = [...outputs].filter(k => !visible.has(k));
    console.log("READY optimized outputs not visible in this scan: " + missing.length);
    for (const key of missing) console.log("REVIEW missing output: " + key);
    console.log("Review candidates are not proof of orphan status. Hidden bytes are not guaranteed immediately reclaimable; retention and lifecycle rules apply.");
    console.log("This is a non-atomic inventory; pause uploads/publication and repeat before investigating discrepancies.");
    if (missing.length) process.exitCode = 2;
  } finally {
    await prisma.$disconnect();
  }
}
main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
