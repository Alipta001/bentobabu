"use client";

import React, { useState, useEffect, useRef } from "react";
import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import {
  ShoppingBag,
  Trash2,
  Plus,
  Minus,
  ArrowRight,
  ArrowLeft,
  Tag,
  CheckCircle2,
  AlertCircle,
  Truck,
  ShieldCheck,
  MessageSquare,
  X,
} from "lucide-react";
import { Header } from "@/components/layout/Header";
import { Footer } from "@/components/layout/Footer";
import { DietaryBadge } from "@/components/ui/DietaryBadge";
import { useAppDispatch } from "@/store/hooks";
import { applyCoupon } from "@/store/cartSlice";
import { useCartSync } from "@/hooks/useCartSync";
import { cartService } from "@/services/cartService";
import { offerService, OfferEvaluationResult } from "@/services/offerService";
import { useDeliveryConfig } from "@/hooks/useQueries";
import { useOrderingStatus } from "@/context/OrderingStatusContext";
import { useAuth } from "@/context/AuthContext";
import { buildLoginUrl } from "@/lib/authRedirect";
import { getOptimizedImageUrl, isCloudinaryUrl } from "@/utils/mediaUrl";
import {
  mapProductToGa4Item,
  trackAddToCart,
  trackRemoveFromCart,
  trackViewCart,
} from "@/lib/analytics";
import { trackMetaAddToCart } from "@/lib/metaEvents";
import { useAnalyticsConsent } from "@/components/analytics/useAnalyticsConsent";

const MAX_CHEF_INSTRUCTIONS = 200;

function CartItemInstructions({
  productId,
  variantId,
  savedInstructions = "",
  onSave,
}: {
  productId: string;
  variantId?: string | null;
  savedInstructions?: string;
  onSave: (productId: string, instructions: string, variantId?: string | null) => Promise<void>;
}) {
  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState(savedInstructions);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [errorMsg, setErrorMsg] = useState("");
  const debounceRef = useRef<number | null>(null);
  const lastSavedRef = useRef(savedInstructions);

  useEffect(() => {
    lastSavedRef.current = savedInstructions;
    if (!isEditing) {
      setDraft(savedInstructions);
    }
  }, [savedInstructions, isEditing]);

  useEffect(() => {
    return () => {
      if (debounceRef.current !== null) {
        window.clearTimeout(debounceRef.current);
      }
    };
  }, []);

  const commitSave = async (nextValue: string) => {
    const normalized = nextValue.trim();
    if (normalized === lastSavedRef.current) {
      return;
    }
    setSaveState("saving");
    setErrorMsg("");
    try {
      await onSave(productId, normalized, variantId);
      lastSavedRef.current = normalized;
      setSaveState("saved");
    } catch (err: unknown) {
      setSaveState("error");
      const msg =
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
        "Could not save instructions. Please try again.";
      setErrorMsg(msg);
    }
  };

  const handleChange = (value: string) => {
    const clamped = value.slice(0, MAX_CHEF_INSTRUCTIONS);
    setDraft(clamped);
    setSaveState("idle");
    setErrorMsg("");
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current);
    }
    debounceRef.current = window.setTimeout(() => {
      debounceRef.current = null;
      void commitSave(clamped);
    }, 650);
  };

  const handleBlur = () => {
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    void commitSave(draft);
  };

  const handleClear = async () => {
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    setDraft("");
    await commitSave("");
    setIsEditing(false);
  };

  if (!isEditing && !savedInstructions) {
    return (
      <div className="pt-2">
        <button
          type="button"
          onClick={() => {
            setDraft(savedInstructions);
            setSaveState("idle");
            setErrorMsg("");
            setIsEditing(true);
          }}
          className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#354B35] hover:text-[#253525] transition-colors cursor-pointer"
        >
          <MessageSquare className="w-3.5 h-3.5 text-[#B99A60]" />
          <span>Add note for this item if you want customization(optional)</span>
        </button>
      </div>
    );
  }

  if (!isEditing && savedInstructions) {
    return (
      <div className="pt-2.5 flex items-start justify-between gap-2 bg-[#F7F3EA]/80 border border-[#E5DFC5] rounded-xl px-3 py-2 text-xs">
        <div className="flex items-start gap-2 min-w-0">
          <MessageSquare className="w-3.5 h-3.5 text-[#755C2B] shrink-0 mt-0.5" />
          <div className="min-w-0">
            <span className="font-semibold text-[#755C2B] text-[11px] block">
              Note for kitchen
            </span>
            <p className="text-[#222922] break-words whitespace-pre-wrap">{savedInstructions}</p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              setDraft(savedInstructions);
              setSaveState("idle");
              setErrorMsg("");
              setIsEditing(true);
            }}
            className="text-[11px] font-semibold text-[#354B35] hover:underline cursor-pointer"
          >
            Edit note
          </button>
          <button
            type="button"
            onClick={() => void handleClear()}
            aria-label="Clear item note"
            className="text-[#8A9A86] hover:text-[#C86D51] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="pt-2.5 space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#354B35]">
          <MessageSquare className="w-3.5 h-3.5 text-[#B99A60]" />
          <span>Add a note for this item</span>
        </label>
        <span className="text-[10px] font-medium text-[#6B776A]">
          {draft.length}/{MAX_CHEF_INSTRUCTIONS}
        </span>
      </div>

      <textarea
        rows={2}
        maxLength={MAX_CHEF_INSTRUCTIONS}
        value={draft}
        onChange={(e) => handleChange(e.target.value)}
        onBlur={handleBlur}
        placeholder="e.g. Less sugar, no salt, dressing on the side..."
        className="w-full px-3 py-2 rounded-xl bg-[#F7F3EA] border border-[#E5DFC5] text-xs text-[#222922] placeholder:text-[#8A9A86] focus:outline-none focus:border-[#354B35] resize-none"
      />

      <div className="flex items-center justify-between gap-2 text-[11px]">
        <div className="min-h-[16px]">
          {saveState === "saving" ? (
            <span className="text-[#6B776A]">Saving...</span>
          ) : saveState === "saved" ? (
            <span className="text-emerald-700 font-medium">Saved for kitchen</span>
          ) : saveState === "error" ? (
            <span className="text-rose-700 font-medium">{errorMsg}</span>
          ) : (
            <span className="text-[#6B776A]">Your note will be shared with our kitchen.</span>
          )}
        </div>

        <div className="flex items-center gap-3">
          {draft.length > 0 && (
            <button
              type="button"
              onClick={() => void handleClear()}
              className="font-semibold text-[#C86D51] hover:underline cursor-pointer"
            >
              Clear
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              if (debounceRef.current !== null) {
                window.clearTimeout(debounceRef.current);
                debounceRef.current = null;
              }
              void commitSave(draft).then(() => setIsEditing(false));
            }}
            className="font-semibold text-[#354B35] hover:underline cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

export default function CartPage() {
  const router = useRouter();
  const dispatch = useAppDispatch();
  const { status, isAuthenticated, isLoading: isAuthLoading } = useAuth();
  const { cartItems, appliedCoupon, setQuantity, setItemInstructions, removeItem, clear } = useCartSync();
  const { acceptingOrders } = useOrderingStatus();
  const { data: deliveryConfig } = useDeliveryConfig();

  useEffect(() => {
    if (!isAuthLoading && !isAuthenticated) {
      router.replace(buildLoginUrl("/cart"));
    }
  }, [isAuthLoading, isAuthenticated, router]);

  const [couponInput, setCouponInput] = useState("");
  const [couponError, setCouponError] = useState("");
  const [couponSuccess, setCouponSuccess] = useState("");
  const [isApplyingCoupon, setIsApplyingCoupon] = useState(false);
  const [offerEval, setOfferEval] = useState<OfferEvaluationResult | null>(null);

  useEffect(() => {
    if (cartItems.length === 0) {
      setOfferEval(null);
      return;
    }
    let active = true;
    offerService
      .evaluateCart(cartItems, appliedCoupon?.code)
      .then((res) => {
        if (active) setOfferEval(res);
      })
      .catch(() => {
        // Non-blocking: cart still renders cleanly if evaluation fails temporarily
      });
    return () => {
      active = false;
    };
  }, [cartItems, appliedCoupon?.code]);

  const subtotal = cartItems.reduce(
    (acc, item) => acc + (item.unitPrice ?? item.product.price) * item.quantity,
    0
  );

  const minimumOrderValue = deliveryConfig?.minimumOrderValue ?? 0;
  const isBelowMinimum = minimumOrderValue > 0 && subtotal < minimumOrderValue;
  const shortfall = isBelowMinimum ? minimumOrderValue - subtotal : 0;
  const hasUnavailableItems = cartItems.some((item) => item.product.isAvailable === false);

  const discount = offerEval
    ? offerEval.totalDiscount
    : appliedCoupon
      ? appliedCoupon.discountType === "PERCENTAGE"
        ? Math.min(
          Math.round((subtotal * appliedCoupon.discountValue) / 100),
          appliedCoupon.maximumDiscount || Infinity
        )
        : appliedCoupon.discountValue
      : 0;

  const tax = 0;
  const total = Math.max(0, subtotal - discount + tax);

  const consentGranted = useAnalyticsConsent();
  const viewedCartRef = useRef(false);
  useEffect(() => {
    if (!consentGranted || !isAuthenticated || viewedCartRef.current || cartItems.length === 0) return;
    viewedCartRef.current = true;
    const gaItems = cartItems
      .map((it, index) =>
        mapProductToGa4Item(it?.product, it?.quantity, {
          variantName: it?.variantName,
          unitPrice: it?.unitPrice ?? it?.product?.price,
          index,
        })
      )
      .filter((item): item is NonNullable<typeof item> => item !== null);
    if (gaItems.length > 0) {
      trackViewCart(gaItems, subtotal);
    }
  }, [consentGranted, cartItems, subtotal]);

  const handleApplyCoupon = async (e: React.FormEvent) => {
    e.preventDefault();
    setCouponError("");
    setCouponSuccess("");
    const code = couponInput.trim().toUpperCase();
    if (!code) return;

    setIsApplyingCoupon(true);
    try {
      const evaluated = await offerService.evaluateCart(cartItems, code);
      if (evaluated.couponError) {
        setCouponError(evaluated.couponError);
        return;
      }

      const matchedOffer = evaluated.appliedOffers.find(
        (o) => o.applicationMode === "COUPON" && o.promoCode?.toUpperCase() === code
      );
      if (matchedOffer) {
        setOfferEval(evaluated);
        dispatch(
          applyCoupon({
            id: matchedOffer.offerId || code,
            code,
            description: matchedOffer.conditionsSummary || matchedOffer.name,
            discountType: matchedOffer.discountValueType === "FLAT" ? "FIXED" : "PERCENTAGE",
            discountValue: matchedOffer.discountValue || matchedOffer.discountAmount,
            minimumOrderAmount: 0,
          })
        );
        setCouponSuccess(`Offer ${code} applied successfully!`);
        setCouponInput("");
        return;
      }

      const coupon = await cartService.applyCoupon(code, subtotal);
      dispatch(applyCoupon(coupon));
      setOfferEval(evaluated);
      setCouponSuccess(`Coupon ${coupon.code} applied successfully!`);
      setCouponInput("");
    } catch (err: unknown) {
      setCouponError(
        err instanceof Error ? err.message : "Failed to apply coupon."
      );
    } finally {
      setIsApplyingCoupon(false);
    }
  };

  const handleRemoveCoupon = () => {
    dispatch(applyCoupon(null));
    setCouponSuccess("");
    setCouponError("");
  };

  if (cartItems.length === 0) {
    return (
      <div className="min-h-screen flex flex-col bg-[#F7F3EA]">
        <Header />
        <main className="flex-1 py-16 flex items-center justify-center">
          <div className="max-w-md w-full mx-auto p-8 bg-white rounded-3xl border border-[#E5DFC5] text-center space-y-5 shadow-xs">
            <div className="w-20 h-20 rounded-full bg-[#EDE8DE] flex items-center justify-center mx-auto text-[#8A9A86]">
              <ShoppingBag className="w-10 h-10" />
            </div>
            <h2 className="font-serif text-2xl font-bold text-[#222922]">
              Your Bento Cart is Empty
            </h2>
            <p className="text-xs text-[#6B776A] leading-relaxed">
              Looks like you haven&apos;t added any wholesome meals yet. Discover our chef-crafted
              protein bowls and ancient grain dishes.
            </p>
            <Link
              href="/menu"
              className="inline-flex items-center justify-center gap-2 w-full py-3.5 rounded-full bg-[#354B35] text-[#F7F3EA] text-sm font-bold shadow-md hover:bg-[#253525] transition-colors"
            >
              <span>Explore Fresh Menu</span>
              <ArrowRight className="w-4 h-4 text-[#B99A60]" />
            </Link>
          </div>
        </main>
        <Footer />
      </div>
    );
  }

  if (isAuthLoading || !isAuthenticated || status !== "authenticated") {
    return (
      <div className="min-h-screen flex flex-col bg-[#F7F3EA]">
        <Header />
        <main className="flex-1 flex items-center justify-center pt-28 pb-16 px-4">
          <div className="text-xs text-[#6B776A] font-medium">
            {isAuthLoading ? "Verifying your session..." : "Redirecting to sign in..."}
          </div>
        </main>
        <Footer />
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#F7F3EA]">
      <Header />

      <main className="flex-1 py-10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
          {/* Title Bar */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <span className="text-xs font-bold uppercase tracking-widest text-[#755C2B]">
                Checkout Review
              </span>
              <h1 className="font-serif text-3xl font-bold text-[#222922]">
                Your Fresh Bento Cart ({cartItems.length}{" "}
                {cartItems.length === 1 ? "item" : "items"})
              </h1>
            </div>
            <button
              onClick={() => {
                if (confirm("Are you sure you want to clear your cart?")) {
                  clear();
                }
              }}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#C86D51] hover:underline self-start sm:self-auto cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear Cart</span>
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            {/* Left Column: Cart Items List */}
            <div className="lg:col-span-8 space-y-4">
              <div className="bg-white rounded-3xl border border-[#E5DFC5] overflow-hidden shadow-xs divide-y divide-[#F0ECE1]">
                {cartItems.map((item) => {
                  const itemPrice = item.unitPrice ?? item.product.price;
                  const itemKey = `${item.product.id}-${item.variantId || "default"}`;
                  return (
                    <div
                      key={itemKey}
                      className="p-5 sm:p-6 space-y-2"
                    >
                      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                      {/* Thumbnail & Meta */}
                      <div className="flex items-center gap-4">
                        <div className="relative w-20 h-20 rounded-2xl overflow-hidden bg-[#EDE8DE] shrink-0 border border-[#E5DFC5]">
                          <Image
                            src={getOptimizedImageUrl(item.product.imageUrl, "thumbnail")}
                            alt={item.product.name}
                            fill
                            sizes="80px"
                            className="object-cover"
                            unoptimized={isCloudinaryUrl(item.product.imageUrl)}
                          />
                        </div>
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <DietaryBadge type={item.product.dietary} showText={false} />
                            {item.product.isAvailable === false && (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-rose-700 text-white shadow-xs">
                                Currently Unavailable
                              </span>
                            )}
                          </div>
                          <h3 className="font-serif font-bold text-base text-[#222922] hover:text-[#354B35] transition-colors">
                            <Link href={`/product/${item.product.slug}`}>
                              {item.product.name}
                            </Link>
                          </h3>
                          {item.variantName && (
                            <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 mt-0.5">
                              <span>Option: {item.variantName}</span>
                            </div>
                          )}
                          <div className="text-xs text-[#6B776A]">
                            ₹{itemPrice} each
                            {item.product.servingSize && ` • ${item.product.servingSize}`}
                          </div>
                        </div>
                      </div>

                      {/* Stepper & Line Price */}
                      <div className="flex items-center justify-between w-full sm:w-auto gap-6 sm:justify-end">
                        {/* Quantity Stepper */}
                        <div className="flex items-center gap-2 bg-[#F7F3EA] border border-[#E5DFC5] rounded-full p-1">
                          <button
                            onClick={() => {
                              setQuantity(item.product.id, item.quantity - 1, item.variantId);
                              trackRemoveFromCart(
                                item.product,
                                1,
                                item.variantName,
                                item.unitPrice ?? item.product.price
                              );
                            }}
                            className="w-7 h-7 rounded-full flex items-center justify-center hover:bg-black/5"
                            aria-label="Decrease quantity"
                          >
                            <Minus className="w-3.5 h-3.5 text-[#222922]" />
                          </button>
                          <span className="w-6 text-center text-xs font-bold text-[#222922]">
                            {item.quantity}
                          </span>
                          <button
                            onClick={() => {
                              setQuantity(item.product.id, item.quantity + 1, item.variantId);
                              trackAddToCart(
                                item.product,
                                1,
                                item.variantName,
                                item.unitPrice ?? item.product.price
                              );
                              trackMetaAddToCart(item.product, 1, {
                                variantId: item.variantId,
                                unitPrice: item.unitPrice ?? item.product.price,
                              });
                            }}
                            disabled={item.product.isAvailable === false}
                            className="w-7 h-7 rounded-full flex items-center justify-center hover:bg-black/5 disabled:opacity-40 disabled:cursor-not-allowed"
                            aria-label="Increase quantity"
                          >
                            <Plus className="w-3.5 h-3.5 text-[#222922]" />
                          </button>
                        </div>

                        {/* Line Item Total */}
                        <div className="text-right min-w-[70px]">
                          <span className="font-serif font-bold text-base text-[#354B35]">
                            ₹{itemPrice * item.quantity}
                          </span>
                        </div>

                        {/* Delete Item */}
                        <button
                          onClick={() => {
                            removeItem(item.product.id, item.variantId);
                            trackRemoveFromCart(
                              item.product,
                              item.quantity,
                              item.variantName,
                              item.unitPrice ?? item.product.price
                            );
                          }}
                          className="text-[#8A9A86] hover:text-[#C86D51] p-1.5 transition-colors cursor-pointer"
                          title="Remove item"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                      </div>

                      <CartItemInstructions
                        productId={item.product.id}
                        variantId={item.variantId}
                        savedInstructions={item.specialInstructions || ""}
                        onSave={setItemInstructions}
                      />
                    </div>
                  );
                })}
              </div>

              {/* Delivery Policy Notice */}
              <div className="bg-[#EBF0E9] rounded-2xl p-4 border border-[#8A9A86]/30 flex items-center gap-3 text-xs text-[#354B35]">
                <Truck className="w-5 h-5 text-[#354B35] shrink-0" />
                <div>
                  <span className="font-semibold">
                    Doorstep Delivery Available
                  </span>
                  <p className="text-[11px] text-[#4A584A] mt-0.5">
                    Delivery charge is determined by kitchen administration and verified at checkout.
                  </p>
                </div>
              </div>

              <Link
                href="/menu"
                className="inline-flex items-center gap-2 text-xs font-semibold text-[#354B35] hover:text-[#B99A60] transition-colors pt-2"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Continue Shopping</span>
              </Link>
            </div>

            {/* Right Column: Order Summary & Coupon */}
            <div className="lg:col-span-4 space-y-6 sticky top-28">
              {/* Promo Code Card */}
              <div className="bg-white rounded-3xl p-6 border border-[#E5DFC5] shadow-xs space-y-3">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#354B35]">
                  <Tag className="w-4 h-4 text-[#B99A60]" />
                  <span>Promo & Coupons</span>
                </div>

                {appliedCoupon ? (
                  <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-3 flex items-center justify-between text-xs">
                    <div>
                      <span className="font-bold text-emerald-900">
                        {appliedCoupon.code}
                      </span>
                      <p className="text-[11px] text-emerald-700">
                        {appliedCoupon.description}
                      </p>
                    </div>
                    <button
                      onClick={handleRemoveCoupon}
                      className="text-emerald-800 hover:text-red-700 font-semibold text-xs ml-3"
                    >
                      Remove
                    </button>
                  </div>
                ) : (
                  <form onSubmit={handleApplyCoupon} className="space-y-2">
                    <div className="flex gap-2">
                      <input
                        type="text"
                        placeholder="e.g. HEALTHY50"
                        value={couponInput}
                        onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                        className="flex-1 px-3 py-2 rounded-xl bg-[#F7F3EA] border border-[#E5DFC5] text-xs font-mono uppercase focus:outline-none focus:border-[#354B35]"
                      />
                      <button
                        type="submit"
                        disabled={isApplyingCoupon || !couponInput.trim()}
                        className="px-4 py-2 rounded-xl bg-[#354B35] text-white text-xs font-semibold hover:bg-[#253525] disabled:opacity-50 cursor-pointer"
                      >
                        Apply
                      </button>
                    </div>
                    <div className="text-[11px] text-[#8A9A86]">
                      Try code: <strong>HEALTHY50</strong> (₹50 off) or <strong>FIRSTBOWL</strong> (20% off)
                    </div>
                  </form>
                )}

                {offerEval && offerEval.appliedOffers.length > 0 && (
                  <div className="space-y-2">
                    {offerEval.appliedOffers.map((ao, idx) => (
                      <div
                        key={`${ao.name}-${idx}`}
                        className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 space-y-1"
                      >
                        <div className="flex items-center justify-between font-bold">
                          <span>
                            {ao.applicationMode === "AUTOMATIC" ? "Auto-Applied: " : "Promo: "}
                            {ao.name}
                          </span>
                          <span>- ₹{ao.discountAmount}</span>
                        </div>
                        {ao.conditionsSummary && (
                          <p className="text-[11px] text-emerald-800">{ao.conditionsSummary}</p>
                        )}
                        {Array.isArray(ao.freeItems) && ao.freeItems.length > 0 && (
                          <p className="text-[11px] font-semibold text-emerald-900">
                            Free Item: {ao.freeItems.map((fi) => `${fi.quantity}× ${fi.name}`).join(", ")}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {couponError && (
                  <div className="flex items-center gap-1.5 text-xs text-red-600">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>{couponError}</span>
                  </div>
                )}
                {couponSuccess && (
                  <div className="flex items-center gap-1.5 text-xs text-emerald-700">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>{couponSuccess}</span>
                  </div>
                )}
              </div>

              {/* Price Breakdown Card */}
              <div className="bg-white rounded-3xl p-6 border border-[#E5DFC5] shadow-xs space-y-4">
                <h3 className="font-serif text-lg font-bold text-[#222922] pb-3 border-b border-[#F0ECE1]">
                  Order Bill Details
                </h3>

                <div className="space-y-2.5 text-xs text-[#626F62]">
                  <div className="flex justify-between">
                    <span>Items Subtotal</span>
                    <span className="font-medium text-[#222922]">₹{subtotal}</span>
                  </div>

                  {discount > 0 && (
                    <div className="flex justify-between text-emerald-700">
                      <span>Discount Voucher</span>
                      <span className="font-bold">- ₹{discount}</span>
                    </div>
                  )}

                  <div className="flex justify-between">
                    <span>Delivery Charge</span>
                    <span className="text-[#354B35] font-medium text-[11px]">
                      Calculated at checkout
                    </span>
                  </div>

                  {tax > 0 && (
                    <div className="flex justify-between">
                      <span>GST / Taxes</span>
                      <span className="font-medium text-[#222922]">₹{tax}</span>
                    </div>
                  )}
                </div>

                <div className="pt-3 border-t border-[#F0ECE1] flex items-baseline justify-between">
                  <span className="font-serif font-bold text-base text-[#222922]">
                    To Pay
                  </span>
                  <span className="font-serif font-bold text-2xl text-[#354B35]">
                    ₹{total}
                  </span>
                </div>

                {hasUnavailableItems && (
                  <div className="p-3 bg-rose-50 border border-rose-200 rounded-2xl flex items-start gap-2.5 text-xs text-rose-900">
                    <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-semibold block">One or more items in your cart are currently unavailable.</span>
                      <span className="text-[11px] text-rose-800">Please remove unavailable items to continue.</span>
                    </div>
                  </div>
                )}

                {isBelowMinimum && (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-2xl flex items-start gap-2.5 text-xs text-amber-900">
                    <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-semibold block">Minimum order value is ₹{minimumOrderValue}.</span>
                      <span className="text-[11px] text-amber-800">Add ₹{shortfall} more to continue.</span>
                    </div>
                  </div>
                )}

                {!acceptingOrders ? (
                  <div className="space-y-2">
                    <button
                      disabled
                      className="w-full flex items-center justify-center gap-2 py-4 rounded-full bg-amber-100 text-amber-900 border border-amber-300 text-sm font-bold shadow-none cursor-not-allowed opacity-90"
                    >
                      <span>Ordering is temporarily unavailable</span>
                    </button>
                    <p className="text-center text-xs text-amber-800">
                      Our kitchen is resting. Your cart items are safely saved.
                    </p>
                  </div>
                ) : isBelowMinimum ? (
                  <button
                    disabled
                    className="w-full flex items-center justify-center gap-2 py-4 rounded-full bg-gray-200 text-gray-400 text-sm font-bold shadow-none cursor-not-allowed opacity-80"
                  >
                    <span>Minimum Order ₹{minimumOrderValue} (Add ₹{shortfall})</span>
                  </button>
                ) : hasUnavailableItems ? (
                  <button
                    disabled
                    className="w-full flex items-center justify-center gap-2 py-4 rounded-full bg-gray-200 text-gray-500 text-sm font-bold shadow-none cursor-not-allowed opacity-80"
                  >
                    <span>Remove Unavailable Items to Checkout</span>
                  </button>
                ) : (
                  <Link
                    href="/checkout"
                    className="w-full flex items-center justify-center gap-2 py-4 rounded-full bg-[#354B35] text-[#F7F3EA] text-sm font-bold shadow-md hover:bg-[#253525] transition-all cursor-pointer"
                  >
                    <span>Proceed to Checkout</span>
                    <ArrowRight className="w-4 h-4 text-[#B99A60]" />
                  </Link>
                )}

                <div className="pt-2 flex items-center justify-center gap-2 text-[11px] text-[#8A9A86]">
                  <ShieldCheck className="w-4 h-4 text-[#354B35]" />
                  <span>Verified Safe & Contactless Delivery</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
}
