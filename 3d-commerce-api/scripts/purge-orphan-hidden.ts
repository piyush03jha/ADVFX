import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { B2Inventory, type B2Entry } from "../src/storage/b2-inventory";
import { createHash } from "node:crypto";

const allowed = /^conversions\/([A-Za-z0-9-]+)\/(?:source\/[^/]+|converted\/model\.glb|output\/model\.glb)$/;
const DAY = 86_400_000;
function parse() {
  let apply = false, maintenance = false, noRecovery = false;
  let limit: number | undefined, target = 2_500_000_000, approved: string | undefined;
  for (const arg of process.argv.slice(2)) {
    if (arg === "--apply") apply = true;
    else if (arg === "--maintenance-confirmed") maintenance = true;
    else if (arg === "--recovery-not-needed") noRecovery = true;
    else if (arg.startsWith("--limit=")) {
      limit = Number(arg.slice(8));
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error("Limit must be 1–100");
    } else if (arg.startsWith("--target-gb=")) {
      target = Math.round(Number(arg.slice(12)) * 1e9);
      if (!Number.isSafeInteger(target) || target < 1 || target > 10e9) throw new Error("Invalid target in decimal GB");
    } else if (arg.startsWith("--approve-plan=")) {
      approved = arg.slice(15);
      if (!/^[a-f0-9]{64}$/.test(approved)) throw new Error("Invalid approval hash");
    } else throw new Error("Unknown option: " + arg);
  }
  if (apply && (!maintenance || !noRecovery || !limit || !approved)) throw new Error("Apply requires --maintenance-confirmed --recovery-not-needed --limit=1..100 and --approve-plan=<dry-run hash>. Pause every storage writer and review backup/recovery needs first.");
  return { apply, limit, target, approved };
}
function strings(value: unknown, result: Set<string>) {
  if (typeof value === "string") {
    let s = value;
    result.add(s);
    // Decode individual values, not the entire JSON document. Preserve both forms.
    for (let i = 0; i < 3; i++) {
      let decoded: string;
      try { decoded = decodeURIComponent(s); } catch { break; }
      if (decoded === s) break;
      s = decoded; result.add(s);
    }
  } else if (Array.isArray(value)) {
    for (const item of value) strings(item, result);
  } else if (value && typeof value === "object") {
    for (const item of Object.values(value)) strings(item, result);
  }
}
function safePath(key: string) {
  return allowed.test(key) && !key.includes("\\") && !key.includes("\0") && !key.split("/").some(s => s === "." || s === "..");
}
async function main() {
  const opt = parse();
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL required");
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  try {
    const api = await B2Inventory.connect();
    const cutoff = Date.now() - DAY;
    async function snapshot() {
      const [jobs, activeCount, ...rows] = await Promise.all([
        prisma.threeDConversionJob.findMany({ select: { id: true, sourceStorageKey: true, convertedStorageKey: true, outputStorageKey: true } }),
        prisma.product.count({ where: { status: "ACTIVE" } }),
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
      ] as const);
      if (activeCount < 1) throw new Error("No active products; verify database connection");
      const refs = new Set<string>();
      strings([jobs, rows], refs);
      const normalized = [...refs];
      const ids = new Set(jobs.map(j => j.id));
      function blocked(entry: B2Entry) {
        const id = entry.fileName.split("/")[1];
        if (ids.has(id)) return true;
        // Protect whole job prefixes and explicit version IDs, even if stored in URLs.
        return normalized.some(s => s.includes(id) || s.includes(entry.fileName) || Boolean(entry.fileId && s.includes(entry.fileId)));
      }
      return { blocked, activeCount };
    }
    const initial = await snapshot();
    const groups = new Map<string, B2Entry[]>();
    for await (const entry of api.entries("conversions/", true)) {
      if (!["upload", "hide", "start"].includes(entry.action)) throw new Error("Unexpected version action");
      const list = groups.get(entry.fileName) ?? [];
      list.push(entry); groups.set(entry.fileName, list);
    }
    const candidates: B2Entry[] = [];
    const skipped: Record<string, { count: number; bytes: number }> = {};
    function skip(reason: string, entry: B2Entry) {
      const r = skipped[reason] ??= { count: 0, bytes: 0 };
      r.count++; r.bytes += entry.contentLength;
    }
    for (const [key, versions] of groups) {
      const first = versions.find(v => v.action !== "start");
      for (const v of versions) {
        if (v.action !== "upload") continue;
        if (v === first) skip("visible", v);
        else if (!safePath(key)) skip("outside allowed intermediate paths (including previews)", v);
        else if (initial.blocked(v)) skip("job exists or database reference", v);
        else if (versions.some(e => e.action === "start")) skip("unfinished upload", v);
        else if (first?.action !== "hide") skip("history of visible key", v);
        else if (!v.fileId || !Number.isFinite(v.uploadTimestamp) || v.uploadTimestamp! > cutoff || !Number.isFinite(first.uploadTimestamp) || first.uploadTimestamp! > cutoff) skip("recent or incomplete version metadata", v);
        else if (v.contentLength <= 0) skip("empty version", v);
        else candidates.push(v);
      }
    }
    candidates.sort((a,b) => b.contentLength - a.contentLength || a.fileName.localeCompare(b.fileName) || a.fileId!.localeCompare(b.fileId!));
    const batch: B2Entry[] = [];
    let planned = 0;
    for (const v of candidates) {
      if (batch.length >= (opt.limit ?? Infinity)) break;
      if (planned + v.contentLength > opt.target) continue;
      batch.push(v); planned += v.contentLength;
    }
    const hash = createHash("sha256").update(JSON.stringify([process.env.STORAGE_BUCKET, initial.activeCount, opt.target, opt.limit ?? null, batch.map(v => [v.fileName, v.fileId, v.contentLength])])).digest("hex");
    const sum = candidates.reduce((n,v) => n + v.contentLength, 0);
    console.log(opt.apply ? "APPLY — irreversible deletion" : "DRY RUN — nothing deleted");
    console.log("Bucket:", process.env.STORAGE_BUCKET, "Active products:", initial.activeCount);
    console.table({ eligibleVersions: candidates.length, eligibleGB: (sum/1e9).toFixed(3), plannedVersions: batch.length, plannedGB: (planned/1e9).toFixed(3), perRunTargetGB: (opt.target/1e9).toFixed(3) });
    console.table(Object.entries(skipped).map(([reason, s]) => ({ reason, versions: s.count, MB: (s.bytes/1e6).toFixed(2) })));
    console.table(batch.map(v => ({ key: v.fileName, fileId: v.fileId, bytes: v.contentLength })));
    console.log("Plan SHA256:", hash);
    if (!opt.apply) {
      console.log("No files or database rows changed. Absence of detected references is not proof of no external or recovery use. Apply only with identical limit and target after reviewing the full plan.");
      return;
    }
    if (hash !== opt.approved) throw new Error("Plan changed; rerun dry run and review. No deletions performed.");
    let deleted = 0, bytes = 0;
    try {
      for (const v of batch) {
        const fresh = await snapshot();
        if (fresh.activeCount !== initial.activeCount || fresh.blocked(v)) throw new Error("Database state changed; stopping");
        await api.purgeHiddenConversionVersion(v, cutoff);
        deleted++; bytes += v.contentLength;
        console.log("PURGED", v.fileName, v.contentLength);
      }
    } finally {
      console.log("Confirmed deleted versions:", deleted, "bytes:", bytes);
    }
  } finally { await prisma.$disconnect(); }
}
main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
