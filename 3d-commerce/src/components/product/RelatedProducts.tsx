"use client";

import Link from "next/link";
import Image from "next/image";
import { cardImageUrl, resolveMediaUrl } from "@/lib/media-url";
import { prefetchProductMedia, prefetchProductPhotos } from "@/lib/image-prefetch";

import { IconArrowUpRight } from "@tabler/icons-react";

import { Badge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { Price } from "@/components/ui/Price";
import { Rating } from "@/components/ui/Rating";

import type { StorefrontProduct } from "@/lib/catalog-api";

interface RelatedProductsProps {
  products: StorefrontProduct[];
}

export function RelatedProducts({
  products,
}: RelatedProductsProps) {
  if (!products.length) {
    return null;
  }

  const handleProductClick = (product: StorefrontProduct) => {
    // Chosen: start its photos and 3D file now (see prefetchProductMedia).
    prefetchProductMedia(product);
    /*
     * Make sure the next product page starts
     * at the top instead of preserving the
     * current Related Products scroll position.
     */
    window.scrollTo({
      top: 0,
      left: 0,
      behavior: "instant",
    });
  };

  return (
    <section
      className="
        border-t
        border-border
        pt-10
        sm:pt-12
      "
    >
      {/* ==================================================
          HEADER
      ================================================== */}

      <div
        className="
          mb-7
          flex
          items-end
          justify-between
          gap-4
        "
      >
        <div>
          <p
            className="
              text-[10px]
              font-medium
              uppercase
              tracking-[0.22em]
              text-primary
            "
          >
            Continue exploring
          </p>

          <h2
            className="
              mt-3
              text-2xl
              font-semibold
              tracking-[-0.035em]
              text-foreground
              sm:text-3xl
            "
          >
            You May Also Like
          </h2>
        </div>

        <Link
          href="/shop"
          className="
            hidden
            items-center
            gap-1
            text-xs
            text-muted
            transition-colors
            hover:text-primary
            sm:flex
          "
        >
          View all
          <IconArrowUpRight size={14} />
        </Link>
      </div>

      {/* ==================================================
          PRODUCTS
      ================================================== */}

      <div
        className="
          -mx-1
          flex
          snap-x
          snap-mandatory
          gap-3
          overflow-x-auto
          px-1
          pb-2
          [scrollbar-width:none]
          [&::-webkit-scrollbar]:hidden
          sm:mx-0
          sm:px-0
          desk:grid
          desk:grid-cols-4
          desk:overflow-visible
          desk:pb-0
        "
      >
        {products.map((product) => (
          <Link
            key={product.id}
            href={`/product/${product.slug}`}
            scroll={true}
            onPointerDown={() => prefetchProductPhotos(product)}
            onClick={() => handleProductClick(product)}
            className="group w-[190px] shrink-0 snap-start sm:w-[240px] desk:w-auto"
          >
            <Card
              interactive
              className="
                overflow-hidden
                rounded-2xl
              "
            >
              <div
                className="
                  relative
                  aspect-[0.85/1]
                  overflow-hidden
                  bg-[linear-gradient(145deg,rgb(from var(--foreground) r g b / 0.055),rgb(from var(--background) r g b / 0.018)_58%,rgb(from var(--primary) r g b / 0.065))]
                "
              >
                <Image
                  src={cardImageUrl(resolveMediaUrl(product.image) ?? "/placeholder-product.webp")}
                  alt={product.name}
                  fill
                  sizes="(max-width: 640px) 190px, (max-width: 1024px) 240px, 25vw"
                  loading="lazy"
                  unoptimized={product.image.startsWith("/api/assets/") || !product.image.startsWith("/")}
                  className="object-cover transition-transform duration-700 group-hover:scale-105"
                />

                <div
                  className="
                    pointer-events-none
                    absolute
                    inset-0
                    bg-gradient-to-t
                    from-black/60
                    via-transparent
                    to-transparent
                  "
                />

                {product.badge && (
                  <div
                    className="
                      absolute
                      left-2.5
                      top-2.5
                    "
                  >
                    <Badge variant="primary">
                      {product.badge}
                    </Badge>
                  </div>
                )}
              </div>

              <div className="p-3">
                <p
                  className="
                    text-[8px]
                    uppercase
                    tracking-[0.15em]
                    text-muted
                  "
                >
                  {product.category}
                </p>

                <h3
                  className="
                    mt-1.5
                    truncate
                    text-sm
                    font-medium
                    text-foreground
                  "
                >
                  {product.name}
                </h3>

                <Rating
                  value={product.rating}
                  reviewCount={
                    product.reviewCount
                  }
                  size={10}
                  className="mt-2"
                />

                <Price
                  value={product.price}
                  size="sm"
                  className="mt-2"
                />
              </div>
            </Card>
          </Link>
        ))}
      </div>
    </section>
  );
}