/**
 * BentoBabu Customer Frontend — Cart Logout Clearing & Auth Guard Regression Suite
 */

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const Module = require("module");
const ts = require("typescript");

const ROOT = path.resolve(__dirname, "..");

function transpileTs(filePath) {
  const source = fs.readFileSync(filePath, "utf8");
  return ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
      jsx: ts.JsxEmit.React,
    },
    fileName: filePath,
  }).outputText;
}

function createStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
  };
}

async function runTests() {
  console.log("\n================================================================");
  console.log("   BENTO BABU CUSTOMER — CART LOGOUT & AUTH GUARD TESTS         ");
  console.log("================================================================\n");

  const storage = createStorage();
  global.window = {
    addEventListener: () => {},
    location: { pathname: "/cart" },
  };
  global.document = { cookie: "" };
  global.localStorage = storage;

  let cartGetMock = async () => ({ items: [] });
  let cartMergeMock = async () => ({ items: [] });
  let logoutMock = async () => {
    throw new Error("Network error during logout");
  };

  const origLoad = Module._load;
  const loadedModules = {};

  function loadTsModule(relPath) {
    const absPath = path.join(ROOT, relPath);
    if (loadedModules[absPath]) return loadedModules[absPath].exports;
    const mod = new Module(absPath);
    mod.filename = absPath;
    mod.paths = Module._nodeModulePaths(path.dirname(absPath));
    loadedModules[absPath] = mod;
    const code = transpileTs(absPath);
    mod._compile(code, absPath);
    return mod.exports;
  }

  Module._load = function (request, parent, isMain) {
    if (request === "@/store/cartSlice") return loadTsModule("store/cartSlice.ts");
    if (request === "@/store/hooks") return { useAppDispatch: () => () => {}, useAppSelector: () => [] };
    if (request === "@/services/cartService") {
      return {
        cartService: {
          getCart: (...args) => cartGetMock(...args),
          mergeCart: (...args) => cartMergeMock(...args),
        },
      };
    }
    if (request === "./useQueries" || request === "@/hooks/useQueries") {
      return { useUserProfile: () => ({ data: null }), QUERY_KEYS: { CART: ["cart"], USER_PROFILE: ["userProfile"] } };
    }
    if (request === "@/context/AuthContext") {
      return { useAuth: () => ({ status: "unauthenticated", user: null }) };
    }
    if (request === "@/api/axios/axios") {
      return {
        default: { post: (...args) => logoutMock(...args) },
        clearCsrfToken: () => {},
        bumpAuthGeneration: () => 2,
      };
    }
    if (request === "@/api/endPoints/endPoints") return loadTsModule("api/endPoints/endPoints.ts");
    if (request === "@/types") return {};
    return origLoad.call(this, request, parent, isMain);
  };

  const cartSliceMod = loadTsModule("store/cartSlice.ts");
  const cartReducer = cartSliceMod.default;
  const {
    CART_STORAGE_KEY,
    addToCart,
    clearCart,
    hydrateCart,
    clearPersistedCartStorage,
    selectCartItemCount,
    selectCartItems,
  } = cartSliceMod;
  const { ensureInitialCartSync, resetCartSyncState } = loadTsModule("hooks/useCartSync.ts");
  const { authService } = loadTsModule("services/authService.ts");
  const { buildLoginUrl } = loadTsModule("lib/authRedirect.ts");

  try {
    // 1. Cart items + navbar count clear immediately on clearCart + clearPersistedCartStorage, and stay empty on hydrateCart (refresh)
    let state = cartReducer(undefined, { type: "@@INIT" });
    state = cartReducer(
      state,
      addToCart({
        product: { id: "prod-1", name: "Protein Bowl", price: 299 },
        quantity: 2,
      })
    );
    assert.strictEqual(selectCartItemCount({ cart: state }), 1);
    assert.ok(storage.getItem(CART_STORAGE_KEY), "Cart must be persisted while active");

    state = cartReducer(state, clearCart());
    clearPersistedCartStorage();
    assert.strictEqual(selectCartItemCount({ cart: state }), 0, "Navbar cart count must become 0");
    assert.deepStrictEqual(selectCartItems({ cart: state }), [], "Cart items must be empty");
    assert.strictEqual(storage.getItem(CART_STORAGE_KEY), null, "Persisted cart storage must be removed");

    // Simulate page refresh after logout
    let refreshedState = cartReducer(undefined, { type: "@@INIT" });
    refreshedState = cartReducer(refreshedState, hydrateCart());
    assert.strictEqual(selectCartItemCount({ cart: refreshedState }), 0, "Cart must remain empty after refresh");
    console.log("✅ [PASS] 1. Cart items, navbar count, and persisted storage clear on logout & stay empty after refresh");

    // 2. authService.logout() clears bb_cart_state_v1 and bb_user even when logout API fails
    storage.setItem(CART_STORAGE_KEY, JSON.stringify({ items: [{ product: { id: "p1" }, quantity: 1 }] }));
    storage.setItem("bb_user", JSON.stringify({ id: "u1" }));
    await authService.logout();
    assert.strictEqual(storage.getItem(CART_STORAGE_KEY), null, "Cart storage cleared even on failed logout API");
    assert.strictEqual(storage.getItem("bb_user"), null, "User storage cleared even on failed logout API");
    console.log("✅ [PASS] 2. Logout clears persisted cart even if logout API fails");

    // 3. Delayed async cart API response arriving after logout cannot restore old items
    resetCartSyncState();
    let resolveDelayedCart;
    cartGetMock = () =>
      new Promise((resolve) => {
        resolveDelayedCart = resolve;
      });

    let syncedItems = [];
    const syncPromise = ensureInitialCartSync(
      "user-1",
      () => [],
      (items) => {
        syncedItems = items;
      }
    );
    // User logs out before delayed GET /cart resolves
    resetCartSyncState();
    resolveDelayedCart({ items: [{ product: { id: "stale-item", name: "Stale" }, quantity: 1 }] });
    await syncPromise;
    assert.deepStrictEqual(syncedItems, [], "Delayed cart API response after logout must be discarded");
    console.log("✅ [PASS] 3. Stale async cart API response arriving after logout cannot restore old items");

    // 4. Another customer logging in on same browser only loads their own cart (no cross-account leakage)
    let mergeCalled = false;
    cartMergeMock = async () => {
      mergeCalled = true;
      return { items: [] };
    };
    cartGetMock = async () => ({
      items: [{ product: { id: "user2-item", name: "User 2 Meal", price: 199 }, quantity: 1 }],
    });
    let user2Items = [];
    await ensureInitialCartSync(
      "user-2",
      () => [],
      (items) => {
        user2Items = items;
      }
    );
    assert.strictEqual(mergeCalled, false, "Must not merge previous user's items into user-2");
    assert.strictEqual(user2Items.length, 1);
    assert.strictEqual(user2Items[0].product.id, "user2-item");
    console.log("✅ [PASS] 4. New customer login on same browser loads only their own cart");

    // 5. Cart page auth protection & return URL
    assert.strictEqual(buildLoginUrl("/cart"), "/login?returnTo=%2Fcart");
    const cartPageSrc = fs.readFileSync(path.join(ROOT, "app", "cart", "page.tsx"), "utf8");
    const authContextSrc = fs.readFileSync(path.join(ROOT, "context", "AuthContext.tsx"), "utf8");
    assert.ok(cartPageSrc.includes("useAuth()"), "CartPage must check AuthContext");
    assert.ok(cartPageSrc.includes('buildLoginUrl("/cart")'), "CartPage must redirect unauthenticated users to /login?returnTo=%2Fcart");
    assert.ok(cartPageSrc.includes('status !== "authenticated"'), "CartPage must not render cart items until authenticated");
    assert.ok(authContextSrc.includes("clearCartAndSessionCaches"), "AuthContext must clear cart and caches on logout/auth failure");
    console.log("✅ [PASS] 5. Unauthenticated /cart access redirects to /login?returnTo=%2Fcart and hides cart contents");

    // 6. Navbar cart button shows Login Required popup for guests and navigates directly for authenticated users
    const headerSrc = fs.readFileSync(path.join(ROOT, "components", "layout", "Header.tsx"), "utf8");
    assert.ok(headerSrc.includes("showCartLoginModal"), "Header must manage showCartLoginModal state");
    assert.ok(headerSrc.includes('if (status !== "authenticated" || !user)'), "Header cart click must gate on authenticated user");
    assert.ok(headerSrc.includes("e.preventDefault()"), "Header cart click must prevent immediate navigation for guests");
    assert.ok(headerSrc.includes("Login Required"), "Modal must show Login Required title");
    assert.ok(
      headerSrc.includes("Please log in first to access your cart and manage your items."),
      "Modal must show required login message"
    );
    assert.ok(headerSrc.includes("Continue to Login"), "Modal must provide Continue to Login action");
    assert.ok(headerSrc.includes("Cancel"), "Modal must provide Cancel action");
    assert.ok(headerSrc.includes("router.push(cartLoginHref)"), "Continue to Login must navigate to /login?returnTo=%2Fcart");
    assert.ok(!headerSrc.includes("alert(") && !headerSrc.includes("confirm("), "Must not use browser alert() or confirm()");
    console.log("✅ [PASS] 6. Navbar Cart Login Required popup behavior verified");

    console.log("\nALL CART LOGOUT & AUTH GUARD TESTS PASSED\n");
  } finally {
    Module._load = origLoad;
  }
}

runTests().catch((err) => {
  console.error("CART LOGOUT & AUTH GUARD TEST FAILURE:", err);
  process.exit(1);
});
