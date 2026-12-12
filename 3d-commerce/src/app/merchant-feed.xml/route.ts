import type { CatalogProduct } from "@/lib/catalog-api";
import { getBackendApiUrl } from "@/lib/backend-api";
import { productImageUrls } from "@/lib/seo-product";
import { getStorefrontOffer } from "@/lib/merchant-offer";
import { merchantTag, xmlText } from "@/lib/merchant-xml";
import { absoluteUrl, SITE_NAME, SITE_URL } from "@/lib/site";

export const dynamic = "force-dynamic";
const unavailable = () => new Response("Catalog temporarily unavailable", { status: 503, headers: { "Cache-Control": "no-store", "Retry-After": "300" } });

function text(value: string) {
  return value.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

export async function GET() {
  // Keep third-party catalog image discovery off while B2 bandwidth is limited.
  // This does not change storefront metadata, prices or customer asset delivery.
  if (process.env.MERCHANT_FEED_ENABLED !== "true") {
    return new Response("Merchant feed disabled", { status: 404, headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });
  }
  try {
    const response = await fetch(getBackendApiUrl("products"), { next: { revalidate: 300, tags: ["catalog-products"] }, headers: { Accept: "application/json" } });
    if (!response.ok) return unavailable();
    const payload: unknown = await response.json();
    if (!Array.isArray(payload)) return unavailable();
    const items: string[] = [];
    const seen = new Set<string>();
    for (const product of payload as CatalogProduct[]) {
      if (product.status !== "ACTIVE" || !product.slug || !product.id || seen.has(product.id)) continue;
      const title = text(product.name ?? "").slice(0, 150);
      const description = text(product.description ?? "").slice(0, 5000);
      if (!title || !description) continue;
      const images = productImageUrls(product).filter(url => url.startsWith("https://") && !/placeholder/i.test(url));
      if (!images.length) continue;
      const offer = getStorefrontOffer(product);
      if (!offer || !offer.available || !Number.isFinite(offer.price) || offer.price <= 0) continue;
      const link = absoluteUrl(`/product/${encodeURIComponent(product.slug)}`);
      // A feed item must lead to its actual, indexable storefront product.
      if (product.canonicalUrl && absoluteUrl(product.canonicalUrl) !== link) continue;
      seen.add(product.id);
      items.push("<item>" + [
        merchantTag("id", product.id),
        merchantTag("title", title),
        merchantTag("description", description),
        merchantTag("link", link),
        merchantTag("image_link", images[0]),
        ...images.slice(1, 11).map(image => merchantTag("additional_image_link", image)),
        merchantTag("price", `${offer.price.toFixed(2)} INR`),
        merchantTag("availability", "in_stock"),
        merchantTag("condition", "new"),
        ...(product.category?.name ? [merchantTag("product_type", product.category.name)] : []),
        ...(offer.variant?.size ? [merchantTag("size", offer.variant.size)] : []),
      ].join("") + "</item>");
    }
    // Do not replace a healthy Merchant Center catalog with an empty feed.
    if (!items.length) return unavailable();
    const xml = '<?xml version="1.0" encoding="UTF-8"?>' +
      '<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0"><channel>' +
      `<title>${xmlText(SITE_NAME)}</title><link>${xmlText(SITE_URL)}</link><description>Physical 3D printed models and collectibles in India</description>` +
      items.join("") + "</channel></rss>";
    return new Response(xml, { headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=300", "X-Robots-Tag": "noindex" } });
  } catch {
    return unavailable();
  }
}
