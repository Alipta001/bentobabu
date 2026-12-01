"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import {
  ArrowDown,
  ArrowRight,
  Calendar,
  Check,
  Copy,
  Leaf,
  Sparkles,
  Tag,
} from "lucide-react";
import type { Category, Product, PublicOffer } from "@/types";
import { INITIAL_PRODUCTS } from "@/lib/data/products";
import { getOfferBadgeLabel } from "@/services/offerService";
import { getCanonicalImageKey } from "@/services/productService";
import { ProductCard } from "@/components/product/ProductCard";
import { getOptimizedImageUrl, isCloudinaryUrl } from "@/utils/mediaUrl";

const HOMEPAGE_HERO_IMAGE_KEY = "photo-1546069901-ba9599a7e63c";

interface OffersExperienceProps {
  offers: PublicOffer[];
  products: Product[];
  categories: Category[];
  heroImages?: string[];
}

type OfferFilter = "ALL" | "AUTOMATIC" | "COUPON";

function formatValidityDate(dateString?: string): string | null {
  if (!dateString) return null;
  const parsed = new Date(dateString);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function getMatchedProductsForOffer(
  offer: PublicOffer,
  products: Product[]
): Product[] {
  const available = products.filter((p) => p.isAvailable !== false);

  if (offer.applicableProducts && offer.applicableProducts.length > 0) {
    const productSet = new Set(offer.applicableProducts);
    const matched = available.filter(
      (p) => productSet.has(p.id) || (p._id ? productSet.has(p._id) : false)
    );
    if (matched.length > 0) return matched;
  }

  if (offer.applicableCategories && offer.applicableCategories.length > 0) {
    const catSet = new Set(offer.applicableCategories);
    const matched = available.filter((p) =>
      (p.categoryIds || []).some((cid) => catSet.has(cid))
    );
    if (matched.length > 0) return matched;
  }

  return [];
}

function staggerStyle(delayMs: number): React.CSSProperties {
  return { "--bb-delay": `${delayMs}ms` } as React.CSSProperties;
}

export function OffersExperience({
  offers,
  products,
  categories,
  heroImages,
}: OffersExperienceProps) {
  const [activeFilter, setActiveFilter] = useState<OfferFilter>("ALL");
  const [copiedOfferId, setCopiedOfferId] = useState<string | null>(null);
  const [failedImageKeys, setFailedImageKeys] = useState<Record<string, true>>(
    {}
  );
  const rootRef = useRef<HTMLDivElement | null>(null);

  // Trigger scroll-reveal animations naturally as elements enter the viewport
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const revealNodes = Array.from(
      root.querySelectorAll<HTMLElement>(".bb-reveal")
    );
    if (revealNodes.length === 0) return;

    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (prefersReducedMotion || typeof IntersectionObserver === "undefined") {
      revealNodes.forEach((node) => {
        node.setAttribute("data-visible", "true");
      });
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.setAttribute("data-visible", "true");
            observer.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.12, rootMargin: "0px 0px -48px 0px" }
    );

    revealNodes.forEach((node) => observer.observe(node));

    return () => observer.disconnect();
  }, [offers.length, activeFilter]);

  const hasAutoOffers = useMemo(
    () => offers.some((o) => o.applicationMode === "AUTOMATIC"),
    [offers]
  );
  const hasCouponOffers = useMemo(
    () => offers.some((o) => o.applicationMode === "COUPON" && o.promoCode),
    [offers]
  );

  const filteredOffers = useMemo(() => {
    if (activeFilter === "ALL") return offers;
    return offers.filter((o) => o.applicationMode === activeFilter);
  }, [offers, activeFilter]);

  const featuredOffer = useMemo(
    () =>
      filteredOffers.find((o) => o.isFeatured) ?? filteredOffers[0] ?? null,
    [filteredOffers]
  );
  const remainingOffers = useMemo(
    () =>
      featuredOffer
        ? filteredOffers.filter((o) => o.id !== featuredOffer.id)
        : [],
    [filteredOffers, featuredOffer]
  );

  // Build curated collections strictly from real offers that map to real categories/products
  const curatedCollections = useMemo(() => {
    if (offers.length === 0 || products.length === 0) return [];

    const categoryMap = new Map<string, Category>();
    categories.forEach((cat) => {
      if (cat.id) categoryMap.set(cat.id, cat);
      if (cat._id) categoryMap.set(cat._id, cat);
    });

    const seenCategoryIds = new Set<string>();
    const collections: Array<{
      id: string;
      title: string;
      subtitle: string;
      slug?: string;
      offerBadge: string;
      products: Product[];
    }> = [];

    offers.forEach((offer) => {
      const badge = getOfferBadgeLabel(offer) || offer.name;
      (offer.applicableCategories || []).forEach((catId) => {
        if (seenCategoryIds.has(catId)) return;
        const cat = categoryMap.get(catId);
        const matchingProducts = products.filter(
          (p) =>
            p.isAvailable !== false && (p.categoryIds || []).includes(catId)
        );
        if (matchingProducts.length === 0) return;

        seenCategoryIds.add(catId);
        collections.push({
          id: catId,
          title: cat?.name || offer.name,
          subtitle:
            cat?.tagline ||
            cat?.description ||
            offer.customerDescription ||
            "Freshly prepared meals eligible for this offer.",
          slug: cat?.slug,
          offerBadge: badge,
          products: matchingProducts.slice(0, 4),
        });
      });
    });

    return collections.slice(0, 3);
  }, [offers, products, categories]);

  const handleScrollToOffers = () => {
    const target = document.getElementById("offers-showcase");
    if (!target) return;

    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    target.scrollIntoView({
      behavior: prefersReducedMotion ? "auto" : "smooth",
      block: "start",
    });
  };

  const handleCopyCode = async (offerId: string, code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedOfferId(offerId);
      setTimeout(() => {
        setCopiedOfferId((current) => (current === offerId ? null : current));
      }, 2200);
    } catch {
      // Ignore clipboard failures in restricted environments
    }
  };

  const primaryHeroImage = heroImages?.[0];
  const secondaryHeroImage = heroImages?.[1];

  // Derive 6-8 distinct, active & available BentoBabu menu dishes for the orbital showcase
  const orbitalDishes = useMemo(() => {
    const source = products.length > 0 ? products : INITIAL_PRODUCTS;
    const seen = new Set<string>();
    const selected: Product[] = [];

    for (const item of source) {
      if (item.isAvailable === false) continue;
      if (!item.imageUrl || item.imageUrl.includes(HOMEPAGE_HERO_IMAGE_KEY)) {
        continue;
      }
      const key = getCanonicalImageKey(item.imageUrl);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      selected.push(item);
      if (selected.length === 8) break;
    }

    return selected;
  }, [products]);

  return (
    <div ref={rootRef} className="bg-[#F7F3EA] text-[#222922]">
      {/* 1. Editorial Curated Dining Hero */}
      <section className="relative overflow-hidden bg-gradient-to-br from-[#233623] via-[#2F462F] to-[#1E2E1E] text-[#F7F3EA]">
        {/* Ambient drifting botanical glows */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -right-20 w-[28rem] h-[28rem] rounded-full bg-[#B99A60]/16 blur-3xl bb-animate-ambient"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-28 -left-24 w-96 h-96 rounded-full bg-[#DFC89B]/10 blur-3xl bb-animate-ambient"
          style={{ animationDelay: "-5s" }}
        />
        {/* Subtle top gold hairline accent */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-[#DFC89B]/45 to-transparent"
        />

        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-14 pb-20 sm:pt-20 sm:pb-24 lg:py-28">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-14 items-center">
            {/* Coordinated Staggered Hero Typography */}
            <div className="lg:col-span-6 space-y-6">
              <div
                style={staggerStyle(60)}
                className="bb-animate-fade-up inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-[#F7F3EA]/10 border border-[#DFC89B]/35 backdrop-blur-sm"
              >
                <Leaf className="w-3.5 h-3.5 text-[#DFC89B]" />
                <span className="text-[11px] font-semibold tracking-[0.18em] uppercase text-[#DFC89B]">
                  Good Food. Better Living.
                </span>
              </div>

              <h1
                style={staggerStyle(160)}
                className="bb-animate-fade-up font-serif text-4xl sm:text-5xl lg:text-[3.45rem] font-bold tracking-tight leading-[1.08] text-[#FDFBF7]"
              >
                A Little More Goodness.{" "}
                <span className="block sm:inline text-[#DFC89B] italic font-semibold">
                  A Lot More to Love.
                </span>
              </h1>

              <p
                style={staggerStyle(260)}
                className="bb-animate-fade-up text-base sm:text-lg text-[#EDE8DE]/90 max-w-xl leading-relaxed"
              >
                Discover thoughtfully curated BentoBabu combos, made for better
                everyday eating.
              </p>

              <div
                style={staggerStyle(360)}
                className="bb-animate-fade-up flex flex-wrap items-center gap-4 pt-2"
              >
                <button
                  type="button"
                  onClick={handleScrollToOffers}
                  className="group inline-flex items-center gap-2.5 px-7 py-3.5 rounded-full bg-[#DFC89B] hover:bg-[#CBB07A] text-[#222922] text-xs sm:text-sm font-bold tracking-wide shadow-lg shadow-black/25 hover:-translate-y-0.5 transition-all duration-300 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FDFBF7] focus-visible:ring-offset-2 focus-visible:ring-offset-[#263B26]"
                >
                  <span>Explore Our Combos</span>
                  <ArrowDown className="w-4 h-4 transition-transform duration-300 group-hover:translate-y-0.5" />
                </button>

                <Link
                  href="/menu"
                  className="group inline-flex items-center gap-2 px-6 py-3.5 rounded-full border border-[#F7F3EA]/30 hover:border-[#DFC89B] hover:bg-[#F7F3EA]/10 text-[#F7F3EA] text-xs sm:text-sm font-semibold tracking-wide transition-all duration-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#DFC89B] focus-visible:ring-offset-2 focus-visible:ring-offset-[#263B26]"
                >
                  <span>Browse Full Menu</span>
                  <ArrowRight className="w-4 h-4 text-[#DFC89B] transition-transform duration-300 group-hover:translate-x-1" />
                </Link>
              </div>

              <div
                style={staggerStyle(460)}
                className="bb-animate-fade-up pt-5 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-[#EDE8DE]/80 border-t border-[#F7F3EA]/15"
              >
                <span className="inline-flex items-center gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#DFC89B]" />
                  Chef-crafted daily batches
                </span>
                <span className="inline-flex items-center gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#DFC89B]" />
                  Automatic savings at checkout
                </span>
                <span className="inline-flex items-center gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#DFC89B]" />
                  Zero artificial preservatives
                </span>
              </div>
            </div>

            {/* Dynamic Orbital Menu-Item Showcase */}
            <div className="lg:col-span-6 relative flex items-center justify-center pt-4 lg:pt-0">
              <div
                style={staggerStyle(220)}
                className="bb-animate-fade-up relative w-[290px] h-[290px] sm:w-[390px] sm:h-[390px] lg:w-[440px] lg:h-[440px] mx-auto select-none"
                aria-label="Rotating showcase of fresh BentoBabu menu dishes"
              >
                {/* Soft forest-green & muted-gold radial depth */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-6 rounded-full bg-radial from-[#DFC89B]/18 via-[#2B432B]/40 to-transparent blur-2xl"
                />

                {/* Concentric orbital guide rings */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-6 sm:inset-8 rounded-full border border-[#DFC89B]/25"
                />
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-16 sm:inset-20 rounded-full border border-dashed border-[#DFC89B]/20"
                />

                {/* Restrained BentoBabu Brand Centerpiece */}
                <div className="absolute inset-0 flex items-center justify-center z-10 pointer-events-none">
                  <div className="w-24 h-24 sm:w-28 sm:h-28 lg:w-32 lg:h-32 rounded-full bg-[#FDFBF7]/95 backdrop-blur-md border border-[#DFC89B]/60 shadow-2xl shadow-black/35 flex flex-col items-center justify-center p-3 text-center">
                    <div className="relative w-11 h-11 sm:w-12 sm:h-12 lg:w-14 lg:h-14">
                      <Image
                        src="/bentobabu_logo.png"
                        alt="BentoBabu"
                        fill
                        sizes="56px"
                        className="object-contain"
                      />
                    </div>
                    <span className="mt-1 text-[9px] sm:text-[10px] font-bold uppercase tracking-[0.16em] text-[#755C2B]">
                      Fresh Daily
                    </span>
                  </div>
                </div>

                {/* Continuously Rotating Orbital Ring */}
                {orbitalDishes.length > 0 && (
                  <div className="absolute inset-0 bb-orbit-spin">
                    {orbitalDishes.map((dish, index) => {
                      const angleDeg =
                        (360 / orbitalDishes.length) * index;
                      const isPrimaryNode = index % 2 === 0;
                      const dishKey = dish.id || dish._id || dish.slug;
                      const imgSrc = failedImageKeys[dishKey]
                        ? "/images/placeholder.png"
                        : getOptimizedImageUrl(dish.imageUrl, "thumbnail");

                      return (
                        <div
                          key={dishKey}
                          style={{
                            transform: `rotate(${angleDeg}deg)`,
                          }}
                          className="absolute inset-0 pointer-events-none"
                        >
                          <div className="absolute top-0 left-1/2 -translate-x-1/2 pointer-events-auto">
                            {/* Counter-rotation keeps every food photo upright */}
                            <div className="bb-orbit-counter-spin">
                              <div
                                style={{
                                  transform: `rotate(${-angleDeg}deg)`,
                                }}
                              >
                                <Link
                                  href={`/product/${dish.slug}`}
                                  title={dish.name}
                                  aria-label={dish.name}
                                  className={`group relative block rounded-full overflow-hidden border border-[#DFC89B]/65 bg-[#1F301F] shadow-xl shadow-black/40 transition-transform duration-300 hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FDFBF7] ${
                                    isPrimaryNode
                                      ? "w-16 h-16 sm:w-20 sm:h-20 lg:w-24 lg:h-24"
                                      : "w-14 h-14 sm:w-[4.5rem] sm:h-[4.5rem] lg:w-20 lg:h-20"
                                  }`}
                                >
                                  <Image
                                    src={imgSrc}
                                    alt={dish.name}
                                    fill
                                    unoptimized={
                                      failedImageKeys[dishKey] ||
                                      !isCloudinaryUrl(dish.imageUrl)
                                    }
                                    sizes="(max-width: 640px) 64px, (max-width: 1024px) 80px, 96px"
                                    onError={() =>
                                      setFailedImageKeys((prev) =>
                                        prev[dishKey]
                                          ? prev
                                          : { ...prev, [dishKey]: true }
                                      )
                                    }
                                    className="object-cover object-center transition-transform duration-500 group-hover:scale-105"
                                  />
                                  <span
                                    aria-hidden="true"
                                    className="pointer-events-none absolute inset-0 rounded-full ring-1 ring-inset ring-white/20"
                                  />
                                </Link>
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Architectural Section Transition */}
      <div
        aria-hidden="true"
        className="h-10 bg-gradient-to-b from-[#233623]/10 to-transparent border-b border-[#E5DFC5]/60"
      />

      {/* 2. Offers Showcase or Editorial Empty State */}
      <section
        id="offers-showcase"
        className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-18"
      >
        {offers.length === 0 ? (
          /* Editorial Empty State — Zero fabricated offers or placeholder prices */
          <div className="bb-reveal rounded-[2.25rem] border border-[#E5DFC5] bg-gradient-to-b from-[#FDFBF7] to-[#F7F3EA] px-6 py-16 sm:px-14 sm:py-22 text-center shadow-sm max-w-3xl mx-auto">
            <div className="mx-auto mb-6 w-16 h-16 rounded-2xl bg-[#354B35]/8 border border-[#B99A60]/35 flex items-center justify-center bb-animate-float-slow">
              <Sparkles className="w-7 h-7 text-[#755C2B]" />
            </div>

            <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#755C2B] mb-3">
              Seasonal Curation
            </p>

            <h2 className="font-serif text-3xl sm:text-4xl font-bold text-[#222922] tracking-tight mb-4">
              Something Delicious Is Coming.
            </h2>

            <p className="text-sm sm:text-base text-[#556154] max-w-lg mx-auto leading-relaxed mb-9">
              We&apos;re thoughtfully preparing our next collection of wholesome
              combos. Check back soon.
            </p>

            <div className="flex flex-wrap items-center justify-center gap-3.5">
              <Link
                href="/menu"
                className="group inline-flex items-center gap-2 px-7 py-3.5 rounded-full bg-[#354B35] hover:bg-[#253525] text-[#F7F3EA] text-xs sm:text-sm font-semibold transition-all duration-300 shadow-xs hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B99A60] focus-visible:ring-offset-2"
              >
                <span>Explore Full Menu</span>
                <ArrowRight className="w-4 h-4 text-[#DFC89B] transition-transform duration-300 group-hover:translate-x-1" />
              </Link>
              <Link
                href="/#why-choose-us"
                className="inline-flex items-center gap-2 px-7 py-3.5 rounded-full border border-[#354B35]/25 hover:border-[#354B35] text-[#354B35] text-xs sm:text-sm font-semibold transition-all duration-300 bg-white/80 hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B99A60] focus-visible:ring-offset-2"
              >
                <span>Why Bento Babu</span>
              </Link>
            </div>
          </div>
        ) : (
          <div className="space-y-18">
            {/* Section Header + Filter Pills */}
            <div className="bb-reveal flex flex-col md:flex-row md:items-end justify-between gap-6 border-b border-[#E5DFC5] pb-7">
              <div className="space-y-2">
                <span className="text-[11px] font-bold uppercase tracking-[0.18em] text-[#755C2B]">
                  Active Privileges
                </span>
                <h2 className="font-serif text-3xl sm:text-4xl font-bold text-[#222922] tracking-tight">
                  Curated Offers &amp; Savings
                </h2>
                <p className="text-sm text-[#556154] max-w-xl">
                  Verified kitchen privileges currently active for your order.
                </p>
              </div>

              {hasAutoOffers && hasCouponOffers && (
                <div
                  role="group"
                  aria-label="Filter offers by application type"
                  className="inline-flex items-center gap-1.5 p-1 rounded-full bg-[#EDE8DE] border border-[#E5DFC5] self-start md:self-auto"
                >
                  {(
                    [
                      { key: "ALL", label: "All Offers" },
                      { key: "AUTOMATIC", label: "Auto-Applied" },
                      { key: "COUPON", label: "Promo Codes" },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setActiveFilter(tab.key)}
                      className={`px-4 py-1.5 rounded-full text-xs font-semibold transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B99A60] ${
                        activeFilter === tab.key
                          ? "bg-[#354B35] text-[#F7F3EA] shadow-xs"
                          : "text-[#354B35] hover:bg-white/60"
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Featured Offer Spotlight */}
            {featuredOffer && (
              <FeaturedOfferCard
                offer={featuredOffer}
                matchedProducts={getMatchedProductsForOffer(
                  featuredOffer,
                  products
                )}
                fallbackImage={secondaryHeroImage || primaryHeroImage}
                copiedOfferId={copiedOfferId}
                onCopyCode={handleCopyCode}
              />
            )}

            {/* Additional Active Offers Grid */}
            {remainingOffers.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-7">
                {remainingOffers.map((offer, index) => {
                  const badge = getOfferBadgeLabel(offer);
                  const expiryLabel = formatValidityDate(offer.expiryDate);
                  const matched = getMatchedProductsForOffer(offer, products);
                  const leadProduct = matched[0];
                  const cardImage = offer.imageUrl || leadProduct?.imageUrl;

                  return (
                    <article
                      key={offer.id}
                      style={{ transitionDelay: `${Math.min(index, 4) * 90}ms` }}
                      className="bb-reveal group rounded-3xl border border-[#E5DFC5] bg-[#FDFBF7] overflow-hidden shadow-xs hover:shadow-lg hover:-translate-y-1.5 hover:border-[#B99A60]/70 transition-all duration-300 flex flex-col justify-between"
                    >
                      {cardImage && (
                        <div className="relative h-48 w-full overflow-hidden bg-[#EDE8DE]">
                          <Image
                            src={getOptimizedImageUrl(cardImage, "card")}
                            alt={offer.name || leadProduct?.name || "BentoBabu Offer"}
                            fill
                            unoptimized={!isCloudinaryUrl(cardImage)}
                            sizes="(max-width: 768px) 100vw, 50vw"
                            className="object-cover transition-transform duration-500 ease-out group-hover:scale-105"
                          />
                          <div
                            aria-hidden="true"
                            className="absolute inset-0 bg-gradient-to-t from-[#1E2E1E]/55 via-transparent to-transparent"
                          />
                          {badge && (
                            <span className="absolute top-4 left-4 inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-[#354B35]/95 text-[#DFC89B] text-[11px] font-bold tracking-wide shadow-sm">
                              <Tag className="w-3 h-3" />
                              {badge}
                            </span>
                          )}
                        </div>
                      )}

                      <div className="p-6 sm:p-7 flex-1 flex flex-col justify-between gap-6">
                        <div className="space-y-4">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            {!cardImage && badge && (
                              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#354B35] text-[#DFC89B] text-[11px] font-bold tracking-wide">
                                <Tag className="w-3 h-3" />
                                {badge}
                              </span>
                            )}
                            <span className="text-[11px] font-semibold text-[#755C2B] uppercase tracking-wider">
                              {offer.applicationMode === "COUPON"
                                ? "Promo Code"
                                : "Auto-Applied"}
                            </span>
                          </div>

                          <div className="space-y-2">
                            <h3 className="font-serif text-2xl font-bold text-[#222922] group-hover:text-[#354B35] transition-colors">
                              {offer.name}
                            </h3>
                            {offer.customerDescription && (
                              <p className="text-sm text-[#556154] leading-relaxed">
                                {offer.customerDescription}
                              </p>
                            )}
                          </div>

                          <div className="flex flex-wrap gap-2 text-xs text-[#4A5649]">
                            {offer.conditionsSummary && (
                              <span className="px-3 py-1 rounded-full bg-[#F7F3EA] border border-[#E5DFC5]">
                                {offer.conditionsSummary}
                              </span>
                            )}
                            {typeof offer.minimumOrderAmount === "number" &&
                              offer.minimumOrderAmount > 0 && (
                                <span className="px-3 py-1 rounded-full bg-[#F7F3EA] border border-[#E5DFC5]">
                                  Min. order ₹{offer.minimumOrderAmount}
                                </span>
                              )}
                            {offer.isFirstOrderOnly && (
                              <span className="px-3 py-1 rounded-full bg-[#F7F3EA] border border-[#E5DFC5]">
                                First order only
                              </span>
                            )}
                            {expiryLabel && (
                              <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-[#F7F3EA] border border-[#E5DFC5]">
                                <Calendar className="w-3 h-3 text-[#755C2B]" />
                                Valid through {expiryLabel}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="pt-4 border-t border-[#EDE8DE] flex flex-wrap items-center justify-between gap-3">
                          {offer.applicationMode === "COUPON" &&
                          offer.promoCode ? (
                            <button
                              type="button"
                              onClick={() =>
                                handleCopyCode(offer.id, offer.promoCode!)
                              }
                              className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#EDE8DE] hover:bg-[#E5DFC5] border border-[#B99A60]/40 text-xs font-bold tracking-wider text-[#222922] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B99A60]"
                            >
                              <span>{offer.promoCode}</span>
                              {copiedOfferId === offer.id ? (
                                <Check className="w-3.5 h-3.5 text-[#354B35]" />
                              ) : (
                                <Copy className="w-3.5 h-3.5 text-[#755C2B]" />
                              )}
                            </button>
                          ) : (
                            <span className="text-xs font-medium text-[#354B35]">
                              Applies automatically in cart
                            </span>
                          )}

                          <Link
                            href={
                              matched[0]
                                ? `/product/${matched[0].slug}`
                                : "/menu"
                            }
                            className="inline-flex items-center gap-1.5 text-xs font-bold text-[#354B35] hover:text-[#755C2B] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B99A60] rounded-full px-2 py-1"
                          >
                            <span>
                              {matched.length > 0
                                ? `View ${matched.length} eligible meal${matched.length > 1 ? "s" : ""}`
                                : "Browse Menu"}
                            </span>
                            <ArrowRight className="w-3.5 h-3.5 transition-transform duration-300 group-hover:translate-x-1" />
                          </Link>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}

            {/* Curated Collections (Only rendered when real category-mapped offers exist) */}
            {curatedCollections.length > 0 && (
              <div className="space-y-14 pt-6 border-t border-[#E5DFC5]">
                {curatedCollections.map((collection) => (
                  <div key={collection.id} className="space-y-7">
                    <div className="bb-reveal flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                      <div className="space-y-1.5">
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.16em] text-[#755C2B]">
                          <Sparkles className="w-3.5 h-3.5" />
                          {collection.offerBadge}
                        </span>
                        <h3 className="font-serif text-2xl sm:text-3xl font-bold text-[#222922]">
                          {collection.title}
                        </h3>
                        <p className="text-sm text-[#556154] max-w-2xl">
                          {collection.subtitle}
                        </p>
                      </div>

                      <Link
                        href={
                          collection.slug
                            ? `/categories/${collection.slug}`
                            : "/menu"
                        }
                        className="group inline-flex items-center gap-1.5 text-xs font-bold text-[#354B35] hover:text-[#755C2B] transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B99A60] rounded-full px-2 py-1"
                      >
                        <span>Explore Collection</span>
                        <ArrowRight className="w-3.5 h-3.5 transition-transform duration-300 group-hover:translate-x-1" />
                      </Link>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
                      {collection.products.map((product, pIdx) => (
                        <div
                          key={product.id || product._id || product.slug}
                          style={{
                            transitionDelay: `${Math.min(pIdx, 3) * 80}ms`,
                          }}
                          className="bb-reveal"
                        >
                          <ProductCard product={product} />
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

interface FeaturedOfferCardProps {
  offer: PublicOffer;
  matchedProducts: Product[];
  fallbackImage?: string;
  copiedOfferId: string | null;
  onCopyCode: (offerId: string, code: string) => void;
}

function FeaturedOfferCard({
  offer,
  matchedProducts,
  fallbackImage,
  copiedOfferId,
  onCopyCode,
}: FeaturedOfferCardProps) {
  const badge = getOfferBadgeLabel(offer);
  const expiryLabel = formatValidityDate(offer.expiryDate);
  const previewProducts = matchedProducts.slice(0, 3);
  const spotlightImage =
    offer.imageUrl || previewProducts[0]?.imageUrl || fallbackImage;

  return (
    <div className="bb-reveal group rounded-[2rem] border border-[#E5DFC5] hover:border-[#B99A60]/70 bg-[#FDFBF7] overflow-hidden shadow-sm hover:shadow-xl transition-all duration-300">
      <div className="grid grid-cols-1 lg:grid-cols-12">
        <div className="lg:col-span-7 p-7 sm:p-10 flex flex-col justify-between gap-6">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2.5">
              {badge && (
                <span className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-[#354B35] text-[#DFC89B] text-xs font-bold tracking-wide">
                  <Sparkles className="w-3.5 h-3.5" />
                  {badge}
                </span>
              )}
              <span className="px-3 py-1 rounded-full bg-[#EDE8DE] text-[#755C2B] text-[11px] font-bold uppercase tracking-wider">
                Featured Offer
              </span>
            </div>

            <h3 className="font-serif text-3xl sm:text-4xl font-bold text-[#222922] leading-tight">
              {offer.name}
            </h3>

            {offer.customerDescription && (
              <p className="text-sm sm:text-base text-[#556154] leading-relaxed max-w-2xl">
                {offer.customerDescription}
              </p>
            )}

            <div className="flex flex-wrap gap-2 pt-1 text-xs text-[#4A5649]">
              {offer.conditionsSummary && (
                <span className="px-3.5 py-1.5 rounded-full bg-[#F7F3EA] border border-[#E5DFC5]">
                  {offer.conditionsSummary}
                </span>
              )}
              {typeof offer.minimumOrderAmount === "number" &&
                offer.minimumOrderAmount > 0 && (
                  <span className="px-3.5 py-1.5 rounded-full bg-[#F7F3EA] border border-[#E5DFC5]">
                    Min. order ₹{offer.minimumOrderAmount}
                  </span>
                )}
              {typeof offer.maximumDiscount === "number" &&
                offer.maximumDiscount > 0 && (
                  <span className="px-3.5 py-1.5 rounded-full bg-[#F7F3EA] border border-[#E5DFC5]">
                    Up to ₹{offer.maximumDiscount} off
                  </span>
                )}
              {expiryLabel && (
                <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#F7F3EA] border border-[#E5DFC5]">
                  <Calendar className="w-3.5 h-3.5 text-[#755C2B]" />
                  Valid through {expiryLabel}
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 pt-4 border-t border-[#EDE8DE]">
            {offer.applicationMode === "COUPON" && offer.promoCode ? (
              <button
                type="button"
                onClick={() => onCopyCode(offer.id, offer.promoCode!)}
                className="inline-flex items-center gap-2.5 px-5 py-2.5 rounded-full bg-[#EDE8DE] hover:bg-[#E5DFC5] border border-[#B99A60]/50 text-xs font-bold tracking-wider text-[#222922] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B99A60]"
              >
                <span>Code: {offer.promoCode}</span>
                {copiedOfferId === offer.id ? (
                  <span className="inline-flex items-center gap-1 text-[#354B35]">
                    <Check className="w-3.5 h-3.5" />
                    Copied
                  </span>
                ) : (
                  <Copy className="w-3.5 h-3.5 text-[#755C2B]" />
                )}
              </button>
            ) : (
              <span className="inline-flex items-center gap-2 text-xs font-semibold text-[#354B35]">
                <Check className="w-4 h-4 text-[#B99A60]" />
                Applied automatically at checkout
              </span>
            )}

            <Link
              href="/menu"
              className="group/cta inline-flex items-center gap-2 px-6 py-2.5 rounded-full bg-[#354B35] hover:bg-[#253525] text-[#F7F3EA] text-xs font-semibold transition-all duration-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B99A60]"
            >
              <span>Order Eligible Meals</span>
              <ArrowRight className="w-3.5 h-3.5 text-[#DFC89B] transition-transform duration-300 group-hover/cta:translate-x-1" />
            </Link>
          </div>
        </div>

        {/* Eligible Meals / Spotlight Imagery Panel */}
        <div className="lg:col-span-5 bg-[#EDE8DE]/65 border-t lg:border-t-0 lg:border-l border-[#E5DFC5] p-6 sm:p-8 flex flex-col justify-between gap-5">
          {spotlightImage && (
            <div className="relative aspect-[16/10] rounded-2xl overflow-hidden border border-[#E5DFC5] bg-[#243724]">
              <Image
                src={getOptimizedImageUrl(spotlightImage, "card")}
                alt={offer.name}
                fill
                unoptimized={!isCloudinaryUrl(spotlightImage)}
                sizes="(max-width: 1024px) 100vw, 40vw"
                className="object-cover transition-transform duration-700 ease-out group-hover:scale-105"
              />
              <div
                aria-hidden="true"
                className="absolute inset-0 bg-gradient-to-t from-[#1A281A]/45 via-transparent to-transparent"
              />
            </div>
          )}

          {previewProducts.length > 0 ? (
            <div className="space-y-2.5">
              <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#755C2B]">
                Included in This Offer
              </p>
              <div className="space-y-2.5">
                {previewProducts.map((product) => (
                  <Link
                    key={product.id || product._id || product.slug}
                    href={`/product/${product.slug}`}
                    className="group/item flex items-center gap-3.5 p-2.5 rounded-2xl bg-[#FDFBF7] border border-[#E5DFC5] hover:border-[#B99A60] hover:-translate-y-0.5 transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B99A60]"
                  >
                    <div className="relative w-14 h-14 rounded-xl overflow-hidden bg-[#EDE8DE] shrink-0">
                      <Image
                        src={getOptimizedImageUrl(
                          product.imageUrl,
                          "thumbnail"
                        )}
                        alt={product.name}
                        fill
                        unoptimized={!isCloudinaryUrl(product.imageUrl)}
                        sizes="56px"
                        className="object-cover transition-transform duration-300 group-hover/item:scale-105"
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold text-[#222922] truncate group-hover/item:text-[#354B35]">
                        {product.name}
                      </p>
                      <p className="text-[11px] text-[#556154]">
                        ₹{product.price}
                        {product.servingSize ? ` · ${product.servingSize}` : ""}
                      </p>
                    </div>
                    <ArrowRight className="w-3.5 h-3.5 text-[#8A9A86] group-hover/item:text-[#354B35] group-hover/item:translate-x-0.5 transition-all shrink-0" />
                  </Link>
                ))}
              </div>
            </div>
          ) : (
            <div className="rounded-2xl bg-[#FDFBF7] border border-[#E5DFC5] p-5 text-center space-y-2">
              <Leaf className="w-5 h-5 text-[#354B35] mx-auto" />
              <p className="font-serif text-base font-bold text-[#222922]">
                Applies Across Eligible Orders
              </p>
              <p className="text-xs text-[#556154] leading-relaxed">
                Add any freshly prepared bento bowls from our menu to unlock
                this offer in your cart.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
