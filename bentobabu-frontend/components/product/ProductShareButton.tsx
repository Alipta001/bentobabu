"use client";

import React, { useEffect, useRef, useState } from "react";
import { Share2, Copy, Check, MessageCircle } from "lucide-react";
import { SITE_URL } from "@/lib/seo";
import { brandConfig } from "@/config/brand";
import { stripHtmlTags } from "@/utils/textFormat";
import { useToast } from "@/context/ToastContext";

interface ProductShareButtonProps {
  productName: string;
  productSlug: string;
  productDescription?: string;
  variant?: "icon" | "pill";
}

export function ProductShareButton({
  productName,
  productSlug,
  productDescription,
  variant = "icon",
}: ProductShareButtonProps) {
  const { showToast } = useToast();
  const [menuOpen, setMenuOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const shareUrl = `${SITE_URL}/product/${encodeURIComponent(productSlug)}`;
  const plainDesc = stripHtmlTags(productDescription || "").replace(/\s+/g, " ").trim();
  const shortDesc = plainDesc.length > 110 ? `${plainDesc.slice(0, 107).trimEnd()}...` : plainDesc;
  const shareTitle = `${productName} | ${brandConfig.name}`;
  const shareText = shortDesc
    ? `${productName} — ${shortDesc} | ${brandConfig.name}`
    : `Check out ${productName} on ${brandConfig.name}!`;

  useEffect(() => {
    if (!menuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [menuOpen]);

  const handleShareClick = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();

    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({
          title: shareTitle,
          text: shareText,
          url: shareUrl,
        });
        return;
      } catch (err: unknown) {
        if (err instanceof Error && err.name === "AbortError") {
          return;
        }
        // Fall through to WhatsApp / Copy Link menu if native share fails
      }
    }

    setMenuOpen((prev) => !prev);
  };

  const handleCopyLink = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();

    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareUrl);
      } else {
        throw new Error("Clipboard unavailable");
      }
      setCopied(true);
      showToast({
        title: "Link Copied",
        message: `${productName} link copied to clipboard.`,
        type: "success",
      });
      setTimeout(() => {
        setCopied(false);
        setMenuOpen(false);
      }, 1200);
    } catch {
      showToast({
        title: "Copy Failed",
        message: "Could not copy link. Please copy the URL from your browser.",
        type: "error",
      });
    }
  };

  const whatsappHref = `https://wa.me/?text=${encodeURIComponent(`${shareText}\n${shareUrl}`)}`;

  return (
    <div ref={containerRef} className="relative inline-block">
      {variant === "icon" ? (
        <button
          type="button"
          onClick={handleShareClick}
          aria-label={`Share ${productName}`}
          aria-expanded={menuOpen}
          title={`Share ${productName}`}
          className="w-8 h-8 rounded-full bg-white/95 backdrop-blur-md border border-[#E5DFC5] text-[#354B35] shadow-sm flex items-center justify-center hover:bg-[#354B35] hover:text-[#F7F3EA] hover:border-[#354B35] active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#354B35] transition-all duration-200 cursor-pointer"
        >
          <Share2 className="w-3.5 h-3.5" />
        </button>
      ) : (
        <button
          type="button"
          onClick={handleShareClick}
          aria-label={`Share ${productName}`}
          aria-expanded={menuOpen}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white border border-[#E5DFC5] text-xs font-semibold text-[#354B35] shadow-xs hover:bg-[#354B35] hover:text-[#F7F3EA] hover:border-[#354B35] active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#354B35] transition-all duration-200 cursor-pointer"
        >
          <Share2 className="w-3.5 h-3.5 text-[#B99A60]" />
          <span>Share</span>
        </button>
      )}

      {menuOpen && (
        <div
          role="menu"
          aria-label={`Share options for ${productName}`}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          className="absolute right-0 mt-2 w-48 rounded-2xl bg-white border border-[#E5DFC5] shadow-xl p-1.5 z-30 space-y-1"
        >
          <a
            href={whatsappHref}
            target="_blank"
            rel="noopener noreferrer"
            role="menuitem"
            onClick={(e) => {
              e.stopPropagation();
              setMenuOpen(false);
            }}
            className="flex items-center gap-2.5 w-full px-3 py-2 rounded-xl text-xs font-semibold text-[#222922] hover:bg-[#F7F3EA] transition-colors"
          >
            <MessageCircle className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>Share on WhatsApp</span>
          </a>
          <button
            type="button"
            role="menuitem"
            onClick={handleCopyLink}
            className="flex items-center gap-2.5 w-full px-3 py-2 rounded-xl text-xs font-semibold text-[#222922] hover:bg-[#F7F3EA] transition-colors cursor-pointer text-left"
          >
            {copied ? (
              <Check className="w-4 h-4 text-emerald-700 shrink-0" />
            ) : (
              <Copy className="w-4 h-4 text-[#755C2B] shrink-0" />
            )}
            <span>{copied ? "Link Copied!" : "Copy Link"}</span>
          </button>
        </div>
      )}
    </div>
  );
}
