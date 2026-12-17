import test from "node:test";
import assert from "node:assert/strict";
import { uploadConversionDirect } from "../src/lib/conversion-upload.ts";

function simulate(t, complete, partStatus = 200) {
  const calls = { starts: 0, puts: 0, aborts: 0, bodies: [], elapsed: 0 };
  globalThis.window = {
    setTimeout(fn, ms) {
      if (ms < 180000) { calls.elapsed += ms; queueMicrotask(fn); }
    },
    clearTimeout() {},
  };
  t.after(() => { delete globalThis.window; });
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (url.endsWith("/upload")) {
      calls.starts++;
      return Response.json({ jobId: "j", key: "key", uploadId: "u", partSize: 4,
        parts: [{ partNumber: 1, url: "part1" }, { partNumber: 2, url: "part2" }] });
    }
    if (init.method === "PUT") {
      calls.puts++;
      return new Response(null, { status: partStatus, headers: { ETag: url } });
    }
    if (url.endsWith("/abort")) {
      calls.aborts++;
      return Response.json({});
    }
    calls.bodies.push(init.body);
    return complete(calls);
  });
  const run = () => uploadConversionDirect(new File(["123456"], "test.glb"), () => {});
  return { calls, run };
}

test("a lost completion response and busy lease reuse the same upload past 30s", async t => {
  const { calls, run } = simulate(t, state => {
    if (state.bodies.length === 1) throw new TypeError("connection dropped");
    if (state.elapsed < 30000) return Response.json({}, { status: 409 });
    return Response.json({ id: "j", stage: "QUEUED" });
  });
  assert.equal((await run()).stage, "QUEUED");
  assert.equal(calls.starts, 1);
  assert.equal(calls.puts, 2);
  assert.equal(new Set(calls.bodies).size, 1);
  assert.equal(calls.aborts, 0);
});

test("temporary server errors retry only completion", async t => {
  const { calls, run } = simulate(t, state => Response.json({ id: "j" },
    { status: [503, 500, 200][state.bodies.length - 1] }));
  assert.equal((await run()).id, "j");
  assert.equal(calls.puts, 2);
  assert.equal(calls.bodies.length, 3);
});

test("invalid completion is reported immediately", async t => {
  const { calls, run } = simulate(t, () => Response.json({ message: "Size mismatch" }, { status: 400 }));
  await assert.rejects(run(), /Size mismatch/);
  assert.equal(calls.bodies.length, 1);
});

test("storage permission failures abort the session without finalizing", async t => {
  const { calls, run } = simulate(t, () => assert.fail(), 403);
  await assert.rejects(run(), /Storage returned 403/);
  assert.equal(calls.aborts, 1);
  assert.equal(calls.bodies.length, 0);
});
