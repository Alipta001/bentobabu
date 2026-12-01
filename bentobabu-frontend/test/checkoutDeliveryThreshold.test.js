const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

test("checkout fallback clientDelivery uses ₹100 item subtotal threshold while keeping checkoutSummary authoritative", () => {
  const checkoutSrc = fs.readFileSync(
    path.resolve(__dirname, "..", "app/checkout/page.tsx"),
    "utf8"
  );

  assert.match(
    checkoutSrc,
    /const clientDelivery\s*=\s*clientSubtotal >= 100 \? 0 : \(serviceability\?\.deliveryFee \?\? 0\)/
  );
  assert.match(
    checkoutSrc,
    /const finalDelivery = checkoutSummary\?\.deliveryCharge \?\? clientDelivery/
  );
});
