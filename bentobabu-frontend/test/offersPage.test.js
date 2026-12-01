const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const frontendRoot = path.resolve(__dirname, "..");

function read(relPath) {
  return fs.readFileSync(path.join(frontendRoot, relPath), "utf8");
}

test("/offers page fetches genuine public offers and excludes homepage hero image", () => {
  const pageSrc = read("app/offers/page.tsx");

  assert.match(pageSrc, /\/offers\/public/);
  assert.match(pageSrc, /OffersExperience/);
  assert.match(pageSrc, /\/images\/welcome-hero\.webp/);
  assert.match(pageSrc, /photo-1546069901-ba9599a7e63c/);
  assert.doesNotMatch(pageSrc, /TEMPORARY_PREVIEW/i);
  assert.doesNotMatch(pageSrc, /countdown/i);
});

test("OffersExperience renders distinctive hero, coordinated animations, and empty state", () => {
  const componentSrc = read("components/offers/OffersExperience.tsx");

  assert.match(componentSrc, /A Little More Goodness\./);
  assert.match(componentSrc, /A Lot More to Love\./);
  assert.match(
    componentSrc,
    /Discover thoughtfully curated BentoBabu combos, made for better\s+everyday eating\./
  );
  assert.match(componentSrc, /Explore Our Combos/);
  assert.match(componentSrc, /Something Delicious Is Coming\./);
  assert.match(
    componentSrc,
    /We&apos;re thoughtfully preparing our next collection of wholesome\s+combos\. Check back soon\./
  );
  assert.match(componentSrc, /bb-orbit-spin/);
  assert.match(componentSrc, /bb-orbit-counter-spin/);
  assert.match(componentSrc, /orbitalDishes/);
  assert.match(componentSrc, /getCanonicalImageKey/);
  assert.match(componentSrc, /photo-1546069901-ba9599a7e63c/);
  assert.match(componentSrc, /\/images\/placeholder\.png/);
  assert.match(componentSrc, /--bb-delay/);
  assert.match(componentSrc, /bb-reveal/);
  assert.match(componentSrc, /group-hover:scale-105/);
  assert.match(componentSrc, /prefers-reduced-motion: reduce/);
  assert.match(componentSrc, /getOfferBadgeLabel/);
  assert.match(componentSrc, /ProductCard/);
  assert.match(componentSrc, /o\.isFeatured/);
  assert.match(componentSrc, /offer\.imageUrl/);
});

test("globals.css includes coordinated entrance, orbital rotation, and reduced-motion guards", () => {
  const cssSrc = read("app/globals.css");

  assert.match(cssSrc, /bb-animate-fade-up/);
  assert.match(cssSrc, /bb-orbit-spin/);
  assert.match(cssSrc, /bb-orbit-counter-spin/);
  assert.match(cssSrc, /bb-animate-ambient/);
  assert.match(cssSrc, /bb-reveal/);
  assert.match(cssSrc, /prefers-reduced-motion:\s*reduce/);
});

test("Header, Footer, and sitemap expose /offers navigation", () => {
  const headerSrc = read("components/layout/Header.tsx");
  const footerSrc = read("components/layout/Footer.tsx");
  const sitemapSrc = read("app/sitemap.ts");

  assert.match(headerSrc, /href="\/offers"/);
  assert.match(footerSrc, /href="\/offers"/);
  assert.match(sitemapSrc, /\/offers/);
});
