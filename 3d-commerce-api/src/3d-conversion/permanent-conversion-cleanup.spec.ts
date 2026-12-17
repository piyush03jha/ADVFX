import { containsConversionReference, eligibleHiddenVersions, permanentCleanupStart, retainedModel } from "./permanent-conversion-cleanup";
import type { B2Entry } from "../storage/b2-inventory";

const start = new Date("2026-12-03T18:00:00Z");
const cutoff = start.getTime() + 86_400_000;
const ready = {
  id: "job-a", status: "COMPLETED", stage: "READY", createdAt: start, updatedAt: start,
  uploadId: null, deleteSourceOnSuccess: true, sourceStorageKey: "pending", convertedStorageKey: null,
  outputStorageKey: "conversions/job-a/output/model.glb", outputSize: 20n,
  targetProductId: null, publishedFileId: null, publishedFile: null,
};
const key = "conversions/job-a/source/original.3mf";
const hidden: B2Entry[] = [
  { fileName: key, action: "hide", uploadTimestamp: cutoff, contentLength: 0 },
  { fileName: key, action: "upload", fileId: "old-version", uploadTimestamp: start.getTime(), contentLength: 200 },
];
const published = { ...ready, stage: "PUBLISHED", outputStorageKey: null, targetProductId: "p", publishedFileId: "f",
  publishedFile: { id: "f", productId: "p", storageKey: "products/p/models/job-a.glb", fileSize: 20n, fileType: "MODEL", format: "GLB", processingStatus: "COMPLETED" } };
const at = (k: string) => hidden.map(v => ({ ...v, fileName: k }));
describe("automatic permanent conversion cleanup policy", () => {
  it("requires a deliberate UTC start date", () => {
    expect(() => permanentCleanupStart(undefined)).toThrow();
    expect(() => permanentCleanupStart("yesterday")).toThrow();
    expect(permanentCleanupStart(start.toISOString())).toEqual(start);
  });
  it("permits a cleared READY source, not its optimized output or preview", () => {
    expect(eligibleHiddenVersions(ready, hidden, start, cutoff)).toHaveLength(1);
    expect(eligibleHiddenVersions(ready, at(ready.outputStorageKey), start, cutoff)).toHaveLength(0);
    expect(eligibleHiddenVersions(ready, at("conversions/job-a/output/preview.glb"), start, cutoff)).toHaveLength(0);
  });
  it("permits a cleared PUBLISHED staging output only with the matching published model", () => {
    expect(eligibleHiddenVersions(published, at("conversions/job-a/output/model.glb"), start, cutoff)).toHaveLength(1);
    expect(retainedModel({ ...published, publishedFile: { ...published.publishedFile, fileSize: 21n } }, start, cutoff)).toBeUndefined();
    expect(retainedModel({ ...published, publishedFile: { ...published.publishedFile, productId: "other" } }, start, cutoff)).toBeUndefined();
  });
  it("excludes old, failed, referenced, catalog-owned and unfinished jobs", () => {
    for (const job of [
      { ...ready, createdAt: new Date(start.getTime() - 1) },
      { ...ready, status: "FAILED" }, { ...ready, stage: "PUBLISHING" },
      { ...ready, deleteSourceOnSuccess: false }, { ...ready, sourceStorageKey: key },
      { ...ready, convertedStorageKey: key }, { ...ready, uploadId: "unfinished" },
      { ...ready, updatedAt: new Date(cutoff + 1) },
    ]) expect(eligibleHiddenVersions(job, hidden, start, cutoff)).toHaveLength(0);
  });
  it("excludes visible history, young hides, old uploads, unknown actions and other prefixes", () => {
    for (const versions of [
      [hidden[1], hidden[0]], [{ ...hidden[0], uploadTimestamp: cutoff + 1 }, hidden[1]],
      [hidden[0], { ...hidden[1], uploadTimestamp: start.getTime() - 1 }],
      [...hidden, { ...hidden[0], action: "start" }], [...hidden, { ...hidden[0], action: "unknown" }],
      at("products/p/models/job-a.glb"), at("conversions/other/source/model.glb"),
    ]) expect(eligibleHiddenVersions(ready, versions, start, cutoff)).toHaveLength(0);
  });
  it("detects nested and encoded references including explicit version IDs", () => {
    expect(containsConversionReference({ order: [encodeURIComponent(key)] }, key, "old-version")).toBe(true);
    expect(containsConversionReference({ url: "https://example.com/?id=old-version" }, key, "old-version")).toBe(true);
    expect(containsConversionReference("conversions/job-a/output/model.glb", key, "old-version")).toBe(true);
    expect(containsConversionReference("products/p/models/job-a.glb", key, "old-version")).toBe(false);
  });
});
