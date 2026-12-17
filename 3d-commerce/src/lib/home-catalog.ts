import type { CatalogProduct } from "./catalog-api";

export type CategoryImageProduct = Pick<CatalogProduct, "status" | "category" | "imageUrl" | "image"> & {
  media?: Pick<CatalogProduct["media"][number], "type" | "url" | "isPrimary">[];
};

/** Strip unneeded catalog rows before crossing the server/client boundary.
 * Category cards need at most one image per category, including parent categories.
 * Product cards retain their selected product's complete pricing/variant data.
 */
export function selectHomeCatalog(products: CatalogProduct[]) {
  const active = products.filter(p => p.status === "ACTIVE");
  const bestSellers = active.filter(p => p.isBestseller).slice(0, 4);
  const newArrivals = [...active].sort((a, b) =>
    (Date.parse(b.createdAt ?? "") || 0) - (Date.parse(a.createdAt ?? "") || 0)).slice(0, 4);
  const seen = new Set<string>();
  const categoryImages: CategoryImageProduct[] = [];
  for (const p of active) {
    const category = p.category;
    if (!category) continue;
    const media = (p.media ?? []).filter(m => m.type === "IMAGE" && m.url);
    const url = media.find(m => m.isPrimary)?.url ?? media[0]?.url ?? p.imageUrl ?? p.image;
    if (!url) continue;
    const keys = [category.id, category.parentId].filter((id): id is string => Boolean(id));
    if (keys.every(id => seen.has(id))) continue;
    keys.forEach(id => seen.add(id));
    categoryImages.push({ status: "ACTIVE", category: { id: category.id, name: category.name, slug: category.slug, parentId: category.parentId }, media: [{ type: "IMAGE", url, isPrimary: true }] });
  }
  return { bestSellers, newArrivals, categoryImages };
}

// Share only the pending browser request. Never reuse a completed catalog.
let pendingHome: Promise<CatalogProduct[]> | undefined;

export function fetchHomeFallback(): Promise<CatalogProduct[]> {
  pendingHome ??= fetch("/api/products?view=home", { cache: "no-store" })
    .then(async response => {
      if (!response.ok) throw new Error("Catalog unavailable");
      const rows = await response.json();
      if (!Array.isArray(rows)) throw new Error("Invalid catalog");
      return rows;
    })
    .finally(() => { pendingHome = undefined; });
  return pendingHome;
}
