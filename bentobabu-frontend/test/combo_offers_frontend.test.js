const assert = require("assert");
const fs = require("fs");
const path = require("path");

const frontendRoot = path.resolve(__dirname, "..");

const comboSectionSrc = fs.readFileSync(
  path.join(frontendRoot, "components", "home", "ComboOffersSection.tsx"),
  "utf8"
);
const homePageSrc = fs.readFileSync(path.join(frontendRoot, "app", "page.tsx"), "utf8");
const menuPageSrc = fs.readFileSync(path.join(frontendRoot, "app", "menu", "page.tsx"), "utf8");
const cartServiceSrc = fs.readFileSync(path.join(frontendRoot, "services", "cartService.ts"), "utf8");
const cartSliceSrc = fs.readFileSync(path.join(frontendRoot, "store", "cartSlice.ts"), "utf8");
const useCartSyncSrc = fs.readFileSync(path.join(frontendRoot, "hooks", "useCartSync.ts"), "utf8");
const endpointsSrc = fs.readFileSync(
  path.join(frontendRoot, "api", "endPoints", "endPoints.ts"),
  "utf8"
);

console.log("\n=== BentoBabu Phase 3 Customer Combo Offers Verification ===\n");

// 1. Homepage and Menu integration
assert.ok(homePageSrc.includes("<ComboOffersSection"), "HomePage must render ComboOffersSection");
assert.ok(menuPageSrc.includes("<ComboOffersSection"), "MenuPage must render ComboOffersSection");

// 2. Public offers API consumption & dynamic rendering
assert.ok(comboSectionSrc.includes(".getPublicOffers()"), "ComboOffersSection must fetch public offers");
assert.ok(comboSectionSrc.includes('offer.offerType !== "COMBO"'), "Must filter for COMBO offers");
assert.ok(comboSectionSrc.includes("cfg.originalCombinedPrice"), "Must display originalCombinedPrice");
assert.ok(comboSectionSrc.includes("cfg.comboPrice"), "Must display comboPrice");
assert.ok(comboSectionSrc.includes("cfg.customerSavings"), "Must display customerSavings");
assert.ok(comboSectionSrc.includes("Add Combo to Cart"), "Must render Add Combo to Cart CTA");
assert.ok(comboSectionSrc.includes("submittingOfferId === offer.id"), "Must prevent duplicate submissions while pending");
assert.ok(comboSectionSrc.includes("getOptimizedImageUrl"), "Must use existing image helper");

// 3. Authenticated atomic bulk cart flow
assert.ok(endpointsSrc.includes('ADD_ITEMS_BULK: "/cart/items/bulk"'), "Must define ADD_ITEMS_BULK endpoint");
assert.ok(cartServiceSrc.includes("async addItemsBulk("), "cartService must expose addItemsBulk");
assert.ok(cartServiceSrc.includes("API_ENDPOINTS.CART.ADD_ITEMS_BULK"), "addItemsBulk must call /cart/items/bulk");

// 4. useCartSync & cartSlice atomic guest vs authenticated flow
assert.ok(cartSliceSrc.includes("addManyToCart:"), "cartSlice must define atomic addManyToCart reducer");
assert.ok(useCartSyncSrc.includes("addComboItems"), "useCartSync must expose addComboItems");
assert.ok(useCartSyncSrc.includes("cartService.addItemsBulk"), "Authenticated addComboItems must call cartService.addItemsBulk");
assert.ok(useCartSyncSrc.includes("dispatch(setCartItems(result.items))"), "Authenticated addComboItems must update Redux from server response");
assert.ok(useCartSyncSrc.includes("dispatch(localAddManyToCart({ items }))"), "Guest addComboItems must update local Redux cart atomically");

console.log("✅ All Phase 3 customer combo offers checks passed!\n");
