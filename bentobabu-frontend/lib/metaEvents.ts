import { Product } from "@/types";
import { hasAnalyticsConsent, isAnalyticsEnabled } from "@/lib/analytics";
import { ensureMetaPixelInitialized } from "@/components/analytics/MetaPixel";
import { resolveMetaCatalogId } from "@/lib/metaCatalog";

function toNonNegativeRupees(rawValue: unknown): number | null {
  const num = typeof rawValue === "number" ? rawValue : Number(rawValue);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100) / 100;
}

function dispatchMetaEvent(
  eventName: "ViewContent" | "AddToCart",
  payload: Record<string, unknown>,
  win: Window | undefined = typeof window !== "undefined" ? window : undefined
): boolean {
  try {
    if (!win || !isAnalyticsEnabled() || !hasAnalyticsConsent()) {
      return false;
    }
    if (!ensureMetaPixelInitialized(win) || typeof win.fbq !== "function") {
      return false;
    }
    win.fbq("track", eventName, payload);
    return true;
  } catch {
    return false;
  }
}

export function trackMetaViewContent(
  product: Product | null | undefined,
  options?: {
    variantId?: string | null;
    variantName?: string | null;
    unitPrice?: number;
    win?: Window;
  }
): boolean {
  try {
    if (!product || typeof product !== "object") return false;
    const catalogId = resolveMetaCatalogId(product, options?.variantId);
    if (!catalogId) return false;

    const unitPrice = toNonNegativeRupees(options?.unitPrice ?? product.price);
    if (unitPrice === null) return false;

    const baseName = typeof product.name === "string" ? product.name.trim() : "";
    const variantSuffix =
      typeof options?.variantName === "string" && options.variantName.trim()
        ? ` (${options.variantName.trim()})`
        : "";
    const contentName = `${baseName}${variantSuffix}`.trim();

    return dispatchMetaEvent(
      "ViewContent",
      {
        content_ids: [catalogId],
        content_type: "product",
        ...(contentName ? { content_name: contentName } : {}),
        value: unitPrice,
        currency: "INR",
        contents: [
          {
            id: catalogId,
            quantity: 1,
            item_price: unitPrice,
          },
        ],
      },
      options?.win
    );
  } catch {
    return false;
  }
}

export function trackMetaAddToCart(
  product: Product | null | undefined,
  quantity: number,
  options?: {
    variantId?: string | null;
    unitPrice?: number;
    win?: Window;
  }
): boolean {
  try {
    if (
      !product ||
      typeof product !== "object" ||
      !Number.isFinite(quantity) ||
      !Number.isInteger(quantity) ||
      quantity <= 0 ||
      !Number.isSafeInteger(quantity)
    ) {
      return false;
    }

    const catalogId = resolveMetaCatalogId(product, options?.variantId);
    if (!catalogId) return false;

    const unitPrice = toNonNegativeRupees(options?.unitPrice ?? product.price);
    if (unitPrice === null) return false;

    const totalValue = Math.round(unitPrice * quantity * 100) / 100;
    if (!Number.isFinite(totalValue)) return false;

    return dispatchMetaEvent(
      "AddToCart",
      {
        content_ids: [catalogId],
        content_type: "product",
        value: totalValue,
        currency: "INR",
        contents: [
          {
            id: catalogId,
            quantity,
            item_price: unitPrice,
          },
        ],
      },
      options?.win
    );
  } catch {
    return false;
  }
}
