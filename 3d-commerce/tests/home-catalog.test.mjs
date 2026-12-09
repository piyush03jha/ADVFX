import test from "node:test";
import assert from "node:assert/strict";
import { selectHomeCatalog } from "../src/lib/home-catalog.ts";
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
