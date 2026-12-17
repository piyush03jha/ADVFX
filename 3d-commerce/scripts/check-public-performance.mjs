// HTTP timing only: does not measure browser paint or WebGL rendering.
// Usage: npm run perf:check -- https://voxel3d.org / /shop /custom /blog
import { performance } from "node:perf_hooks";
const [origin = "https://voxel3d.org", ...paths] = process.argv.slice(2);
const routes = paths.length ? paths : ["/", "/shop", "/custom", "/blog", "/3d-printing-services"];
const results = [];
let failed = false;
const failures = [];
const pause = () => new Promise(resolve => setTimeout(resolve, 1000));
for (const path of routes) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    if (results.length) await pause();
    const start = performance.now();
    try {
      const res = await fetch(new URL(path, origin), { signal: AbortSignal.timeout(15000), redirect: "follow" });
      const headersMs = performance.now() - start;
      const reader = res.body?.getReader();
      if (!reader) throw new Error("missing body");
      const first = await reader.read();
      const firstByteMs = performance.now() - start;
      let bytes = first.value?.byteLength ?? 0;
      const errorBody = !res.ok ? new TextDecoder().decode(first.value ?? new Uint8Array()).slice(0, 350) : "";
      while (true) {
        const next = await reader.read();
        if (next.done) break;
        bytes += next.value.byteLength;
      }
      results.push({ path, attempt, status: res.status, headersMs: Math.round(headersMs), firstByteMs: Math.round(firstByteMs), htmlCompleteMs: Math.round(performance.now() - start), decodedKiB: Math.round(bytes / 1024), cache: res.headers.get("cf-cache-status") ?? res.headers.get("x-nextjs-cache") ?? "unknown", firstByteTarget: !res.ok ? "HTTP ERROR" : firstByteMs <= 400 ? "PASS" : "MISS" });
      if (!res.ok) {
        failed = true;
        failures.push({ path, attempt, status: res.status, ray: res.headers.get("cf-ray"), server: res.headers.get("server"), retryAfter: res.headers.get("retry-after"), body: errorBody.replace(/\s+/g, " ") });
      }
    } catch (err) {
      results.push({ path, attempt, error: String(err) });
      failed = true;
    }
  }
}
console.table(results);
if (failures.length) console.log("HTTP failure diagnostics:", JSON.stringify(failures, null, 2));
console.log("400 ms is a first-byte target only. Use browser Performance/Lighthouse for FCP, LCP, CLS, INP and 3D readiness. Repeated requests are not guaranteed to represent cold cache.");
if (failed) process.exitCode = 1;
