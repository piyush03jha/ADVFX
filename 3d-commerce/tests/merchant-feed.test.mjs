import assert from "node:assert/strict";
import test from "node:test";
import { priceIncludingGst } from "../src/lib/merchant-price.ts";
import { xmlText, merchantTag } from "../src/lib/merchant-xml.ts";
import { readFile } from "node:fs/promises";

test("GST matches checkout for one item including rounding and zero rate", () => {
  assert.equal(priceIncludingGst(1000), 1180);
  assert.equal(priceIncludingGst(99.99, 1800), 117.99);
  assert.equal(priceIncludingGst(100, 0), 100);
  assert.equal(priceIncludingGst(100, 500), 105);
});
test("XML escapes user-supplied catalog text", () => {
  assert.equal(xmlText('A & B < C "D"'), "A &amp; B &lt; C &quot;D&quot;");
  assert.equal(merchantTag("price", "1180.00 INR"), "<g:price>1180.00 INR</g:price>");
});
test("feed and schema share the same offer helper", async () => {
  const feed = await readFile(new URL("../src/app/merchant-feed.xml/route.ts", import.meta.url), "utf8");
  const schema = await readFile(new URL("../src/lib/seo-product.ts", import.meta.url), "utf8");
  assert.match(feed, /getStorefrontOffer\(product\)/);
  assert.match(schema, /getStorefrontOffer\(product\)/);
  assert.match(feed, /status !== "ACTIVE"/);
  assert.match(feed, /if \(!items.length\) return unavailable\(\)/);
});

test("merchant feed is opt-in and disabled before any catalog request", async () => {
  const feed = await readFile(new URL("../src/app/merchant-feed.xml/route.ts", import.meta.url), "utf8");
  const gate = feed.indexOf('process.env.MERCHANT_FEED_ENABLED !== "true"');
  assert.ok(gate >= 0 && gate < feed.indexOf("await fetch("));
  assert.match(feed, /Merchant feed disabled.*status: 404.*no-store/);
});
test("storefront pages remain crawlable while API asset crawling is discouraged", async () => {
  const robots = await readFile(new URL("../src/app/robots.ts", import.meta.url), "utf8");
  const api = await readFile(new URL("../../3d-commerce-api/src/app.controller.ts", import.meta.url), "utf8");
  assert.ok(robots.includes('allow: ["/"]'));
  assert.ok(robots.includes('"/api"'));
  assert.ok(!robots.includes('"/api/assets/"'));
  assert.ok(api.includes("@Get('robots.txt')"));
  assert.ok(api.includes("User-agent: *\\nDisallow: /\\n"));
});
