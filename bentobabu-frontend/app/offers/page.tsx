import React from "react";
import type { Metadata } from "next";
import { Header } from "@/components/layout/Header";
import { Footer } from "@/components/layout/Footer";
import { OffersExperience } from "@/components/offers/OffersExperience";
import { INITIAL_PRODUCTS } from "@/lib/data/products";
import { normalizeProduct } from "@/services/productService";
import type { Category, Product, PublicOffer } from "@/types";

export const metadata: Metadata = {
  title: "Curated Offers & Combos | BentoBabu",
  description:
    "Thoughtfully curated healthy meal combos and active kitchen privileges from BentoBabu. Good Food. Better Living.",
  alternates: {
    canonical: "/offers",
  },
};

async function getOffersPageData(): Promise<{
  offers: PublicOffer[];
  products: Product[];
  categories: Category[];
}> {
  try {
    const apiUrl =
      process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000/api/v1";

    const [offersRes, productsRes, categoriesRes] = await Promise.allSettled([
      fetch(`${apiUrl}/offers/public`, { next: { revalidate: 60 } }).then((r) =>
        r.ok ? r.json() : null
      ),
      fetch(`${apiUrl}/products?limit=48`, { next: { revalidate: 60 } }).then(
        (r) => (r.ok ? r.json() : null)
      ),
      fetch(`${apiUrl}/categories`, { next: { revalidate: 60 } }).then((r) =>
        r.ok ? r.json() : null
      ),
    ]);

    let offers: PublicOffer[] = [];
    if (offersRes.status === "fulfilled" && offersRes.value) {
      const payload = offersRes.value.data;
      if (Array.isArray(payload)) {
        offers = payload;
      }
    }

    let products: Product[] = [];
    if (productsRes.status === "fulfilled" && productsRes.value) {
      const payload = productsRes.value.data;
      const rawProducts = Array.isArray(payload?.products)
        ? payload.products
        : Array.isArray(payload)
          ? payload
          : [];
      products = rawProducts.map(normalizeProduct);
    }

    let categories: Category[] = [];
    if (categoriesRes.status === "fulfilled" && categoriesRes.value) {
      const payload = categoriesRes.value.data;
      if (Array.isArray(payload?.categories)) {
        categories = payload.categories;
      } else if (Array.isArray(payload)) {
        categories = payload;
      }
    }

    return { offers, products, categories };
  } catch {
    return { offers: [], products: [], categories: [] };
  }
}

const HOMEPAGE_HERO_IMAGE_KEY = "photo-1546069901-ba9599a7e63c";
const OFFERS_PRIMARY_HERO_IMAGE = "/images/welcome-hero.webp";
const OFFERS_SMALL_BATCH_IMAGE =
  "https://images.unsplash.com/photo-1619566636858-adf3ef46400b?auto=format&fit=crop&w=800&q=80";

export default async function OffersPage() {
  const { offers, products, categories } = await getOffersPageData();

  const distinctFoodImages = (
    products.length > 0 ? products : INITIAL_PRODUCTS
  )
    .map((item) => item.imageUrl)
    .filter(
      (url): url is string =>
        Boolean(url) &&
        !url.includes(HOMEPAGE_HERO_IMAGE_KEY) &&
        url !== OFFERS_SMALL_BATCH_IMAGE
    );

  const secondaryHeroImage = distinctFoodImages[0] ?? "";
  const heroImages = [
    OFFERS_PRIMARY_HERO_IMAGE,
    secondaryHeroImage,
    OFFERS_SMALL_BATCH_IMAGE,
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#F7F3EA]">
      <Header />
      <main className="flex-1">
        <OffersExperience
          offers={offers}
          products={products}
          categories={categories}
          heroImages={heroImages}
        />
      </main>
      <Footer />
    </div>
  );
}
