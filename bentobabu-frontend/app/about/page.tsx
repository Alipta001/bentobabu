import React from "react";
import type { Metadata } from "next";
import Link from "next/link";
import Image from "next/image";
import { ArrowRight, CheckCircle2, Leaf, Sparkles, UtensilsCrossed } from "lucide-react";
import { Header } from "@/components/layout/Header";
import { Footer } from "@/components/layout/Footer";
import { brandConfig } from "@/config/brand";
import { SITE_URL } from "@/lib/seo";
import { getOptimizedImageUrl, isCloudinaryUrl } from "@/utils/mediaUrl";

export const metadata: Metadata = {
  title: {
    absolute: "About BentoBabu | Our Story, Food Philosophy & Promise",
  },
  description:
    "Discover BentoBabu, our approach to thoughtfully prepared food, everyday balance and making better eating more enjoyable.",
  alternates: {
    canonical: "/about",
  },
  openGraph: {
    title: "About BentoBabu | Our Story, Food Philosophy & Promise",
    description:
      "Discover BentoBabu, our approach to thoughtfully prepared food, everyday balance and making better eating more enjoyable.",
    url: `${SITE_URL}/about`,
    siteName: brandConfig.name,
    type: "website",
    locale: "en_IN",
    images: [
      {
        url: "/images/welcome-hero.webp",
        alt: "BentoBabu freshly prepared meals",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "About BentoBabu | Our Story, Food Philosophy & Promise",
    description:
      "Discover BentoBabu, our approach to thoughtfully prepared food, everyday balance and making better eating more enjoyable.",
    images: ["/images/welcome-hero.webp"],
  },
};

/**
 * Configurable Founder Section Data
 * To add a real founder portrait later:
 * 1. Place the image in `bentobabu-frontend/public/images/` (e.g. `founder.webp`).
 * 2. Set `imagePath: "/images/founder.webp"` below.
 */
const FOUNDER_PROFILE = {
  name: "ALIPTA GHOSH",
  role: "Founder, BentoBabu",
  imagePath: "/images/Founder_image.jpg" as string | null,
  draftNote:
    "At BentoBabu, we started with a straightforward goal: to make thoughtfully prepared, wholesome food something you genuinely look forward to eating every day. Every bowl, smoothie, and fruit box is crafted to bring together comforting flavours and everyday balance without unnecessary complication.",
};

interface CatalogCategory {
  id?: string;
  _id?: string;
  name?: string;
  slug?: string;
  image?: string;
  isActive?: boolean;
}

interface CatalogProduct {
  name?: string;
  images?: string[];
  imageUrl?: string;
  category?: { name?: string; slug?: string } | string;
}

async function fetchAboutVisuals(): Promise<{
  heroImage: string;
  storyImage: string;
  qualityImage: string;
  categoryRoutes: Record<string, { href: string; image: string }>;
}> {
  const fallbackHero = "/images/welcome-hero.webp";
  const fallbackStory = "/images/intro-video-poster.webp";
  const fallbackQuality = "/images/welcome-hero.webp";

  const defaultRoutes: Record<string, { href: string; image: string }> = {
    bowls: { href: "/menu", image: fallbackHero },
    smoothies: { href: "/menu", image: fallbackStory },
    fruits: { href: "/menu", image: fallbackHero },
    snacks: { href: "/menu", image: fallbackStory },
  };

  try {
    const apiUrl = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000/api/v1";
    const [catRes, prodRes] = await Promise.allSettled([
      fetch(`${apiUrl}/categories`, { next: { revalidate: 300 } }).then((r) =>
        r.ok ? r.json() : null
      ),
      fetch(`${apiUrl}/products?limit=50`, { next: { revalidate: 300 } }).then((r) =>
        r.ok ? r.json() : null
      ),
    ]);

    const categories: CatalogCategory[] =
      catRes.status === "fulfilled" && catRes.value
        ? Array.isArray(catRes.value.data)
          ? catRes.value.data
          : catRes.value.data?.categories || []
        : [];

    const products: CatalogProduct[] =
      prodRes.status === "fulfilled" && prodRes.value
        ? Array.isArray(prodRes.value.data)
          ? prodRes.value.data
          : prodRes.value.data?.products || []
        : [];

    const getProductImg = (p?: CatalogProduct) =>
      (p && Array.isArray(p.images) && p.images[0]) || p?.imageUrl || "";

    const chatpataProduct =
      products.find((p) => (p.name || "").toLowerCase().includes("chatpata chicken")) ||
      products.find((p) => (p.name || "").toLowerCase().includes("chatpata"));
    const nonSmoothieImages = products
      .filter((p) => {
        const catName = typeof p.category === "object" ? p.category?.name || "" : "";
        const text = `${p.name || ""} ${catName}`.toLowerCase();
        return !text.includes("smoothie") && !text.includes("shake") && !text.includes("drink");
      })
      .map(getProductImg)
      .filter((img) => typeof img === "string" && img.trim().length > 0);

    const productImages = products
      .map(getProductImg)
      .filter((img) => typeof img === "string" && img.trim().length > 0);

    const resolvedHeroImage =
      getProductImg(chatpataProduct) || nonSmoothieImages[0] || fallbackHero;

    const findMatch = (keywords: string[], fallbackImg: string) => {
      const cat = categories.find(
        (c) =>
          c.isActive !== false &&
          c.slug &&
          keywords.some((kw) => `${c.name || ""} ${c.slug || ""}`.toLowerCase().includes(kw))
      );
      const prod = products.find((p) => {
        const catName = typeof p.category === "object" ? p.category?.name || "" : "";
        const text = `${p.name || ""} ${catName}`.toLowerCase();
        return keywords.some((kw) => text.includes(kw));
      });
      const prodImg = (prod && Array.isArray(prod.images) && prod.images[0]) || prod?.imageUrl || "";
      return {
        href: cat?.slug ? `/categories/${cat.slug}` : "/menu",
        image: cat?.image || prodImg || fallbackImg,
      };
    };

    return {
      heroImage: resolvedHeroImage,
      storyImage: nonSmoothieImages.find((img) => img !== resolvedHeroImage) || productImages[1] || fallbackStory,
      qualityImage: nonSmoothieImages.find((img) => img !== resolvedHeroImage && img !== productImages[1]) || productImages[2] || fallbackQuality,
      categoryRoutes: {
        bowls: findMatch(["bowl", "bento", "meal"], resolvedHeroImage),
        smoothies: findMatch(["smoothie", "shake", "drink"], productImages[1] || fallbackStory),
        fruits: findMatch(["fruit", "salad"], productImages[2] || fallbackHero),
        snacks: findMatch(["snack", "bite", "dessert"], productImages[3] || fallbackStory),
      },
    };
  } catch {
    return {
      heroImage: fallbackHero,
      storyImage: fallbackStory,
      qualityImage: fallbackQuality,
      categoryRoutes: defaultRoutes,
    };
  }
}

const PHILOSOPHY_PRINCIPLES = [
  {
    number: "01",
    title: "Thoughtful Ingredients",
    description:
      "We believe the ingredients that go into a meal matter. Our approach focuses on thoughtful ingredient selection and combinations.",
  },
  {
    number: "02",
    title: "Flavour Comes First",
    description:
      "Eating well should also be enjoyable. We aim to create satisfying food with attention to taste and presentation.",
  },
  {
    number: "03",
    title: "Everyday Balance",
    description:
      "We believe better eating should fit naturally into everyday life, making wholesome food more approachable and convenient.",
  },
];

const QUALITY_PILLARS = [
  {
    title: "Ingredient Selection",
    detail:
      "Choosing fresh produce, grains, and proteins that bring together nourishment and natural flavour.",
  },
  {
    title: "Food Preparation",
    detail:
      "Prepared with care in small batches so textures, seasoning, and warmth stay consistent.",
  },
  {
    title: "Kitchen Hygiene",
    detail:
      "Clean, orderly kitchen workflows designed to keep preparation surfaces and packaging meticulous.",
  },
  {
    title: "Consistency & Presentation",
    detail:
      "Every bowl and box is assembled with balanced portions and visual care before it leaves our kitchen.",
  },
  {
    title: "Attention to Customer Experience",
    detail:
      "From clear meal details to thoughtful packaging, every step is shaped around an effortless dining experience.",
  },
];

export default async function AboutPage() {
  const { heroImage, storyImage, qualityImage, categoryRoutes } = await fetchAboutVisuals();

  const tableOfferings = [
    {
      title: "Healthy Bowls",
      subtitle: "Wholesome, balanced meals crafted for everyday satisfaction.",
      href: categoryRoutes.bowls.href,
      image: categoryRoutes.bowls.image,
    },
    {
      title: "Smoothies",
      subtitle: "Refreshing blends made to pair effortlessly with your day.",
      href: categoryRoutes.smoothies.href,
      image: categoryRoutes.smoothies.image,
    },
    {
      title: "Fruit Boxes",
      subtitle: "Fresh, ready-to-enjoy seasonal fruit selections.",
      href: categoryRoutes.fruits.href,
      image: categoryRoutes.fruits.image,
    },
    {
      title: "Snacks",
      subtitle: "Light, flavourful bites for mindful between-meal cravings.",
      href: categoryRoutes.snacks.href,
      image: categoryRoutes.snacks.image,
    },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#FBF9F6] text-[#241C1A]">
      <Header />

      <main className="flex-1">
        {/* Section 1: Premium Hero */}
        <section className="bg-[#2B432B] text-[#FBF9F6] overflow-hidden">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-16 lg:py-20">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
              <div className="lg:col-span-6 space-y-5">
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#354B35] border border-[#DFC89B]/30 text-[11px] font-bold uppercase tracking-widest text-[#DFC89B]">
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Our Story</span>
                </div>
                <h1 className="font-serif text-3xl sm:text-5xl lg:text-[3.25rem] font-bold tracking-tight text-white leading-[1.12]">
                  Good Food. Better Living.
                </h1>
                <p className="text-sm sm:text-base text-[#EDE8DE]/90 leading-relaxed max-w-xl">
                  At BentoBabu, we believe that eating well should feel as good as it tastes. We
                  bring together thoughtfully prepared food, satisfying flavours and a modern
                  approach to everyday eating.
                </p>
                <div className="pt-2 flex flex-wrap items-center gap-3">
                  <Link
                    href="/menu"
                    className="inline-flex items-center gap-2 px-6 py-3 rounded-full bg-[#C86D51] text-white text-xs sm:text-sm font-semibold hover:bg-[#b55f44] transition-colors shadow-sm"
                  >
                    <span>Explore Our Menu</span>
                    <ArrowRight className="w-4 h-4" />
                  </Link>
                  <a
                    href="#bento-story"
                    className="inline-flex items-center gap-2 px-5 py-3 rounded-full border border-[#DFC89B]/40 text-[#DFC89B] text-xs sm:text-sm font-semibold hover:bg-white/10 transition-colors"
                  >
                    <span>Read Our Story</span>
                  </a>
                </div>
              </div>

              <div className="lg:col-span-6">
                <div className="relative aspect-4/3 w-full rounded-3xl overflow-hidden border border-[#DFC89B]/25 shadow-2xl bg-[#243324]">
                  <Image
                    src={getOptimizedImageUrl(heroImage, "detail")}
                    alt="Chatpata Chicken — BentoBabu freshly prepared wholesome meal"
                    fill
                    priority
                    sizes="(max-width: 1024px) 100vw, 50vw"
                    className="object-cover object-center"
                    unoptimized={isCloudinaryUrl(heroImage)}
                  />
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Section 2: The BentoBabu Story */}
        <section id="bento-story" className="py-14 sm:py-20 bg-[#FBF9F6]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-center">
              <div className="lg:col-span-5 order-2 lg:order-1">
                <div className="relative aspect-4/3 w-full rounded-3xl overflow-hidden border border-[#E5DFC5] bg-[#EDE8DE] shadow-sm">
                  <Image
                    src={getOptimizedImageUrl(storyImage, "detail")}
                    alt="BentoBabu signature bowls and fresh food"
                    fill
                    sizes="(max-width: 1024px) 100vw, 42vw"
                    className="object-cover object-center"
                    unoptimized={isCloudinaryUrl(storyImage)}
                  />
                </div>
              </div>

              <div className="lg:col-span-7 order-1 lg:order-2 space-y-5 max-w-2xl">
                <span className="text-xs font-bold uppercase tracking-widest text-[#C86D51]">
                  The BentoBabu Story
                </span>
                <h2 className="font-serif text-2xl sm:text-4xl font-bold text-[#2B432B] leading-tight">
                  A Better Way to Enjoy Everyday Food
                </h2>
                <div className="space-y-4 text-sm sm:text-base text-[#241C1A]/85 leading-relaxed">
                  <p>
                    BentoBabu was created around a simple idea: healthy food should never feel
                    boring or complicated.
                  </p>
                  <p>
                    We want to make everyday eating more enjoyable through thoughtfully prepared
                    meals that bring together flavour, convenience and a balanced approach to food.
                  </p>
                  <p>
                    From wholesome bowls to refreshing smoothies and fruit boxes, BentoBabu is
                    about making better food choices a more enjoyable part of everyday life.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Section 3: Our Food Philosophy */}
        <section className="py-14 sm:py-20 bg-[#F3EFE6] border-y border-[#E5DFC5]/80">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="max-w-2xl mx-auto text-center space-y-3 mb-10 sm:mb-14">
              <span className="text-xs font-bold uppercase tracking-widest text-[#C86D51]">
                Our Food Philosophy
              </span>
              <h2 className="font-serif text-2xl sm:text-4xl font-bold text-[#2B432B]">
                Food That Makes You Feel Good
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 lg:gap-8">
              {PHILOSOPHY_PRINCIPLES.map((item) => (
                <div
                  key={item.number}
                  className="bg-[#FBF9F6] rounded-3xl p-7 sm:p-8 border border-[#E5DFC5] shadow-xs space-y-4"
                >
                  <div className="inline-flex items-center justify-center w-10 h-10 rounded-2xl bg-[#2B432B] text-[#DFC89B] font-serif text-sm font-bold">
                    {item.number}
                  </div>
                  <h3 className="font-serif text-xl font-bold text-[#241C1A]">
                    {item.title}
                  </h3>
                  <p className="text-sm text-[#241C1A]/80 leading-relaxed">
                    {item.description}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Section 4: Our Approach to Quality */}
        <section className="py-14 sm:py-20 bg-[#2B432B] text-[#FBF9F6]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
              <div className="lg:col-span-6 space-y-6">
                <div className="space-y-3">
                  <span className="text-xs font-bold uppercase tracking-widest text-[#DFC89B]">
                    Our Approach to Quality
                  </span>
                  <h2 className="font-serif text-2xl sm:text-4xl font-bold text-white">
                    Care in Every Detail
                  </h2>
                </div>

                <ul className="space-y-4">
                  {QUALITY_PILLARS.map((pillar) => (
                    <li
                      key={pillar.title}
                      className="flex items-start gap-3.5 bg-[#243324]/70 rounded-2xl p-4 border border-[#354B35]"
                    >
                      <CheckCircle2 className="w-5 h-5 text-[#DFC89B] shrink-0 mt-0.5" />
                      <div>
                        <h3 className="text-sm font-semibold text-white">{pillar.title}</h3>
                        <p className="text-xs sm:text-sm text-[#B5C4B1] leading-relaxed mt-0.5">
                          {pillar.detail}
                        </p>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="lg:col-span-6">
                <div className="relative aspect-4/3 w-full rounded-3xl overflow-hidden border border-[#DFC89B]/25 bg-[#243324] shadow-xl">
                  <Image
                    src={getOptimizedImageUrl(qualityImage, "detail")}
                    alt="Carefully prepared BentoBabu meal presentation"
                    fill
                    sizes="(max-width: 1024px) 100vw, 50vw"
                    className="object-cover object-center"
                    unoptimized={isCloudinaryUrl(qualityImage)}
                  />
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Section 5: A Note from the Founder */}
        <section className="py-14 sm:py-20 bg-[#FBF9F6]">
          <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="bg-white rounded-3xl border border-[#E5DFC5] shadow-xs p-7 sm:p-10 lg:p-12">
              <div
                className={
                  FOUNDER_PROFILE.imagePath
                    ? "grid grid-cols-1 md:grid-cols-12 gap-8 items-center"
                    : "max-w-3xl mx-auto text-center space-y-5"
                }
              >
                {FOUNDER_PROFILE.imagePath && (
                  <div className="md:col-span-4">
                    <div className="relative aspect-[4/5] w-full max-w-[260px] mx-auto rounded-2xl overflow-hidden border border-[#E5DFC5] bg-[#EDE8DE]">
                      <Image
                        src={FOUNDER_PROFILE.imagePath}
                        alt={`${FOUNDER_PROFILE.name}, Founder of BentoBabu`}
                        fill
                        sizes="(max-width: 768px) 260px, 240px"
                        className="object-cover object-top"
                      />
                    </div>
                  </div>
                )}

                <div className={FOUNDER_PROFILE.imagePath ? "md:col-span-8 space-y-4" : "space-y-4"}>
                  <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-[#C86D51]">
                    <Leaf className="w-3.5 h-3.5" />
                    <span>A Note from the Founder</span>
                  </div>
                  <h2 className="font-serif text-2xl sm:text-3xl font-bold text-[#2B432B]">
                    The Person Behind BentoBabu
                  </h2>
                  <blockquote className="text-sm sm:text-base text-[#241C1A]/85 leading-relaxed italic">
                    &ldquo;{FOUNDER_PROFILE.draftNote}&rdquo;
                  </blockquote>
                  <div className="pt-2 space-y-1">
                    <div className="font-serif text-base font-bold text-[#241C1A]">
                      {FOUNDER_PROFILE.name}
                    </div>
                    <div className="text-xs font-semibold text-[#626F62]">
                      {FOUNDER_PROFILE.role}
                    </div>
                    <div className="text-[11px] text-[#8A9A86]">
                      Draft founder message — pending final approval
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Section 6: What We Bring to Your Table */}
        <section className="py-14 sm:py-20 bg-[#F3EFE6] border-t border-[#E5DFC5]/80">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-10">
              <div className="space-y-2">
                <span className="text-xs font-bold uppercase tracking-widest text-[#C86D51]">
                  What We Bring to Your Table
                </span>
                <h2 className="font-serif text-2xl sm:text-4xl font-bold text-[#2B432B]">
                  Discover the BentoBabu Experience
                </h2>
              </div>
              <Link
                href="/menu"
                className="inline-flex items-center gap-2 text-xs sm:text-sm font-semibold text-[#2B432B] hover:text-[#C86D51] transition-colors w-fit"
              >
                <UtensilsCrossed className="w-4 h-4" />
                <span>Explore Full Menu</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
              {tableOfferings.map((item) => (
                <Link
                  key={item.title}
                  href={item.href}
                  className="group bg-[#FBF9F6] rounded-3xl border border-[#E5DFC5] overflow-hidden shadow-xs hover:shadow-md hover:border-[#2B432B]/40 transition-all flex flex-col"
                >
                  <div className="relative aspect-4/3 w-full bg-[#EDE8DE] overflow-hidden">
                    <Image
                      src={getOptimizedImageUrl(item.image, "card")}
                      alt={item.title}
                      fill
                      sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 25vw"
                      className="object-cover object-center group-hover:scale-103 transition-transform duration-300"
                      unoptimized={isCloudinaryUrl(item.image)}
                    />
                  </div>
                  <div className="p-5 space-y-1.5 flex-1 flex flex-col justify-between">
                    <div>
                      <h3 className="font-serif text-lg font-bold text-[#241C1A] group-hover:text-[#2B432B] transition-colors">
                        {item.title}
                      </h3>
                      <p className="text-xs text-[#241C1A]/75 leading-relaxed mt-1">
                        {item.subtitle}
                      </p>
                    </div>
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#C86D51] pt-3">
                      <span>Browse</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </span>
                  </div>
                </Link>
              ))}
            </div>
          </div>
        </section>

        {/* Section 7: Closing Brand Statement */}
        <section className="py-14 sm:py-20 bg-[#241C1A] text-[#FBF9F6]">
          <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 text-center space-y-5">
            <Image
              src={brandConfig.logo.imagePath}
              alt={brandConfig.name}
              width={140}
              height={70}
              className="h-12 w-auto object-contain mx-auto bg-[#F7F3EA] px-3 py-1.5 rounded-xl"
            />
            <h2 className="font-serif text-3xl sm:text-4xl font-bold text-white">
              Good Food. Better Living.
            </h2>
            <p className="text-sm sm:text-base text-[#DFC89B] leading-relaxed">
              Making better food choices a little more enjoyable, one meal at a time.
            </p>
            <div className="pt-2">
              <Link
                href="/menu"
                className="inline-flex items-center gap-2 px-7 py-3.5 rounded-full bg-[#C86D51] text-white text-xs sm:text-sm font-semibold hover:bg-[#b55f44] transition-colors shadow-sm"
              >
                <span>Order from BentoBabu</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
            </div>
          </div>
        </section>
      </main>

      <Footer />
    </div>
  );
}
