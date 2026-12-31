import React from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Header } from "@/components/layout/Header";
import { Footer } from "@/components/layout/Footer";
import { ProductDetailView } from "@/components/product/ProductDetailView";
import { normalizeProduct } from "@/services/productService";
import { selectRelatedProducts } from "@/lib/menuUtils";
import { SITE_URL } from "@/lib/seo";
import { brandConfig } from "@/config/brand";
import { Product } from "@/types";

interface ProductPageProps {
  params: Promise<{ slug: string }>;
  searchParams?: Promise<{ date?: string }>;
}

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000/api/v1";

async function fetchProductServer(slug: string, date?: string): Promise<Product | null> {
  try {
    const query = date ? `?date=${encodeURIComponent(date)}` : "";
    const res = await fetch(
      `${API_URL}/products/${encodeURIComponent(slug)}${query}`,
      date
        ? { cache: "no-store" }
        : { next: { revalidate: 60, tags: [`product:${slug}`] } }
    );
    if (!res.ok) return null;
    const raw = await res.json();
    const item = raw?.data?.product || raw?.data || raw?.product || null;
    return item ? normalizeProduct(item) : null;
  } catch {
    return null;
  }
}

async function fetchProductPoolServer(): Promise<Product[]> {
  try {
    const res = await fetch(
      `${API_URL}/products?limit=100`,
      { next: { revalidate: 60 } }
    );
    if (!res.ok) return [];
    const raw = await res.json();
    const list = Array.isArray(raw?.data) ? raw.data : raw?.data?.products || [];
    return list.map(normalizeProduct);
  } catch {
    return [];
  }
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const product = await fetchProductServer(slug);

  if (!product) {
    return {
      title: "Product Not Found",
      robots: { index: false, follow: false },
    };
  }

  const plainDescription = (product.description || "")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);

  const ogTitle = `${product.name} | ${brandConfig.name}`;
  const ogDescription = plainDescription || `Order fresh ${product.name} from ${brandConfig.name}.`;
  const canonicalPath = `/product/${product.slug}`;

  return {
    title: product.name,
    description: ogDescription,
    alternates: {
      canonical: canonicalPath,
    },
    openGraph: {
      title: ogTitle,
      description: ogDescription,
      url: `${SITE_URL}${canonicalPath}`,
      siteName: brandConfig.name,
      type: "website",
      images: product.imageUrl ? [{ url: product.imageUrl, alt: product.name }] : undefined,
    },
    twitter: {
      card: "summary_large_image",
      title: ogTitle,
      description: ogDescription,
      images: product.imageUrl ? [product.imageUrl] : undefined,
    },
  };
}

export default async function ProductDetailPage({ params, searchParams }: ProductPageProps) {
  const { slug } = await params;
  const resolvedSearchParams = searchParams ? await searchParams : undefined;
  const deliveryDate = resolvedSearchParams?.date;
  const [product, productPool] = await Promise.all([
    fetchProductServer(slug, deliveryDate),
    fetchProductPoolServer(),
  ]);

  if (!product) {
    notFound();
  }

  const related = selectRelatedProducts(product, productPool, 8);

  return (
    <div className="min-h-screen flex flex-col bg-[#F7F3EA]">
      <Header />
      <main className="flex-1 pt-4 pb-10 lg:py-10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <ProductDetailView product={product} relatedProducts={related} />
        </div>
      </main>
      <Footer />
    </div>
  );
}
