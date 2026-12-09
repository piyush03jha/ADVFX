"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useMotionValueEvent, useScroll } from "motion/react";
import { usePathname, useRouter } from "next/navigation";
import {
  IconBell,
  IconHeart,
  IconSearch,
  IconShoppingCart,
  IconUserCircle,
} from "@tabler/icons-react";

import {
  Navbar as NavbarRoot,
  NavBody,
  NavItems,
  scrollToTopIfAlreadyHome,
  MobileNav,
  NavbarLogo,
  MobileNavHeader,
  MobileNavToggle,
  MobileNavMenu,
} from "@/components/ui/resizable-navbar";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { useCart } from "@/context/CartContext";
import { useWishlist } from "@/context/WishlistContext";
import type { HeroProduct } from "@/config/hero-products";
import { useAuth } from "@/context/AuthContext";

const navItems = [
  { name: "Home", link: "/" },
  { name: "Shop", link: "/shop" },
  { name: "Custom", link: "/custom" },
  { name: "About", link: "/about" },
  { name: "Category", link: "/#categories" },
  { name: "Contact Us", link: "/contact" },
];

export function Navbar() {
  const pathname = usePathname();
  const visibleNavItems = useMemo(
    () =>
      navItems.map((item) =>
        item.name === "Category"
          ? { ...item, link: pathname === "/" ? "#categories" : "/#categories" }
          : item,
      ),
    [pathname],
  );
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [isDesktopSearchOpen, setIsDesktopSearchOpen] = useState(false);
  const [isNavbarCompact, setIsNavbarCompact] = useState(false);
  const { scrollY } = useScroll();

  useMotionValueEvent(scrollY, "change", (latest) => {
    setIsNavbarCompact(latest > 100);
  });

  const { itemCount, isLoaded } = useCart();
  const { itemCount: wishlistCount, isLoaded: isWishlistLoaded } = useWishlist();
  const { user, isLoading, logout } = useAuth();
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const router = useRouter();

  useEffect(() => {
    if (!user) {
      setUnreadNotifications(0);
      return;
    }

    let cancelled = false;
    const loadUnreadNotifications = async () => {
      try {
        const response = await fetch("/api/notifications?unread=true", { cache: "no-store" });
        if (!response.ok) return;
        const data: unknown = await response.json();
        if (!cancelled) setUnreadNotifications(Array.isArray(data) ? data.length : 0);
      } catch {
        // Keep the last known count when the notification service is temporarily unavailable.
      }
    };

    void loadUnreadNotifications();
    const interval = window.setInterval(() => void loadUnreadNotifications(), 20000);
    const onFocus = () => void loadUnreadNotifications();
    window.addEventListener("focus", onFocus);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
      window.removeEventListener("focus", onFocus);
    };
  }, [user]);

  const accountHref = user ? "/account" : "/login";
  const accountLabel = user ? "My account" : "Sign in";

  const [searchProducts, setSearchProducts] = useState<HeroProduct[]>([]);

  useEffect(() => {
    if (!isMobileMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (!target?.closest?.("[data-mobile-nav]")) setIsMobileMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setIsMobileMenuOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [isMobileMenuOpen]);

  useEffect(() => {
    if (searchQuery.trim().length < 3) {
      setSearchProducts([]);
      return;
    }

    let cancelled = false;

    const loadSearchProducts = async () => {
      try {
        const response = await fetch(
          "/api/products",
          { cache: "no-store" },
        );

        if (!response.ok) return;

        const products = (await response.json()) as Array<{
          id: string;
          slug: string;
          name: string;
          description?: string | null;
          category?: { name?: string | null } | null;
          prices?: Array<{ amountMinor: number; currency: string }>;
          media?: Array<{ type: string; url: string }>;
        }>;

        if (cancelled) return;

        setSearchProducts(
          products.slice(0, 20).map((product) => ({
            id: product.id,
            slug: product.slug,
            name: product.name,
            description: product.description ?? "",
            price:
              (product.prices?.find((price) => price.currency === "INR") ??
                product.prices?.[0])?.amountMinor
                ? ((product.prices?.find((price) => price.currency === "INR") ??
                    product.prices?.[0])?.amountMinor ?? 0) / 100
                : 0,
            currency:
              product.prices?.find((price) => price.currency === "INR")
                ?.currency ??
              product.prices?.[0]?.currency ??
              "INR",
            model:
              product.media?.find((media) => media.type === "MODEL_PREVIEW")
                ?.url ?? "",
            category: product.category?.name ?? "",
            metrics: [],
          })),
        );
      } catch {
        if (!cancelled) setSearchProducts([]);
      }
    };

    void loadSearchProducts();

    return () => {
      cancelled = true;
    };
  }, [searchQuery]);

  const suggestions = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();

    if (query.length < 3) return [];

    return searchProducts
      .filter((product) =>
        [product.name, product.category, product.description].some((value) =>
          value.toLowerCase().includes(query),
        ),
      )
      .slice(0, 5);
  }, [searchProducts, searchQuery]);

  async function handleLogout() {
    await logout();
    setIsMobileMenuOpen(false);
    router.push("/");
    router.refresh();
  }

  function handleSearchSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const query = searchQuery.trim();

    if (!query) {
      return;
    }

    router.push(`/shop?search=${encodeURIComponent(query)}`);
    setSearchQuery("");
    setIsMobileMenuOpen(false);
  }

  function closeMobileMenu() {
    setIsMobileMenuOpen(false);
  }

  return (
    <NavbarRoot>
      <NavBody className="min-w-[min(100%,980px)] gap-2 xl:gap-3 min-[1529px]:min-w-[min(100%,1160px)]">
        <NavbarLogo />

        {/* Keep links in the flex row so search and account actions reserve their own space. */}
        <NavItems items={visibleNavItems} className="static flex-1" />

        <div className="pointer-events-auto flex shrink-0 items-center gap-1 xl:gap-2">
          <div className="relative hidden shrink-0 min-[1529px]:block">
            <form
              onSubmit={handleSearchSubmit}
              className={`flex items-center overflow-hidden rounded-full border border-border bg-surface/80 outline-none transition-[width,padding,border-color,box-shadow] duration-300 focus-within:border-primary/60 focus-within:ring-2 focus-within:ring-primary/20 ${isNavbarCompact && !isDesktopSearchOpen ? "w-9 justify-center px-0" : "w-[190px] px-3"}`}
              role="search"
            >
              {isNavbarCompact && !isDesktopSearchOpen ? (
                <button
                  type="button"
                  onClick={() => setIsDesktopSearchOpen(true)}
                  aria-label="Open product search"
                  className="flex h-8 w-full shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:text-foreground"
                >
                  <IconSearch size={16} stroke={1.8} />
                </button>
              ) : (
                <>
                  <IconSearch size={16} stroke={1.8} className="shrink-0 text-muted" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(event) => setSearchQuery(event.target.value)}
                    placeholder="Search products"
                    aria-label="Search products"
                    className="h-8 w-full min-w-0 appearance-none border-0 bg-transparent px-2 text-xs text-foreground !outline-none !ring-0 placeholder:text-muted focus:border-0 focus:!outline-none focus:!ring-0 focus-visible:border-0 focus-visible:!outline-none focus-visible:!ring-0"
                  />
                </>
              )}
            </form>

            {!(isNavbarCompact && !isDesktopSearchOpen) && searchQuery.trim().length >= 3 && (
              <div className="absolute left-0 right-0 top-11 z-[100] overflow-hidden rounded-2xl border border-border bg-surface-elevated shadow-xl">
                {suggestions.length > 0 ? (
                  suggestions.map((product) => (
                    <Link
                      key={product.id}
                      href={`/shop?search=${encodeURIComponent(product.name)}`}
                      onClick={() => setSearchQuery("")}
                      className="block border-b border-border/60 px-4 py-3 last:border-0 hover:bg-surface"
                    >
                      <p className="text-sm font-medium text-foreground">
                        {product.name}
                      </p>

                      <p className="mt-0.5 text-xs text-muted">
                        {product.category}
                      </p>
                    </Link>
                  ))
                ) : (
                  <p className="px-4 py-3 text-sm text-muted">
                    No related products found.
                  </p>
                )}
              </div>
            )}
          </div>

          {user && (
            <NavIconLink
              href="/account/notifications"
              label={unreadNotifications > 0 ? "Notifications, " + unreadNotifications + " unread" : "Notifications"}
            >
              <IconBell size={18} stroke={1.7} />
              <NavCountBadge count={unreadNotifications} isLoaded={!isLoading} />
            </NavIconLink>
          )}

          <NavIconLink
            href="/wishlist"
            label={wishlistCount > 0 ? `Wishlist, ${wishlistCount} saved` : "Wishlist"}
          >
            <IconHeart size={18} stroke={1.7} />
            <NavCountBadge count={wishlistCount} isLoaded={isWishlistLoaded} />
          </NavIconLink>

          <NavIconLink href={accountHref} label={accountLabel}>
            <IconUserCircle size={19} stroke={1.7} />

            <span
              className={`absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-primary shadow-[0_0_10px_hsl(var(--primary)/0.55)] transition-opacity ${
                isLoading || !user ? "opacity-0" : "opacity-100"
              }`}
            />
          </NavIconLink>

          <ThemeToggle />

          <CartLink itemCount={itemCount} isLoaded={isLoaded} />
        </div>
      </NavBody>

      <MobileNav>
        <MobileNavHeader>
          <NavbarLogo />

          <div className="flex items-center gap-1">
            <ThemeToggle />

            <CartLink itemCount={itemCount} isLoaded={isLoaded} />

            <MobileNavToggle
              isOpen={isMobileMenuOpen}
              onClick={() =>
                setIsMobileMenuOpen((current) => !current)
              }
            />
          </div>
        </MobileNavHeader>

        <MobileNavMenu
          isOpen={isMobileMenuOpen}
          onClose={closeMobileMenu}
        >
          <div className="relative">
            <form
              onSubmit={handleSearchSubmit}
              className="flex items-center rounded-xl border border-border bg-surface px-4 outline-none transition-[border-color,box-shadow] duration-200 focus-within:border-primary/60 focus-within:ring-2 focus-within:ring-primary/20"
              role="search"
            >
              <IconSearch
                size={17}
                stroke={1.8}
                className="shrink-0 text-muted"
              />

              <input
                type="search"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Search products"
                aria-label="Search products"
                className="h-11 w-full min-w-0 appearance-none border-0 bg-transparent px-3 text-sm text-foreground !outline-none !ring-0 placeholder:text-muted focus:border-0 focus:!outline-none focus:!ring-0 focus-visible:border-0 focus-visible:!outline-none focus-visible:!ring-0"
              />
            </form>

            {searchQuery.trim().length >= 3 && suggestions.length > 0 && (
              <div className="mt-2 overflow-hidden rounded-2xl border border-border bg-surface-elevated">
                {suggestions.map((product) => (
                  <Link
                    key={product.id}
                    href={`/shop?search=${encodeURIComponent(product.name)}`}
                    onClick={() => {
                      setSearchQuery("");
                      setIsMobileMenuOpen(false);
                    }}
                    className="block border-b border-border/60 px-4 py-3 last:border-0"
                  >
                    <p className="text-sm font-medium text-foreground">
                      {product.name}
                    </p>

                    <p className="mt-0.5 text-xs text-muted">
                      {product.category}
                    </p>
                  </Link>
                ))}
              </div>
            )}
          </div>

          <div className="mt-3 flex flex-col gap-2">
            {visibleNavItems.map((item) => (
              <Link
                key={item.name}
                href={item.link}
                onClick={(event) => {
                  scrollToTopIfAlreadyHome(event, item.link);
                  closeMobileMenu();
                }}
                className="rounded-xl border border-transparent px-4 py-3 text-base text-muted transition-all duration-300 hover:border-border hover:bg-surface-elevated hover:text-foreground"
              >
                {item.name}
              </Link>
            ))}
          </div>

          <div className="mt-5 grid grid-cols-2 gap-2.5">
            {user && (
              <MobileActionLink href="/account/notifications" onClick={closeMobileMenu}>
                <IconBell size={17} stroke={1.7} />
                <span>{"Notifications" + (unreadNotifications > 0 ? " (" + unreadNotifications + ")" : "")}</span>
              </MobileActionLink>
            )}
            <MobileActionLink
              href="/wishlist"
              onClick={closeMobileMenu}
            >
              <IconHeart size={17} stroke={1.7} />
              <span>Wishlist</span>
            </MobileActionLink>

            {user ? (
              <button
                type="button"
                onClick={() => void handleLogout()}
                aria-label="Sign out"
                className="flex h-10 items-center justify-center gap-2 rounded-full border border-border bg-surface px-4 text-sm text-muted transition-all duration-300 hover:border-primary hover:bg-surface-elevated hover:text-foreground"
              >
                <IconUserCircle size={17} stroke={1.7} />
                <span>Sign out</span>
              </button>
            ) : (
              <MobileActionLink
                href="/login"
                onClick={closeMobileMenu}
              >
                <IconUserCircle size={17} stroke={1.7} />
                <span>Account</span>
              </MobileActionLink>
            )}
          </div>
        </MobileNavMenu>
      </MobileNav>
    </NavbarRoot>
  );
}

function NavIconLink({
  href,
  label,
  children,
}: {
  href: string;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      aria-label={label}
      className="pointer-events-auto relative z-50 flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted transition-all duration-300 hover:bg-surface-elevated hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary desk:h-9 desk:w-9"
    >
      {children}
      <span className="sr-only">{label}</span>
    </Link>
  );
}

function MobileActionLink({
  href,
  onClick,
  children,
}: {
  href: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      rel={href.includes("?") ? "nofollow" : undefined}
      onClick={onClick}
      className="flex h-10 items-center justify-center gap-2 rounded-full border border-border bg-surface px-4 text-sm text-muted transition-all duration-300 hover:border-primary hover:bg-surface-elevated hover:text-foreground"
    >
      {children}
    </Link>
  );
}

function NavCountBadge({ count, isLoaded }: { count: number; isLoaded: boolean }) {
  return (
    <span
      className={`pointer-events-none absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[9px] font-semibold text-white shadow-[0_0_12px_var(--glow-primary)] transition-all duration-200 ${!isLoaded || count === 0 ? "scale-90 opacity-0" : "scale-100 opacity-100"}`}
    >
      {count}
    </span>
  );
}

function CartLink({
  itemCount,
  isLoaded,
}: {
  itemCount: number;
  isLoaded: boolean;
}) {
  const { isAuthenticated } = useAuth();
  const href = isAuthenticated ? "/cart" : "/login?returnTo=%2Fcart";

  return (
    <Link
      href={href}
      rel={href.includes("?") ? "nofollow" : undefined}
      aria-label={
        itemCount > 0
          ? `Shopping cart, ${itemCount} items`
          : "Shopping cart"
      }
      className="pointer-events-auto relative z-50 flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted transition-all duration-300 hover:bg-surface-elevated hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary desk:h-9 desk:w-9"
    >
      <IconShoppingCart size={18} stroke={1.7} />
      <span className="sr-only">Shopping cart</span>

      <span
        className={`pointer-events-none absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[9px] font-semibold text-white shadow-[0_0_12px_var(--glow-primary)] transition-all duration-200 ${
          !isLoaded || itemCount === 0
            ? "scale-90 opacity-0"
            : "scale-100 opacity-100"
        }`}
      >
        {itemCount}
      </span>
    </Link>
  );
}