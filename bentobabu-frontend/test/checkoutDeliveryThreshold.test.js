const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

function loadDeliveryThresholdHelper() {
  const tsPath = path.resolve(
    __dirname,
    "..",
    "utils/deliveryThresholdNotice.ts"
  );
  const tsSource = fs.readFileSync(tsPath, "utf8");
  const { outputText } = ts.transpileModule(tsSource, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  });
  const mod = { exports: {} };
  const fn = new Function("exports", "module", outputText);
  fn(mod.exports, mod);
  return mod.exports;
}

const { getDeliveryThresholdNotice } = loadDeliveryThresholdHelper();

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
  // Uses pre-discount item subtotal (finalSubtotal), not discounted finalTotal
  assert.match(
    checkoutSrc,
    /getDeliveryThresholdNotice\(\{[\s\S]*itemSubtotal:\s*finalSubtotal/
  );
});

test("getDeliveryThresholdNotice handles below, at, and above threshold orders", () => {
  const below = getDeliveryThresholdNotice({
    serviceable: true,
    deliveryFee: 40,
    freeDeliveryThreshold: 499,
    itemSubtotal: 459,
  });
  assert.equal(below.unlocked, false);
  assert.equal(below.remainingAmount, 40);
  assert.equal(below.headline, "Add ₹40 more to unlock free delivery");
  assert.equal(
    below.description,
    "Free delivery on orders of ₹499 or above. A delivery charge of ₹40 applies to orders below ₹499."
  );

  const exact = getDeliveryThresholdNotice({
    serviceable: true,
    deliveryFee: 40,
    freeDeliveryThreshold: 499,
    itemSubtotal: 499,
  });
  assert.equal(exact.unlocked, true);
  assert.equal(exact.remainingAmount, 0);
  assert.equal(exact.headline, "You've unlocked free delivery!");

  const above = getDeliveryThresholdNotice({
    serviceable: true,
    deliveryFee: 40,
    freeDeliveryThreshold: 499,
    itemSubtotal: 650,
  });
  assert.equal(above.unlocked, true);
  assert.equal(above.remainingAmount, 0);
});

test("getDeliveryThresholdNotice updates when switching PIN/zone and hides when threshold/fee is absent", () => {
  const zoneA = getDeliveryThresholdNotice({
    serviceable: true,
    deliveryFee: 20,
    freeDeliveryThreshold: 120,
    itemSubtotal: 150,
  });
  assert.equal(zoneA.unlocked, true);

  const zoneC = getDeliveryThresholdNotice({
    serviceable: true,
    deliveryFee: 40,
    freeDeliveryThreshold: 200,
    itemSubtotal: 150,
  });
  assert.equal(zoneC.unlocked, false);
  assert.equal(zoneC.remainingAmount, 50);

  assert.equal(
    getDeliveryThresholdNotice({
      serviceable: true,
      deliveryFee: 30,
      freeDeliveryThreshold: undefined,
      itemSubtotal: 80,
    }),
    null
  );

  assert.equal(
    getDeliveryThresholdNotice({
      serviceable: true,
      deliveryFee: 0,
      freeDeliveryThreshold: 120,
      itemSubtotal: 80,
    }),
    null
  );

  assert.equal(
    getDeliveryThresholdNotice({
      serviceable: false,
      deliveryFee: 30,
      freeDeliveryThreshold: 120,
      itemSubtotal: 80,
    }),
    null
  );
});
