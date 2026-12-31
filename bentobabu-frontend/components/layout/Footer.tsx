"use client";

import React from "react";
import Link from "next/link";
import Image from "next/image";
import {
  Heart,
  ShieldCheck,
  Leaf,
  Clock,
  Mail,
  Phone,
  MapPin,
} from "lucide-react";
import { brandConfig } from "@/config/brand";
import { useBrandConfig } from "@/hooks/useBrandConfig";
import { useCategories } from "@/hooks/useQueries";

export function Footer() {
  const brand = useBrandConfig();
  const { data: categories = [] } = useCategories();
  return (
    <footer className="bg-[#243324] text-[#EDE8DE] pt-10 pb-8 md:pt-16 md:pb-12 border-t border-[#354B35]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Quality Badges */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-x-4 gap-y-6 pb-8 mb-8 md:gap-6 md:pb-12 md:mb-12 border-b border-[#354B35]/60 text-center">
          <div className="flex flex-col items-center gap-1.5 md:gap-2">
            <div className="w-10 h-10 md:w-12 md:h-12 rounded-2xl bg-[#354B35] flex items-center justify-center text-[#B99A60]">
              <Leaf className="w-5 h-5 md:w-6 md:h-6" />
            </div>
            <div className="font-semibold text-white text-xs sm:text-sm">Farm-Fresh & Clean</div>
            <div className="text-[11px] md:text-xs text-[#B5C4B1] max-w-[200px] leading-relaxed">
              Procured daily from certified regional farmers with zero preservatives.
            </div>
          </div>

          <div className="flex flex-col items-center gap-1.5 md:gap-2">
            <div className="w-10 h-10 md:w-12 md:h-12 rounded-2xl bg-[#354B35] flex items-center justify-center text-[#B99A60]">
              <Heart className="w-5 h-5 md:w-6 md:h-6" />
            </div>
            <div className="font-semibold text-white text-xs sm:text-sm">Nutrition-First Recipes</div>
            <div className="text-[11px] md:text-xs text-[#B5C4B1] max-w-[200px] leading-relaxed">
              Balanced macronutrients calibrated by certified clinical nutritionists.
            </div>
          </div>

          <div className="flex flex-col items-center gap-1.5 md:gap-2">
            <div className="w-10 h-10 md:w-12 md:h-12 rounded-2xl bg-[#354B35] flex items-center justify-center text-[#B99A60]">
              <ShieldCheck className="w-5 h-5 md:w-6 md:h-6" />
            </div>
            <div className="font-semibold text-white text-xs sm:text-sm">Gourmet Hygiene</div>
            <div className="text-[11px] md:text-xs text-[#B5C4B1] max-w-[200px] leading-relaxed">
              FSSAI compliant sterile kitchen with daily hygiene audits.
            </div>
          </div>

          <div className="flex flex-col items-center gap-1.5 md:gap-2">
            <div className="w-10 h-10 md:w-12 md:h-12 rounded-2xl bg-[#354B35] flex items-center justify-center text-[#B99A60]">
              <Clock className="w-5 h-5 md:w-6 md:h-6" />
            </div>
            <div className="font-semibold text-white text-xs sm:text-sm">Freshly Prepared Meals</div>
            <div className="text-[11px] md:text-xs text-[#B5C4B1] max-w-[200px] leading-relaxed">
              Wholesome meals prepared daily with care in our local kitchen.
            </div>
          </div>
        </div>

        {/* Main Links Grid */}
        <div className="grid grid-cols-2 md:grid-cols-2 lg:grid-cols-5 gap-x-6 gap-y-8 md:gap-10 pb-8 md:pb-12 border-b border-[#354B35]/60">
          {/* Brand Info */}
          <div className="col-span-2 lg:col-span-2 flex flex-col items-center text-center md:items-start md:text-left space-y-3.5 md:space-y-4">
            <Link
              href="/"
              className="inline-flex items-center group py-1"
              aria-label={brand.name}
            >
              <div className="relative h-13 sm:h-14 px-3.5 py-1.5 rounded-2xl bg-[#F7F3EA] shadow-xs flex items-center group-hover:scale-102 transition-transform duration-200">
                <Image
                  src={brandConfig.logo.imagePath}
                  alt={brand.name}
                  width={220}
                  height={110}
                  className="h-full w-auto max-w-[200px] object-contain"
                />
              </div>
            </Link>
            <p className="text-xs font-semibold tracking-wide text-[#DFC89B]">
              Good Food. Better Living.
            </p>
            <p className="text-xs leading-relaxed text-[#B5C4B1] max-w-sm">
              {brand.description}
            </p>
            <div className="flex items-center justify-center md:justify-start gap-3 pt-1 md:pt-2 text-[#B99A60]">
              <a
                href={brand.social.instagram}
                target="_blank"
                rel="noreferrer"
                className="w-9 h-9 rounded-full bg-[#354B35] flex items-center justify-center hover:bg-[#B99A60] hover:text-[#243324] transition-colors"
                aria-label="Instagram"
              >
                <svg className="w-4 h-4 fill-current" viewBox="0 0 24 24">
                  <path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163c-3.259 0-3.667.014-4.947.072-4.358.2-6.78 2.618-6.98 6.98-.059 1.281-.073 1.689-.073 4.948 0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98-1.281-.059-1.69-.073-4.949-.073zm0 5.838c-3.403 0-6.162 2.759-6.162 6.162s2.759 6.163 6.162 6.163 6.162-2.759 6.162-6.163c0-3.403-2.759-6.162-6.162-6.162zm0 10.162c-2.209 0-4-1.79-4-4 0-2.209 1.791-4 4-4s4 1.791 4 4c0 2.21-1.791 4-4 4zm6.406-11.845c-.796 0-1.441.645-1.441 1.44s.645 1.44 1.441 1.44c.795 0 1.439-.645 1.439-1.44s-.644-1.44-1.439-1.44z"/>
                </svg>
              </a>
              <a
                href={brand.social.facebook}
                target="_blank"
                rel="noreferrer"
                className="w-9 h-9 rounded-full bg-[#354B35] flex items-center justify-center hover:bg-[#B99A60] hover:text-[#243324] transition-colors"
                aria-label="Facebook"
              >
                <svg className="w-4 h-4 fill-current" viewBox="0 0 24 24">
                  <path d="M9 8H6v4h3v12h5V12h3.642L18 8h-4V6.333C14 5.374 14.5 5 15.5 5H18V0h-3.808C10.595 0 9 1.583 9 4.615V8z"/>
                </svg>
              </a>
              <a
                href={brand.social.twitter}
                target="_blank"
                rel="noreferrer"
                className="w-9 h-9 rounded-full bg-[#354B35] flex items-center justify-center hover:bg-[#B99A60] hover:text-[#243324] transition-colors"
                aria-label="Twitter"
              >
                <svg className="w-4 h-4 fill-current" viewBox="0 0 24 24">
                  <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/>
                </svg>
              </a>
              <a
                href={brand.social.linkedin}
                target="_blank"
                rel="noreferrer"
                className="w-9 h-9 rounded-full bg-[#354B35] flex items-center justify-center hover:bg-[#B99A60] hover:text-[#243324] transition-colors"
                aria-label="LinkedIn"
              >
                <svg className="w-4 h-4 fill-current" viewBox="0 0 24 24">
                  <path d="M19 0h-14c-2.761 0-5 2.239-5 5v14c0 2.761 2.239 5 5 5h14c2.762 0 5-2.239 5-5v-14c0-2.761-2.238-5-5-5zm-11 19h-3v-11h3v11zm-1.5-12.268c-.966 0-1.75-.79-1.75-1.764s.784-1.764 1.75-1.764 1.75.79 1.75 1.764-.783 1.764-1.75 1.764zm13.5 12.268h-3v-5.604c0-3.368-4-3.113-4 0v5.604h-3v-11h3v1.765c1.396-2.586 7-2.777 7 2.476v6.759z"/>
                </svg>
              </a>
            </div>
          </div>

          {/* Quick Links */}
          <div className="col-span-1 space-y-3 text-center md:text-left">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#DFC89B]">
              Explore
            </h3>
            <ul className="space-y-2.5 md:space-y-2 text-xs text-[#EDE8DE]/80">
              <li>
                <Link href="/" className="inline-block py-0.5 leading-snug wrap-break-word hover:text-white transition-colors">
                  Home
                </Link>
              </li>
              <li>
                <Link href="/menu" className="inline-block py-0.5 leading-snug wrap-break-word hover:text-white transition-colors">
                  Full Menu
                </Link>
              </li>
              <li>
                <Link href="/offers" className="inline-block py-0.5 leading-snug wrap-break-word hover:text-white transition-colors">
                  Curated Offers
                </Link>
              </li>
              <li>
                <Link href="/videos" className="inline-block py-0.5 leading-snug wrap-break-word hover:text-white transition-colors">
                  Videos & Recipes
                </Link>
              </li>
              <li>
                <Link href="/cart" className="inline-block py-0.5 leading-snug wrap-break-word hover:text-white transition-colors">
                  Cart & Checkout
                </Link>
              </li>
              <li>
                <Link href="/account" className="inline-block py-0.5 leading-snug wrap-break-word hover:text-white transition-colors">
                  My Orders & Account
                </Link>
              </li>
              <li>
                <Link href="/support" className="inline-block py-0.5 leading-snug wrap-break-word hover:text-white transition-colors">
                  Customer Support & Help
                </Link>
              </li>
              <li>
                <Link href="/#why-choose-us" className="inline-block py-0.5 leading-snug wrap-break-word hover:text-white transition-colors">
                  Our Philosophy
                </Link>
              </li>
            </ul>
          </div>

          {/* Target Collections */}
          <div className="col-span-1 space-y-3 text-center md:text-left">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#DFC89B]">
              Collections
            </h3>
            <ul className="space-y-2.5 md:space-y-2 text-xs text-[#EDE8DE]/80">
              {categories.length > 0 ? (
                categories.slice(0, 5).map((c) => (
                  <li key={c.id || c.slug}>
                    <Link
                      href={`/categories/${c.slug}`}
                      className="inline-block py-0.5 leading-snug wrap-break-word hover:text-white transition-colors"
                    >
                      {c.name}
                    </Link>
                  </li>
                ))
              ) : (
                <li>
                  <Link href="/menu" className="inline-block py-0.5 leading-snug wrap-break-word hover:text-white transition-colors">
                    Explore Menu
                  </Link>
                </li>
              )}
            </ul>
          </div>

          {/* Contact Details */}
          <div className="col-span-2 md:col-span-1 space-y-3 bg-[#2B432B]/45 md:bg-transparent rounded-2xl p-4 md:p-0 border border-[#354B35]/60 md:border-0">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#DFC89B]">
              Kitchen & Contact
            </h3>
            <ul className="space-y-2.5 text-xs text-[#EDE8DE]/80">
              <li className="flex items-start gap-2.5 md:gap-2">
                <MapPin className="w-4 h-4 text-[#B99A60] shrink-0 mt-0.5" />
                <span className="leading-relaxed wrap-break-word">{brand.contact.address}</span>
              </li>
              <li className="flex items-center gap-2.5 md:gap-2">
                <Phone className="w-4 h-4 text-[#B99A60] shrink-0" />
                <a
                  href={`tel:${brand.contact.phone.replace(/[^0-9+]/g, "")}`}
                  className="hover:text-white transition-colors"
                >
                  {brand.contact.phone}
                </a>
              </li>
              <li className="flex items-center gap-2.5 md:gap-2">
                <Mail className="w-4 h-4 text-[#B99A60] shrink-0" />
                <a
                  href={`mailto:${brand.contact.email}`}
                  className="wrap-break-word hover:text-white transition-colors"
                >
                  {brand.contact.email}
                </a>
              </li>
              <li className="flex items-center gap-2.5 md:gap-2">
                <Clock className="w-4 h-4 text-[#B99A60] shrink-0" />
                <span className="leading-relaxed">{brand.contact.operatingHours}</span>
              </li>
            </ul>
          </div>
        </div>

        {/* Bottom Bar */}
        <div className="pt-6 md:pt-8 flex flex-col sm:flex-row items-center justify-between text-center sm:text-left text-[11px] sm:text-xs text-[#8A9A86] gap-3 sm:gap-4">
          <div>
            &copy; {new Date().getFullYear()} {brand.name}. All rights reserved.
          </div>
          <div className="flex flex-wrap items-center justify-center sm:justify-end gap-x-4 gap-y-2 md:gap-6">
            <span>Privacy Policy</span>
            <Link
              href="/google-privacy-policy"
              className="hover:text-white transition-colors"
            >
              Google Privacy Policy
            </Link>
            <Link
              href="/terms"
              className="hover:text-white transition-colors"
            >
              Terms of Service
            </Link>
            <span>FSSAI License No. {brand.fssai?.number || "11223344000123"}</span>
          </div>
        </div>
      </div>
    </footer>
  );
}
