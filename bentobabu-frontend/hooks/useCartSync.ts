"use client";

import { useEffect, useCallback } from "react";
import { useAppDispatch, useAppSelector } from "@/store/hooks";
import {
  setCartItems,
  addToCart as localAddToCart,
  addManyToCart as localAddManyToCart,
  updateQuantity as localUpdateQuantity,
  updateItemInstructions as localUpdateItemInstructions,
  removeFromCart as localRemoveFromCart,
  clearCart as localClearCart,
} from "@/store/cartSlice";
import { cartService } from "@/services/cartService";
import { useUserProfile } from "./useQueries";
import { useAuth } from "@/context/AuthContext";
import { CartItem, Product } from "@/types";

interface CartSyncCoordinatorState {
  syncedUserId: string | null;
  inFlightUserId: string | null;
  inFlightPromise: Promise<void> | null;
  generation: number;
}

const coordinatorState: CartSyncCoordinatorState = {
  syncedUserId: null,
  inFlightUserId: null,
  inFlightPromise: null,
  generation: 0,
};

/**
 * Resets module-level cart sync state. Intended for unit tests.
 */
export function resetCartSyncState() {
  coordinatorState.syncedUserId = null;
  coordinatorState.inFlightUserId = null;
  coordinatorState.inFlightPromise = null;
  coordinatorState.generation += 1;
}

/**
 * Ensures at most one initial cart sync/merge runs per authenticated user session,
 * deduplicating concurrent mounts (including React Strict Mode) and discarding
 * stale responses if the user logs out or switches accounts mid-flight.
 */
export function ensureInitialCartSync(
  userId: string | null | undefined,
  getLocalCartItems: () => CartItem[],
  onSyncedItems: (items: CartItem[]) => void
): Promise<void> | null {
  if (!userId) {
    if (
      coordinatorState.syncedUserId !== null ||
      coordinatorState.inFlightUserId !== null
    ) {
      coordinatorState.syncedUserId = null;
      coordinatorState.inFlightUserId = null;
      coordinatorState.inFlightPromise = null;
      coordinatorState.generation += 1;
    }
    return null;
  }

  if (coordinatorState.syncedUserId === userId) {
    return null;
  }

  if (
    coordinatorState.inFlightUserId === userId &&
    coordinatorState.inFlightPromise
  ) {
    return coordinatorState.inFlightPromise;
  }

  // User switched mid-flight; invalidate any previous user's pending response
  if (
    coordinatorState.inFlightUserId !== null &&
    coordinatorState.inFlightUserId !== userId
  ) {
    coordinatorState.generation += 1;
  }

  const requestGeneration = coordinatorState.generation;
  const currentLocal = getLocalCartItems();
  const syncPromise =
    currentLocal.length > 0
      ? cartService.mergeCart(currentLocal)
      : cartService.getCart();

  coordinatorState.inFlightUserId = userId;
  const trackedPromise = syncPromise
    .then(({ items }) => {
      if (coordinatorState.generation !== requestGeneration) {
        return;
      }
      coordinatorState.syncedUserId = userId;
      if (Array.isArray(items)) {
        onSyncedItems(items);
      }
    })
    .catch((err) => {
      if (coordinatorState.generation === requestGeneration) {
        console.error("[useCartSync] Initial sync failed:", err);
      }
    })
    .finally(() => {
      if (coordinatorState.generation === requestGeneration) {
        coordinatorState.inFlightUserId = null;
        coordinatorState.inFlightPromise = null;
      }
    });

  coordinatorState.inFlightPromise = trackedPromise;
  return trackedPromise;
}

/**
 * Single mount-point owner for initial authenticated cart sync/merge.
 * Rendered once in Providers so consumer components using useCartSync()
 * never trigger duplicate GET /cart or POST /cart/merge requests.
 */
export function CartSyncOwner() {
  const dispatch = useAppDispatch();
  const { status, user: authUser } = useAuth();
  const { data: profileUser } = useUserProfile();
  const cartItems = useAppSelector((state) => state.cart.items);

  useEffect(() => {
    const activeUser = status === "authenticated" ? (authUser || profileUser) : null;
    const userId = activeUser?.id || (activeUser as { _id?: string } | null)?._id || null;
    ensureInitialCartSync(
      userId,
      () => cartItems,
      (items) => {
        dispatch(setCartItems(items));
      }
    );
    // Intentionally keyed on auth status, user identity, and dispatch; cartItems is read at sync trigger time
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, authUser, profileUser, dispatch]);

  return null;
}

const instructionsGenerationMap = new Map<string, number>();

export function useCartSync() {
  const dispatch = useAppDispatch();
  const { data: user } = useUserProfile();
  const cartItems = useAppSelector((state) => state.cart.items);
  const appliedCoupon = useAppSelector((state) => state.cart.appliedCoupon);

  const addItem = useCallback(
    async (
      product: Product,
      quantity = 1,
      variantId?: string | null,
      variantName?: string | null,
      unitPrice?: number
    ) => {
      // Optimistic update
      dispatch(
        localAddToCart({
          product,
          quantity,
          variantId: variantId || null,
          variantName: variantName || null,
          unitPrice,
        })
      );
      if (user) {
        try {
          await cartService.addItem(product.id, quantity, variantId);
        } catch (err) {
          console.error("Failed to sync add item to server cart:", err);
        }
      }
    },
    [dispatch, user]
  );

  const addComboItems = useCallback(
    async (items: Array<{ product: Product; quantity: number }>) => {
      if (!Array.isArray(items) || items.length === 0) {
        throw new Error("Combo items are required");
      }
      for (const entry of items) {
        if (!entry?.product?.id || !Number.isInteger(entry.quantity) || entry.quantity < 1) {
          throw new Error("Invalid combo item configuration");
        }
      }

      if (user) {
        const result = await cartService.addItemsBulk(
          items.map((it) => ({
            productId: it.product.id,
            quantity: it.quantity,
          }))
        );
        dispatch(setCartItems(result.items));
        return result.items;
      }

      dispatch(localAddManyToCart({ items }));
      return items;
    },
    [dispatch, user]
  );

  const setQuantity = useCallback(
    async (productId: string, quantity: number, variantId?: string | null) => {
      // Optimistic update
      dispatch(localUpdateQuantity({ productId, quantity, variantId }));
      if (user) {
        try {
          if (quantity <= 0) {
            await cartService.removeItem(productId, variantId);
          } else {
            await cartService.updateQuantity(productId, quantity, variantId);
          }
        } catch (err) {
          console.error("Failed to sync quantity update to server cart:", err);
        }
      }
    },
    [dispatch, user]
  );

  const removeItem = useCallback(
    async (productId: string, variantId?: string | null) => {
      // Optimistic update
      dispatch(localRemoveFromCart({ productId, variantId }));
      if (user) {
        try {
          await cartService.removeItem(productId, variantId);
        } catch (err) {
          console.error("Failed to sync item removal to server cart:", err);
        }
      }
    },
    [dispatch, user]
  );

  const setItemInstructions = useCallback(
    async (productId: string, specialInstructions: string, variantId?: string | null) => {
      const normalized = typeof specialInstructions === "string" ? specialInstructions.trim() : "";
      const itemKey = `${productId}:${variantId ? String(variantId) : "default"}`;
      const reqGen = (instructionsGenerationMap.get(itemKey) || 0) + 1;
      instructionsGenerationMap.set(itemKey, reqGen);

      // Optimistic update
      dispatch(
        localUpdateItemInstructions({
          productId,
          specialInstructions: normalized,
          variantId,
        })
      );

      if (user) {
        try {
          await cartService.updateInstructions(productId, normalized, variantId);
        } catch (err) {
          if (instructionsGenerationMap.get(itemKey) === reqGen) {
            console.error("Failed to sync special instructions to server cart:", err);
            throw err;
          }
        }
      }
    },
    [dispatch, user]
  );

  const clear = useCallback(async () => {
    dispatch(localClearCart());
    if (user) {
      try {
        await cartService.clearCart();
      } catch (err) {
        console.error("Failed to clear server cart:", err);
      }
    }
  }, [dispatch, user]);

  return {
    cartItems,
    cartItemCount: cartItems.length,
    appliedCoupon,
    addItem,
    addComboItems,
    setQuantity,
    setItemInstructions,
    removeItem,
    clear,
  };
}

