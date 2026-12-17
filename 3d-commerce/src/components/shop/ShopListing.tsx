import { ShopProductGrid } from "@/components/shop/ShopProductGrid";
import { fetchShopCategories, type ShopCategory } from "@/lib/category-api";
import { getVisibleShopCategories } from "@/lib/category-hierarchy.mjs";
import { fetchShopPage } from "@/lib/shop-api";
import { parseShopSearchParams } from "@/lib/shop-query";

interface ShopListingProps {
  searchParams: Record<string, string | string[] | undefined>;
  lockedCategory?: string;
  basePath: string;
  categories?: ShopCategory[];
}

export async function ShopListing({
  searchParams,
  lockedCategory,
  basePath,
  categories: supplied,
}: ShopListingProps) {
  const state = parseShopSearchParams(searchParams);
  const visible = (supplied ? Promise.resolve(supplied) : fetchShopCategories())
    .then(categories => getVisibleShopCategories(categories));
  const [categories, result] = await Promise.all([
    visible,
    fetchShopPage(state, lockedCategory, visible),
  ]);

  return (
    <ShopProductGrid
      key={basePath + "|" + JSON.stringify(searchParams)}
      result={result}
      state={state}
      lockedCategory={lockedCategory}
      basePath={basePath}
      categories={categories}
    />
  );
}
