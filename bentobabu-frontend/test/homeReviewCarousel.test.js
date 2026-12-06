/**
 * BentoBabu Customer Frontend — Home Page Review Carousel Verification
 */

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const pageSrc = fs.readFileSync(path.join(ROOT, "app", "page.tsx"), "utf8");
const carouselSrc = fs.readFileSync(path.join(ROOT, "components", "home", "ReviewCarousel.tsx"), "utf8");

// 1. Placement immediately before FAQ section
const reviewsIdx = pageSrc.indexOf('<section id="reviews"');
const faqIdx = pageSrc.indexOf('<section id="faq"');
const subscriptionIdx = pageSrc.indexOf("Flexible Corporate & Fitness Plans");
assert.ok(reviewsIdx > -1, "Home page must render #reviews section");
assert.ok(faqIdx > -1, "Home page must preserve #faq section");
assert.ok(subscriptionIdx < reviewsIdx && reviewsIdx < faqIdx, "Review carousel must appear immediately before FAQ");

// 2. Existing FAQ preserved
assert.ok(pageSrc.includes("<FaqAccordion faqs={faqs} />"), "Existing FaqAccordion must remain intact");

// 3. Reuses existing /reviews/product endpoint & blocks preview fallback in production
assert.ok(pageSrc.includes("/reviews/product/"), "Home page must reuse existing product reviews API");
assert.ok(pageSrc.includes("isPreviewPlaceholder: true"), "Temporary preview fallback must be explicitly marked");
assert.ok(
  pageSrc.includes('process.env.NODE_ENV === "development" ? TEMPORARY_PREVIEW_REVIEWS : []'),
  "Preview reviews must be restricted to development only"
);
assert.ok(pageSrc.includes("{reviews.length > 0 && ("), "Section must be hidden when no reviews are available");

// 4. Carousel accessibility, responsiveness, and reduced motion
assert.ok(carouselSrc.includes('aria-roledescription="carousel"'));
assert.ok(carouselSrc.includes('aria-label="Previous reviews"'));
assert.ok(carouselSrc.includes('aria-label="Next reviews"'));
assert.ok(carouselSrc.includes("grid-cols-1 md:grid-cols-2 lg:grid-cols-3"));
assert.ok(carouselSrc.includes("motion-reduce:transition-none"));
assert.ok(carouselSrc.includes("ArrowLeft") && carouselSrc.includes("ArrowRight"));

// 5. Continuous autoplay, hover/touch pause, IntersectionObserver, and duplicate aria-hidden
assert.ok(carouselSrc.includes("requestAnimationFrame"), "Carousel must use requestAnimationFrame for continuous motion");
assert.ok(carouselSrc.includes("cancelAnimationFrame"), "Carousel must clean up animation frame on unmount");
assert.ok(carouselSrc.includes("IntersectionObserver"), "Carousel must pause when off-screen");
assert.ok(carouselSrc.includes("onMouseEnter") && carouselSrc.includes("onMouseLeave"), "Carousel must pause/resume on hover");
assert.ok(carouselSrc.includes("onTouchStart") && carouselSrc.includes("onTouchEnd"), "Carousel must handle mobile touch gestures");
assert.ok(carouselSrc.includes("touch-pan-y"), "Carousel must allow vertical page scrolling on mobile");
assert.ok(carouselSrc.includes("prefers-reduced-motion: reduce"), "Carousel must respect prefers-reduced-motion");
assert.ok(carouselSrc.includes("ariaHidden={isDuplicate}"), "Duplicate loop slides must be aria-hidden");

// 6. Homepage overall rating integration
assert.ok(pageSrc.includes("/reviews/summary"), "Homepage must fetch genuine store-wide review summary");
assert.ok(pageSrc.includes("Rated by our customers"), "Homepage must render trustworthy rating label");
assert.ok(pageSrc.includes("Verified customer ratings appear here as orders are reviewed."), "Zero-review state must render truthful message");

console.log("✅ [PASS] Home Page Review Carousel placement, autoplay, rating, data integrity, and accessibility verified.");
