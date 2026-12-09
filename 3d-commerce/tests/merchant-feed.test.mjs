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
