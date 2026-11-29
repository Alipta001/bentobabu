/**
 * BentoBabu — Phase 1 Frontend Performance Verification Suite
 * Covers:
 * - F1: useCartSync() deduplication (12 ProductCards -> <= 1 initial cart sync)
 * - F3: Next.js loading.tsx boundaries
 * - F8: React Query staleTime & refetchOnWindowFocus configuration
 * - F10: Header.tsx removal of render-time setState
 */

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const Module = require("module");
const ts = require("typescript");

const FRONTEND_ROOT = path.resolve(__dirname, "..");
const ADMIN_ROOT = path.resolve(FRONTEND_ROOT, "..", "bentobabu-admin");

function loadTranspiledModule(filePath, mocks) {
  const source = fs.readFileSync(filePath, "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
    fileName: filePath,
  });

  const mod = new Module(filePath);
  mod.filename = filePath;
  mod.paths = Module._nodeModulePaths(path.dirname(filePath));

  const originalRequire = mod.require.bind(mod);
  mod.require = function patchedRequire(id) {
    if (Object.prototype.hasOwnProperty.call(mocks, id)) {
      return mocks[id];
    }
    return originalRequire(id);
  };

  mod._compile(outputText, filePath);
  return mod.exports;
}

async function runF1Tests() {
  let getCartCalls = 0;
  let mergeCartCalls = 0;
  let currentUser = { id: "user-123" };
  let currentCartItems = [];
  const dispatched = [];
  const effects = [];

  let deferredResolve = null;
  let useDeferredGetCart = false;

  const mocks = {
    react: {
      useEffect(fn) {
        effects.push(fn);
      },
      useCallback(fn) {
        return fn;
      },
    },
    "@/store/hooks": {
      useAppDispatch: () => (action) => dispatched.push(action),
      useAppSelector: (selector) =>
        selector({
          cart: {
            items: currentCartItems,
            appliedCoupon: null,
          },
        }),
    },
    "@/store/cartSlice": {
      setCartItems: (items) => ({ type: "cart/setCartItems", payload: items }),
      addToCart: (payload) => ({ type: "cart/addToCart", payload }),
      updateQuantity: (payload) => ({ type: "cart/updateQuantity", payload }),
      removeFromCart: (payload) => ({ type: "cart/removeFromCart", payload }),
      clearCart: () => ({ type: "cart/clearCart" }),
    },
    "@/services/cartService": {
      cartService: {
        getCart: () => {
          getCartCalls += 1;
          if (useDeferredGetCart) {
            return new Promise((resolve) => {
              deferredResolve = resolve;
            });
          }
          return Promise.resolve({ items: [{ productId: "p1", quantity: 1 }] });
        },
        mergeCart: (items) => {
          mergeCartCalls += 1;
          return Promise.resolve({ items });
        },
        addItem: () => Promise.resolve(),
        updateQuantity: () => Promise.resolve(),
        removeItem: () => Promise.resolve(),
        clearCart: () => Promise.resolve(),
      },
    },
    "./useQueries": {
      useUserProfile: () => ({ data: currentUser }),
    },
    "@/types": {},
  };

  const cartSyncMod = loadTranspiledModule(
    path.join(FRONTEND_ROOT, "hooks", "useCartSync.ts"),
    mocks
  );

  const { CartSyncOwner, useCartSync, ensureInitialCartSync, resetCartSyncState } = cartSyncMod;

  // 1. Simulate Providers mounting CartSyncOwner once + 12 ProductCard components calling useCartSync()
  resetCartSyncState();
  getCartCalls = 0;
  mergeCartCalls = 0;
  dispatched.length = 0;
  effects.length = 0;
  currentUser = { id: "user-123" };
  currentCartItems = [];

  CartSyncOwner();
  for (let i = 0; i < 12; i += 1) {
    useCartSync();
  }

  // Only CartSyncOwner should have registered an effect
  assert.strictEqual(effects.length, 1, "Only CartSyncOwner should register an initial sync effect");

  // Simulate React Strict Mode double-invoking the owner effect
  effects[0]();
  effects[0]();
  await new Promise((r) => setTimeout(r, 10));

  assert.strictEqual(
    getCartCalls + mergeCartCalls,
    1,
    `Expected <= 1 initial cart sync across 12 ProductCards + Strict Mode, got ${getCartCalls + mergeCartCalls}`
  );
  assert.strictEqual(getCartCalls, 1, "Expected 1 getCart call for empty local cart");
  assert.strictEqual(dispatched.length, 1, "Expected 1 setCartItems dispatch");

  // 2. Guest user should trigger 0 network requests
  resetCartSyncState();
  getCartCalls = 0;
  mergeCartCalls = 0;
  const guestResult = ensureInitialCartSync(null, () => [], () => {});
  assert.strictEqual(guestResult, null);
  assert.strictEqual(getCartCalls + mergeCartCalls, 0);

  // 3. Authenticated login with local guest cart should trigger 1 mergeCart call
  resetCartSyncState();
  getCartCalls = 0;
  mergeCartCalls = 0;
  const localGuestCart = [{ productId: "meal-1", quantity: 2 }];
  let synced = null;
  await ensureInitialCartSync("user-456", () => localGuestCart, (items) => {
    synced = items;
  });
  assert.strictEqual(mergeCartCalls, 1, "Expected 1 mergeCart call when local cart has items");
  assert.strictEqual(getCartCalls, 0);
  assert.deepStrictEqual(synced, localGuestCart);

  // 4. Logout mid-flight must discard stale response
  resetCartSyncState();
  getCartCalls = 0;
  useDeferredGetCart = true;
  let staleApplied = false;
  const inFlight = ensureInitialCartSync("user-stale", () => [], () => {
    staleApplied = true;
  });
  assert.strictEqual(getCartCalls, 1);

  // User logs out before response returns
  ensureInitialCartSync(null, () => [], () => {});
  deferredResolve({ items: [{ productId: "stale-item", quantity: 99 }] });
  await inFlight;
  assert.strictEqual(staleApplied, false, "Stale cart response after logout must be discarded");
  useDeferredGetCart = false;

  // 5. Verify Providers.tsx mounts CartSyncOwner
  const providersSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, "providers", "Providers.tsx"),
    "utf8"
  );
  assert.ok(
    providersSrc.includes("<CartSyncOwner />"),
    "Providers.tsx must mount <CartSyncOwner /> once"
  );

  console.log("PASS F1: 12 ProductCards + Strict Mode -> 1 initial cart sync (was 12); guest/merge/logout guards verified.");
}

function runF3Tests() {
  const expectedLoadingFiles = [
    path.join(FRONTEND_ROOT, "app", "product", "[slug]", "loading.tsx"),
    path.join(FRONTEND_ROOT, "app", "categories", "[slug]", "loading.tsx"),
    path.join(FRONTEND_ROOT, "app", "orders", "[id]", "loading.tsx"),
    path.join(ADMIN_ROOT, "app", "loading.tsx"),
    path.join(ADMIN_ROOT, "app", "orders", "loading.tsx"),
  ];

  for (const file of expectedLoadingFiles) {
    assert.ok(fs.existsSync(file), `Missing loading boundary: ${file}`);
    const content = fs.readFileSync(file, "utf8");
    assert.ok(
      content.includes("export default function"),
      `Expected default export component in ${file}`
    );
  }

  console.log(`PASS F3: Verified all ${expectedLoadingFiles.length} Next.js loading.tsx boundaries.`);
}

function runF8Tests() {
  const queriesSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, "hooks", "useQueries.ts"),
    "utf8"
  );

  // Ensure 5s staleTime + refetchOnWindowFocus: true are gone from product catalogue hooks
  assert.ok(
    !queriesSrc.includes("staleTime: 5 * 1000"),
    "useQueries.ts should no longer use 5s staleTime on catalogue queries"
  );
  assert.ok(
    !queriesSrc.includes("refetchOnWindowFocus: true"),
    "useQueries.ts should not force refetchOnWindowFocus: true on catalogue queries"
  );

  // Ensure 30s/60s staleTime and refetchOnWindowFocus: false are present
  assert.ok(queriesSrc.includes("staleTime: 30 * 1000"), "Expected 30s staleTime on product hooks");
  assert.ok(queriesSrc.includes("staleTime: 60 * 1000"), "Expected 60s staleTime on category/related hooks");
  assert.ok(queriesSrc.includes("refetchOnWindowFocus: false"), "Expected refetchOnWindowFocus: false");

  // Ensure cart/order freshness & invalidations are preserved
  assert.ok(queriesSrc.includes("staleTime: 10 * 1000"), "Expected useBackendCart 10s staleTime preserved");
  assert.ok(queriesSrc.includes("queryClient.invalidateQueries"), "Expected mutation invalidations preserved");

  console.log("PASS F8: React Query catalogue staleTime (30s/60s), refetchOnWindowFocus: false, and cart/order freshness verified.");
}

function runF10Tests() {
  const headerSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, "components", "layout", "Header.tsx"),
    "utf8"
  );

  assert.ok(
    !headerSrc.includes("prevPathname"),
    "Header.tsx must not track prevPathname for render-time setState"
  );
  assert.ok(
    headerSrc.includes("const mobileMenuOpen = mobileMenuPathname === pathname") &&
      headerSrc.includes("const accountMenuOpen = accountMenuPathname === pathname") &&
      headerSrc.includes("const collectionsDropdownOpen = collectionsDropdownPathname === pathname"),
    "Header.tsx must derive menu open state from pathname without render-time setState"
  );

  console.log("PASS F10: Header.tsx render-time state update removed and replaced with pathname-scoped state.");
}

async function main() {
  await runF1Tests();
  runF3Tests();
  runF8Tests();
  runF10Tests();
  console.log("ALL PHASE 1 PERFORMANCE TESTS PASSED");
}

main().catch((err) => {
  console.error("PHASE 1 TEST FAILURE:", err);
  process.exit(1);
});
