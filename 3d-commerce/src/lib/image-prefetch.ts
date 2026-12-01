import { resolveMediaUrl } from "@/lib/media-url";
import { loadModelBuffer } from "@/lib/model-loader";

const requested = new Set<string>();

// Only URLs the pages render as-is (API/proxy/absolute). Local static files go through
// Next's image optimizer with different URLs, so warming them here would not help.
const isDirect = (url: string) =>
  url.startsWith("http://") || url.startsWith("https://") || url.startsWith("/api/assets/");

/** Ask the browser to download images now so they are in its cache when the page shows them. */
export function prefetchImages(urls: ReadonlyArray<string | null | undefined>) {
  if (typeof window === "undefined") return;
  for (const url of urls) {
    if (!url || requested.has(url) || !isDirect(url)) continue;
    requested.add(url);
    const image = new Image();
    image.decoding = "async";
    image.src = url;
  }
}

type ProductMedia = { image?: string | null; images?: string[] | null; model?: string | null };

/**
 * Warm a product's photos. Cheap, so it is fine on pointer down (including the start of
 * a swipe on a phone).
 */
export function prefetchProductPhotos(product: ProductMedia) {
  if (typeof window === "undefined") return;
  prefetchImages([product.image, ...(product.images ?? [])].map((value) => resolveMediaUrl(value)));
}

/** Warm photos and the model after an intentional product selection. */
export function prefetchProductMedia(product: ProductMedia) {
  if (typeof window === "undefined") return;
  prefetchProductPhotos(product);
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  const model = resolveMediaUrl(product.model);
  if (!connection?.saveData && model) void loadModelBuffer(model).catch(() => undefined);
}
