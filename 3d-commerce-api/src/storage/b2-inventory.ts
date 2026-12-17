/** Native B2 inventory and narrowly scoped hidden-version deletion. Listing does not download model content. */
type Bucket = { id: string; name: string };
type Auth = { accountId: string; authorizationToken: string; apiInfo: { storageApi: { apiUrl: string; allowed: { buckets: Bucket[] | null; capabilities: string[]; namePrefix: string | null } } } };
export type B2Entry = { fileName: string; action: string; contentLength: number; fileId?: string; uploadTimestamp?: number };
type Entry = B2Entry;
type Page = { files: Entry[]; nextFileName: string | null; nextFileId?: string | null };

export class StorageInventoryError extends Error {}
export function isBackblazeEndpoint(endpoint = process.env.STORAGE_ENDPOINT ?? "") {
  return /^https:\/\/s3\.[a-z0-9-]+\.backblazeb2\.com\/?$/i.test(endpoint.trim().replace(/^["']|["']$/g, ""));
}
async function json<T>(url: string, authorization: string, body?: object): Promise<T> {
  const res = await fetch(url, {
    method: body ? "POST" : "GET",
    headers: { Authorization: authorization, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    redirect: "error", signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) {
    const error = await res.json().catch(() => ({})) as { code?: string };
    throw new StorageInventoryError("B2 inventory HTTP " + res.status + (error.code ? " (" + error.code + ")" : ""));
  }
  return await res.json() as T;
}

export class B2Inventory {
  private constructor(private readonly url: string, private readonly token: string, private readonly bucketId: string, private readonly restrictedPrefix: string | null) {}
  static async connect() {
    const { STORAGE_ACCESS_KEY_ID: id, STORAGE_SECRET_ACCESS_KEY: key, STORAGE_BUCKET: bucket } = process.env;
    if (!isBackblazeEndpoint() || !id || !key || !bucket) throw new StorageInventoryError("Backblaze inventory is not configured");
    const auth = await json<Auth>("https://api.backblazeb2.com/b2api/v4/b2_authorize_account", "Basic " + Buffer.from(id + ":" + key).toString("base64"));
    const api = auth.apiInfo.storageApi;
    if (!/^https:\/\/api[a-z0-9]*\.backblazeb2\.com\/?$/i.test(api.apiUrl)) throw new StorageInventoryError("Unexpected B2 API URL");
    if (!api.allowed.capabilities.includes("listFiles")) throw new StorageInventoryError("Backblaze key requires listFiles");
    let bucketId = api.allowed.buckets?.find(b => b.name === bucket)?.id;
    if (!bucketId) {
      if (!api.allowed.capabilities.includes("listBuckets")) throw new StorageInventoryError("Bucket is not accessible");
      const found = await json<{ buckets: Array<{ bucketName: string; bucketId: string }> }>(api.apiUrl + "/b2api/v4/b2_list_buckets", auth.authorizationToken, { accountId: auth.accountId, bucketName: bucket });
      bucketId = found.buckets.find(b => b.bucketName === bucket)?.bucketId;
    }
    if (!bucketId) throw new StorageInventoryError("Configured bucket not found");
    return new B2Inventory(api.apiUrl, auth.authorizationToken, bucketId, api.allowed.namePrefix);
  }
  async *entries(prefix: string, versions = false): AsyncGenerator<Entry> {
    if (this.restrictedPrefix && !prefix.startsWith(this.restrictedPrefix)) throw new StorageInventoryError("Key cannot list requested prefix");
    let startFileName: string | undefined, startFileId: string | undefined;
    const seen = new Set<string>();
    do {
      const page = await json<Page>(this.url + (versions ? "/b2api/v3/b2_list_file_versions" : "/b2api/v4/b2_list_file_names"), this.token, { bucketId: this.bucketId, prefix, maxFileCount: 1000, startFileName, ...(versions ? { startFileId } : {}) });
      for (const entry of page.files) {
        if (!entry.fileName.startsWith(prefix)) throw new StorageInventoryError("Unexpected file outside inventory prefix");
        if (entry.action === "upload" && (!Number.isSafeInteger(entry.contentLength) || entry.contentLength < 0)) throw new StorageInventoryError("Invalid file size");
        yield entry;
      }
      if (!page.nextFileName) break;
      if (versions && !page.nextFileId) throw new StorageInventoryError("Missing version cursor");
      const cursor = JSON.stringify([page.nextFileName, page.nextFileId]);
      if (seen.has(cursor)) throw new StorageInventoryError("Repeated inventory cursor");
      seen.add(cursor);
      startFileName = page.nextFileName;
      startFileId = page.nextFileId ?? undefined;
    } while (startFileName);
  }
  async sizes(keys: string[]) {
    const result = new Map<string, number>();
    const wanted = new Set(keys);
    const prefixes = new Set(keys.map(key => key.includes("/") ? key.split("/")[0] + "/" : key));
    for (const prefix of prefixes) {
      for await (const entry of this.entries(prefix)) {
        if (entry.action === "upload" && wanted.has(entry.fileName)) result.set(entry.fileName, entry.contentLength);
      }
    }
    return result;
  }
  async exactSize(key: string) {
    for await (const entry of this.entries(key)) {
      if (entry.action === "upload" && entry.fileName === key) return entry.contentLength;
    }
    return undefined;
  }
  /** Permanent deletion is deliberately restricted to a version of an explicitly hidden conversion key. */
  async purgeHiddenConversionVersion(entry: B2Entry, cutoff: number) {
    if (entry.action !== "upload" || !entry.fileId || !/^conversions\/[^/]+\/(?:source\/[^/]+|converted\/model\.glb|output\/model\.glb)$/.test(entry.fileName) || entry.fileName.includes("\\") || entry.fileName.split("/").some(part => part === "." || part === "..")) throw new StorageInventoryError("Unsafe purge target");
    if (!Number.isFinite(cutoff) || !Number.isFinite(entry.uploadTimestamp) || entry.uploadTimestamp! > cutoff || !Number.isSafeInteger(entry.contentLength) || entry.contentLength < 0 || entry.fileName.includes("\0")) throw new StorageInventoryError("Invalid or recent purge version");
    let head: B2Entry | undefined;
    let match = false;
    for await (const version of this.entries(entry.fileName, true)) {
      if (version.fileName !== entry.fileName) break;
      if (version.action !== "upload" && version.action !== "hide") throw new StorageInventoryError("Unfinished upload or unknown version action on purge target");
      head ??= version;
      if (version.fileId === entry.fileId && version.action === "upload" && version.uploadTimestamp === entry.uploadTimestamp && version.contentLength === entry.contentLength) match = true;
    }
    if (!head || head.action !== "hide" || !Number.isFinite(head.uploadTimestamp) || head.uploadTimestamp! > cutoff || !match) throw new StorageInventoryError("Target changed or no longer eligible; stopping");
    const deleted = await json<{fileName: string; fileId: string}>(this.url + "/b2api/v4/b2_delete_file_version", this.token, { fileName: entry.fileName, fileId: entry.fileId, bypassGovernance: false });
    if (deleted.fileId !== entry.fileId || deleted.fileName !== entry.fileName) throw new StorageInventoryError("Unexpected delete response; stopping");
  }
  async usage() {
    const groups: Record<string, { visibleBytes: number; hiddenBytes: number; visibleFiles: number; hiddenVersions: number; unfinished: number }> = Object.create(null);
    let lastName: string | undefined;
    for await (const entry of this.entries("", true)) {
      const group = entry.fileName.includes("/") ? entry.fileName.split("/")[0] + "/" : "(root)";
      const totals = groups[group] ??= { visibleBytes: 0, hiddenBytes: 0, visibleFiles: 0, hiddenVersions: 0, unfinished: 0 };
      if (entry.action === "start") { totals.unfinished++; continue; }
      if (entry.action !== "upload" && entry.action !== "hide") throw new StorageInventoryError("Unexpected version action");
      const latest = lastName !== entry.fileName;
      lastName = entry.fileName;
      if (entry.action === "hide") continue;
      if (latest) { totals.visibleBytes += entry.contentLength; totals.visibleFiles++; }
      else { totals.hiddenBytes += entry.contentLength; totals.hiddenVersions++; }
    }
    return { scannedAt: new Date().toISOString(), groups };
  }
}
