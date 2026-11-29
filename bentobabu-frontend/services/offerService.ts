import apiClient from "@/api/axios/axios";
import { API_ENDPOINTS } from "@/api/endPoints/endPoints";
import { AppliedOfferSnapshot, CartItem, Product, PublicOffer } from "@/types";

let publicOffersCache: PublicOffer[] | null = null;
let publicOffersFetchedAt = 0;
let inFlightOffersPromise: Promise<PublicOffer[]> | null = null;

export interface OfferEvaluationResult {
  itemTotal: number;
  offerDiscount: number;
  couponDiscount: number;
  totalDiscount: number;
  appliedOffers: AppliedOfferSnapshot[];
  legacyCoupon: {
    id: string;
    code: string;
    discountType: string;
    discountValue: number;
    discountAmount: number;
  } | null;
  couponError: string | null;
}

export function getOfferBadgeLabel(offer: PublicOffer): string {
  if (offer.offerType === "BOGO") {
    const buyQty = offer.bogoConfig?.buyQuantity || 1;
    const getQty = offer.bogoConfig?.getQuantity || 1;
    return buyQty === 1 && getQty === 1 ? "Buy 1 Get 1" : `Buy ${buyQty} Get ${getQty}`;
  }
  if (offer.discountValueType === "FLAT" || offer.offerType === "FLAT") {
    return `₹${offer.discountValue} OFF`;
  }
  return `${offer.discountValue}% OFF`;
}

export function getBestProductOffer(offers: PublicOffer[], product: Product): PublicOffer | null {
  if (!Array.isArray(offers) || offers.length === 0) return null;
  const prodId = product.id || product._id || "";
  const catIds = new Set<string>([
    ...(Array.isArray(product.categoryIds) ? product.categoryIds : []),
    ...(product.category && typeof product.category === "object"
      ? [product.category.id || product.category._id || ""]
      : typeof product.category === "string"
      ? [product.category]
      : []),
  ]);

  const now = Date.now();
  const matching = offers.filter((offer) => {
    if (offer.startDate && new Date(offer.startDate).getTime() > now) return false;
    if (offer.expiryDate && new Date(offer.expiryDate).getTime() <= now) return false;
    const hasProdRestriction = Array.isArray(offer.applicableProducts) && offer.applicableProducts.length > 0;
    const hasCatRestriction = Array.isArray(offer.applicableCategories) && offer.applicableCategories.length > 0;
    if (!hasProdRestriction && !hasCatRestriction) {
      // Only show cart-wide badge on product cards if it's a direct percentage/flat/BOGO promo
      return offer.offerType === "PERCENTAGE" || offer.offerType === "FLAT" || offer.offerType === "BOGO";
    }
    if (hasProdRestriction && offer.applicableProducts.includes(prodId)) return true;
    if (hasCatRestriction && offer.applicableCategories.some((cid) => catIds.has(cid))) return true;
    return false;
  });

  if (matching.length === 0) return null;
  matching.sort((a, b) => (b.priority || 0) - (a.priority || 0));
  return matching[0];
}

export const offerService = {
  async getPublicOffers(force = false): Promise<PublicOffer[]> {
    const now = Date.now();
    if (!force && publicOffersCache && now - publicOffersFetchedAt < 30_000) {
      return publicOffersCache;
    }
    if (!force && inFlightOffersPromise) {
      return inFlightOffersPromise;
    }

    inFlightOffersPromise = (async () => {
      try {
        const res = await apiClient.get<{ success: boolean; data: PublicOffer[] }>(
          API_ENDPOINTS.OFFERS.PUBLIC
        );
        const list = Array.isArray(res.data?.data) ? res.data.data : [];
        publicOffersCache = list;
        publicOffersFetchedAt = Date.now();
        return list;
      } catch {
        return publicOffersCache || [];
      } finally {
        inFlightOffersPromise = null;
      }
    })();

    return inFlightOffersPromise;
  },

  async evaluateCart(items: CartItem[], promoCode?: string): Promise<OfferEvaluationResult> {
    const payload = {
      items: items.map((it) => ({
        productId: it.product.id || it.product._id || "",
        quantity: it.quantity,
        variantId: it.variantId || undefined,
      })),
      promoCode: promoCode?.trim() ? promoCode.trim().toUpperCase() : undefined,
    };

    const res = await apiClient.post<{ success: boolean; data: OfferEvaluationResult }>(
      API_ENDPOINTS.OFFERS.EVALUATE,
      payload
    );
    return res.data.data;
  },
};
