import { Product } from "@/types";

/**
 * Resolves the explicit Meta Commerce Manager Catalog Content ID (retailer_id)
 * for a product or selected variant.
 *
 * Rules:
 * - Never derives IDs from MongoDB _id, slug, SKU, or product name.
 * - For variant products (hasVariants === true), uses only the selected variant's
 *   own metaCatalogId; never falls back to the parent product's metaCatalogId.
 * - Returns null when no valid explicit ID is configured.
 */
export function resolveMetaCatalogId(
  product: Product | null | undefined,
  variantId?: string | null
): string | null {
  if (!product || typeof product !== "object") {
    return null;
  }

  if (product.hasVariants) {
    if (!variantId || !Array.isArray(product.variants)) {
      return null;
    }
    const targetId = String(variantId);
    const matchedVariant = product.variants.find(
      (v) => v && String(v._id || v.id || "") === targetId
    );
    const variantCatalogId =
      typeof matchedVariant?.metaCatalogId === "string"
        ? matchedVariant.metaCatalogId.trim()
        : "";
    return variantCatalogId || null;
  }

  const productCatalogId =
    typeof product.metaCatalogId === "string" ? product.metaCatalogId.trim() : "";
  return productCatalogId || null;
}
