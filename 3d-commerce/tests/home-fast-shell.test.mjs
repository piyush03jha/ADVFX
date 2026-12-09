import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
const read = p => readFileSync(new URL(p, import.meta.url), "utf8");
test("homepage does not wait for the catalog before rendering hero and navigation", () => {
  const home = read("../src/app/page.tsx");
  assert.match(home, /export default function Home\(\)/);
  assert.match(home, /<Hero \/>[\s\S]*?<Suspense[\s\S]*?<HomeCatalog \/>/);
  assert.match(home, /async function HomeCatalog\(\)[\s\S]*?Promise\.all/);
});
test("first-load hero offers shop and custom navigation before hero API completes", () => {
  const hero = read("../src/components/home/Hero.tsx");
  const loading = hero.slice(hero.indexOf("if (isLoading)"), hero.indexOf("if (hasError"));
  assert.match(loading, /href="\/shop"/);
  assert.match(loading, /href="\/custom"/);
});
