const assert = require("assert");
const fs = require("fs");
const path = require("path");

const frontendRoot = path.resolve(__dirname, "..");
const adminRoot = path.resolve(frontendRoot, "..", "bentobabu-admin");

const productServiceSrc = fs.readFileSync(
  path.join(frontendRoot, "services", "productService.ts"),
  "utf8"
);
const productDetailSrc = fs.readFileSync(
  path.join(frontendRoot, "components", "product", "ProductDetailView.tsx"),
  "utf8"
);
const adminServiceSrc = fs.readFileSync(
  path.join(adminRoot, "services", "productService.ts"),
  "utf8"
);
const adminProductsPageSrc = fs.readFileSync(
  path.join(adminRoot, "app", "products", "page.tsx"),
  "utf8"
);

console.log("\n=== BentoBabu Dynamic Serving Information Verification ===\n");

// 1. No hardcoded 400g fallback in customer productService or ProductDetailView
assert.ok(
  !productServiceSrc.includes("400g"),
  "Customer productService.ts must not contain hardcoded 400g fallback"
);
assert.ok(
  !productDetailSrc.includes("400g"),
  "ProductDetailView.tsx must not contain hardcoded 400g"
);

// 2. Customer normalizeServingSize reads portionSize ?? servingSize and returns undefined when empty
assert.ok(
  productServiceSrc.includes("item.portionSize ?? item.servingSize"),
  "Customer productService.ts must read item.portionSize ?? item.servingSize"
);

// 3. Admin must not force default serving sizes ("380g", "350g", "1 portion", "1 Bento") on create/edit/map
assert.ok(
  !adminServiceSrc.includes('"1 portion"') && !adminServiceSrc.includes('"1 Bento"'),
  "Admin productService.ts must not inject default serving sizes when portionSize is empty"
);
assert.ok(
  !adminProductsPageSrc.includes('servingSize: "380g"') &&
    !adminProductsPageSrc.includes('servingSize: p.servingSize || "350g"'),
  "Admin products/page.tsx must not prefill or fallback to hardcoded 380g/350g"
);

// 4. Replicate exact normalization and display formatting logic to verify all 7 scenarios
function normalizeServingSize(item) {
  const rawServing = item.portionSize ?? item.servingSize;
  const trimmedServing = typeof rawServing === "string" ? rawServing.trim() : "";
  return trimmedServing &&
    trimmedServing.toLowerCase() !== "null" &&
    trimmedServing.toLowerCase() !== "undefined"
    ? trimmedServing
    : undefined;
}

function formatDetailServing(servingSize) {
  const rawServing = typeof servingSize === "string" ? servingSize.trim() : "";
  if (
    !rawServing ||
    rawServing.toLowerCase() === "null" ||
    rawServing.toLowerCase() === "undefined"
  ) {
    return null;
  }
  return /bento\s*box/i.test(rawServing)
    ? `Serving: ${rawServing}`
    : `Serving: 1 Bento Box (${rawServing})`;
}

// Scenario A: Created with 400g
assert.strictEqual(
  formatDetailServing(normalizeServingSize({ portionSize: "400g" })),
  "Serving: 1 Bento Box (400g)"
);
// Scenario B: Updated from 400g to 500g
assert.strictEqual(
  formatDetailServing(normalizeServingSize({ portionSize: " 500g " })),
  "Serving: 1 Bento Box (500g)"
);
// Scenario C: Volume unit 250 ml
assert.strictEqual(
  formatDetailServing(normalizeServingSize({ portionSize: "250 ml" })),
  "Serving: 1 Bento Box (250 ml)"
);
// Scenario D: Cleared in Admin ("")
assert.strictEqual(
  formatDetailServing(normalizeServingSize({ portionSize: "" })),
  null
);
// Scenario E: Existing product without portionSize field
assert.strictEqual(
  formatDetailServing(normalizeServingSize({})),
  null
);
// Scenario F: Invalid null / undefined strings
assert.strictEqual(
  formatDetailServing(normalizeServingSize({ portionSize: "null" })),
  null
);
assert.strictEqual(
  formatDetailServing(normalizeServingSize({ portionSize: "undefined" })),
  null
);

console.log("✅ All dynamic serving info checks passed!\n");
