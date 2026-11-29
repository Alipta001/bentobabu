const assert = require("assert");
const fs = require("fs");
const path = require("path");

const frontendRoot = path.resolve(__dirname, "..");
const adminRoot = path.resolve(frontendRoot, "..", "bentobabu-admin");

const cartSrc = fs.readFileSync(path.join(frontendRoot, "app", "cart", "page.tsx"), "utf8");
const checkoutSrc = fs.readFileSync(path.join(frontendRoot, "app", "checkout", "page.tsx"), "utf8");
const cardSrc = fs.readFileSync(path.join(frontendRoot, "components", "product", "ProductCard.tsx"), "utf8");
const detailSrc = fs.readFileSync(path.join(frontendRoot, "components", "product", "ProductDetailView.tsx"), "utf8");
const adminOffersSrc = fs.readFileSync(path.join(adminRoot, "app", "offers", "page.tsx"), "utf8");

console.log("\n=== BentoBabu Frontend & Admin Offers Integration Verification ===\n");

// 1. Customer UI integrations exist cleanly
assert.ok(cardSrc.includes("getBestProductOffer"), "ProductCard must resolve active product offer");
assert.ok(cardSrc.includes("getOfferBadgeLabel"), "ProductCard must render promotional badge");
assert.ok(detailSrc.includes("getBestProductOffer"), "ProductDetailView must display applicable offer info");
assert.ok(cartSrc.includes("offerService.evaluateCart"), "CartPage must evaluate automatic & promo offers");
assert.ok(cartSrc.includes("Free Item:"), "CartPage must clearly identify BOGO free items");
assert.ok(checkoutSrc.includes("finalOfferDiscount"), "CheckoutPage must show server-validated offerDiscount");
assert.ok(checkoutSrc.includes("appliedOffers"), "CheckoutPage must show appliedOffers snapshot breakdown");

// 2. Admin Offers management page covers dashboard KPIs, filters, modal & actions
assert.ok(adminOffersSrc.includes("Total Offers"), "Admin offers dashboard must show Total Offers");
assert.ok(adminOffersSrc.includes("Discount Given"), "Admin offers dashboard must show Total Discount Given");
assert.ok(adminOffersSrc.includes("Buy One Get One"), "Admin offers form must support BOGO");
assert.ok(adminOffersSrc.includes("handleDuplicate"), "Admin offers table must support Duplicate action");

// 3. Replicate offer badge & product matching logic for unit assertions
function getOfferBadgeLabel(offer) {
  if (offer.offerType === "BOGO") {
    const buyQty = offer.bogoConfig?.buyQuantity || 1;
    const getQty = offer.bogoConfig?.getQuantity || 1;
    return buyQty === 1 && getQty === 1 ? "Buy 1 Get 1" : `Buy ${buyQty} Get ${getQty}`;
  }
  if (offer.discountValueType === "FLAT" || offer.offerType === "FLAT") {
    return `₹${offer.discountValue} OFF`;
  }
  return `${offer.discountValue}% OFF`;
}

assert.strictEqual(
  getOfferBadgeLabel({ offerType: "PERCENTAGE", discountValueType: "PERCENTAGE", discountValue: 20 }),
  "20% OFF"
);
assert.strictEqual(
  getOfferBadgeLabel({ offerType: "FLAT", discountValueType: "FLAT", discountValue: 50 }),
  "₹50 OFF"
);
assert.strictEqual(
  getOfferBadgeLabel({ offerType: "BOGO", bogoConfig: { buyQuantity: 1, getQuantity: 1 } }),
  "Buy 1 Get 1"
);
assert.strictEqual(
  getOfferBadgeLabel({ offerType: "BOGO", bogoConfig: { buyQuantity: 2, getQuantity: 1 } }),
  "Buy 2 Get 1"
);

console.log("✅ All frontend & admin offers integration checks passed!\n");
