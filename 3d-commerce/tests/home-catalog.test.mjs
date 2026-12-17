import test from "node:test";
import assert from "node:assert/strict";
import { selectHomeCatalog, fetchHomeFallback } from "../src/lib/home-catalog.ts";
const products = Array.from({ length: 30 }, (_, i) => ({
  id: String(i), status: "ACTIVE", isBestseller: i < 10,
  createdAt: new Date(Date.UTC(2026, 0, i + 1)).toISOString(),
  category: { id: "c" + i % 3, name: "Category", slug: "category-" + i % 3, parentId: "parent" },
  media: [{ type: "IMAGE", url: "/image-" + i, isPrimary: true }, { type: "MODEL_PREVIEW", url: "/model-" + i }],
  description: "not needed for category image"
}));
test("homepage passes only four products per rail and compact category image records", () => {
  const data = selectHomeCatalog(products);
  assert.equal(data.bestSellers.length, 4);
  assert.deepEqual(data.newArrivals.map(p => p.id), ["29", "28", "27", "26"]);
  assert.equal(data.categoryImages.length, 3);
  assert.ok(data.categoryImages.every(p => p.media.length === 1 && p.media[0].type === "IMAGE" && !("description" in p)));
});

test("homepage sections share one compact request and discard completed or failed results", async t => {
  let requests = 0;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "/api/products?view=home");
    assert.equal(options.cache, "no-store");
    requests++;
    if (requests === 2) return new Response(null, { status: 503 });
    return Response.json([{ price: requests * 100 }]);
  });
  const [best, recent] = await Promise.all([fetchHomeFallback(), fetchHomeFallback()]);
  assert.equal(requests, 1);
  assert.deepEqual(best, recent);
  assert.equal(best[0].price, 100);
  await assert.rejects(fetchHomeFallback(), /unavailable/);
  assert.equal((await fetchHomeFallback())[0].price, 300);
});
