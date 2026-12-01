export interface DeliveryThresholdNotice {
  unlocked: boolean;
  threshold: number;
  deliveryFee: number;
  remainingAmount: number;
  headline: string;
  description: string;
}

/**
 * Builds the customer-facing delivery-charge threshold disclosure using the
 * same pre-discount food item subtotal basis as the backend order controller.
 * Returns null when the zone is unserviceable, delivery is free for all orders,
 * or no valid free-delivery threshold is configured.
 */
export function getDeliveryThresholdNotice(params: {
  serviceable?: boolean;
  deliveryFee?: number;
  freeDeliveryThreshold?: number;
  itemSubtotal: number;
}): DeliveryThresholdNotice | null {
  const { serviceable, deliveryFee, freeDeliveryThreshold, itemSubtotal } = params;

  if (!serviceable) return null;
  if (typeof deliveryFee !== "number" || !Number.isFinite(deliveryFee) || deliveryFee <= 0) {
    return null;
  }
  if (
    typeof freeDeliveryThreshold !== "number" ||
    !Number.isFinite(freeDeliveryThreshold) ||
    freeDeliveryThreshold <= 0
  ) {
    return null;
  }

  const safeSubtotal =
    typeof itemSubtotal === "number" && Number.isFinite(itemSubtotal)
      ? Math.max(0, itemSubtotal)
      : 0;

  if (safeSubtotal >= freeDeliveryThreshold) {
    return {
      unlocked: true,
      threshold: freeDeliveryThreshold,
      deliveryFee,
      remainingAmount: 0,
      headline: "You've unlocked free delivery!",
      description: `Free delivery on orders of ₹${freeDeliveryThreshold} or above.`,
    };
  }

  const remainingAmount = Math.max(
    0,
    Math.ceil((freeDeliveryThreshold - safeSubtotal) * 100) / 100
  );

  return {
    unlocked: false,
    threshold: freeDeliveryThreshold,
    deliveryFee,
    remainingAmount,
    headline: `Add ₹${remainingAmount} more to unlock free delivery`,
    description: `Free delivery on orders of ₹${freeDeliveryThreshold} or above. A delivery charge of ₹${deliveryFee} applies to orders below ₹${freeDeliveryThreshold}.`,
  };
}
