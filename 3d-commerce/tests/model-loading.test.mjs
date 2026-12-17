import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("Draco decoder is served from our own origin, not the gstatic CDN", () => {
  assert.match(read("../src/lib/gltf-decoders.ts"), /setDecoderPath\("\/draco\/gltf\/"\)/);
  for (const file of ["draco_decoder.js", "draco_decoder.wasm", "draco_wasm_wrapper.js"]) {
    assert.ok(existsSync(new URL(`../public/draco/gltf/${file}`, import.meta.url)), `${file} is bundled`);
  }
  assert.match(read("../public/_headers"), /\/draco\/\*\s+Cache-Control: public,max-age=31536000,immutable/);
});

test("every viewer that loads GLBs configures the local decoder", () => {
  for (const file of ["product/Product3DStage.tsx", "3d/ProductViewer.tsx"]) {
    assert.match(read(`../src/components/${file}`), /import "@\/lib\/gltf-decoders";/, file);
  }
});

test("choosing a product starts its photos and 3D file immediately", () => {
  const helper = read("../src/lib/image-prefetch.ts");
  assert.match(helper, /export function prefetchProductMedia/);
  assert.match(helper, /loadModelBuffer\(model\)/);
  assert.match(helper, /if .manualMediaOnly/, "skipped on data-saver connections");

  for (const file of ["shop/ShopProductCard", "home/ProductCard", "product/RelatedProducts"]) {
    const source = read(`../src/components/${file}.tsx`);
    assert.match(source, /prefetchProductMedia/, `${file} starts the model on click`);
    // Pointer down also fires when a phone user starts swiping past a card, so it may
    // only warm the (small) photos, never the 3D file.
    assert.match(source, /onPointerDown=\{\(\) => prefetchProductPhotos\(product\)\}/, file);
    assert.doesNotMatch(source, /onPointerDown=\{[^}]*prefetchProductMedia/, `${file} must not start the model on pointer down`);
  }

  const gallery = read("../src/components/product/ProductGallery.tsx");
  assert.match(gallery, /setTimeout\(\(\) => prefetchProductPhotos\(product\), 1500\)/, "gallery warms secondary photos after first paint");
  assert.doesNotMatch(gallery, /prefetchProductMedia\(product\)/, "direct product visits do not start GLB on mount");
});

test("below-fold homepage and shop images load lazily", () => {
  for (const file of ["home/ProductCard", "home/shop-catogery"]) assert.match(read(`../src/components/${file}.tsx`), /loading="lazy"/);
  assert.match(read("../src/components/shop/ShopProductCard.tsx"), /loading=\{priority \? undefined : "lazy"\}/);
});

test("hero loads the visible model and rotation fetches the next candidate on demand", () => {
  const hero = read("../src/components/home/Hero.tsx");
  assert.match(hero, /preloadModel\(currentIndex\)/);
  assert.match(hero, /await preloadModel\(candidateIndex\)/);
  assert.doesNotMatch(hero, /heroProducts\.forEach\(\(_, index\)/);
});

test("admin product photos retry instead of staying broken after an upload", () => {
  const card = read("../src/components/admin/AdminProductCard.tsx");
  assert.match(card, /function AdminThumb/);
  assert.match(card, /<AdminThumb src=\{resolveMediaUrl\(m\.url\)/);
  assert.match(card, /"retry=" \+ attempt/);
});

test("slow 4G, phones and data saver require explicit 3D selection", async () => {
  const { deferMedia } = await import("../src/lib/media-budget.ts");
  for (const hints of [{ downlink: 1.6, effectiveType: "4g" }, { rtt: 350 }, { saveData: true }, { effectiveType: "3g" }]) {
    assert.equal(deferMedia(hints), true);
  }
  assert.equal(deferMedia(undefined, true), true);
  assert.equal(deferMedia({ effectiveType: "4g", downlink: 10, rtt: 70 }), false);
});

test("only published content-addressed API WebPs use card variants", async () => {
  const { cardImageUrl } = await import("../src/lib/media-url.ts");
  const url = "https://api.voxel3d.org/products/dragon/" + "a".repeat(64) + ".webp";
  assert.equal(cardImageUrl(url), url + "?size=card");
  for (const other of [url + "?signature=x", url.replace("webp", "glb"), url.replace("api.", "cdn."), "/placeholder-product.webp"]) {
    assert.equal(cardImageUrl(other), other);
  }
});
