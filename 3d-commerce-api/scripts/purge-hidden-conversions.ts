import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { B2Inventory, type B2Entry } from "../src/storage/b2-inventory";

const DAY = 24 * 60 * 60 * 1000;
const allowedPath = /^conversions\/([^/]+)\/(source\/[^/]+|converted\/model\.glb|output\/model\.glb)$/;

function options() {
  let apply = false, maintenance = false, limit: number | undefined;
  for (const arg of process.argv.slice(2)) {
    if (arg === "--apply") apply = true;
    else if (arg === "--maintenance-confirmed") maintenance = true;
    else if (arg.startsWith("--limit=")) {
      limit = Number(arg.slice(8));
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) throw new Error("--limit must be 1–500");
    } else throw new Error("Unknown option: " + arg);
  }
  if (apply && (!maintenance || !limit)) throw new Error("Apply requires --maintenance-confirmed and an explicit --limit=1..500. Pause writes, publication and conversion workers first.");
  return { apply, limit };
}
function urlKey(url: string) {
  try { return decodeURIComponent(new URL(url, "https://voxel3d.org").pathname); }
  catch { throw new Error("Unparseable catalog media URL; cannot verify references safely"); }
}
async function main() {
  const { apply, limit } = options();
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL required");
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
  try {
    const api = await B2Inventory.connect();
    const cutoff = Date.now() - DAY;
    console.log("Bucket:", process.env.STORAGE_BUCKET, "/ conversions/");
    console.log(apply ? "APPLY — irreversible version deletion" : "DRY RUN — nothing deleted");
    async function snapshot() {
      const [jobs, files, bundleAssets, customMedia, media] = await Promise.all([
        prisma.threeDConversionJob.findMany(),
        prisma.productFile.findMany({ select: { id: true, productId: true, storageKey: true, fileSize: true, fileType: true, format: true } }),
        prisma.productFileBundleAsset.findMany({ select: { storageKey: true } }),
        prisma.customRequestMedia.findMany({ select: { storageKey: true } }),
        prisma.productMedia.findMany({ select: { url: true } }),
      ]);
      const protectedKeys = new Set([...files, ...bundleAssets, ...customMedia].map(f => f.storageKey));
      const mediaPaths = media.map(m => urlKey(m.url));
      const byId = new Map(jobs.map(j => [j.id, j]));
      const byFileId = new Map(files.map(f => [f.id, f]));
      const refs = new Map<string, Set<string>>();
      for (const job of jobs) for (const key of [job.sourceStorageKey, job.convertedStorageKey, job.outputStorageKey]) {
        if (!key || key === "pending") continue;
        const owners = refs.get(key) ?? new Set<string>();
        owners.add(job.id); refs.set(key, owners);
      }
      function owner(key: string) {
        const match = allowedPath.exec(key);
        if (!match || key.includes("\\") || key.split("/").some(part => part === "." || part === "..")) return;
        const job = byId.get(match[1]);
        if (!job || job.status !== "COMPLETED" || job.stage !== "PUBLISHED" || job.uploadId || !job.publishedFileId || !job.targetProductId) return;
        if (protectedKeys.has(key) || mediaPaths.some(path => path === key || path.endsWith("/" + key))) return;
        if ([...(refs.get(key) ?? [])].some(id => id !== job.id)) return;
        if ((match[2].startsWith("source/") || job.sourceStorageKey === key) && !job.deleteSourceOnSuccess) return;
        const published = byFileId.get(job.publishedFileId);
        if (!published || published.productId !== job.targetProductId || published.fileType !== "MODEL" || published.format !== "GLB" || !published.storageKey.startsWith("products/" + published.productId + "/") || published.fileSize <= 0n) return;
        if (job.outputSize !== null && job.outputSize !== published.fileSize) return;
        return { job, published };
      }
      return { owner };
    }
    const state = await snapshot();
    const groups = new Map<string, B2Entry[]>();
    for await (const entry of api.entries("conversions/", true)) {
      const group = groups.get(entry.fileName) ?? [];
      group.push(entry); groups.set(entry.fileName, group);
    }
    const retained = new Map<string, bigint>();
    for (const key of groups.keys()) {
      const owner = state.owner(key);
      if (owner) retained.set(owner.published.storageKey, owner.published.fileSize);
    }
    const sizes = await api.sizes([...retained.keys()]);
    const candidates: B2Entry[] = [];
    let excluded = 0, excludedBytes = 0;
    for (const [key, versions] of groups) {
      const first = versions.find(v => v.action !== "start");
      const hidden = versions.filter(v => v.action === "upload" && v !== first);
      const owner = state.owner(key);
      // Stricter than lifecycle: do not purge older versions of currently visible keys.
      const eligible = first?.action === "hide" && Number.isFinite(first.uploadTimestamp) &&
        first.uploadTimestamp! <= cutoff && !versions.some(v => v.action === "start") &&
        owner && sizes.get(owner.published.storageKey) === Number(owner.published.fileSize);
      for (const version of hidden) {
        if (eligible && version.fileId && Number.isFinite(version.uploadTimestamp) && version.uploadTimestamp! <= cutoff) candidates.push(version);
        else { excluded++; excludedBytes += version.contentLength; }
      }
    }
    candidates.sort((a,b) => b.contentLength - a.contentLength || a.fileName.localeCompare(b.fileName));
    const batch = candidates.slice(0, limit ?? candidates.length);
    const sum = (list: B2Entry[]) => list.reduce((n,v) => n + v.contentLength, 0);
    console.table({ eligibleVersions: candidates.length, eligibleGB: (sum(candidates)/1e9).toFixed(3), excludedVersions: excluded, excludedGB: (excludedBytes/1e9).toFixed(3), batchVersions: batch.length, batchGB: (sum(batch)/1e9).toFixed(3) });
    console.table(batch.slice(0, 30).map(v => ({ key: v.fileName, bytes: v.contentLength })));
    if (!apply) { console.log("No files or database rows changed. Metadata checks do not prove binary integrity; review before applying."); return; }
    let deleted = 0, bytes = 0;
    try {
      for (const version of batch) {
        // Fresh database and live retained-object verification before every irreversible deletion.
        const owner = (await snapshot()).owner(version.fileName);
        if (!owner || await api.exactSize(owner.published.storageKey) !== Number(owner.published.fileSize)) throw new Error("Retained model or ownership changed; stopping");
        await api.purgeHiddenConversionVersion(version, cutoff);
        deleted++; bytes += version.contentLength;
        console.log("PURGED", version.fileName, version.contentLength);
      }
    } finally { console.log("Confirmed deleted versions:", deleted, "bytes:", bytes); }
  } finally { await prisma.$disconnect(); }
}
main().catch(error => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
