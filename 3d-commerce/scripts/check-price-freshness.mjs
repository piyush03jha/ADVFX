// Run from the frontend directory after npm run build. No production writes.
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { once } from "node:events";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";

const category = { id: "c", slug: "sample", name: "Sample", isActive: true, _count: { products: 1 } };
const size = (id, amountMinor) => ({
  id, name: id, isActive: true, price: { currency: "INR", amountMinor, isActive: true },
});
const product = {
  id: "p", name: "Price test", slug: "price-test", category, status: "ACTIVE",
  hasSizes: true, isBestseller: true, createdAt: "2026-01-01T00:00:00Z",
  prices: [], variants: [size("Small", 0), size("Medium", 0)],
  media: [{ type: "IMAGE", url: "/placeholder-product.webp", isPrimary: true }],
};
const api = createServer((req, res) => {
  const path = req.url.split("?")[0];
  const payload = {
    "/site-content/faq": { value: [{ id: "sample", question: "When?", answer: product.name }] },
    "/site-content/terms": { value: product.name },
    "/products/hero": [product],
    "/categories": [category], "/products": [product],
    "/products/slug/price-test": product,
    "/products/shop": { items: [product], total: 1, page: 1, pageSize: 20, totalPages: 1 },
  }[path] ?? {};
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(payload));
});
api.listen(0, "127.0.0.1");
await once(api, "listening");
const port = process.env.PRICE_TEST_PORT || "3219";
const origin = "http://127.0.0.1:" + port;
const web = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", port], {
  env: { ...process.env, BACKEND_API_URL: "http://127.0.0.1:" + api.address().port },
  stdio: "inherit",
});
try {
  for (let i = 0; i < 100; i++) {
    if (web.exitCode !== null) throw new Error("Next server failed to start");
    if (await fetch(origin + "/api/products").then(r => r.ok, () => false)) break;
    await sleep(100);
  }
  for (const amount of [0, 123400, 167800]) {
    product.variants[1].price.amountMinor = amount;
    product.name = "Updated model " + amount;
    category.name = "New category " + amount;
    for (const path of ["/api/products?view=search", "/api/products/hero", "/api/categories?includeInactive=false"]) {
      const response = await fetch(origin + path);
      assert.equal(response.status, 200, path);
      assert.match(response.headers.get("cache-control") ?? "", /no-store/, path);
      assert.equal((await response.json())[0].name, path.includes("categories") ? category.name : product.name);
    }
    for (const path of ["/terms", "/faq", "/about"]) {
      const response = await fetch(origin + path);
      const html = (await response.text()).replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
      const value = path === "/about" ? category.name : product.name;
      assert.ok(html.includes(value), path + " missing " + value);
    }
    for (const path of ["/", "/shop", "/shop/sample", "/product/price-test"]) {
      const response = await fetch(origin + path);
      assert.equal(response.status, 200, path);
      const html = (await response.text()).replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
        .replace(/<[^>]*>/g, "");
      assert.match(response.headers.get("cache-control") ?? "", /no-store/, path);
      assert.ok(html.includes(product.name), path + " missing " + product.name);
      if (path === "/shop/sample") assert.ok(html.includes(category.name), "Stale category");
      const expected = amount ? "₹" + (amount / 100).toLocaleString("en-IN") : "Ask for price";
      assert.ok(html.includes(expected), path + " missing " + expected);
      if (amount) assert.ok(!html.includes("Ask for price"), path + " still unpriced");
      console.log(path, expected);
    }
  }
} finally {
  web.kill();
  api.close();
  api.closeAllConnections();
}
