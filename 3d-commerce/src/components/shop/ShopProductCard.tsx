"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { IconBolt, IconCheck, IconShoppingBag } from "@tabler/icons-react";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Price } from "@/components/ui/Price";
import { Rating } from "@/components/ui/Rating";
import { WishlistButton } from "@/components/ui/WishlistButton";
import { useCart } from "@/context/CartContext";
import { useAuth } from "@/context/AuthContext";

import type { StorefrontProduct } from "@/lib/catalog-api";
import { cardImageUrl, resolveMediaUrl } from "@/lib/media-url";
import { prefetchProductMedia, prefetchProductPhotos } from "@/lib/image-prefetch";

interface ShopProductCardProps {
  product: StorefrontProduct;
  /** Load eagerly (first row, above the fold) instead of lazily. */
  priority?: boolean;
}

export function ShopProductCard({ product, priority = false }: ShopProductCardProps) {
  const imageCandidates = useMemo(() => {
    const candidates = [product.image, ...(product.images ?? [])]
      .map((value) => resolveMediaUrl(value))
      .filter((value): value is string => Boolean(value));
    return [...new Set(candidates.filter((value) => value !== "/placeholder-product.webp"))];
  }, [product.image, product.images]);
  const [imageIndex, setImageIndex] = useState(0);

  useEffect(() => {
    setImageIndex(0);
  }, [product.id, imageCandidates]);

  const imageSrc = imageCandidates[imageIndex] ?? "/placeholder-product.webp";
  const hasMoreImages = imageIndex < imageCandidates.length - 1;
  // API assets are delivered by the same-origin asset proxy and must bypass
  // Next Image optimization; safe local static paths can use the optimizer.
  const optimizable =
    imageSrc.startsWith("/") &&
    !imageSrc.includes("?") &&
    (imageSrc.startsWith("/storage/") ||
      imageSrc.startsWith("/categories/") ||
      imageSrc.startsWith("/catogeries/"));

  const router = useRouter();
  const { isAuthenticated, isLoading: isAuthLoading } = useAuth();
  const { addItem } = useCart();
  const [added, setAdded] = useState(false);
  const [buying, setBuying] = useState(false);
  const [cartError, setCartError] = useState(false);

  // The moment a product is chosen, start its photos and 3D file so the product page
  // finds them already downloading (or finished).
  const prefetchModel = () => prefetchProductMedia(product);

  const handleAddToCart = async () => {
    if (added || buying) return;
    setCartError(false);

    const variant = product.variants?.[0] ?? null;
    const success = await addItem(product, variant, 1);
    if (!success) {
      setCartError(true);
      return;
    }

    setAdded(true);
    window.setTimeout(() => setAdded(false), 1600);
  };

  const handleBuyNow = async () => {
    if (buying || added) return;
    setBuying(true);
    setCartError(false);

    const selectedVariant = product.variants?.find((variant) => (variant.price ?? 0) > 0)
      ?? product.variants?.[0]
      ?? null;
    const selectedPrice = selectedVariant?.price ?? product.price;
    const selectedOldPrice = selectedVariant?.oldPrice ?? product.oldPrice;
    const variantId = selectedVariant?.id ?? null;
    const selectedSize = selectedVariant?.size ?? selectedVariant?.name ?? "Standard";

    window.localStorage.setItem(
      "forma-buy-now",
      JSON.stringify({
        key: product.id + ":" + (variantId ?? "base"),
        product: {
          id: product.id,
          name: product.name,
          category: product.category,
          price: selectedPrice,
          currency: product.currency,
          image: product.image,
          oldPrice: selectedOldPrice,
          rating: product.rating,
          reviewCount: product.reviewCount,
          badge: product.badge,
          discount: product.discount,
          model: product.model,
        },
        variantId,
        variantName: selectedVariant?.name ?? null,
        variantSize: selectedVariant?.size ?? null,
        size: selectedSize,
        quantity: 1,
      }),
    );

    router.push("/checkout?mode=buy-now");
  };

  return (
    <Card interactive className="group h-full rounded-2xl">
      <div className="relative aspect-[0.75/1] overflow-hidden bg-surface-elevated">
        <Link href={`/product/${product.slug}`} onPointerDown={() => prefetchProductPhotos(product)} onClick={prefetchModel} className="relative block h-full">
          <Image
            src={cardImageUrl(imageSrc)}
            alt={product.name}
            fill
            sizes="(min-width: 1280px) 25vw, (min-width: 768px) 33vw, 50vw"
            priority={priority}
            loading={priority ? undefined : "lazy"}
            unoptimized={!optimizable}
            onError={() => {
              // A product can have a stale/broken primary media URL while another
              // uploaded image is still valid. Try each uploaded image before the
              // placeholder rather than giving up after the first failed request.
              if (hasMoreImages) setImageIndex((index) => index + 1);
            }}
            className="object-cover transition-transform duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-105"
          />
        </Link>

        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/65 via-transparent to-black/10"
        />

        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_20%,rgba(139,92,246,0.20),transparent_58%)] opacity-0 transition-opacity duration-500 group-hover:opacity-100"
        />

        {/* Reserve room for the 32px wishlist button (right-2/3 + w-8) so a long
            badge/category name truncates instead of sliding under it. */}
        {product.badge && (
          <div className="absolute left-2 top-2 max-w-[calc(100%-3.25rem)] sm:left-3 sm:top-3 sm:max-w-[calc(100%-4rem)]">
            <Badge variant="mediaPrimary" className="max-w-full">
              <span className="truncate" title={product.badge}>{product.badge}</span>
            </Badge>
          </div>
        )}

        <WishlistButton
          product={product}
          className="absolute right-2 top-2 z-10 sm:right-3 sm:top-3"
        />

        {product.discount && (
          <div className="absolute bottom-2 left-2 max-w-[calc(100%-1rem)] sm:bottom-3 sm:left-3 sm:max-w-[calc(100%-1.5rem)]">
            <Badge variant="media" className="max-w-full">
              <span className="truncate">{product.discount}</span>
            </Badge>
          </div>
        )}
      </div>

      <div className="p-2.5 sm:p-4 lg:p-5">
        <p className="truncate text-[10px] font-medium uppercase tracking-[0.14em] text-muted sm:text-[11px] sm:tracking-[0.16em]">
          {product.category}
        </p>

        <div className="mt-1.5 flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between sm:gap-2">
          <Link href={`/product/${product.slug}`} onPointerDown={() => prefetchProductPhotos(product)} onClick={prefetchModel} className="min-w-0 flex-1">
            <h2 className="line-clamp-2 text-sm font-medium leading-5 tracking-[-0.015em] text-foreground transition-colors hover:text-primary-hover">
              {product.name}
            </h2>
          </Link>

          <div className="flex shrink-0 flex-row items-baseline gap-2 sm:flex-col sm:items-end sm:gap-0">
            {product.price > 0 ? <Price value={product.price} size="sm" /> : <span className="text-[11px] font-medium text-muted">Price on request</span>}
            {product.price > 0 && product.oldPrice !== undefined && (
              <span className="text-[11px] text-muted line-through">
                ₹{product.oldPrice.toLocaleString("en-IN")}
              </span>
            )}
          </div>
        </div>

        {product.reviewCount > 0 && product.rating > 0 ? (
          <Rating
            value={product.rating}
            reviewCount={product.reviewCount}
            size={12}
            className="mt-2.5"
          />
        ) : null}

        {cartError ? (
          <p role="alert" className="mt-3 text-xs text-red-400">
            Unable to update your cart. Please try again.
          </p>
        ) : null}

        {!product.ordersEnabled ? (
          <div className="mt-3 rounded-xl border border-red-500/20 bg-red-500/5 px-3 py-2.5 text-center text-xs font-semibold text-red-300">Currently unavailable · Orders paused</div>
        ) : product.price > 0 ? (
          <div className="mt-3 grid grid-cols-2 gap-1.5 sm:mt-4 sm:gap-2">
            <Button
              type="button"
              variant="primary"
              size="lg"
              onClick={handleAddToCart}
              ariaLabel={added ? "Added to cart" : `Add ${product.name} to cart`}
              className="min-h-10 w-full gap-1.5 px-2 text-xs font-semibold sm:min-h-11 sm:px-3 sm:text-sm"
            >
              {added ? <IconCheck size={16} stroke={2} aria-hidden="true" /> : <IconShoppingBag size={16} stroke={1.8} aria-hidden="true" />}<span>{added ? "Added" : "Add"}</span>
            </Button>

            <Button
              type="button"
              variant="outline"
              size="lg"
              onClick={handleBuyNow}
              disabled={buying}
              ariaLabel={`Buy ${product.name} now`}
              className="min-h-10 w-full gap-1.5 px-2 text-xs font-semibold sm:min-h-11 sm:px-3 sm:text-sm"
            >
              <IconBolt size={16} stroke={1.8} aria-hidden="true" />
              <span>Buy</span>
            </Button>
          </div>
        ) : (
          // No price yet: one compact one-line action instead of two disabled
          // buttons whose long label wrapped into a tall block on phones.
          <Link
            href="/contact"
            aria-label={`Ask for the price of ${product.name}`}
            className="mt-3 inline-flex min-h-9 w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-primary/45 px-3 text-xs font-semibold text-primary transition-colors hover:bg-primary/[0.07] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary sm:mt-4 sm:min-h-10"
          >
            Ask for price
          </Link>
        )}
      </div>
    </Card>
  );
}
