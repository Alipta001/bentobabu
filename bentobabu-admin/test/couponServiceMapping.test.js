const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");

function loadCouponService(mockClient) {
  const servicePath = path.resolve(__dirname, "..", "services", "couponService.ts");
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
  Module._load = function (request, parent, isMain) {
    if (request === "@/api/axios/axios") {
      return { __esModule: true, default: mockClient };
    }
    if (request === "@/api/endPoints/endPoints") {
      return {
        ADMIN_API_ENDPOINTS: {
          COUPONS: {
            LIST: "/coupons",
            CREATE: "/coupons",
            UPDATE: (id) => `/coupons/${id}`,
          },
        },
      };
    }
    return origLoad.apply(this, arguments);
  };

  try {
    mod._compile(outputText, servicePath);
  } finally {
    Module._load = origLoad;
  }

  return mod.exports.couponService;
}

test("couponService.create sends FIXED for flat and PERCENTAGE for percentage", async () => {
  const calls = [];
  const couponService = loadCouponService({
    post: async (url, body) => {
      calls.push({ url, body });
      return {
        data: {
          success: true,
          data: {
            _id: "c1",
            code: body.code,
            discountType: body.discountType,
            discountValue: body.discountValue,
            expiryDate: body.expiryDate,
            isActive: true,
          },
        },
      };
    },
  });

  const flatRes = await couponService.create({
    code: "flat50",
    discountType: "flat",
    discountValue: 50,
    expiresAt: "2026-12-31",
  });
  assert.equal(calls[0].body.discountType, "FIXED");
  assert.equal(flatRes.discountType, "flat");

  const pctRes = await couponService.create({
    code: "save15",
    discountType: "percentage",
    discountValue: 15,
    expiresAt: "2026-12-31",
  });
  assert.equal(calls[1].body.discountType, "PERCENTAGE");
  assert.equal(pctRes.discountType, "percentage");
});

test("couponService.update sends FIXED for flat and PERCENTAGE for percentage", async () => {
  const calls = [];
  const couponService = loadCouponService({
    patch: async (url, body) => {
      calls.push({ url, body });
      return {
        data: {
          success: true,
          data: {
            _id: "c2",
            code: "UPDATED",
            discountType: body.discountType,
            discountValue: 100,
            expiryDate: "2026-12-31",
            isActive: true,
          },
        },
      };
    },
  });

  await couponService.update("c2", { discountType: "flat" });
  assert.equal(calls[0].body.discountType, "FIXED");

  await couponService.update("c2", { discountType: "percentage" });
  assert.equal(calls[1].body.discountType, "PERCENTAGE");
});

test("couponService.getAll maps FIXED, lowercase fixed, FLAT, and PERCENTAGE accurately", async () => {
  const couponService = loadCouponService({
    get: async () => ({
      data: {
        success: true,
        data: [
          { _id: "1", code: "A", discountType: "FIXED", discountValue: 50, expiryDate: "2026-12-31", isActive: true },
          { _id: "2", code: "B", discountType: "fixed", discountValue: 25, expiryDate: "2026-12-31", isActive: true },
          { _id: "3", code: "C", discountType: "FLAT", discountValue: 30, expiryDate: "2026-12-31", isActive: true },
          { _id: "4", code: "D", discountType: "PERCENTAGE", discountValue: 10, expiryDate: "2026-12-31", isActive: true },
        ],
      },
    }),
  });

  const list = await couponService.getAll();
  assert.equal(list[0].discountType, "flat");
  assert.equal(list[1].discountType, "flat");
  assert.equal(list[2].discountType, "flat");
  assert.equal(list[3].discountType, "percentage");
});
