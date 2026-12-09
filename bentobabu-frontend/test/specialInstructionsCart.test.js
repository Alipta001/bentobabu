const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");

function loadCartSliceWithStorage(initialStorage = {}) {
  const storageMap = new Map(Object.entries(initialStorage));
  const mockLocalStorage = {
    getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
    setItem: (k, v) => storageMap.set(k, String(v)),
    removeItem: (k) => storageMap.delete(k),
  };
  global.localStorage = mockLocalStorage;
  global.window = {
    localStorage: mockLocalStorage,
  };

  const slicePath = path.resolve(__dirname, "..", "store", "cartSlice.ts");
  const tsSource = fs.readFileSync(slicePath, "utf8");
  const { outputText } = ts.transpileModule(tsSource, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  });

  const mod = new Module(slicePath, module);
  mod.filename = slicePath;
  const origLoad = Module._load;
  Module._load = function (request) {
    if (request === "@reduxjs/toolkit") {
      return {
        createSlice: ({ initialState, reducers }) => {
          const actions = {};
          for (const key of Object.keys(reducers)) {
            actions[key] = (payload) => ({ type: `cart/${key}`, payload });
          }
          const reducer = (state = initialState, action) => {
            const name = action?.type?.replace(/^cart\//, "");
            if (!name || !reducers[name]) return state;
            const draft = structuredClone(state);
            reducers[name](draft, action);
            return draft;
          };
          return { actions, reducer };
        },
      };
    }
    return origLoad.apply(this, arguments);
  };

  try {
    mod._compile(outputText, slicePath);
  } finally {
    Module._load = origLoad;
  }

  return { slice: mod.exports, storageMap };
}

const sampleProductA = { id: "p1", name: "Oats Bowl", price: 150, slug: "oats-bowl" };
const sampleProductB = { id: "p2", name: "Banana Sandwich", price: 120, slug: "banana-sandwich" };

test("cartSlice manages item-level specialInstructions across items, variants, and localStorage refresh", () => {
  const { slice, storageMap } = loadCartSliceWithStorage();
  const reducer = slice.cartSlice.reducer;
  const { addToCart, updateItemInstructions, hydrateCart } = slice;

  // 1. Add item without instructions
  let state = reducer(undefined, addToCart({ product: sampleProductA, quantity: 1, variantId: "v1" }));
  assert.equal(state.items.length, 1);
  assert.equal(state.items[0].specialInstructions, undefined);

  // 2. Add second variant of same product & another product
  state = reducer(state, addToCart({ product: sampleProductA, quantity: 1, variantId: "v2" }));
  state = reducer(state, addToCart({ product: sampleProductB, quantity: 2 }));
  assert.equal(state.items.length, 3);

  // 3. Update instructions independently
  state = reducer(
    state,
    updateItemInstructions({ productId: "p1", variantId: "v1", specialInstructions: "  Add a little sugar  " })
  );
  state = reducer(
    state,
    updateItemInstructions({ productId: "p1", variantId: "v2", specialInstructions: "Keep nuts separate" })
  );
  state = reducer(
    state,
    updateItemInstructions({ productId: "p2", specialInstructions: "Do not add chocolate" })
  );

  assert.equal(state.items[0].specialInstructions, "Add a little sugar");
  assert.equal(state.items[1].specialInstructions, "Keep nuts separate");
  assert.equal(state.items[2].specialInstructions, "Do not add chocolate");

  // 4. Clear instruction on v1
  state = reducer(
    state,
    updateItemInstructions({ productId: "p1", variantId: "v1", specialInstructions: "   " })
  );
  assert.equal(state.items[0].specialInstructions, "");
  assert.equal(state.items[1].specialInstructions, "Keep nuts separate");

  // 5. Persistence across refresh via hydrateCart
  assert.ok(storageMap.has(slice.CART_STORAGE_KEY));
  const refreshedState = reducer(undefined, hydrateCart());
  assert.equal(refreshedState.items[1].specialInstructions, "Keep nuts separate");
  assert.equal(refreshedState.items[2].specialInstructions, "Do not add chocolate");
});

test("cartSlice hydrates legacy localStorage cart data without specialInstructions safely", () => {
  const legacyPayload = JSON.stringify({
    items: [{ product: sampleProductA, quantity: 2, variantId: null }],
    appliedCoupon: null,
    deliverySlot: "Immediate (35-45 mins)",
    deliveryNotes: "",
  });
  const { slice } = loadCartSliceWithStorage({ bb_cart_state_v1: legacyPayload });
  const hydrated = slice.cartSlice.reducer(undefined, slice.hydrateCart());
  assert.equal(hydrated.items.length, 1);
  assert.equal(hydrated.items[0].quantity, 2);
  assert.equal(hydrated.items[0].specialInstructions, undefined);
});

function loadCartServiceWithMockClient(mockApiClient) {
  const servicePath = path.resolve(__dirname, "..", "services", "cartService.ts");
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
    if (request === "@/api/axios/axios") return { __esModule: true, default: mockApiClient };
    if (request === "@/api/endPoints/endPoints") {
      return {
        API_ENDPOINTS: {
          CART: {
            GET: "/cart",
            MERGE: "/cart/merge",
            ADD_ITEM: "/cart/items",
            ADD_ITEMS_BULK: "/cart/items/bulk",
            UPDATE_ITEM: (id) => `/cart/items/${id}`,
            REMOVE_ITEM: (id) => `/cart/items/${id}`,
          },
        },
      };
    }
    if (request === "./productService") {
      return { normalizeProduct: (p) => ({ id: p.id || p._id || "", ...p }) };
    }
    return origLoad.apply(this, arguments);
  };

  try {
    mod._compile(outputText, servicePath);
  } finally {
    Module._load = origLoad;
  }

  return mod.exports.cartService;
}

test("cartService.mergeCart omits undefined specialInstructions and preserves explicit empty or non-empty strings", async () => {
  const capturedPayloads = [];
  const cartService = loadCartServiceWithMockClient({
    post: async (url, payload) => {
      capturedPayloads.push({ url, payload });
      return { data: { success: true, data: { items: [], itemTotal: 0 } } };
    },
    get: async () => ({ data: { success: true, data: { items: [], itemTotal: 0 } } }),
  });

  await cartService.mergeCart([
    { product: { id: "p1", name: "Oats Bowl", price: 150, slug: "oats-bowl" }, quantity: 2, variantId: "v1" },
    { product: { id: "p2", name: "Banana Sandwich", price: 120, slug: "banana-sandwich" }, quantity: 1, variantId: null, specialInstructions: "" },
    { product: { id: "p3", name: "Quinoa Salad", price: 180, slug: "quinoa-salad" }, quantity: 3, variantId: "v3", specialInstructions: "Keep dressing separate" },
  ]);

  assert.equal(capturedPayloads.length, 1);
  assert.equal(capturedPayloads[0].url, "/cart/merge");
  const sentItems = capturedPayloads[0].payload.items;
  assert.equal(sentItems.length, 3);

  // 1. Undefined instruction: property is omitted
  assert.equal(Object.prototype.hasOwnProperty.call(sentItems[0], "specialInstructions"), false);
  assert.equal(sentItems[0].productId, "p1");
  assert.equal(sentItems[0].quantity, 2);
  assert.equal(sentItems[0].variantId, "v1");

  // 2. Explicit empty string: property is included as ""
  assert.equal(Object.prototype.hasOwnProperty.call(sentItems[1], "specialInstructions"), true);
  assert.equal(sentItems[1].specialInstructions, "");
  assert.equal(sentItems[1].productId, "p2");
  assert.equal(sentItems[1].quantity, 1);
  assert.equal(sentItems[1].variantId, undefined);

  // 3. Non-empty string: property is included unchanged
  assert.equal(sentItems[2].specialInstructions, "Keep dressing separate");
  assert.equal(sentItems[2].productId, "p3");
  assert.equal(sentItems[2].quantity, 3);
  assert.equal(sentItems[2].variantId, "v3");
});

function loadUseCartSyncHarness({ slice, mockCartService, user = { id: "u1" } }) {
  const hookPath = path.resolve(__dirname, "..", "hooks", "useCartSync.ts");
  const tsSource = fs.readFileSync(hookPath, "utf8");
  const { outputText } = ts.transpileModule(tsSource, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  });

  let state = slice.cartSlice.reducer(
    undefined,
    slice.addToCart({ product: sampleProductA, quantity: 1, variantId: "v1" })
  );
  state = slice.cartSlice.reducer(
    state,
    slice.addToCart({ product: sampleProductA, quantity: 1, variantId: "v2" })
  );
  state = slice.cartSlice.reducer(
    state,
    slice.addToCart({ product: sampleProductB, quantity: 1 })
  );

  const dispatch = (action) => {
    state = slice.cartSlice.reducer(state, action);
    return action;
  };

  const mod = new Module(hookPath, module);
  mod.filename = hookPath;
  const origLoad = Module._load;
  Module._load = function (request) {
    if (request === "react") {
      return { useEffect: () => {}, useCallback: (fn) => fn };
    }
    if (request === "@/store/hooks") {
      return {
        useAppDispatch: () => dispatch,
        useAppSelector: (selector) => selector({ cart: state }),
      };
    }
    if (request === "@/store/cartSlice") {
      return slice;
    }
    if (request === "@/services/cartService") {
      return { cartService: mockCartService };
    }
    if (request === "./useQueries") {
      return { useUserProfile: () => ({ data: user }) };
    }
    if (request === "@/context/AuthContext") {
      return { useAuth: () => ({ status: user ? "authenticated" : "unauthenticated", user }) };
    }
    return origLoad.apply(this, arguments);
  };

  try {
    mod._compile(outputText, hookPath);
  } finally {
    Module._load = origLoad;
  }

  return {
    useCartSync: mod.exports.useCartSync,
    getState: () => state,
  };
}

test("useCartSync.setItemInstructions updates Redux/localStorage, syncs backend, isolates items, and guards against stale failures", async () => {
  const { slice, storageMap } = loadCartSliceWithStorage();
  const backendCalls = [];

  let rejectFirst = null;
  let resolveSecond = null;

  const mockCartService = {
    updateInstructions: (productId, specialInstructions, variantId) => {
      backendCalls.push({ productId, specialInstructions, variantId });
      if (specialInstructions === "First stale note") {
        return new Promise((_, reject) => {
          rejectFirst = reject;
        });
      }
      if (specialInstructions === "Latest note") {
        return new Promise((resolve) => {
          resolveSecond = resolve;
        });
      }
      if (specialInstructions === "Trigger error") {
        return Promise.reject(new Error("Network error"));
      }
      return Promise.resolve({ items: [], itemTotal: 0 });
    },
  };

  const { useCartSync, getState } = loadUseCartSyncHarness({ slice, mockCartService });
  const hook = useCartSync();

  // 1, 2, 3, 5: Immediate Redux update, localStorage persistence, backend args, variant isolation
  await hook.setItemInstructions("p1", "  Add sugar\nNo ice  ", "v1");
  await hook.setItemInstructions("p2", "No onions");

  assert.equal(getState().items[0].specialInstructions, "Add sugar\nNo ice");
  assert.equal(getState().items[1].specialInstructions, undefined);
  assert.equal(getState().items[2].specialInstructions, "No onions");
  assert.equal(backendCalls[0].productId, "p1");
  assert.equal(backendCalls[0].variantId, "v1");
  assert.equal(backendCalls[0].specialInstructions, "Add sugar\nNo ice");
  assert.equal(backendCalls[1].productId, "p2");
  assert.equal(backendCalls[1].specialInstructions, "No onions");

  const persisted = JSON.parse(storageMap.get(slice.CART_STORAGE_KEY));
  assert.equal(persisted.items[0].specialInstructions, "Add sugar\nNo ice");
  assert.equal(persisted.items[2].specialInstructions, "No onions");

  // 4: Rapid consecutive updates — stale failure from request 1 must not throw or corrupt newer state
  const pFirst = hook.setItemInstructions("p1", "First stale note", "v2");
  const pSecond = hook.setItemInstructions("p1", "Latest note", "v2");

  assert.equal(getState().items[1].specialInstructions, "Latest note");
  rejectFirst(new Error("Stale network timeout"));
  resolveSecond({ items: [], itemTotal: 0 });
  await pFirst;
  await pSecond;
  assert.equal(getState().items[1].specialInstructions, "Latest note");

  // 6: Latest network failure throws for UI feedback while preserving local Redux/localStorage state
  await assert.rejects(
    () => hook.setItemInstructions("p1", "Trigger error", "v1"),
    /Network error/
  );
  assert.equal(getState().items[0].specialInstructions, "Trigger error");
  const persistedAfterErr = JSON.parse(storageMap.get(slice.CART_STORAGE_KEY));
  assert.equal(persistedAfterErr.items[0].specialInstructions, "Trigger error");
});

test("Cart page renders clear customer note wording and 200-character limit", () => {
  const cartPageSrc = fs.readFileSync(
    path.resolve(__dirname, "..", "app", "cart", "page.tsx"),
    "utf8"
  );
  assert.ok(cartPageSrc.includes("Add a note for this item"));
  assert.ok(cartPageSrc.includes("Add note for this item if you want customization(optional)"));
  assert.ok(cartPageSrc.includes("Edit note"));
  assert.ok(cartPageSrc.includes("e.g. Less sugar, no salt, dressing on the side..."));
  assert.ok(cartPageSrc.includes("Your note will be shared with our kitchen."));
  assert.ok(cartPageSrc.includes("MAX_CHEF_INSTRUCTIONS = 200"));
});
