import { createSlice, PayloadAction } from "@reduxjs/toolkit";
import { CartItem, Product, Coupon } from "@/types";

interface CartState {
  items: CartItem[];
  appliedCoupon: Coupon | null;
  deliverySlot: string;
  deliveryNotes: string;
}

export const CART_STORAGE_KEY = "bb_cart_state_v1";

export const clearPersistedCartStorage = () => {
  if (typeof window !== "undefined") {
    try {
      localStorage.removeItem(CART_STORAGE_KEY);
    } catch {
      // ignore
    }
  }
};

const loadInitialState = (): CartState => {
  if (typeof window !== "undefined") {
    try {
      const stored = localStorage.getItem(CART_STORAGE_KEY);
      if (stored) {
        const parsed = JSON.parse(stored);
        const validItems = Array.isArray(parsed.items)
          ? parsed.items.filter(
              (it: any) => it && it.product && (it.product.id || it.product._id)
            )
          : [];
        return {
          items: validItems,
          appliedCoupon: parsed.appliedCoupon || null,
          deliverySlot: parsed.deliverySlot || "Immediate (35-45 mins)",
          deliveryNotes: parsed.deliveryNotes || "",
        };
      }
    } catch {
      // Fall through to default
    }
  }
  return {
    items: [],
    appliedCoupon: null,
    deliverySlot: "Immediate (35-45 mins)",
    deliveryNotes: "",
  };
};

const saveState = (state: CartState) => {
  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(state));
    } catch {
      // ignore
    }
  }
};

const initialState: CartState = {
  items: [],
  appliedCoupon: null,
  deliverySlot: "Immediate (35-45 mins)",
  deliveryNotes: "",
};

export const cartSlice = createSlice({
  name: "cart",
  initialState,
  reducers: {
    hydrateCart: (state) => {
      const loaded = loadInitialState();
      state.items = loaded.items;
      state.appliedCoupon = loaded.appliedCoupon;
      state.deliverySlot = loaded.deliverySlot;
      state.deliveryNotes = loaded.deliveryNotes;
    },
    setCartItems: (state, action: PayloadAction<CartItem[]>) => {
      state.items = action.payload;
      saveState(state);
    },
    addToCart: (
      state,
      action: PayloadAction<{
        product: Product;
        quantity?: number;
        variantId?: string | null;
        variantName?: string | null;
        unitPrice?: number;
        specialInstructions?: string;
      }>
    ) => {
      const {
        product,
        quantity = 1,
        variantId = null,
        variantName = null,
        unitPrice,
        specialInstructions,
      } = action.payload;
      const targetVariantId = variantId ? String(variantId) : null;
      const existing = state.items.find(
        (item) =>
          item.product.id === product.id &&
          (item.variantId ? String(item.variantId) : null) === targetVariantId
      );

      const effectiveUnitPrice = unitPrice !== undefined ? unitPrice : product.price;
      const normalizedInstructions =
        typeof specialInstructions === "string" ? specialInstructions.trim() : undefined;

      if (existing) {
        existing.quantity += quantity;
        if (unitPrice !== undefined) existing.unitPrice = unitPrice;
        if (variantName) existing.variantName = variantName;
        if (normalizedInstructions !== undefined) {
          existing.specialInstructions = normalizedInstructions;
        }
      } else {
        state.items.push({
          product,
          quantity,
          variantId: targetVariantId,
          variantName,
          unitPrice: effectiveUnitPrice,
          ...(normalizedInstructions !== undefined
            ? { specialInstructions: normalizedInstructions }
            : {}),
        });
      }
      saveState(state);
    },
    addManyToCart: (
      state,
      action: PayloadAction<{
        items: Array<{
          product: Product;
          quantity: number;
        }>;
      }>
    ) => {
      const incoming = action.payload?.items;
      if (!Array.isArray(incoming) || incoming.length === 0) return;

      for (const entry of incoming) {
        if (!entry?.product?.id || !Number.isInteger(entry.quantity) || entry.quantity < 1) {
          return;
        }
      }

      for (const entry of incoming) {
        const existing = state.items.find(
          (item) =>
            item.product.id === entry.product.id &&
            (item.variantId ? String(item.variantId) : null) === null
        );
        if (existing) {
          existing.quantity += entry.quantity;
        } else {
          state.items.push({
            product: entry.product,
            quantity: entry.quantity,
            variantId: null,
            variantName: null,
            unitPrice: entry.product.price,
          });
        }
      }
      saveState(state);
    },
    updateQuantity: (
      state,
      action: PayloadAction<{ productId: string; quantity: number; variantId?: string | null }>
    ) => {
      const { productId, quantity, variantId } = action.payload;
      const targetVariantId = variantId !== undefined ? (variantId ? String(variantId) : null) : undefined;
      if (quantity <= 0) {
        state.items = state.items.filter(
          (item) =>
            !(
              item.product.id === productId &&
              (targetVariantId !== undefined
                ? (item.variantId ? String(item.variantId) : null) === targetVariantId
                : true)
            )
        );
      } else {
        const item = state.items.find(
          (it) =>
            it.product.id === productId &&
            (targetVariantId !== undefined
              ? (it.variantId ? String(it.variantId) : null) === targetVariantId
              : true)
        );
        if (item) {
          item.quantity = quantity;
        }
      }
      saveState(state);
    },
    updateItemInstructions: (
      state,
      action: PayloadAction<{
        productId: string;
        specialInstructions: string;
        variantId?: string | null;
      }>
    ) => {
      const { productId, specialInstructions, variantId } = action.payload;
      const targetVariantId = variantId !== undefined ? (variantId ? String(variantId) : null) : undefined;
      const item = state.items.find(
        (it) =>
          it.product.id === productId &&
          (targetVariantId !== undefined
            ? (it.variantId ? String(it.variantId) : null) === targetVariantId
            : true)
      );
      if (item) {
        item.specialInstructions =
          typeof specialInstructions === "string" ? specialInstructions.trim() : "";
      }
      saveState(state);
    },
    removeFromCart: (
      state,
      action: PayloadAction<string | { productId: string; variantId?: string | null }>
    ) => {
      if (typeof action.payload === "string") {
        state.items = state.items.filter((item) => item.product.id !== action.payload);
      } else {
        const { productId, variantId } = action.payload;
        const targetVariantId = variantId ? String(variantId) : null;
        state.items = state.items.filter(
          (item) =>
            !(
              item.product.id === productId &&
              (targetVariantId !== null
                ? (item.variantId ? String(item.variantId) : null) === targetVariantId
                : true)
            )
        );
      }
      saveState(state);
    },
    applyCoupon: (state, action: PayloadAction<Coupon | null>) => {
      state.appliedCoupon = action.payload;
      saveState(state);
    },
    setDeliveryPreferences: (
      state,
      action: PayloadAction<{ slot?: string; notes?: string }>
    ) => {
      if (action.payload.slot !== undefined) state.deliverySlot = action.payload.slot;
      if (action.payload.notes !== undefined) state.deliveryNotes = action.payload.notes;
      saveState(state);
    },
    clearCart: (state) => {
      state.items = [];
      state.appliedCoupon = null;
      state.deliveryNotes = "";
      saveState(state);
    },
  },
});

export const {
  hydrateCart,
  setCartItems,
  addToCart,
  addManyToCart,
  updateQuantity,
  updateItemInstructions,
  removeFromCart,
  applyCoupon,
  setDeliveryPreferences,
  clearCart,
} = cartSlice.actions;

/**
 * Selectors for Cart State
 * - selectCartItemCount: Authoritative count of distinct cart line items for navbar badge
 * - selectCartTotalQuantity: Total physical quantity of all units in cart
 */
export const selectCartItems = (state: { cart: CartState }) => state.cart.items;
export const selectCartItemCount = (state: { cart: CartState }) => state.cart.items.length;
export const selectCartTotalQuantity = (state: { cart: CartState }) =>
  state.cart.items.reduce((acc, item) => acc + item.quantity, 0);
export const selectCartCoupon = (state: { cart: CartState }) => state.cart.appliedCoupon;
export const selectCartDeliveryPreferences = (state: { cart: CartState }) => ({
  slot: state.cart.deliverySlot,
  notes: state.cart.deliveryNotes,
});

export default cartSlice.reducer;

