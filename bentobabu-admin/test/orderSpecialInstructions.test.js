const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");

function loadAdminOrderService() {
  const servicePath = path.resolve(__dirname, "..", "services", "orderService.ts");
  const tsSource = fs.readFileSync(servicePath, "utf8");
  const { outputText } = ts.transpileModule(tsSource, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  });

  const mod = new Module(servicePath, module);
  mod.filename = servicePath;
  const origLoad = Module._load;
  Module._load = function (request) {
    if (request === "@/api/axios/axios") return { __esModule: true, default: {} };
    if (request === "@/api/endPoints/endPoints") return { ADMIN_API_ENDPOINTS: {} };
    return origLoad.apply(this, arguments);
  };

  try {
    mod._compile(outputText, servicePath);
  } finally {
    Module._load = origLoad;
  }
  return mod.exports;
}

test("mapBackendOrder preserves specialInstructions per item and defaults legacy items to empty string", () => {
  const { mapBackendOrder } = loadAdminOrderService();
  const mapped = mapBackendOrder({
    _id: "ord1",
    orderNumber: "BB-1001",
    items: [
      {
        product: "p1",
        productName: "Oats Bowl",
        price: 150,
        quantity: 2,
        subtotal: 300,
        specialInstructions: "Add a little sugar",
      },
      {
        product: "p2",
        productName: "Banana Sandwich",
        price: 120,
        quantity: 1,
        subtotal: 120,
      },
    ],
    subtotal: 420,
    grandTotal: 420,
    deliveryCharge: 0,
    taxAmount: 0,
    couponDiscount: 0,
    orderStatus: "CONFIRMED",
    paymentStatus: "PAID",
    paymentMethod: "RAZORPAY",
    shippingAddress: {
      fullName: "Test",
      phone: "9999999999",
      addressLine: "123 St",
      city: "Kolkata",
      state: "WB",
      pincode: "700120",
    },
    createdAt: "2026-12-09T12:00:00.000Z",
  });

  assert.equal(mapped.items[0].specialInstructions, "Add a little sugar");
  assert.equal(mapped.items[1].specialInstructions, "");
});

test("Admin orders page renders Chef Instruction only when non-empty and never uses dangerouslySetInnerHTML", () => {
  const pageSrc = fs.readFileSync(path.resolve(__dirname, "..", "app", "orders", "page.tsx"), "utf8");
  assert.ok(pageSrc.includes("Chef Instruction"), "Detailed order view must label Chef Instruction");
  assert.ok(pageSrc.includes("item.specialInstructions?.trim()"), "Callout must only render when non-empty");
  assert.ok(pageSrc.includes("Chef Note"), "Order list row/card must show Chef Note indicator");
  assert.equal(pageSrc.includes("dangerouslySetInnerHTML"), false, "Must never use dangerouslySetInnerHTML");
});
