"use client";

import React, { useMemo, useState } from "react";
import { AdminShell } from "@/components/layout/AdminShell";
import {
  Receipt,
  Plus,
  Search,
  IndianRupee,
  CreditCard,
  Eye,
  Ban,
  CheckCircle2,
  Clock,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  usePurchases,
  usePurchaseDetail,
  useCreatePurchase,
  useUpdatePurchase,
  useVoidPurchase,
  useRecordPurchasePayment,
  useVoidPurchasePayment,
  useMaterials,
  useSuppliers,
} from "@/hooks/useFinanceQueries";
import {
  MaterialCategory,
  MaterialUnit,
  OutflowPaymentMethod,
  Purchase,
  PurchasePaymentStatus,
  PurchaseStatus,
} from "@/types";

const CATEGORIES: MaterialCategory[] = [
  "INGREDIENT",
  "PACKAGING",
  "CLEANING",
  "KITCHEN_SUPPLY",
  "OTHER",
];
const UNITS: MaterialUnit[] = ["kg", "g", "L", "ml", "pcs", "pack", "box"];
const PAYMENT_METHODS: OutflowPaymentMethod[] = ["CASH", "UPI", "BANK_TRANSFER", "CARD"];

function genIdempotencyKey(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function paymentStatusBadge(status: PurchasePaymentStatus) {
  if (status === "PAID") {
    return "bg-emerald-50 text-emerald-800 border border-emerald-200";
  }
  if (status === "PARTIALLY_PAID") {
    return "bg-amber-50 text-amber-800 border border-amber-200";
  }
  return "bg-rose-50 text-rose-800 border border-rose-200";
}

export default function PurchasesPage() {
  const [search, setSearch] = useState("");
  const [supplierFilter, setSupplierFilter] = useState("");
  const [materialFilter, setMaterialFilter] = useState("");
  const [paymentStatusFilter, setPaymentStatusFilter] = useState<PurchasePaymentStatus | "ALL">("ALL");
  const [statusFilter, setStatusFilter] = useState<PurchaseStatus | "ALL">("ACTIVE");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [page, setPage] = useState(1);

  const { data, isLoading, isError } = usePurchases({
    search: search.trim() || undefined,
    supplierId: supplierFilter || undefined,
    materialItemId: materialFilter || undefined,
    paymentStatus: paymentStatusFilter,
    status: statusFilter,
    startDate: startDate || undefined,
    endDate: endDate || undefined,
    page,
    limit: 50,
  });

  const { data: materialsData } = useMaterials({ isActive: "true", limit: 100 });
  const { data: suppliersData } = useSuppliers({ isActive: "true", limit: 100 });

  const activeMaterials = materialsData?.materials || [];
  const activeSuppliers = suppliersData?.suppliers || [];

  const createMutation = useCreatePurchase();
  const updateMutation = useUpdatePurchase();
  const voidPurchaseMutation = useVoidPurchase();
  const recordPaymentMutation = useRecordPurchasePayment();
  const voidPaymentMutation = useVoidPurchasePayment();

  // Create Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [formMaterialId, setFormMaterialId] = useState("");
  const [formItemName, setFormItemName] = useState("");
  const [formCategory, setFormCategory] = useState<MaterialCategory>("INGREDIENT");
  const [formUnit, setFormUnit] = useState<MaterialUnit>("kg");
  const [formQty, setFormQty] = useState("");
  const [formUnitPrice, setFormUnitPrice] = useState("");
  const [formSupplierId, setFormSupplierId] = useState("");
  const [formSupplierSnapshot, setFormSupplierSnapshot] = useState("");
  const [formDate, setFormDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [formNotes, setFormNotes] = useState("");
  const [formInitialPay, setFormInitialPay] = useState("");
  const [formInitialMethod, setFormInitialMethod] = useState<OutflowPaymentMethod>("UPI");
  const [createKey, setCreateKey] = useState("");

  // Detail & Payments Modal
  const [detailId, setDetailId] = useState<string>("");
  const { data: detailData, isLoading: isDetailLoading } = usePurchaseDetail(detailId);
  const [payAmount, setPayAmount] = useState("");
  const [payMethod, setPayMethod] = useState<OutflowPaymentMethod>("UPI");
  const [payRef, setPayRef] = useState("");
  const [payNotes, setPayNotes] = useState("");
  const [payKey, setPayKey] = useState("");

  const [editNotes, setEditNotes] = useState("");
  const [editReason, setEditReason] = useState("");
  const [voidReason, setVoidReason] = useState("");
  const [voidConfirmOpen, setVoidConfirmOpen] = useState(false);
  const [voidingPaymentId, setVoidingPaymentId] = useState<string | null>(null);
  const [voidPaymentReason, setVoidPaymentReason] = useState("");

  const selectedMaterial = useMemo(
    () => activeMaterials.find((m) => m.id === formMaterialId) || null,
    [activeMaterials, formMaterialId]
  );

  const computedTotal = useMemo(() => {
    const q = Number(formQty);
    const p = Number(formUnitPrice);
    if (!Number.isFinite(q) || !Number.isFinite(p) || q <= 0 || p < 0) return 0;
    return Math.round(q * Math.round(p * 100)) / 100;
  }, [formQty, formUnitPrice]);

  const openCreate = () => {
    setFormMaterialId("");
    setFormItemName("");
    setFormCategory("INGREDIENT");
    setFormUnit("kg");
    setFormQty("");
    setFormUnitPrice("");
    setFormSupplierId("");
    setFormSupplierSnapshot("");
    setFormDate(new Date().toISOString().slice(0, 10));
    setFormNotes("");
    setFormInitialPay("");
    setFormInitialMethod("UPI");
    setCreateKey(genIdempotencyKey("pur-create"));
    setCreateOpen(true);
  };

  const handleMaterialChange = (id: string) => {
    setFormMaterialId(id);
    const mat = activeMaterials.find((m) => m.id === id);
    if (mat) {
      setFormItemName(mat.name);
      setFormCategory(mat.category);
      setFormUnit(mat.unit);
    }
  };

  const handleCreatePurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    const qty = Number(formQty);
    const price = Number(formUnitPrice);
    if (!Number.isFinite(qty) || qty <= 0) {
      toast.error("Enter a positive purchase quantity.");
      return;
    }
    if (!Number.isFinite(price) || price < 0) {
      toast.error("Enter a valid non-negative unit price.");
      return;
    }
    if (!formMaterialId && !formItemName.trim()) {
      toast.error("Item name is required when no material is linked.");
      return;
    }

    const initPay = Number(formInitialPay);
    if (formInitialPay && (!Number.isFinite(initPay) || initPay < 0 || initPay > computedTotal)) {
      toast.error("Initial payment must be between ₹0 and total amount.");
      return;
    }

    try {
      await createMutation.mutateAsync({
        materialItemId: formMaterialId || null,
        supplierId: formSupplierId || null,
        supplierNameSnapshot: !formSupplierId ? formSupplierSnapshot.trim() : undefined,
        itemName: formItemName.trim() || undefined,
        category: formCategory,
        quantity: qty,
        unit: formUnit,
        unitPrice: price,
        purchaseDate: formDate,
        notes: formNotes.trim() || undefined,
        idempotencyKey: createKey || genIdempotencyKey("pur-create"),
        ...(initPay > 0
          ? {
              initialPayment: {
                amount: initPay,
                paymentMethod: formInitialMethod,
              },
            }
          : {}),
      });
      toast.success("Purchase recorded.");
      setCreateOpen(false);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || err?.message || "Failed to create purchase.");
    }
  };

  const openDetail = (p: Purchase) => {
    setDetailId(p.id);
    setPayAmount(p.outstandingAmount > 0 ? String(p.outstandingAmount) : "");
    setPayMethod("UPI");
    setPayRef("");
    setPayNotes("");
    setPayKey(genIdempotencyKey("pur-pay"));
    setEditNotes(p.notes || "");
    setEditReason("");
    setVoidReason("");
    setVoidConfirmOpen(false);
    setVoidingPaymentId(null);
    setVoidPaymentReason("");
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detailId) return;
    const amt = Number(payAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      toast.error("Enter a payment amount greater than 0.");
      return;
    }
    try {
      await recordPaymentMutation.mutateAsync({
        purchaseId: detailId,
        payload: {
          amount: amt,
          paymentMethod: payMethod,
          referenceNumber: payRef.trim() || undefined,
          notes: payNotes.trim() || undefined,
          idempotencyKey: payKey || genIdempotencyKey("pur-pay"),
        },
      });
      toast.success("Payment recorded.");
      setPayAmount("");
      setPayRef("");
      setPayNotes("");
      setPayKey(genIdempotencyKey("pur-pay"));
    } catch (err: any) {
      toast.error(err?.response?.data?.message || err?.message || "Failed to record payment.");
    }
  };

  const handleVoidPayment = async (paymentId: string) => {
    if (!voidPaymentReason.trim()) {
      toast.error("Please enter a reason to void this payment.");
      return;
    }
    try {
      await voidPaymentMutation.mutateAsync({
        paymentId,
        purchaseId: detailId,
        reason: voidPaymentReason.trim(),
      });
      toast.success("Payment voided.");
      setVoidingPaymentId(null);
      setVoidPaymentReason("");
    } catch (err: any) {
      toast.error(err?.response?.data?.message || err?.message || "Failed to void payment.");
    }
  };

  const handleUpdateNotes = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detailId) return;
    try {
      await updateMutation.mutateAsync({
        id: detailId,
        payload: {
          notes: editNotes.trim(),
          reason: editReason.trim() || "Notes updated",
        },
      });
      toast.success("Purchase notes updated.");
      setEditReason("");
    } catch (err: any) {
      toast.error(err?.response?.data?.message || err?.message || "Failed to update purchase.");
    }
  };

  const handleVoidPurchase = async () => {
    if (!detailId) return;
    if (!voidReason.trim()) {
      toast.error("Please provide a void reason.");
      return;
    }
    try {
      await voidPurchaseMutation.mutateAsync({ id: detailId, reason: voidReason.trim() });
      toast.success("Purchase voided.");
      setVoidConfirmOpen(false);
      setVoidReason("");
    } catch (err: any) {
      toast.error(err?.response?.data?.message || err?.message || "Failed to void purchase.");
    }
  };

  const purchases = data?.purchases || [];
  const summary = data?.summary;
  const pagination = data?.pagination;
  const detailPurchase = detailData?.purchase;
  const detailPayments = detailData?.payments || [];

  return (
    <AdminShell
      title="Purchases & Supplier Payments"
      subtitle="Record raw material purchases, track weighted-average costs, and manage supplier payments."
    >
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="text-xs text-[#354B35]/80">
            Linked purchases automatically update material stock and weighted-average unit cost.
          </div>
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#354B35] text-white text-xs font-semibold hover:bg-[#253525] transition-colors shadow-xs cursor-pointer w-fit"
          >
            <Plus className="w-4 h-4 text-[#DFC89B]" />
            <span>Record Purchase</span>
          </button>
        </div>

        {/* Summary KPIs */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white p-5 rounded-2xl border border-[#E5DFD3] shadow-xs flex items-center justify-between">
            <div>
              <div className="text-[11px] uppercase tracking-wider font-semibold text-[#354B35]/70">
                Active Purchases
              </div>
              <div className="font-serif text-2xl font-bold text-[#1E2B1E] mt-1 tabular-nums">
                {(summary?.totalCount ?? 0).toLocaleString("en-IN")}
              </div>
            </div>
            <div className="w-10 h-10 rounded-xl bg-[#354B35]/10 text-[#354B35] flex items-center justify-center">
              <Receipt className="w-5 h-5" />
            </div>
          </div>

          <div className="bg-white p-5 rounded-2xl border border-[#E5DFD3] shadow-xs flex items-center justify-between">
            <div>
              <div className="text-[11px] uppercase tracking-wider font-semibold text-[#354B35]/70">
                Total Purchased
              </div>
              <div className="font-serif text-2xl font-bold text-[#1E2B1E] mt-1 tabular-nums">
                ₹{(summary?.totalAmount ?? 0).toLocaleString("en-IN")}
              </div>
            </div>
            <div className="w-10 h-10 rounded-xl bg-[#F7F3EA] text-[#354B35] flex items-center justify-center">
              <IndianRupee className="w-5 h-5" />
            </div>
          </div>

          <div className="bg-white p-5 rounded-2xl border border-[#E5DFD3] shadow-xs flex items-center justify-between">
            <div>
              <div className="text-[11px] uppercase tracking-wider font-semibold text-[#354B35]/70">
                Total Paid
              </div>
              <div className="font-serif text-2xl font-bold text-emerald-800 mt-1 tabular-nums">
                ₹{(summary?.totalPaidAmount ?? 0).toLocaleString("en-IN")}
              </div>
            </div>
            <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center">
              <CheckCircle2 className="w-5 h-5" />
            </div>
          </div>

          <div className="bg-[#243324] text-white p-5 rounded-2xl border border-[#354B35] shadow-xs flex items-center justify-between">
            <div>
              <div className="text-[11px] uppercase tracking-wider font-bold text-[#DFC89B]">
                Outstanding Payable
              </div>
              <div className="font-serif text-2xl font-bold text-white mt-1 tabular-nums">
                ₹{(summary?.totalOutstandingAmount ?? 0).toLocaleString("en-IN")}
              </div>
            </div>
            <div className="w-10 h-10 rounded-xl bg-[#354B35] text-[#DFC89B] flex items-center justify-center">
              <Clock className="w-5 h-5" />
            </div>
          </div>
        </div>

        {/* Filters */}
        <div className="bg-white p-4 rounded-2xl border border-[#E5DFD3] shadow-xs flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[#354B35]/50" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search item, supplier, or notes..."
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-[#E5DFD3] bg-[#F7F3EA]/40 text-xs text-[#1E2B1E]"
            />
          </div>

          <select
            value={supplierFilter}
            onChange={(e) => {
              setSupplierFilter(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-[#E5DFD3] bg-[#F7F3EA]/40 text-xs text-[#1E2B1E]"
          >
            <option value="">All Suppliers</option>
            {activeSuppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>

          <select
            value={materialFilter}
            onChange={(e) => {
              setMaterialFilter(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-[#E5DFD3] bg-[#F7F3EA]/40 text-xs text-[#1E2B1E]"
          >
            <option value="">All Materials</option>
            {activeMaterials.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>

          <select
            value={paymentStatusFilter}
            onChange={(e) => {
              setPaymentStatusFilter(e.target.value as PurchasePaymentStatus | "ALL");
              setPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-[#E5DFD3] bg-[#F7F3EA]/40 text-xs text-[#1E2B1E]"
          >
            <option value="ALL">All Payment Statuses</option>
            <option value="UNPAID">Unpaid</option>
            <option value="PARTIALLY_PAID">Partially Paid</option>
            <option value="PAID">Paid</option>
          </select>

          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value as PurchaseStatus | "ALL");
              setPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-[#E5DFD3] bg-[#F7F3EA]/40 text-xs text-[#1E2B1E]"
          >
            <option value="ACTIVE">Active Only</option>
            <option value="VOIDED">Voided Only</option>
            <option value="ALL">All Records</option>
          </select>

          <input
            type="date"
            value={startDate}
            onChange={(e) => {
              setStartDate(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-[#E5DFD3] bg-[#F7F3EA]/40 text-xs text-[#1E2B1E]"
            title="Start Date"
          />
          <input
            type="date"
            value={endDate}
            onChange={(e) => {
              setEndDate(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-[#E5DFD3] bg-[#F7F3EA]/40 text-xs text-[#1E2B1E]"
            title="End Date"
          />
        </div>

        {/* Purchases Table */}
        <div className="bg-white rounded-2xl border border-[#E5DFD3] shadow-xs overflow-hidden">
          {isError ? (
            <div className="p-8 text-center text-xs text-rose-700">
              Unable to load purchases. Please refresh or try again.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[860px] text-left text-xs">
                <thead className="bg-[#F7F3EA] text-[#354B35] uppercase tracking-wider text-[10px] font-semibold">
                  <tr>
                    <th className="py-3 px-4">Date</th>
                    <th className="py-3 px-4">Item</th>
                    <th className="py-3 px-4">Supplier</th>
                    <th className="py-3 px-4 text-right">Qty × Price</th>
                    <th className="py-3 px-4 text-right">Total</th>
                    <th className="py-3 px-4 text-right">Paid / Due</th>
                    <th className="py-3 px-4 text-center">Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5DFD3]/70">
                  {isLoading ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-[#354B35]/60">
                        Loading purchases...
                      </td>
                    </tr>
                  ) : purchases.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-[#354B35]/60">
                        No purchases found. Click &ldquo;Record Purchase&rdquo; to add one.
                      </td>
                    </tr>
                  ) : (
                    purchases.map((p) => (
                      <tr key={p.id} className="hover:bg-[#F7F3EA]/40">
                        <td className="py-3.5 px-4 whitespace-nowrap text-[#354B35]/80">
                          {new Date(p.purchaseDate).toLocaleDateString("en-IN")}
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="font-semibold text-[#1E2B1E]">{p.itemName}</div>
                          <div className="text-[10px] text-[#354B35]/65">
                            {p.category.replace("_", " ")} {p.materialItem ? "· Linked Stock" : "· Unlinked"}
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-[#354B35]/85">
                          {p.supplierNameSnapshot || "—"}
                        </td>
                        <td className="py-3.5 px-4 text-right tabular-nums">
                          {p.quantity} {p.unit} × ₹{p.unitPrice.toLocaleString("en-IN")}
                        </td>
                        <td className="py-3.5 px-4 text-right font-bold text-[#1E2B1E] tabular-nums">
                          ₹{p.totalAmount.toLocaleString("en-IN")}
                        </td>
                        <td className="py-3.5 px-4 text-right tabular-nums">
                          <div className="text-emerald-800 font-semibold">
                            ₹{p.paidAmount.toLocaleString("en-IN")}
                          </div>
                          {p.outstandingAmount > 0 && (
                            <div className="text-[10px] text-rose-700 font-semibold">
                              Due: ₹{p.outstandingAmount.toLocaleString("en-IN")}
                            </div>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-center">
                          {p.status === "VOIDED" ? (
                            <span className="inline-block px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-gray-100 text-gray-600">
                              VOIDED
                            </span>
                          ) : (
                            <span
                              className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-semibold ${paymentStatusBadge(
                                p.paymentStatus
                              )}`}
                            >
                              {p.paymentStatus.replace("_", " ")}
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openDetail(p)}
                            className="px-2.5 py-1.5 rounded-lg bg-[#F7F3EA] hover:bg-[#EDE8DE] text-[#354B35] text-[11px] font-semibold cursor-pointer inline-flex items-center gap-1"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>Manage</span>
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
          {!isError && pagination && pagination.total > 0 && (
            <div className="px-4 py-3 border-t border-[#E5DFD3] bg-[#F7F3EA]/50 flex items-center justify-between text-xs text-[#354B35]">
              <span>
                Page {pagination.page} of {pagination.totalPages} ({pagination.total} total)
              </span>
              <div className="inline-flex items-center gap-2">
                <button
                  type="button"
                  disabled={pagination.page <= 1 || isLoading}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="px-3 py-1.5 rounded-lg border border-[#E5DFD3] bg-white font-semibold hover:bg-[#F7F3EA] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={pagination.page >= pagination.totalPages || isLoading}
                  onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}
                  className="px-3 py-1.5 rounded-lg border border-[#E5DFD3] bg-white font-semibold hover:bg-[#F7F3EA] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Record Purchase Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-white rounded-3xl border border-[#E5DFD3] shadow-xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="px-6 py-4 bg-[#F7F3EA] border-b border-[#E5DFD3] flex items-center justify-between">
              <h3 className="font-serif text-lg font-bold text-[#1E2B1E]">Record Purchase</h3>
              <button type="button" onClick={() => setCreateOpen(false)} className="p-1 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreatePurchase} className="p-6 space-y-3 text-xs overflow-y-auto">
              <div>
                <label className="block font-semibold text-[#354B35] mb-1">
                  Link Material (optional)
                </label>
                <select
                  value={formMaterialId}
                  onChange={(e) => handleMaterialChange(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#E5DFD3]"
                >
                  <option value="">— Unlinked / One-off Purchase —</option>
                  {activeMaterials.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({m.currentStock} {m.unit})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-semibold text-[#354B35] mb-1">Item Name *</label>
                <input
                  type="text"
                  required
                  value={formItemName}
                  onChange={(e) => setFormItemName(e.target.value)}
                  placeholder="e.g., 500ml Bento Container"
                  className="w-full px-3 py-2 rounded-xl border border-[#E5DFD3]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-[#354B35] mb-1">Category</label>
                  <select
                    value={formCategory}
                    onChange={(e) => setFormCategory(e.target.value as MaterialCategory)}
                    disabled={Boolean(selectedMaterial)}
                    className="w-full px-3 py-2 rounded-xl border border-[#E5DFD3] disabled:bg-gray-50"
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c.replace("_", " ")}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-[#354B35] mb-1">Unit</label>
                  <select
                    value={formUnit}
                    onChange={(e) => setFormUnit(e.target.value as MaterialUnit)}
                    disabled={Boolean(selectedMaterial)}
                    className="w-full px-3 py-2 rounded-xl border border-[#E5DFD3] disabled:bg-gray-50"
                  >
                    {UNITS.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-[#354B35] mb-1">Quantity *</label>
                  <input
                    type="number"
                    step="0.001"
                    min="0.001"
                    required
                    value={formQty}
                    onChange={(e) => setFormQty(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#E5DFD3]"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#354B35] mb-1">Unit Price (₹) *</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={formUnitPrice}
                    onChange={(e) => setFormUnitPrice(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#E5DFD3]"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#354B35] mb-1">Total (₹)</label>
                  <div className="px-3 py-2 rounded-xl border border-[#E5DFD3] bg-[#F7F3EA] font-bold text-[#1E2B1E] tabular-nums">
                    ₹{computedTotal.toLocaleString("en-IN")}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-[#354B35] mb-1">Supplier</label>
                  <select
                    value={formSupplierId}
                    onChange={(e) => setFormSupplierId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#E5DFD3]"
                  >
                    <option value="">— Select Supplier —</option>
                    {activeSuppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-[#354B35] mb-1">Purchase Date</label>
                  <input
                    type="date"
                    value={formDate}
                    onChange={(e) => setFormDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#E5DFD3]"
                  />
                </div>
              </div>

              {!formSupplierId && (
                <div>
                  <label className="block font-semibold text-[#354B35] mb-1">
                    Manual Supplier Name (optional)
                  </label>
                  <input
                    type="text"
                    value={formSupplierSnapshot}
                    onChange={(e) => setFormSupplierSnapshot(e.target.value)}
                    placeholder="e.g., Local Wholesale Market"
                    className="w-full px-3 py-2 rounded-xl border border-[#E5DFD3]"
                  />
                </div>
              )}

              <div className="p-3 rounded-xl bg-[#F7F3EA]/60 border border-[#E5DFD3] space-y-2">
                <div className="font-semibold text-[#354B35]">Initial Payment (optional)</div>
                <div className="grid grid-cols-2 gap-3">
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    max={computedTotal || undefined}
                    value={formInitialPay}
                    onChange={(e) => setFormInitialPay(e.target.value)}
                    placeholder="Amount paid now (₹)"
                    className="px-3 py-2 rounded-xl border border-[#E5DFD3] bg-white"
                  />
                  <select
                    value={formInitialMethod}
                    onChange={(e) => setFormInitialMethod(e.target.value as OutflowPaymentMethod)}
                    className="px-3 py-2 rounded-xl border border-[#E5DFD3] bg-white"
                  >
                    {PAYMENT_METHODS.map((pm) => (
                      <option key={pm} value={pm}>
                        {pm.replace("_", " ")}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-[#354B35] mb-1">Notes</label>
                <textarea
                  rows={2}
                  value={formNotes}
                  onChange={(e) => setFormNotes(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#E5DFD3]"
                />
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="px-4 py-2 rounded-xl border border-[#E5DFD3] font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={createMutation.isPending}
                  className="px-4 py-2 rounded-xl bg-[#354B35] text-white font-semibold hover:bg-[#253525] disabled:opacity-50 cursor-pointer"
                >
                  {createMutation.isPending ? "Saving..." : "Record Purchase"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Purchase Detail, Payments & Void Modal */}
      {detailId && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-2xl bg-white rounded-3xl border border-[#E5DFD3] shadow-xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="px-6 py-4 bg-[#F7F3EA] border-b border-[#E5DFD3] flex items-center justify-between">
              <div>
                <h3 className="font-serif text-lg font-bold text-[#1E2B1E]">
                  {detailPurchase ? detailPurchase.itemName : "Purchase Details"}
                </h3>
                {detailPurchase && (
                  <p className="text-[11px] text-[#354B35]/70">
                    {new Date(detailPurchase.purchaseDate).toLocaleDateString("en-IN")} ·{" "}
                    {detailPurchase.supplierNameSnapshot || "No supplier"}
                  </p>
                )}
              </div>
              <button type="button" onClick={() => setDetailId("")} className="p-1 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-5 overflow-y-auto text-xs">
              {isDetailLoading || !detailPurchase ? (
                <div className="py-8 text-center text-[#354B35]/60">Loading details...</div>
              ) : (
                <>
                  {/* Summary Bar */}
                  <div className="grid grid-cols-3 gap-3 p-3.5 rounded-2xl bg-[#F7F3EA]/70 border border-[#E5DFD3]">
                    <div>
                      <div className="text-[10px] uppercase text-[#354B35]/70 font-semibold">Total</div>
                      <div className="font-bold text-sm text-[#1E2B1E] tabular-nums">
                        ₹{detailPurchase.totalAmount.toLocaleString("en-IN")}
                      </div>
                      <div className="text-[10px] text-[#354B35]/70">
                        {detailPurchase.quantity} {detailPurchase.unit} @ ₹{detailPurchase.unitPrice}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase text-[#354B35]/70 font-semibold">Paid</div>
                      <div className="font-bold text-sm text-emerald-800 tabular-nums">
                        ₹{detailPurchase.paidAmount.toLocaleString("en-IN")}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase text-[#354B35]/70 font-semibold">Outstanding</div>
                      <div className="font-bold text-sm text-rose-700 tabular-nums">
                        ₹{detailPurchase.outstandingAmount.toLocaleString("en-IN")}
                      </div>
                    </div>
                  </div>

                  {detailPurchase.status === "VOIDED" && (
                    <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800">
                      <strong>VOIDED:</strong> {detailPurchase.voidReason}
                    </div>
                  )}

                  {/* Record Payment Form */}
                  {detailPurchase.status === "ACTIVE" && detailPurchase.outstandingAmount > 0 && (
                    <form
                      onSubmit={handleRecordPayment}
                      className="p-4 rounded-2xl border border-[#E5DFD3] space-y-3"
                    >
                      <div className="font-semibold text-[#1E2B1E] flex items-center gap-1.5">
                        <CreditCard className="w-4 h-4 text-[#354B35]" />
                        <span>Record Supplier Payment</span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <input
                          type="number"
                          step="0.01"
                          min="0.01"
                          max={detailPurchase.outstandingAmount}
                          required
                          value={payAmount}
                          onChange={(e) => setPayAmount(e.target.value)}
                          placeholder="Amount (₹)"
                          className="px-3 py-2 rounded-xl border border-[#E5DFD3]"
                        />
                        <select
                          value={payMethod}
                          onChange={(e) => setPayMethod(e.target.value as OutflowPaymentMethod)}
                          className="px-3 py-2 rounded-xl border border-[#E5DFD3]"
                        >
                          {PAYMENT_METHODS.map((pm) => (
                            <option key={pm} value={pm}>
                              {pm.replace("_", " ")}
                            </option>
                          ))}
                        </select>
                        <input
                          type="text"
                          value={payRef}
                          onChange={(e) => setPayRef(e.target.value)}
                          placeholder="UTR / Ref # (optional)"
                          className="px-3 py-2 rounded-xl border border-[#E5DFD3]"
                        />
                      </div>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={payNotes}
                          onChange={(e) => setPayNotes(e.target.value)}
                          placeholder="Payment note (optional)"
                          className="flex-1 px-3 py-2 rounded-xl border border-[#E5DFD3]"
                        />
                        <button
                          type="submit"
                          disabled={recordPaymentMutation.isPending}
                          className="px-4 py-2 rounded-xl bg-[#354B35] text-white font-semibold hover:bg-[#253525] disabled:opacity-50 cursor-pointer"
                        >
                          {recordPaymentMutation.isPending ? "Saving..." : "Record Payment"}
                        </button>
                      </div>
                    </form>
                  )}

                  {/* Payment History */}
                  <div>
                    <h4 className="font-semibold text-[#1E2B1E] mb-2">Payment History</h4>
                    {detailPayments.length === 0 ? (
                      <div className="p-4 rounded-xl bg-[#F7F3EA]/40 text-[#354B35]/60 text-center">
                        No payments recorded yet.
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {detailPayments.map((pay) => (
                          <div
                            key={pay.id}
                            className="p-3 rounded-xl border border-[#E5DFD3] flex flex-col gap-2"
                          >
                            <div className="flex items-center justify-between">
                              <div>
                                <span className="font-bold text-[#1E2B1E] tabular-nums">
                                  ₹{pay.amount.toLocaleString("en-IN")}
                                </span>{" "}
                                <span className="text-[#354B35]/75">
                                  via {pay.paymentMethod.replace("_", " ")}
                                  {pay.referenceNumber ? ` · Ref: ${pay.referenceNumber}` : ""}
                                </span>
                                <div className="text-[10px] text-[#354B35]/60">
                                  {new Date(pay.paymentDate).toLocaleDateString("en-IN")}
                                  {pay.notes ? ` · ${pay.notes}` : ""}
                                </div>
                              </div>
                              {pay.status === "VOIDED" ? (
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-gray-100 text-gray-600">
                                  VOIDED
                                </span>
                              ) : (
                                detailPurchase.status === "ACTIVE" && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setVoidingPaymentId(pay.id);
                                      setVoidPaymentReason("");
                                    }}
                                    className="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-[11px] font-semibold cursor-pointer"
                                  >
                                    Void
                                  </button>
                                )
                              )}
                            </div>
                            {pay.status === "VOIDED" && pay.voidReason && (
                              <div className="text-[10px] text-rose-700">
                                Void reason: {pay.voidReason}
                              </div>
                            )}
                            {voidingPaymentId === pay.id && (
                              <div className="flex items-center gap-2 pt-1 border-t border-[#E5DFD3]">
                                <input
                                  type="text"
                                  value={voidPaymentReason}
                                  onChange={(e) => setVoidPaymentReason(e.target.value)}
                                  placeholder="Reason to void payment..."
                                  className="flex-1 px-2.5 py-1.5 rounded-lg border border-[#E5DFD3]"
                                />
                                <button
                                  type="button"
                                  onClick={() => handleVoidPayment(pay.id)}
                                  disabled={voidPaymentMutation.isPending}
                                  className="px-3 py-1.5 rounded-lg bg-rose-700 text-white font-semibold cursor-pointer"
                                >
                                  Confirm Void
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setVoidingPaymentId(null)}
                                  className="px-2.5 py-1.5 rounded-lg border border-[#E5DFD3] cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Controlled Metadata Edit & Void Purchase */}
                  {detailPurchase.status === "ACTIVE" && (
                    <div className="pt-3 border-t border-[#E5DFD3] space-y-3">
                      <form onSubmit={handleUpdateNotes} className="space-y-2">
                        <div className="font-semibold text-[#1E2B1E]">Edit Notes (Metadata Only)</div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <input
                            type="text"
                            value={editNotes}
                            onChange={(e) => setEditNotes(e.target.value)}
                            placeholder="Purchase notes"
                            className="px-3 py-2 rounded-xl border border-[#E5DFD3]"
                          />
                          <input
                            type="text"
                            value={editReason}
                            onChange={(e) => setEditReason(e.target.value)}
                            placeholder="Audit reason (optional)"
                            className="px-3 py-2 rounded-xl border border-[#E5DFD3]"
                          />
                        </div>
                        <button
                          type="submit"
                          disabled={updateMutation.isPending}
                          className="px-3 py-1.5 rounded-xl border border-[#E5DFD3] font-semibold hover:bg-[#F7F3EA] cursor-pointer"
                        >
                          Save Notes
                        </button>
                      </form>

                      {!voidConfirmOpen ? (
                        <div className="flex justify-end">
                          <button
                            type="button"
                            onClick={() => setVoidConfirmOpen(true)}
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-800 font-semibold cursor-pointer"
                          >
                            <Ban className="w-3.5 h-3.5" />
                            <span>Void Purchase</span>
                          </button>
                        </div>
                      ) : (
                        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 space-y-2">
                          <div className="font-semibold text-rose-800">
                            Voiding reverses linked material stock &amp; voids active payments.
                          </div>
                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              value={voidReason}
                              onChange={(e) => setVoidReason(e.target.value)}
                              placeholder="Mandatory void reason..."
                              className="flex-1 px-3 py-2 rounded-xl border border-rose-200 bg-white"
                            />
                            <button
                              type="button"
                              onClick={handleVoidPurchase}
                              disabled={voidPurchaseMutation.isPending}
                              className="px-3 py-2 rounded-xl bg-rose-700 text-white font-semibold cursor-pointer"
                            >
                              {voidPurchaseMutation.isPending ? "Voiding..." : "Confirm Void"}
                            </button>
                            <button
                              type="button"
                              onClick={() => setVoidConfirmOpen(false)}
                              className="px-3 py-2 rounded-xl border border-[#E5DFD3] bg-white cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </AdminShell>
  );
}
