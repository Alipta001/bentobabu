"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { Sparkles, ShoppingBag, Check } from "lucide-react";
import { offerService } from "@/services/offerService";
import { useCartSync } from "@/hooks/useCartSync";
import { useToast } from "@/context/ToastContext";
import { useOrderingStatus } from "@/context/OrderingStatusContext";
import { getOptimizedImageUrl, isCloudinaryUrl } from "@/utils/mediaUrl";
import { Product, PublicComboItem, PublicOffer } from "@/types";

interface ComboOffersSectionProps {
  compact?: boolean;
}

function toProductSnapshot(item: PublicComboItem): Product {
  return {
    id: item.productId,
    slug: item.slug || item.productId,
    name: item.name,
    description: "",
    price: item.price,
    categoryIds: [],
    dietary: "VEG",
    imageUrl: item.imageUrl || "",
    isAvailable: true,
    stockQuantity: 99,
    hasVariants: false,
  };
}

function extractApiErrorMessage(err: unknown): string {
  if (err && typeof err === "object") {
    const maybeAxios = err as { response?: { data?: { message?: string } }; message?: string };
    if (maybeAxios.response?.data?.message) {
      return maybeAxios.response.data.message;
    }
    if (maybeAxios.message) {
      return maybeAxios.message;
    }
  }
  return "Could not add combo items to cart. Please try again.";
}

function formatPrice(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

export function ComboOffersSection({ compact = false }: ComboOffersSectionProps) {
  const [combos, setCombos] = useState<PublicOffer[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [submittingOfferId, setSubmittingOfferId] = useState<string | null>(null);
  const [justAddedOfferId, setJustAddedOfferId] = useState<string | null>(null);

  const { addComboItems } = useCartSync();
  const { showToast } = useToast();
  const { acceptingOrders } = useOrderingStatus();

  useEffect(() => {
    let mounted = true;
    offerService
      .getPublicOffers()
      .then((list) => {
        if (!mounted) return;
        const now = Date.now();
        const eligible = list
          .filter((offer) => {
            if (offer.offerType !== "COMBO") return false;
            if (offer.isActive === false) return false;
            if (offer.startDate && new Date(offer.startDate).getTime() > now) return false;
            if (offer.expiryDate && new Date(offer.expiryDate).getTime() <= now) return false;
            const cfg = offer.comboConfig;
            return (
              Boolean(cfg) &&
              Array.isArray(cfg?.items) &&
              cfg.items.length >= 2 &&
              cfg.customerSavings > 0
            );
          })
          .sort((a, b) => (b.priority || 0) - (a.priority || 0));
        setCombos(eligible);
      })
      .finally(() => {
        if (mounted) setIsLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, []);

  if (isLoading || combos.length === 0) {
    return null;
  }

  const handleAddCombo = async (offer: PublicOffer) => {
    const cfg = offer.comboConfig;
    if (!cfg || !Array.isArray(cfg.items) || cfg.items.length < 2) return;
    if (submittingOfferId === offer.id || !acceptingOrders) return;

    setSubmittingOfferId(offer.id);
    try {
      await addComboItems(
        cfg.items.map((item) => ({
          product: toProductSnapshot(item),
          quantity: item.quantity,
        }))
      );
      setJustAddedOfferId(offer.id);
      showToast({
        title: "Combo Items Added to Cart",
        message: `${offer.name} items added. Eligible savings are calculated in your cart.`,
        type: "success",
        action: {
          label: "View Cart & Checkout →",
          href: "/cart",
        },
      });
      setTimeout(() => {
        setJustAddedOfferId((prev) => (prev === offer.id ? null : prev));
      }, 1500);
    } catch (err: unknown) {
      showToast({
        title: "Unable to Add Combo",
        message: extractApiErrorMessage(err),
        type: "error",
      });
    } finally {
      setSubmittingOfferId(null);
    }
  };

  const gridContent = (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 text-xs uppercase font-bold tracking-widest text-[#755C2B]">
            <Sparkles className="w-3.5 h-3.5 text-[#B99A60]" />
            <span>Curated Combos</span>
          </div>
          <h2 className="font-serif text-2xl sm:text-3xl font-bold text-[#243324]">
            Value Meal Combos
          </h2>
          <p className="text-xs sm:text-sm text-[#4A584A]">
            Pair your favourites together and unlock bundle savings automatically at checkout.
          </p>
        </div>
      </div>

      <div className={`grid grid-cols-1 ${combos.length > 1 ? "lg:grid-cols-2" : ""} gap-6`}>
        {combos.map((offer) => {
          const cfg = offer.comboConfig!;
          const isSubmitting = submittingOfferId === offer.id;
          const isJustAdded = justAddedOfferId === offer.id;

          return (
            <div
              key={offer.id}
              className="bg-white rounded-3xl border border-[#E5DFC5] p-5 sm:p-6 shadow-xs hover:shadow-lg transition-all flex flex-col justify-between gap-5"
            >
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="font-serif text-xl font-bold text-[#1E2B1E]">{offer.name}</h3>
                    {(offer.customerDescription || offer.conditionsSummary) && (
                      <p className="text-xs sm:text-sm text-[#4A584A] mt-1">
                        {offer.customerDescription || offer.conditionsSummary}
                      </p>
                    )}
                  </div>
                  <span className="shrink-0 inline-flex items-center px-3 py-1 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-bold">
                    Save ₹{formatPrice(cfg.customerSavings)}
                  </span>
                </div>

                {/* Included Products */}
                <div className="space-y-2.5">
                  {cfg.items.map((item) => {
                    const imgSrc = getOptimizedImageUrl(item.imageUrl, "thumbnail");
                    const unoptimized = !isCloudinaryUrl(imgSrc) && imgSrc.startsWith("http");
                    return (
                      <div
                        key={item.productId}
                        className="flex items-center justify-between gap-3 p-2.5 rounded-2xl bg-[#F7F3EA]/70 border border-[#E5DFC5]"
                      >
                        <Link
                          href={`/product/${item.slug || item.productId}`}
                          className="flex items-center gap-3 min-w-0 flex-1"
                        >
                          <div className="relative w-12 h-12 rounded-xl overflow-hidden bg-[#EDE8DE] shrink-0 border border-[#E5DFC5]">
                            <Image
                              src={imgSrc}
                              alt={item.name}
                              fill
                              sizes="48px"
                              unoptimized={unoptimized}
                              className="object-cover"
                            />
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-[#1E2B1E] truncate">
                              {item.name}
                            </p>
                            <p className="text-xs text-[#626F62]">
                              Qty: {item.quantity} • ₹{formatPrice(item.price)} each
                            </p>
                          </div>
                        </Link>
                        <div className="text-sm font-semibold text-[#354B35] shrink-0">
                          ₹{formatPrice(item.price * item.quantity)}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Pricing Summary + CTA */}
              <div className="pt-4 border-t border-[#E5DFC5] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-0.5">
                  <div className="flex items-baseline gap-2.5">
                    <span className="text-xl font-bold text-[#1E2B1E]">
                      ₹{formatPrice(cfg.comboPrice)}
                    </span>
                    <span className="text-sm text-[#626F62] line-through">
                      ₹{formatPrice(cfg.originalCombinedPrice)}
                    </span>
                    <span className="text-xs font-semibold text-emerald-700">
                      You save ₹{formatPrice(cfg.customerSavings)}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#626F62]">
                    Combo discount applies in cart when all bundle items are present
                  </p>
                </div>

                <button
                  type="button"
                  disabled={isSubmitting || !acceptingOrders}
                  onClick={() => void handleAddCombo(offer)}
                  className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-full bg-[#354B35] text-[#F7F3EA] text-xs sm:text-sm font-semibold hover:bg-[#253525] transition-colors disabled:opacity-50 cursor-pointer shrink-0"
                >
                  {isJustAdded ? (
                    <>
                      <Check className="w-4 h-4 text-[#DFC89B]" />
                      <span>Added to Cart</span>
                    </>
                  ) : (
                    <>
                      <ShoppingBag className="w-4 h-4 text-[#DFC89B]" />
                      <span>
                        {!acceptingOrders
                          ? "Ordering Paused"
                          : isSubmitting
                            ? "Adding Combo..."
                            : "Add Combo to Cart"}
                      </span>
                    </>
                  )}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );

  if (compact) {
    return (
      <section aria-label="Combo Offers" className="mb-8">
        {gridContent}
      </section>
    );
  }

  return (
    <section aria-label="Combo Offers" className="py-16 bg-[#F7F3EA]/70 border-b border-[#E5DFC5]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">{gridContent}</div>
    </section>
  );
}
