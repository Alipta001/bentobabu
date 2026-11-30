"use client";

import React, { useState, useMemo } from "react";
import { ChevronLeft, ChevronRight, Star, Quote, CheckCircle2 } from "lucide-react";

export interface HomeReviewItem {
  id: string;
  authorName?: string;
  rating?: number;
  title?: string;
  comment: string;
  productName?: string;
  isVerifiedPurchase?: boolean;
  isPreviewPlaceholder?: boolean;
}

interface ReviewCarouselProps {
  reviews: HomeReviewItem[];
}

export function ReviewCarousel({ reviews }: ReviewCarouselProps) {
  const [activeIndex, setActiveIndex] = useState(0);

  const items = useMemo(
    () => (Array.isArray(reviews) ? reviews.filter((r) => Boolean(r && r.comment?.trim())) : []),
    [reviews]
  );

  if (items.length === 0) {
    return null;
  }

  const total = items.length;
  const safeIndex = ((activeIndex % total) + total) % total;

  const handlePrev = () => {
    setActiveIndex((prev) => (prev - 1 + total) % total);
  };

  const handleNext = () => {
    setActiveIndex((prev) => (prev + 1) % total);
  };

  // Build visible window of up to 3 cards wrapping smoothly
  const visibleCount = Math.min(3, total);
  const visibleItems = Array.from({ length: visibleCount }, (_, offset) => {
    const idx = (safeIndex + offset) % total;
    return { item: items[idx], originalIdx: idx, offset };
  });

  return (
    <div
      role="region"
      aria-roledescription="carousel"
      aria-label="Customer reviews"
      className="relative rounded-[2rem] p-5 sm:p-8 bg-gradient-to-br from-[#F7F3EA]/90 via-[#FDFBF7]/80 to-[#EDE8DE]/85 border border-[#E5DFC5]/70 shadow-[0_12px_40px_-16px_rgba(36,51,36,0.08)] overflow-hidden"
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft") handlePrev();
        if (e.key === "ArrowRight") handleNext();
      }}
    >
      {/* Subtle warm ivory, muted gold & forest-green ambient glow for glass depth */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-20 -left-16 w-72 h-72 rounded-full bg-[#DFC89B]/20 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-24 -right-16 w-80 h-80 rounded-full bg-[#354B35]/8 blur-3xl"
      />

      <div className="relative space-y-8">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {visibleItems.map(({ item, originalIdx, offset }) => {
            const visibilityClass =
              offset === 0
                ? "flex"
                : offset === 1
                ? "hidden md:flex"
                : "hidden lg:flex";

            const isActiveCard = offset === 0;

            const validRating =
              typeof item.rating === "number" && item.rating >= 1 && item.rating <= 5
                ? Math.round(item.rating)
                : null;

            return (
              <article
                key={`${item.id}-${originalIdx}`}
                className={`${visibilityClass} flex-col justify-between rounded-3xl p-7 backdrop-blur-md transition-all duration-300 motion-reduce:transition-none space-y-5 ${
                  isActiveCard
                    ? "bg-white/75 border border-[#B99A60]/45 shadow-[0_14px_34px_-14px_rgba(36,51,36,0.14)] ring-1 ring-white/80"
                    : "bg-white/55 border border-white/70 shadow-[0_8px_24px_-12px_rgba(36,51,36,0.08)] hover:bg-white/70 hover:border-[#E5DFC5]"
                }`}
              >
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-3">
                    {validRating !== null ? (
                      <div
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#F7F3EA]/80 border border-[#E5DFC5]/70"
                        aria-label={`Rated ${validRating} out of 5 stars`}
                      >
                        {Array.from({ length: 5 }, (_, starIdx) => (
                          <Star
                            key={starIdx}
                            className={`w-3.5 h-3.5 ${
                              starIdx < validRating
                                ? "fill-[#B99A60] text-[#B99A60]"
                                : "text-[#DFD7C2]"
                            }`}
                          />
                        ))}
                      </div>
                    ) : (
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-[#755C2B]">
                        {item.isPreviewPlaceholder ? "Preview Card" : "Customer Note"}
                      </span>
                    )}

                    <Quote className="w-5 h-5 text-[#B99A60]/60 shrink-0" aria-hidden="true" />
                  </div>

                  {item.title && (
                    <h3 className="font-serif text-lg font-bold text-[#222922] leading-snug">
                      {item.title}
                    </h3>
                  )}

                  <p className="text-xs sm:text-sm text-[#3E4B3E] leading-relaxed">
                    &ldquo;{item.comment}&rdquo;
                  </p>
                </div>

                <div className="pt-4 border-t border-[#E5DFC5]/60 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    {item.authorName && (
                      <div className="font-serif text-sm font-bold text-[#222922] truncate">
                        {item.authorName}
                      </div>
                    )}
                    {item.productName && (
                      <div className="text-[11px] text-[#5C695C] truncate">
                        {item.productName}
                      </div>
                    )}
                  </div>

                  {item.isVerifiedPurchase && !item.isPreviewPlaceholder && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#354B35]/10 border border-[#354B35]/15 text-[#243324] text-[10px] font-semibold shrink-0">
                      <CheckCircle2 className="w-3 h-3 text-[#354B35]" />
                      <span>Verified Order</span>
                    </span>
                  )}
                </div>
              </article>
            );
          })}
        </div>

        {total > 1 && (
          <div className="flex items-center justify-between gap-4">
            <div
              className="inline-flex items-center gap-2 px-3 py-2 rounded-full bg-white/60 backdrop-blur-sm border border-[#E5DFC5]/80"
              role="tablist"
              aria-label="Review slides"
            >
              {items.map((item, idx) => {
                const isCurrent = idx === safeIndex;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={isCurrent}
                    aria-label={`Go to review ${idx + 1} of ${total}`}
                    onClick={() => setActiveIndex(idx)}
                    className={`h-2 rounded-full transition-all duration-300 motion-reduce:transition-none cursor-pointer ${
                      isCurrent
                        ? "w-7 bg-[#354B35]"
                        : "w-2 bg-[#C8BE9F]/80 hover:bg-[#B99A60]"
                    }`}
                  />
                );
              })}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handlePrev}
                aria-label="Previous reviews"
                className="w-10 h-10 rounded-full border border-[#E5DFC5]/90 bg-white/70 backdrop-blur-md text-[#354B35] hover:bg-[#354B35] hover:text-[#F7F3EA] hover:border-[#354B35] flex items-center justify-center transition-colors duration-200 motion-reduce:transition-none shadow-xs cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={handleNext}
                aria-label="Next reviews"
                className="w-10 h-10 rounded-full border border-[#E5DFC5]/90 bg-white/70 backdrop-blur-md text-[#354B35] hover:bg-[#354B35] hover:text-[#F7F3EA] hover:border-[#354B35] flex items-center justify-center transition-colors duration-200 motion-reduce:transition-none shadow-xs cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
