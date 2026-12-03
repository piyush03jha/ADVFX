import { B2Inventory, isBackblazeEndpoint } from "./b2-inventory";

describe("B2Inventory", () => {
  const keys = ["STORAGE_ENDPOINT", "STORAGE_ACCESS_KEY_ID", "STORAGE_SECRET_ACCESS_KEY", "STORAGE_BUCKET"] as const;
  const saved = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  beforeEach(() => {
    Object.assign(process.env, { STORAGE_ENDPOINT: "https://s3.us-east-005.backblazeb2.com", STORAGE_ACCESS_KEY_ID: "id", STORAGE_SECRET_ACCESS_KEY: "key", STORAGE_BUCKET: "bucket" });
  });
  afterEach(() => {
    jest.restoreAllMocks();
    for (const key of keys) { if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key]; }
  });
  const auth = () => new Response(JSON.stringify({ accountId: "account", authorizationToken: "token", apiInfo: { storageApi: { apiUrl: "https://api005.backblazeb2.com", allowed: { buckets: [{ id: "bucket-id", name: "bucket" }], capabilities: ["listFiles"], namePrefix: null } } } }), { status: 200 });
  it("detects only the native Backblaze endpoint", () => {
    expect(isBackblazeEndpoint()).toBe(true);
    expect(isBackblazeEndpoint("https://s3.example.com")).toBe(false);
  });
  it("counts hidden and current versions across pages", async () => {
    jest.spyOn(globalThis, "fetch").mockResolvedValueOnce(auth())
      .mockResolvedValueOnce(new Response(JSON.stringify({ files: [{ fileName: "conversions/a", action: "hide", contentLength: 0 }], nextFileName: "conversions/a", nextFileId: "old" })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ files: [{ fileName: "conversions/a", action: "upload", contentLength: 100 }, { fileName: "products/b", action: "upload", contentLength: 20 }], nextFileName: null })));
    const usage = await (await B2Inventory.connect()).usage();
    expect(usage.groups["conversions/"].hiddenBytes).toBe(100);
    expect(usage.groups["products/"].visibleBytes).toBe(20);
  });
  it("propagates forbidden listing instead of returning missing keys", async () => {
    jest.spyOn(globalThis, "fetch").mockResolvedValueOnce(auth()).mockResolvedValueOnce(new Response(JSON.stringify({ code: "transaction_cap_exceeded" }), { status: 403 }));
    await expect((await B2Inventory.connect()).sizes(["products/a"])).rejects.toThrow("403");
  });
  const old = { fileName: "conversions/job/source/model.3mf", action: "upload", fileId: "version-1", uploadTimestamp: 100, contentLength: 200 };
  const hide = { fileName: old.fileName, action: "hide", uploadTimestamp: 200, contentLength: 0 };
  const page = (files: unknown[]) => new Response(JSON.stringify({ files, nextFileName: null }));
  it("deletes only the exact verified old hidden version, not its hide marker", async () => {
    const fetch = jest.spyOn(globalThis, "fetch").mockResolvedValueOnce(auth())
      .mockResolvedValueOnce(page([hide, old]))
      .mockResolvedValueOnce(new Response(JSON.stringify({ fileName: old.fileName, fileId: old.fileId })));
    await (await B2Inventory.connect()).purgeHiddenConversionVersion(old, 300);
    expect(fetch).toHaveBeenCalledTimes(3);
    const [url, init] = fetch.mock.calls[2];
    expect(url).toBe("https://api005.backblazeb2.com/b2api/v4/b2_delete_file_version");
    expect(JSON.parse(String(init?.body))).toEqual({ fileName: old.fileName, fileId: old.fileId, bypassGovernance: false });
  });
  it.each([
    [old, hide], [{ ...hide, uploadTimestamp: 301 }, old], [hide, { ...old, contentLength: 201 }],
    [hide, old, { ...hide, action: "start" }], [hide, old, { ...hide, action: "unknown" }],
  ])("refuses a changed or unsafe version listing %#", async (...files) => {
    const fetch = jest.spyOn(globalThis, "fetch").mockResolvedValueOnce(auth()).mockResolvedValueOnce(page(files));
    await expect((await B2Inventory.connect()).purgeHiddenConversionVersion(old, 300)).rejects.toThrow();
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it("rejects a newer version before listing or deletion", async () => {
    const fetch = jest.spyOn(globalThis, "fetch").mockResolvedValueOnce(auth());
    await expect((await B2Inventory.connect()).purgeHiddenConversionVersion({ ...old, uploadTimestamp: 301 }, 300)).rejects.toThrow();
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
