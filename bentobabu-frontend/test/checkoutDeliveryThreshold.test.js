const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

test("checkout fallback clientDelivery uses per-zone freeDeliveryThreshold (default ₹100) while keeping checkoutSummary authoritative", () => {
  const checkoutSrc = fs.readFileSync(
    path.resolve(__dirname, "..", "app/checkout/page.tsx"),
    "utf8"
  );

  assert.match(
    checkoutSrc,
    /const zoneFreeThreshold = serviceability\?\.freeDeliveryThreshold \?\? 100/
  );
  assert.match(
    checkoutSrc,
    /const clientDelivery =\s*clientSubtotal >= zoneFreeThreshold \? 0 : \(serviceability\?\.deliveryFee \?\? 0\)/
  );
  assert.match(
    checkoutSrc,
    /const finalDelivery = checkoutSummary\?\.deliveryCharge \?\? clientDelivery/
  );
});
