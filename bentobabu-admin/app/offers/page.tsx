"use client";

import React, { useCallback, useEffect, useState } from "react";
import { AdminShell } from "@/components/layout/AdminShell";
import {
  Sparkles,
  Plus,
  Search,
  Copy,
  Edit2,
  Trash2,
  Eye,
  Power,
  X,
  CheckCircle2,
  AlertCircle,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { offerService } from "@/services/offerService";
import { MediaImageUpload } from "@/components/media/MediaImageUpload";
import { useAdminAuth } from "@/context/AdminAuthContext";
import { useAdminCategories, useAdminProducts } from "@/hooks/useAdminQueries";
import { AdminOffer, OfferApplicationMode, OfferDashboardStats, OfferType } from "@/types";
import { toast } from "sonner";

function toLocalDateTimeInput(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function getOfferStatusBadge(offer: AdminOffer): { label: string; classes: string } {
  const now = new Date();
  const start = new Date(offer.startDate);
  const exp = new Date(offer.expiryDate);
  if (exp <= now) {
    return { label: "Expired", classes: "bg-red-50 text-red-700 border-red-200" };
  }
  if (!offer.isActive) {
    return { label: "Inactive", classes: "bg-gray-100 text-gray-600 border-gray-200" };
  }
  if (start > now) {
    return { label: "Scheduled", classes: "bg-amber-50 text-amber-800 border-amber-200" };
  }
  return { label: "Active", classes: "bg-emerald-50 text-emerald-700 border-emerald-200" };
}

function formatDiscountLabel(offer: AdminOffer): string {
  if (offer.offerType === "BOGO") {
    const buyQty = offer.bogoConfig?.buyQuantity || 1;
    const getQty = offer.bogoConfig?.getQuantity || 1;
    return `Buy ${buyQty} Get ${getQty} Free`;
  }
  if (offer.offerType === "COMBO") {
    return `Combo at ₹${offer.comboConfig?.comboPrice ?? 0}`;
  }
  if (offer.discountValueType === "FLAT" || offer.offerType === "FLAT") {
    return `₹${offer.discountValue} OFF`;
  }
  return `${offer.discountValue}% OFF${offer.maximumDiscount ? ` (up to ₹${offer.maximumDiscount})` : ""}`;
}

interface ComboFormItem {
  productId: string;
  quantity: number;
}

interface OfferFormState {
  name: string;
  internalDescription: string;
  customerDescription: string;
  imageUrl: string;
  isFeatured: boolean;
  offerType: OfferType;
  applicationMode: OfferApplicationMode;
  promoCode: string;
  discountValueType: "PERCENTAGE" | "FLAT";
  discountValue: number;
  minimumOrderAmount: number;
  maximumDiscount: string;
  maxApplicationsPerOrder: number;
  buyQuantity: number;
  getQuantity: number;
  sameProduct: boolean;
  rewardProducts: string[];
  allowMultipleRewards: boolean;
  maxRewardsPerOrder: number;
  comboItems: ComboFormItem[];
  comboPrice: string;
  applicableProducts: string[];
  applicableCategories: string[];
  isFirstOrderOnly: boolean;
  startDate: string;
  expiryDate: string;
  usageLimit: string;
  usageLimitPerUser: number;
  priority: number;
  isStackable: boolean;
  canCombineWithCoupon: boolean;
  canCombineWithAutomatic: boolean;
  isActive: boolean;
  isVisibleToCustomers: boolean;
}

function createInitialForm(): OfferFormState {
  const now = new Date();
  const nextMonth = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
  return {
    name: "",
    internalDescription: "",
    customerDescription: "",
    imageUrl: "",
    isFeatured: false,
    offerType: "PERCENTAGE",
    applicationMode: "AUTOMATIC",
    promoCode: "",
    discountValueType: "PERCENTAGE",
    discountValue: 15,
    minimumOrderAmount: 0,
    maximumDiscount: "150",
    maxApplicationsPerOrder: 1,
    buyQuantity: 1,
    getQuantity: 1,
    sameProduct: true,
    rewardProducts: [],
    allowMultipleRewards: true,
    maxRewardsPerOrder: 5,
    comboItems: [],
    comboPrice: "",
    applicableProducts: [],
    applicableCategories: [],
    isFirstOrderOnly: false,
    startDate: toLocalDateTimeInput(now.toISOString()),
    expiryDate: toLocalDateTimeInput(nextMonth.toISOString()),
    usageLimit: "",
    usageLimitPerUser: 1,
    priority: 10,
    isStackable: false,
    canCombineWithCoupon: false,
    canCombineWithAutomatic: false,
    isActive: true,
    isVisibleToCustomers: true,
  };
}

export default function OffersPage() {
  const [offers, setOffers] = useState<AdminOffer[]>([]);
  const [stats, setStats] = useState<OfferDashboardStats>({
    totalOffers: 0,
    activeOffers: 0,
    scheduledOffers: 0,
    expiredOffers: 0,
    totalRedemptions: 0,
    totalDiscountGiven: 0,
  });
  const [isLoading, setIsLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [typeFilter, setTypeFilter] = useState("ALL");

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingOffer, setEditingOffer] = useState<AdminOffer | null>(null);
  const [viewingOffer, setViewingOffer] = useState<AdminOffer | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [form, setForm] = useState<OfferFormState>(createInitialForm);
  const [comboProductToAdd, setComboProductToAdd] = useState("");

  const { isAuthenticated } = useAdminAuth();
  const { data: products = [] } = useAdminProducts({});
  const { data: categories = [] } = useAdminCategories();

  const eligibleComboProducts = products.filter(
    (p) => p.isActive !== false && p.isAvailable !== false && !p.hasVariants
  );

  const resolveComboProductInfo = (productId: string) => {
    const fromCatalog = products.find((p) => p.id === productId);
    if (fromCatalog) {
      return {
        name: fromCatalog.name,
        price: Number(fromCatalog.price) || 0,
        hasVariants: Boolean(fromCatalog.hasVariants),
      };
    }
    const fromOffer = editingOffer?.comboConfig?.items?.find((it) => {
      const pid = typeof it.product === "string" ? it.product : it.product?.id || it.product?._id || "";
      return pid === productId;
    });
    if (fromOffer && typeof fromOffer.product === "object") {
      return {
        name: fromOffer.product.name,
        price: Number(fromOffer.product.price) || 0,
        hasVariants: Boolean(fromOffer.product.hasVariants),
      };
    }
    return { name: productId, price: 0, hasVariants: false };
  };

  const comboOriginalPaise = form.comboItems.reduce((sum, item) => {
    const info = resolveComboProductInfo(item.productId);
    const unitPaise = Math.round(info.price * 100);
    return sum + Math.max(0, unitPaise) * Math.max(0, item.quantity);
  }, 0);
  const comboPriceInput = form.comboPrice.trim();
  const comboPriceParsed = comboPriceInput === "" ? null : Number(comboPriceInput);
  const comboPricePaise =
    comboPriceParsed !== null && Number.isFinite(comboPriceParsed) && comboPriceParsed >= 0
      ? Math.round(comboPriceParsed * 100)
      : null;
  const comboSavingsPaise =
    comboPricePaise !== null && comboOriginalPaise > 0 ? comboOriginalPaise - comboPricePaise : 0;
  const comboDiscountPercent =
    comboOriginalPaise > 0 && comboSavingsPaise > 0
      ? Math.round((comboSavingsPaise / comboOriginalPaise) * 100)
      : 0;

  const loadOffers = useCallback(async () => {
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const res = await offerService.list({
        page,
        limit: 15,
        search: search.trim() || undefined,
        status: statusFilter,
        offerType: typeFilter,
      });
      setOffers(res.offers);
      setStats(res.stats);
      setTotalPages(res.totalPages);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to load offers";
      setErrorMsg(msg);
    } finally {
      setIsLoading(false);
    }
  }, [page, search, statusFilter, typeFilter]);

  useEffect(() => {
    if (!isAuthenticated) return;
    const timer = window.setTimeout(() => {
      void loadOffers();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [isAuthenticated, loadOffers]);

  const openCreateModal = () => {
    setEditingOffer(null);
    setForm(createInitialForm());
    setComboProductToAdd("");
    setIsModalOpen(true);
  };

  const openEditModal = (offer: AdminOffer) => {
    setEditingOffer(offer);
    setComboProductToAdd("");
    setForm({
      name: offer.name,
      internalDescription: offer.internalDescription || "",
      customerDescription: offer.customerDescription || "",
      imageUrl: offer.imageUrl || "",
      isFeatured: Boolean(offer.isFeatured),
      offerType: offer.offerType,
      applicationMode: offer.applicationMode,
      promoCode: offer.promoCode || "",
      discountValueType: offer.discountValueType || "PERCENTAGE",
      discountValue: offer.discountValue || 0,
      minimumOrderAmount: offer.minimumOrderAmount || 0,
      maximumDiscount: offer.maximumDiscount !== null && offer.maximumDiscount !== undefined ? String(offer.maximumDiscount) : "",
      maxApplicationsPerOrder: offer.maxApplicationsPerOrder || 1,
      buyQuantity: offer.bogoConfig?.buyQuantity || 1,
      getQuantity: offer.bogoConfig?.getQuantity || 1,
      sameProduct: offer.bogoConfig?.sameProduct !== false,
      rewardProducts: (offer.bogoConfig?.rewardProducts || []).map((id) => String(id)),
      allowMultipleRewards: offer.bogoConfig?.allowMultipleRewards !== false,
      maxRewardsPerOrder: offer.bogoConfig?.maxRewardsPerOrder || 5,
      comboItems: (offer.comboConfig?.items || [])
        .map((it) => ({
          productId: typeof it.product === "string" ? it.product : it.product?.id || it.product?._id || "",
          quantity: Number(it.quantity) || 1,
        }))
        .filter((it) => Boolean(it.productId)),
      comboPrice:
        offer.comboConfig?.comboPrice !== null && offer.comboConfig?.comboPrice !== undefined
          ? String(offer.comboConfig.comboPrice)
          : "",
      applicableProducts: (offer.applicableProducts || []).map((p) => (typeof p === "string" ? p : p.id || p._id || "")).filter(Boolean),
      applicableCategories: (offer.applicableCategories || []).map((c) => (typeof c === "string" ? c : c.id || c._id || "")).filter(Boolean),
      isFirstOrderOnly: Boolean(offer.isFirstOrderOnly),
      startDate: toLocalDateTimeInput(offer.startDate),
      expiryDate: toLocalDateTimeInput(offer.expiryDate),
      usageLimit: offer.usageLimit !== null && offer.usageLimit !== undefined ? String(offer.usageLimit) : "",
      usageLimitPerUser: offer.usageLimitPerUser || 1,
      priority: offer.priority ?? 10,
      isStackable: Boolean(offer.isStackable),
      canCombineWithCoupon: Boolean(offer.canCombineWithCoupon),
      canCombineWithAutomatic: Boolean(offer.canCombineWithAutomatic),
      isActive: Boolean(offer.isActive),
      isVisibleToCustomers: offer.isVisibleToCustomers !== false,
    });
    setIsModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) {
      toast.error("Offer name is required");
      return;
    }
    if (form.applicationMode === "COUPON" && !form.promoCode.trim()) {
      toast.error("Promo code is required for coupon offers");
      return;
    }
    if (!form.expiryDate || new Date(form.expiryDate) <= new Date(form.startDate)) {
      toast.error("Expiration date must be after start date");
      return;
    }

    if (form.offerType === "COMBO") {
      if (form.comboItems.length < 2) {
        toast.error("Please add at least 2 distinct products to the combo");
        return;
      }
      const seen = new Set<string>();
      for (const item of form.comboItems) {
        if (!item.productId || seen.has(item.productId)) {
          toast.error("Combo products must be unique");
          return;
        }
        seen.add(item.productId);
        if (!Number.isInteger(item.quantity) || item.quantity < 1) {
          toast.error("Combo product quantities must be positive integers");
          return;
        }
        const info = resolveComboProductInfo(item.productId);
        if (info.hasVariants) {
          toast.error(`"${info.name}" has variants and cannot be used in a combo`);
          return;
        }
      }
      if (comboPricePaise === null) {
        toast.error("Please enter a valid non-negative combo selling price");
        return;
      }
      if (comboOriginalPaise > 0 && comboPricePaise >= comboOriginalPaise) {
        toast.error("Combo selling price must be less than the combined individual price");
        return;
      }
    }

    setIsSaving(true);
    try {
      const payload = {
        name: form.name.trim(),
        internalDescription: form.internalDescription.trim(),
        customerDescription: form.customerDescription.trim(),
        imageUrl: form.imageUrl.trim(),
        isFeatured: form.isFeatured,
        offerType: form.offerType,
        applicationMode: form.applicationMode,
        promoCode: form.promoCode.trim() ? form.promoCode.trim().toUpperCase() : null,
        discountValueType: form.offerType === "FLAT" ? "FLAT" : form.discountValueType,
        discountValue: form.offerType === "BOGO" || form.offerType === "COMBO" ? 0 : Number(form.discountValue),
        minimumOrderAmount: Number(form.minimumOrderAmount) || 0,
        maximumDiscount: form.maximumDiscount ? Number(form.maximumDiscount) : null,
        maxApplicationsPerOrder: Number(form.maxApplicationsPerOrder) || 1,
        bogoConfig: {
          buyQuantity: Number(form.buyQuantity) || 1,
          getQuantity: Number(form.getQuantity) || 1,
          sameProduct: form.sameProduct,
          rewardProducts: form.sameProduct ? [] : form.rewardProducts,
          allowMultipleRewards: form.allowMultipleRewards,
          maxRewardsPerOrder: Number(form.maxRewardsPerOrder) || 5,
        },
        comboConfig:
          form.offerType === "COMBO"
            ? {
                items: form.comboItems.map((it) => ({
                  product: it.productId,
                  quantity: it.quantity,
                })),
                comboPrice: Number(form.comboPrice),
              }
            : undefined,
        applicableProducts: form.offerType === "COMBO" ? [] : form.applicableProducts,
        applicableCategories: form.offerType === "COMBO" ? [] : form.applicableCategories,
        isFirstOrderOnly: form.isFirstOrderOnly || form.offerType === "FIRST_ORDER",
        startDate: new Date(form.startDate).toISOString(),
        expiryDate: new Date(form.expiryDate).toISOString(),
        usageLimit: form.usageLimit ? Number(form.usageLimit) : null,
        usageLimitPerUser: Number(form.usageLimitPerUser) || 1,
        priority: Number(form.priority) || 10,
        isStackable: form.isStackable,
        canCombineWithCoupon: form.canCombineWithCoupon,
        canCombineWithAutomatic: form.canCombineWithAutomatic,
        isActive: form.isActive,
        isVisibleToCustomers: form.isVisibleToCustomers,
      };

      if (editingOffer) {
        await offerService.update(editingOffer.id, payload);
        toast.success("Offer updated successfully");
      } else {
        await offerService.create(payload);
        toast.success("Offer created successfully");
      }
      setIsModalOpen(false);
      loadOffers();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to save offer");
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggle = async (offer: AdminOffer) => {
    try {
      await offerService.toggleStatus(offer.id, !offer.isActive);
      toast.success(`Offer ${offer.isActive ? "deactivated" : "activated"}`);
      loadOffers();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to update status");
    }
  };

  const handleDuplicate = async (offer: AdminOffer) => {
    try {
      await offerService.duplicate(offer.id);
      toast.success("Offer duplicated as inactive draft");
      loadOffers();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to duplicate offer");
    }
  };

  const handleDelete = async (offer: AdminOffer) => {
    const confirmMsg =
      offer.usedCount > 0
        ? `"${offer.name}" has ${offer.usedCount} redemptions. It will be archived while preserving order history. Continue?`
        : `Delete offer "${offer.name}"?`;
    if (!confirm(confirmMsg)) return;
    try {
      await offerService.remove(offer.id);
      toast.success(offer.usedCount > 0 ? "Offer archived" : "Offer deleted");
      loadOffers();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to delete offer");
    }
  };

  const toggleSelection = (list: string[], id: string): string[] =>
    list.includes(id) ? list.filter((x) => x !== id) : [...list, id];

  return (
    <AdminShell>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="font-serif text-2xl sm:text-3xl font-bold text-[#1E2B1E] flex items-center gap-2.5">
              <Sparkles className="w-7 h-7 text-[#354B35]" />
              Offers &amp; Promotions
            </h1>
            <p className="text-sm text-[#354B35]/75 mt-1">
              Manage automatic discounts, BOGO deals, first-order rewards, and promotional coupon codes.
            </p>
          </div>
          <button
            onClick={openCreateModal}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#354B35] text-white text-xs font-semibold hover:bg-[#2A3C2A] transition-colors shadow-xs"
          >
            <Plus className="w-4 h-4" />
            Create Offer
          </button>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {[
            { label: "Total Offers", value: stats.totalOffers },
            { label: "Active", value: stats.activeOffers },
            { label: "Scheduled", value: stats.scheduledOffers },
            { label: "Expired", value: stats.expiredOffers },
            { label: "Redemptions", value: stats.totalRedemptions },
            { label: "Discount Given", value: `₹${stats.totalDiscountGiven.toLocaleString("en-IN")}` },
          ].map((kpi) => (
            <div key={kpi.label} className="rounded-2xl bg-[#F7F3EA] border border-[#E5DFC5] p-4">
              <p className="text-[11px] uppercase tracking-wider font-semibold text-[#626F62]">{kpi.label}</p>
              <p className="text-xl font-bold text-[#1E2B1E] mt-1">{kpi.value}</p>
            </div>
          ))}
        </div>

        {/* Filters */}
        <div className="flex flex-col sm:flex-row gap-3 bg-white p-4 rounded-2xl border border-[#E5DFC5]">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#626F62] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search offer name or promo code..."
              className="w-full pl-9 pr-3 py-2 text-sm rounded-xl bg-[#F7F3EA] border border-[#E5DFC5] focus:outline-none focus:ring-2 focus:ring-[#354B35]/30"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 text-sm rounded-xl bg-[#F7F3EA] border border-[#E5DFC5]"
          >
            <option value="ALL">All Statuses</option>
            <option value="ACTIVE">Active</option>
            <option value="SCHEDULED">Scheduled</option>
            <option value="EXPIRED">Expired</option>
            <option value="INACTIVE">Inactive</option>
          </select>
          <select
            value={typeFilter}
            onChange={(e) => {
              setTypeFilter(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 text-sm rounded-xl bg-[#F7F3EA] border border-[#E5DFC5]"
          >
            <option value="ALL">All Types</option>
            <option value="PERCENTAGE">Percentage</option>
            <option value="FLAT">Flat</option>
            <option value="BOGO">BOGO</option>
            <option value="COMBO">Combo</option>
            <option value="MIN_ORDER">Min Order</option>
            <option value="FIRST_ORDER">First Order</option>
          </select>
        </div>

        {/* Table */}
        <div className="bg-white rounded-2xl border border-[#E5DFC5] overflow-hidden">
          {errorMsg ? (
            <div className="p-8 text-center text-red-700 flex flex-col items-center gap-2">
              <AlertCircle className="w-6 h-6" />
              <p className="text-sm font-medium">{errorMsg}</p>
            </div>
          ) : isLoading ? (
            <div className="p-8 text-center text-sm text-[#626F62]">Loading offers...</div>
          ) : offers.length === 0 ? (
            <div className="p-10 text-center text-sm text-[#626F62]">
              No offers match your filters. Create your first promotion to get started.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="bg-[#F7F3EA] border-b border-[#E5DFC5] text-[11px] uppercase tracking-wider text-[#626F62]">
                    <th className="py-3 px-4 font-bold">Offer</th>
                    <th className="py-3 px-4 font-bold">Type</th>
                    <th className="py-3 px-4 font-bold">Discount</th>
                    <th className="py-3 px-4 font-bold">Scope</th>
                    <th className="py-3 px-4 font-bold">Window</th>
                    <th className="py-3 px-4 font-bold">Usage</th>
                    <th className="py-3 px-4 font-bold">Status</th>
                    <th className="py-3 px-4 font-bold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5DFC5]/60">
                  {offers.map((offer) => {
                    const badge = getOfferStatusBadge(offer);
                    const scopeCount =
                      (offer.applicableProducts?.length || 0) + (offer.applicableCategories?.length || 0);
                    return (
                      <tr key={offer.id} className="hover:bg-[#F7F3EA]/40">
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-semibold text-[#1E2B1E]">{offer.name}</span>
                            {offer.isFeatured && (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-[#DFC89B]/40 text-[#755C2B] border border-[#B99A60]/40">
                                Featured
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-[#626F62] flex items-center gap-2 mt-0.5">
                            <span>{offer.applicationMode === "COUPON" ? `Code: ${offer.promoCode}` : "Automatic"}</span>
                            <span>• Priority {offer.priority}</span>
                          </div>
                        </td>
                        <td className="py-3 px-4 text-xs font-semibold text-[#354B35]">{offer.offerType}</td>
                        <td className="py-3 px-4 font-medium text-[#1E2B1E]">{formatDiscountLabel(offer)}</td>
                        <td className="py-3 px-4 text-xs text-[#626F62]">
                          {offer.offerType === "COMBO"
                            ? `${offer.comboConfig?.items?.length || 0} combo products`
                            : scopeCount === 0
                              ? "Entire Cart"
                              : `${offer.applicableProducts?.length || 0} products, ${offer.applicableCategories?.length || 0} categories`}
                        </td>
                        <td className="py-3 px-4 text-xs text-[#626F62]">
                          <div>{new Date(offer.startDate).toLocaleDateString("en-IN")}</div>
                          <div>to {new Date(offer.expiryDate).toLocaleDateString("en-IN")}</div>
                        </td>
                        <td className="py-3 px-4 text-xs">
                          <span className="font-semibold text-[#1E2B1E]">{offer.usedCount}</span>
                          {offer.usageLimit ? ` / ${offer.usageLimit}` : " / ∞"}
                        </td>
                        <td className="py-3 px-4">
                          <span className={`inline-flex px-2.5 py-0.5 rounded-full text-xs font-semibold border ${badge.classes}`}>
                            {badge.label}
                          </span>
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex items-center justify-end gap-1.5">
                            <button onClick={() => setViewingOffer(offer)} title="View" className="p-1.5 rounded-lg hover:bg-[#F7F3EA] text-[#354B35]">
                              <Eye className="w-4 h-4" />
                            </button>
                            <button onClick={() => openEditModal(offer)} title="Edit" className="p-1.5 rounded-lg hover:bg-[#F7F3EA] text-[#354B35]">
                              <Edit2 className="w-4 h-4" />
                            </button>
                            <button onClick={() => handleToggle(offer)} title={offer.isActive ? "Deactivate" : "Activate"} className="p-1.5 rounded-lg hover:bg-[#F7F3EA] text-[#354B35]">
                              <Power className="w-4 h-4" />
                            </button>
                            <button onClick={() => handleDuplicate(offer)} title="Duplicate" className="p-1.5 rounded-lg hover:bg-[#F7F3EA] text-[#354B35]">
                              <Copy className="w-4 h-4" />
                            </button>
                            <button onClick={() => handleDelete(offer)} title="Delete" className="p-1.5 rounded-lg hover:bg-red-50 text-red-600">
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="flex items-center justify-between px-4 py-3 border-t border-[#E5DFC5] text-xs text-[#626F62]">
              <span>
                Page {page} of {totalPages}
              </span>
              <div className="flex items-center gap-2">
                <button
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="p-1.5 rounded-lg border border-[#E5DFC5] disabled:opacity-40"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="p-1.5 rounded-lg border border-[#E5DFC5] disabled:opacity-40"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* View Modal */}
      {viewingOffer && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 space-y-4 border border-[#E5DFC5] max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="font-serif text-xl font-bold text-[#1E2B1E]">{viewingOffer.name}</h2>
              <button onClick={() => setViewingOffer(null)} className="p-1 rounded-lg hover:bg-[#F7F3EA]">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="space-y-2 text-sm text-[#354B35]">
              <p><strong>Mode:</strong> {viewingOffer.applicationMode} {viewingOffer.promoCode ? `(${viewingOffer.promoCode})` : ""}</p>
              <p><strong>Type:</strong> {viewingOffer.offerType} — {formatDiscountLabel(viewingOffer)}</p>
              {viewingOffer.offerType === "COMBO" && viewingOffer.comboConfig?.items?.length ? (
                <div className="p-3 rounded-xl bg-[#F7F3EA] border border-[#E5DFC5] space-y-1">
                  <p className="font-semibold text-[#1E2B1E] text-xs uppercase tracking-wider">Combo Bundle Items</p>
                  {viewingOffer.comboConfig.items.map((item, idx) => {
                    const label =
                      typeof item.product === "object"
                        ? `${item.product.name}${item.product.price !== undefined ? ` (₹${item.product.price})` : ""}`
                        : item.product;
                    return (
                      <p key={idx} className="text-xs">
                        {item.quantity} × {label}
                      </p>
                    );
                  })}
                </div>
              ) : null}
              <p><strong>Customer Description:</strong> {viewingOffer.customerDescription || "Auto-generated"}</p>
              <p><strong>Internal Notes:</strong> {viewingOffer.internalDescription || "None"}</p>
              <p><strong>Min Order:</strong> ₹{viewingOffer.minimumOrderAmount} • <strong>Per User Limit:</strong> {viewingOffer.usageLimitPerUser}</p>
              <p><strong>Total Redemptions:</strong> {viewingOffer.usedCount} • <strong>Total Discount Given:</strong> ₹{viewingOffer.totalDiscountGiven}</p>
              <p><strong>Stacking:</strong> {viewingOffer.isStackable ? "Stackable" : "Non-stackable"} (Priority {viewingOffer.priority})</p>
            </div>
          </div>
        </div>
      )}

      {/* Create / Edit Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-3xl w-full p-6 border border-[#E5DFC5] max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-4 border-b border-[#E5DFC5]">
              <h2 className="font-serif text-xl font-bold text-[#1E2B1E]">
                {editingOffer ? "Edit Offer" : "Create Offer"}
              </h2>
              <button onClick={() => setIsModalOpen(false)} className="p-1.5 rounded-lg hover:bg-[#F7F3EA]">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="space-y-5 mt-5 text-sm">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="font-semibold text-[#1E2B1E] block mb-1">Offer Name *</label>
                  <input
                    required
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="e.g. Weekend Bowl Fiesta"
                    className="w-full p-2.5 rounded-xl bg-[#F7F3EA] border border-[#E5DFC5]"
                  />
                </div>
                <div>
                  <label className="font-semibold text-[#1E2B1E] block mb-1">Application Mode</label>
                  <select
                    value={form.applicationMode}
                    onChange={(e) => setForm({ ...form, applicationMode: e.target.value as OfferApplicationMode })}
                    className="w-full p-2.5 rounded-xl bg-[#F7F3EA] border border-[#E5DFC5]"
                  >
                    <option value="AUTOMATIC">Automatic (Auto-applies when eligible)</option>
                    <option value="COUPON">Coupon Code (Customer enters code)</option>
                  </select>
                </div>

                <div>
                  <label className="font-semibold text-[#1E2B1E] block mb-1">Offer Type</label>
                  <select
                    value={form.offerType}
                    onChange={(e) => {
                      const t = e.target.value as OfferType;
                      setForm({
                        ...form,
                        offerType: t,
                        discountValueType: t === "FLAT" ? "FLAT" : "PERCENTAGE",
                        isFirstOrderOnly: t === "FIRST_ORDER" ? true : form.isFirstOrderOnly,
                        ...(t === "COMBO"
                          ? { isStackable: false, canCombineWithCoupon: false, canCombineWithAutomatic: false }
                          : {}),
                      });
                    }}
                    className="w-full p-2.5 rounded-xl bg-[#F7F3EA] border border-[#E5DFC5]"
                  >
                    <option value="PERCENTAGE">Percentage Discount (%)</option>
                    <option value="FLAT">Flat Discount (₹)</option>
                    <option value="BOGO">Buy One Get One (BOGO / Buy X Get Y)</option>
                    <option value="COMBO">Combo Bundle (Fixed Price)</option>
                    <option value="MIN_ORDER">Minimum Order Offer</option>
                    <option value="FIRST_ORDER">First Order Offer</option>
                  </select>
                </div>

                {form.applicationMode === "COUPON" && (
                  <div>
                    <label className="font-semibold text-[#1E2B1E] block mb-1">Promo Code *</label>
                    <input
                      required
                      value={form.promoCode}
                      onChange={(e) => setForm({ ...form, promoCode: e.target.value.toUpperCase() })}
                      placeholder="e.g. WELCOME20"
                      className="w-full p-2.5 rounded-xl bg-[#F7F3EA] border border-[#E5DFC5] uppercase"
                    />
                  </div>
                )}
              </div>

              {/* Discount / BOGO / Combo Config */}
              {form.offerType === "COMBO" ? (
                <div className="space-y-4 p-4 rounded-2xl bg-[#F7F3EA]/70 border border-[#E5DFC5]">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <p className="font-semibold text-[#1E2B1E]">Combo Bundle Configuration</p>
                      <p className="text-xs text-[#626F62]">
                        Select at least 2 distinct non-variant products and set a fixed combo selling price.
                      </p>
                    </div>
                  </div>

                  {/* Add Product Row */}
                  <div className="flex flex-col sm:flex-row gap-2">
                    <select
                      value={comboProductToAdd}
                      onChange={(e) => setComboProductToAdd(e.target.value)}
                      className="flex-1 p-2.5 rounded-xl bg-white border border-[#E5DFC5] text-sm"
                    >
                      <option value="">Select a product to add...</option>
                      {eligibleComboProducts
                        .filter((p) => !form.comboItems.some((it) => it.productId === p.id))
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} — ₹{p.price}
                          </option>
                        ))}
                    </select>
                    <button
                      type="button"
                      disabled={!comboProductToAdd}
                      onClick={() => {
                        if (!comboProductToAdd) return;
                        if (form.comboItems.some((it) => it.productId === comboProductToAdd)) {
                          toast.error("Product is already in the combo");
                          return;
                        }
                        setForm({
                          ...form,
                          comboItems: [...form.comboItems, { productId: comboProductToAdd, quantity: 1 }],
                        });
                        setComboProductToAdd("");
                      }}
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#354B35] text-white text-xs font-semibold hover:bg-[#2A3C2A] disabled:opacity-40"
                    >
                      <Plus className="w-4 h-4" />
                      Add Product
                    </button>
                  </div>

                  {/* Selected Combo Products */}
                  {form.comboItems.length === 0 ? (
                    <div className="p-4 rounded-xl bg-white border border-dashed border-[#E5DFC5] text-center text-xs text-[#626F62]">
                      No products added yet. Add at least 2 distinct products to form a combo.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {form.comboItems.map((item) => {
                        const info = resolveComboProductInfo(item.productId);
                        const lineSubtotal = ((Math.round(info.price * 100) * item.quantity) / 100).toFixed(2).replace(/\.00$/, "");
                        return (
                          <div
                            key={item.productId}
                            className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 p-3 rounded-xl bg-white border border-[#E5DFC5]"
                          >
                            <div className="min-w-0 flex-1">
                              <p className="font-semibold text-[#1E2B1E] truncate">{info.name}</p>
                              <p className="text-xs text-[#626F62]">
                                ₹{info.price} each • Subtotal: ₹{lineSubtotal}
                              </p>
                            </div>
                            <div className="flex items-center gap-2">
                              <label className="text-xs font-semibold text-[#626F62]">Qty</label>
                              <input
                                type="number"
                                min={1}
                                step={1}
                                value={item.quantity}
                                onChange={(e) => {
                                  const qty = Math.max(1, Math.floor(Number(e.target.value) || 1));
                                  setForm({
                                    ...form,
                                    comboItems: form.comboItems.map((ci) =>
                                      ci.productId === item.productId ? { ...ci, quantity: qty } : ci
                                    ),
                                  });
                                }}
                                className="w-20 p-2 rounded-xl bg-[#F7F3EA] border border-[#E5DFC5] text-center font-semibold"
                              />
                              <button
                                type="button"
                                title="Remove product"
                                onClick={() =>
                                  setForm({
                                    ...form,
                                    comboItems: form.comboItems.filter((ci) => ci.productId !== item.productId),
                                  })
                                }
                                className="p-2 rounded-lg hover:bg-red-50 text-red-600"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Combo Selling Price & Live Preview */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start pt-1">
                    <div>
                      <label className="font-semibold text-[#1E2B1E] block mb-1">Combo Selling Price (₹) *</label>
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        required
                        value={form.comboPrice}
                        onChange={(e) => setForm({ ...form, comboPrice: e.target.value })}
                        placeholder="e.g. 60"
                        className="w-full p-2.5 rounded-xl bg-white border border-[#E5DFC5]"
                      />
                    </div>
                    <div className="p-3.5 rounded-xl bg-white border border-[#E5DFC5] space-y-1.5 text-xs">
                      <div className="flex justify-between">
                        <span className="text-[#626F62]">Original combined price</span>
                        <span className="font-semibold text-[#1E2B1E]">₹{(comboOriginalPaise / 100).toFixed(2).replace(/\.00$/, "")}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#626F62]">Combo price</span>
                        <span className="font-semibold text-[#1E2B1E]">
                          {comboPricePaise !== null ? `₹${(comboPricePaise / 100).toFixed(2).replace(/\.00$/, "")}` : "—"}
                        </span>
                      </div>
                      <div className="flex justify-between border-t border-[#E5DFC5] pt-1.5">
                        <span className="text-[#626F62]">Customer savings</span>
                        <span className={`font-bold ${comboSavingsPaise > 0 ? "text-emerald-700" : "text-red-600"}`}>
                          {comboPricePaise === null
                            ? "—"
                            : comboSavingsPaise > 0
                              ? `₹${(comboSavingsPaise / 100).toFixed(2).replace(/\.00$/, "")} (${comboDiscountPercent}%)`
                              : "Must be lower than combined price"}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              ) : form.offerType !== "BOGO" ? (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 p-4 rounded-2xl bg-[#F7F3EA]/70 border border-[#E5DFC5]">
                  <div>
                    <label className="font-semibold text-[#1E2B1E] block mb-1">Discount Unit</label>
                    <select
                      value={form.discountValueType}
                      onChange={(e) => setForm({ ...form, discountValueType: e.target.value as "PERCENTAGE" | "FLAT" })}
                      className="w-full p-2.5 rounded-xl bg-white border border-[#E5DFC5]"
                    >
                      <option value="PERCENTAGE">Percentage (%)</option>
                      <option value="FLAT">Flat Amount (₹)</option>
                    </select>
                  </div>
                  <div>
                    <label className="font-semibold text-[#1E2B1E] block mb-1">
                      Discount Value ({form.discountValueType === "PERCENTAGE" ? "%" : "₹"})
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={form.discountValueType === "PERCENTAGE" ? 100 : undefined}
                      value={form.discountValue}
                      onChange={(e) => setForm({ ...form, discountValue: Number(e.target.value) })}
                      className="w-full p-2.5 rounded-xl bg-white border border-[#E5DFC5]"
                    />
                  </div>
                  <div>
                    <label className="font-semibold text-[#1E2B1E] block mb-1">Max Discount Cap (₹)</label>
                    <input
                      type="number"
                      min={0}
                      value={form.maximumDiscount}
                      onChange={(e) => setForm({ ...form, maximumDiscount: e.target.value })}
                      placeholder="Optional"
                      className="w-full p-2.5 rounded-xl bg-white border border-[#E5DFC5]"
                    />
                  </div>
                </div>
              ) : (
                <div className="space-y-3 p-4 rounded-2xl bg-[#F7F3EA]/70 border border-[#E5DFC5]">
                  <p className="font-semibold text-[#1E2B1E]">BOGO / Buy X Get Y Configuration</p>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div>
                      <label className="text-xs font-semibold block mb-1">Buy Quantity (X)</label>
                      <input
                        type="number"
                        min={1}
                        value={form.buyQuantity}
                        onChange={(e) => setForm({ ...form, buyQuantity: Number(e.target.value) })}
                        className="w-full p-2 rounded-xl bg-white border border-[#E5DFC5]"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-semibold block mb-1">Get Free (Y)</label>
                      <input
                        type="number"
                        min={1}
                        value={form.getQuantity}
                        onChange={(e) => setForm({ ...form, getQuantity: Number(e.target.value) })}
                        className="w-full p-2 rounded-xl bg-white border border-[#E5DFC5]"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-semibold block mb-1">Max Rewards / Order</label>
                      <input
                        type="number"
                        min={1}
                        value={form.maxRewardsPerOrder}
                        onChange={(e) => setForm({ ...form, maxRewardsPerOrder: Number(e.target.value) })}
                        className="w-full p-2 rounded-xl bg-white border border-[#E5DFC5]"
                      />
                    </div>
                    <div className="flex items-end pb-2">
                      <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
                        <input
                          type="checkbox"
                          checked={form.sameProduct}
                          onChange={(e) => setForm({ ...form, sameProduct: e.target.checked })}
                        />
                        Same Product Free
                      </label>
                    </div>
                  </div>
                  {!form.sameProduct && (
                    <div>
                      <label className="text-xs font-semibold block mb-1">Select Reward Products</label>
                      <div className="max-h-32 overflow-y-auto grid grid-cols-2 gap-1.5 p-2 rounded-xl bg-white border border-[#E5DFC5]">
                        {products.map((p) => (
                          <label key={p.id} className="flex items-center gap-2 text-xs cursor-pointer">
                            <input
                              type="checkbox"
                              checked={form.rewardProducts.includes(p.id)}
                              onChange={() => setForm({ ...form, rewardProducts: toggleSelection(form.rewardProducts, p.id) })}
                            />
                            <span className="truncate">{p.name}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Descriptions */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="font-semibold text-[#1E2B1E] block mb-1">Customer-Facing Description</label>
                  <input
                    value={form.customerDescription}
                    onChange={(e) => setForm({ ...form, customerDescription: e.target.value })}
                    placeholder="Shown on cart & product cards"
                    className="w-full p-2.5 rounded-xl bg-[#F7F3EA] border border-[#E5DFC5]"
                  />
                </div>
                <div>
                  <label className="font-semibold text-[#1E2B1E] block mb-1">Internal Description</label>
                  <input
                    value={form.internalDescription}
                    onChange={(e) => setForm({ ...form, internalDescription: e.target.value })}
                    placeholder="Admin campaign notes"
                    className="w-full p-2.5 rounded-xl bg-[#F7F3EA] border border-[#E5DFC5]"
                  />
                </div>
              </div>

              {/* Scope: Products & Categories */}
              {form.offerType !== "COMBO" && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="font-semibold text-[#1E2B1E] block mb-1">
                    Applicable Categories ({form.applicableCategories.length || "All"})
                  </label>
                  <div className="max-h-32 overflow-y-auto space-y-1 p-2.5 rounded-xl bg-[#F7F3EA] border border-[#E5DFC5]">
                    {categories.map((c) => (
                      <label key={c.id} className="flex items-center gap-2 text-xs cursor-pointer">
                        <input
                          type="checkbox"
                          checked={form.applicableCategories.includes(c.id)}
                          onChange={() => setForm({ ...form, applicableCategories: toggleSelection(form.applicableCategories, c.id) })}
                        />
                        <span>{c.name}</span>
                      </label>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="font-semibold text-[#1E2B1E] block mb-1">
                    Applicable Products ({form.applicableProducts.length || "All"})
                  </label>
                  <div className="max-h-32 overflow-y-auto space-y-1 p-2.5 rounded-xl bg-[#F7F3EA] border border-[#E5DFC5]">
                    {products.map((p) => (
                      <label key={p.id} className="flex items-center gap-2 text-xs cursor-pointer">
                        <input
                          type="checkbox"
                          checked={form.applicableProducts.includes(p.id)}
                          onChange={() => setForm({ ...form, applicableProducts: toggleSelection(form.applicableProducts, p.id) })}
                        />
                        <span className="truncate">{p.name}</span>
                      </label>
                    ))}
                  </div>
                </div>
              </div>
              )}

              {/* Dates, Limits & Priority */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="font-semibold text-[#1E2B1E] block mb-1">Start Date &amp; Time</label>
                  <input
                    type="datetime-local"
                    required
                    value={form.startDate}
                    onChange={(e) => setForm({ ...form, startDate: e.target.value })}
                    className="w-full p-2.5 rounded-xl bg-[#F7F3EA] border border-[#E5DFC5]"
                  />
                </div>
                <div>
                  <label className="font-semibold text-[#1E2B1E] block mb-1">Expiration Date &amp; Time *</label>
                  <input
                    type="datetime-local"
                    required
                    value={form.expiryDate}
                    onChange={(e) => setForm({ ...form, expiryDate: e.target.value })}
                    className="w-full p-2.5 rounded-xl bg-[#F7F3EA] border border-[#E5DFC5]"
                  />
                </div>
                <div>
                  <label className="font-semibold text-[#1E2B1E] block mb-1">Minimum Order (₹)</label>
                  <input
                    type="number"
                    min={0}
                    value={form.minimumOrderAmount}
                    onChange={(e) => setForm({ ...form, minimumOrderAmount: Number(e.target.value) })}
                    className="w-full p-2.5 rounded-xl bg-[#F7F3EA] border border-[#E5DFC5]"
                  />
                </div>
                <div>
                  <label className="font-semibold text-[#1E2B1E] block mb-1">Total Usage Limit</label>
                  <input
                    type="number"
                    min={1}
                    value={form.usageLimit}
                    onChange={(e) => setForm({ ...form, usageLimit: e.target.value })}
                    placeholder="Unlimited"
                    className="w-full p-2.5 rounded-xl bg-[#F7F3EA] border border-[#E5DFC5]"
                  />
                </div>
                <div>
                  <label className="font-semibold text-[#1E2B1E] block mb-1">Per-Customer Limit</label>
                  <input
                    type="number"
                    min={1}
                    value={form.usageLimitPerUser}
                    onChange={(e) => setForm({ ...form, usageLimitPerUser: Number(e.target.value) })}
                    className="w-full p-2.5 rounded-xl bg-[#F7F3EA] border border-[#E5DFC5]"
                  />
                </div>
                <div>
                  <label className="font-semibold text-[#1E2B1E] block mb-1">Priority (Higher Wins)</label>
                  <input
                    type="number"
                    value={form.priority}
                    onChange={(e) => setForm({ ...form, priority: Number(e.target.value) })}
                    className="w-full p-2.5 rounded-xl bg-[#F7F3EA] border border-[#E5DFC5]"
                  />
                </div>
              </div>

              {/* Flags & Stacking */}
              <div className="flex flex-wrap gap-4 p-4 rounded-2xl bg-[#F7F3EA]/70 border border-[#E5DFC5] text-xs font-semibold text-[#1E2B1E]">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} />
                  Active
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={form.isVisibleToCustomers} onChange={(e) => setForm({ ...form, isVisibleToCustomers: e.target.checked })} />
                  Visible to Customers
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={form.isFeatured} onChange={(e) => setForm({ ...form, isFeatured: e.target.checked })} />
                  Featured Offer
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={form.isFirstOrderOnly} onChange={(e) => setForm({ ...form, isFirstOrderOnly: e.target.checked })} />
                  First Order Only
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={form.isStackable} onChange={(e) => setForm({ ...form, isStackable: e.target.checked })} />
                  Stackable
                </label>
                {form.isStackable && (
                  <>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input type="checkbox" checked={form.canCombineWithCoupon} onChange={(e) => setForm({ ...form, canCombineWithCoupon: e.target.checked })} />
                      Combine w/ Coupon
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input type="checkbox" checked={form.canCombineWithAutomatic} onChange={(e) => setForm({ ...form, canCombineWithAutomatic: e.target.checked })} />
                      Combine w/ Automatic
                    </label>
                  </>
                )}
              </div>

              {/* Offer Image & Customer Card Preview */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-1">
                <div>
                  <MediaImageUpload
                    key={editingOffer?.id || "new-offer"}
                    label="Offer Banner Image (Optional)"
                    folder="bentobabu/offers"
                    initialImageUrl={form.imageUrl || undefined}
                    maxFiles={1}
                    onChange={(_, primaryUrl) =>
                      setForm((prev) => ({ ...prev, imageUrl: primaryUrl || "" }))
                    }
                  />
                </div>
                <div className="rounded-2xl border border-[#E5DFC5] bg-[#FDFBF7] p-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold uppercase tracking-widest text-[#755C2B]">
                      Customer Card Preview
                    </span>
                    {form.isFeatured && (
                      <span className="px-2 py-0.5 rounded-full bg-[#354B35] text-[#DFC89B] text-[10px] font-bold">
                        Featured
                      </span>
                    )}
                  </div>
                  {form.imageUrl ? (
                    <div className="h-24 w-full rounded-xl overflow-hidden bg-[#EDE8DE] border border-[#E5DFC5]">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={form.imageUrl}
                        alt={form.name || "Offer preview"}
                        className="w-full h-full object-cover"
                      />
                    </div>
                  ) : null}
                  <div>
                    <div className="font-serif text-base font-bold text-[#1E2B1E] truncate">
                      {form.name.trim() || "Untitled Offer"}
                    </div>
                    <p className="text-xs text-[#626F62] line-clamp-2 mt-0.5">
                      {form.customerDescription.trim() ||
                        "Customer description will appear here."}
                    </p>
                  </div>
                  <div className="text-[11px] font-semibold text-[#354B35]">
                    {form.applicationMode === "COUPON" && form.promoCode.trim()
                      ? `Code: ${form.promoCode.trim().toUpperCase()}`
                      : "Applied automatically in cart"}
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2.5 rounded-xl border border-[#E5DFC5] text-xs font-semibold text-[#354B35]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#354B35] text-white text-xs font-semibold hover:bg-[#2A3C2A] disabled:opacity-60"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {isSaving ? "Saving..." : editingOffer ? "Save Changes" : "Create Offer"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </AdminShell>
  );
}
