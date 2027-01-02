"use client";

import React, { useState } from "react";
import { AdminShell } from "@/components/layout/AdminShell";
import { DateRangeFilter } from "@/components/dashboard/DateRangeFilter";
import {
  Wallet,
  Plus,
  Search,
  IndianRupee,
  CheckCircle2,
  Clock,
  CreditCard,
  Eye,
  Ban,
  Upload,
  ExternalLink,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  useExpenses,
  useExpenseDetail,
  useCreateExpense,
  useUpdateExpense,
  useVoidExpense,
  useRecordExpensePayment,
  useVoidExpensePayment,
  useSuppliers,
} from "@/hooks/useFinanceQueries";
import { mediaService } from "@/services/mediaService";
import {
  DateRangePreset,
  Expense,
  ExpenseCategory,
  ExpenseStatus,
  OutflowPaymentMethod,
  PurchasePaymentStatus,
} from "@/types";

const EXPENSE_CATEGORIES: { value: ExpenseCategory; label: string }[] = [
  { value: "DIGITAL_MARKETING", label: "Digital Marketing" },
  { value: "OFFLINE_MARKETING", label: "Offline Marketing" },
  { value: "UTILITIES", label: "Utilities" },
  { value: "TRANSPORTATION", label: "Transportation" },
  { value: "KITCHEN_OPERATIONS", label: "Kitchen Operations" },
  { value: "SALARIES_LABOUR", label: "Salaries & Labour" },
  { value: "SOFTWARE_SUBSCRIPTIONS", label: "Software Subscriptions" },
  { value: "ADMINISTRATIVE", label: "Administrative" },
  { value: "MISCELLANEOUS", label: "Miscellaneous" },
];

const PAYMENT_METHODS: OutflowPaymentMethod[] = ["CASH", "UPI", "BANK_TRANSFER", "CARD"];

function genIdempotencyKey(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function paymentStatusBadge(status: PurchasePaymentStatus) {
  if (status === "PAID") return "bg-emerald-50 text-emerald-800 border border-emerald-200";
  if (status === "PARTIALLY_PAID") return "bg-amber-50 text-amber-800 border border-amber-200";
  return "bg-rose-50 text-rose-800 border border-rose-200";
}

function categoryLabel(cat: ExpenseCategory): string {
  return EXPENSE_CATEGORIES.find((c) => c.value === cat)?.label || cat.replace(/_/g, " ");
}

export default function ExpensesPage() {
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<ExpenseCategory | "ALL">("ALL");
  const [paymentStatusFilter, setPaymentStatusFilter] = useState<PurchasePaymentStatus | "ALL">("ALL");
  const [statusFilter, setStatusFilter] = useState<ExpenseStatus | "ALL">("ACTIVE");
  const [period, setPeriod] = useState<DateRangePreset>("30d");
  const [startDate, setStartDate] = useState<string | undefined>(undefined);
  const [endDate, setEndDate] = useState<string | undefined>(undefined);
  const [page, setPage] = useState(1);

  const { data, isLoading, isError } = useExpenses({
    search: search.trim() || undefined,
    category: categoryFilter,
    paymentStatus: paymentStatusFilter,
    status: statusFilter,
    period,
    startDate,
    endDate,
    page,
    limit: 50,
  });

  const { data: suppliersData } = useSuppliers({ isActive: "true", limit: 100 });
  const activeSuppliers = suppliersData?.suppliers || [];

  const createMutation = useCreateExpense();
  const updateMutation = useUpdateExpense();
  const voidExpenseMutation = useVoidExpense();
  const recordPaymentMutation = useRecordExpensePayment();
  const voidPaymentMutation = useVoidExpensePayment();

  // Create Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [formTitle, setFormTitle] = useState("");
  const [formCategory, setFormCategory] = useState<ExpenseCategory>("KITCHEN_OPERATIONS");
  const [formDescription, setFormDescription] = useState("");
  const [formAmount, setFormAmount] = useState("");
  const [formDate, setFormDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [formVendor, setFormVendor] = useState("");
  const [formSupplierId, setFormSupplierId] = useState("");
  const [formReceiptUrl, setFormReceiptUrl] = useState("");
  const [uploadingReceipt, setUploadingReceipt] = useState(false);
  const [formNotes, setFormNotes] = useState("");
  const [formInitialPay, setFormInitialPay] = useState("");
  const [formInitialMethod, setFormInitialMethod] = useState<OutflowPaymentMethod>("UPI");
  const [formInitialRef, setFormInitialRef] = useState("");
  const [createKey, setCreateKey] = useState("");

  // Detail Modal
  const [detailId, setDetailId] = useState("");
  const { data: detailData, isLoading: isDetailLoading } = useExpenseDetail(detailId);
  const [payAmount, setPayAmount] = useState("");
  const [payMethod, setPayMethod] = useState<OutflowPaymentMethod>("UPI");
  const [payRef, setPayRef] = useState("");
  const [payNotes, setPayNotes] = useState("");
  const [payKey, setPayKey] = useState("");

  const [editTitle, setEditTitle] = useState("");
  const [editCategory, setEditCategory] = useState<ExpenseCategory>("MISCELLANEOUS");
  const [editAmount, setEditAmount] = useState("");
  const [editVendor, setEditVendor] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [editReason, setEditReason] = useState("");
  const [voidReason, setVoidReason] = useState("");
  const [voidConfirmOpen, setVoidConfirmOpen] = useState(false);
  const [voidingPaymentId, setVoidingPaymentId] = useState<string | null>(null);
  const [voidPaymentReason, setVoidPaymentReason] = useState("");

  const openCreate = () => {
    setFormTitle("");
    setFormCategory("KITCHEN_OPERATIONS");
    setFormDescription("");
    setFormAmount("");
    setFormDate(new Date().toISOString().slice(0, 10));
    setFormVendor("");
    setFormSupplierId("");
    setFormReceiptUrl("");
    setFormNotes("");
    setFormInitialPay("");
    setFormInitialMethod("UPI");
    setFormInitialRef("");
    setCreateKey(genIdempotencyKey("exp-create"));
    setCreateOpen(true);
  };

  const handleReceiptFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const allowed = ["image/jpeg", "image/png", "image/webp"];
    if (!allowed.includes(file.type)) {
      toast.error("Only JPEG, PNG, or WebP receipt images are supported.");
      return;
    }
    setUploadingReceipt(true);
    try {
      const uploaded = await mediaService.uploadImage(file, "bentobabu/receipts");
      setFormReceiptUrl(uploaded.deliveryUrls?.detail || uploaded.media.secureUrl);
      toast.success("Receipt uploaded.");
    } catch (err: any) {
      toast.error(err?.response?.data?.message || err?.message || "Failed to upload receipt.");
    } finally {
      setUploadingReceipt(false);
    }
  };

  const handleCreateExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(formAmount);
    if (!formTitle.trim()) {
      toast.error("Expense title is required.");
      return;
    }
    if (!Number.isFinite(amt) || amt <= 0) {
      toast.error("Enter a valid expense amount greater than 0.");
      return;
    }
    const initPay = Number(formInitialPay);
    if (formInitialPay && (!Number.isFinite(initPay) || initPay < 0 || initPay > amt)) {
      toast.error("Initial payment must be between ₹0 and total expense amount.");
      return;
    }

    try {
      await createMutation.mutateAsync({
        title: formTitle.trim(),
        category: formCategory,
        description: formDescription.trim() || undefined,
        amount: amt,
        expenseDate: formDate,
        vendorName: formVendor.trim() || undefined,
        supplierId: formSupplierId || null,
        receiptUrl: formReceiptUrl.trim() || undefined,
        notes: formNotes.trim() || undefined,
        idempotencyKey: createKey || genIdempotencyKey("exp-create"),
        ...(initPay > 0
          ? {
              initialPayment: {
                amount: initPay,
                paymentMethod: formInitialMethod,
                referenceNumber: formInitialRef.trim() || undefined,
              },
            }
          : {}),
      });
      toast.success("Expense recorded.");
      setCreateOpen(false);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || err?.message || "Failed to record expense.");
    }
  };

  const openDetail = (exp: Expense) => {
    setDetailId(exp.id);
    setPayAmount(exp.remainingAmount > 0 ? String(exp.remainingAmount) : "");
    setPayMethod("UPI");
    setPayRef("");
    setPayNotes("");
    setPayKey(genIdempotencyKey("exp-pay"));
    setEditTitle(exp.title);
    setEditCategory(exp.category);
    setEditAmount(String(exp.amount));
    setEditVendor(exp.vendorName || "");
    setEditNotes(exp.notes || "");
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
        expenseId: detailId,
        payload: {
          amount: amt,
          paymentMethod: payMethod,
          referenceNumber: payRef.trim() || undefined,
          notes: payNotes.trim() || undefined,
          idempotencyKey: payKey || genIdempotencyKey("exp-pay"),
        },
      });
      toast.success("Payment recorded.");
      setPayAmount("");
      setPayRef("");
      setPayNotes("");
      setPayKey(genIdempotencyKey("exp-pay"));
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
        expenseId: detailId,
        reason: voidPaymentReason.trim(),
      });
      toast.success("Payment voided.");
      setVoidingPaymentId(null);
      setVoidPaymentReason("");
    } catch (err: any) {
      toast.error(err?.response?.data?.message || err?.message || "Failed to void payment.");
    }
  };

  const handleUpdateExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detailId || !detailData?.expense) return;
    const nextAmt = Number(editAmount);
    if (!Number.isFinite(nextAmt) || nextAmt <= 0) {
      toast.error("Amount must be greater than 0.");
      return;
    }
    try {
      await updateMutation.mutateAsync({
        id: detailId,
        payload: {
          title: editTitle.trim(),
          category: editCategory,
          vendorName: editVendor.trim(),
          notes: editNotes.trim(),
          ...(detailData.expense.paidAmount === 0 && nextAmt !== detailData.expense.amount
            ? { amount: nextAmt }
            : {}),
          reason: editReason.trim() || "Expense metadata updated",
        },
      });
      toast.success("Expense updated.");
      setEditReason("");
    } catch (err: any) {
      toast.error(err?.response?.data?.message || err?.message || "Failed to update expense.");
    }
  };

  const handleVoidExpense = async () => {
    if (!detailId) return;
    if (!voidReason.trim()) {
      toast.error("Please provide a void reason.");
      return;
    }
    try {
      await voidExpenseMutation.mutateAsync({ id: detailId, reason: voidReason.trim() });
      toast.success("Expense voided.");
      setVoidConfirmOpen(false);
      setVoidReason("");
    } catch (err: any) {
      toast.error(err?.response?.data?.message || err?.message || "Failed to void expense.");
    }
  };

  const expenses = data?.expenses || [];
  const summary = data?.summary;
  const pagination = data?.pagination;
  const detailExpense = detailData?.expense;
  const detailPayments = detailData?.payments || [];

  return (
    <AdminShell
      title="Operational Expenses"
      subtitle="Track marketing, utilities, salaries, transport, and kitchen operating costs."
    >
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <DateRangeFilter
            currentPreset={period}
            startDate={startDate}
            endDate={endDate}
            onFilterChange={(params) => {
              setPeriod(params.period);
              setStartDate(params.startDate);
              setEndDate(params.endDate);
              setPage(1);
            }}
          />
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#354B35] text-white text-xs font-semibold hover:bg-[#253525] transition-colors shadow-xs cursor-pointer w-fit"
          >
            <Plus className="w-4 h-4 text-[#DFC89B]" />
            <span>Record Expense</span>
          </button>
        </div>

        {/* Summary KPIs */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white p-5 rounded-2xl border border-[#E5DFD3] shadow-xs flex items-center justify-between">
            <div>
              <div className="text-[11px] uppercase tracking-wider font-semibold text-[#354B35]/70">
                Total Expenses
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
                Paid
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
                Outstanding
              </div>
              <div className="font-serif text-2xl font-bold text-white mt-1 tabular-nums">
                ₹{(summary?.totalOutstandingAmount ?? 0).toLocaleString("en-IN")}
              </div>
            </div>
            <div className="w-10 h-10 rounded-xl bg-[#354B35] text-[#DFC89B] flex items-center justify-center">
              <Clock className="w-5 h-5" />
            </div>
          </div>

          <div className="bg-white p-5 rounded-2xl border border-[#E5DFD3] shadow-xs flex items-center justify-between">
            <div>
              <div className="text-[11px] uppercase tracking-wider font-semibold text-[#354B35]/70">
                Expense Count
              </div>
              <div className="font-serif text-2xl font-bold text-[#1E2B1E] mt-1 tabular-nums">
                {(summary?.totalCount ?? 0).toLocaleString("en-IN")}
              </div>
            </div>
            <div className="w-10 h-10 rounded-xl bg-[#354B35]/10 text-[#354B35] flex items-center justify-center">
              <Wallet className="w-5 h-5" />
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
              placeholder="Search expense #, title, vendor, or notes..."
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-[#E5DFD3] bg-[#F7F3EA]/40 text-xs text-[#1E2B1E]"
            />
          </div>

          <select
            value={categoryFilter}
            onChange={(e) => {
              setCategoryFilter(e.target.value as ExpenseCategory | "ALL");
              setPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-[#E5DFD3] bg-[#F7F3EA]/40 text-xs text-[#1E2B1E]"
          >
            <option value="ALL">All Categories</option>
            {EXPENSE_CATEGORIES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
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
              setStatusFilter(e.target.value as ExpenseStatus | "ALL");
              setPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-[#E5DFD3] bg-[#F7F3EA]/40 text-xs text-[#1E2B1E]"
          >
            <option value="ACTIVE">Active Only</option>
            <option value="VOIDED">Voided Only</option>
            <option value="ALL">All Records</option>
          </select>
        </div>

        {/* Expenses Table */}
        <div className="bg-white rounded-2xl border border-[#E5DFD3] shadow-xs overflow-hidden">
          {isError ? (
            <div className="p-8 text-center text-xs text-rose-700">
              Unable to load expenses. Please refresh or try again.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] text-left text-xs">
                <thead className="bg-[#F7F3EA] text-[#354B35] uppercase tracking-wider text-[10px] font-semibold">
                  <tr>
                    <th className="py-3 px-4">Expense</th>
                    <th className="py-3 px-4">Category</th>
                    <th className="py-3 px-4">Date</th>
                    <th className="py-3 px-4">Vendor</th>
                    <th className="py-3 px-4 text-right">Amount</th>
                    <th className="py-3 px-4 text-right">Paid</th>
                    <th className="py-3 px-4 text-right">Outstanding</th>
                    <th className="py-3 px-4 text-center">Payment Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5DFD3]/70">
                  {isLoading ? (
                    <tr>
                      <td colSpan={9} className="py-8 text-center text-[#354B35]/60">
                        Loading expenses...
                      </td>
                    </tr>
                  ) : expenses.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-8 text-center text-[#354B35]/60">
                        No expenses found. Click &ldquo;Record Expense&rdquo; to add one.
                      </td>
                    </tr>
                  ) : (
                    expenses.map((exp) => (
                      <tr key={exp.id} className="hover:bg-[#F7F3EA]/40">
                        <td className="py-3.5 px-4">
                          <div className="font-semibold text-[#1E2B1E]">{exp.title}</div>
                          <div className="text-[10px] text-[#354B35]/65">{exp.expenseNumber}</div>
                        </td>
                        <td className="py-3.5 px-4 text-[#354B35]/85">
                          {categoryLabel(exp.category)}
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap text-[#354B35]/80">
                          {new Date(exp.expenseDate).toLocaleDateString("en-IN")}
                        </td>
                        <td className="py-3.5 px-4 text-[#354B35]/85">
                          {exp.vendorName || exp.supplierNameSnapshot || "—"}
                        </td>
                        <td className="py-3.5 px-4 text-right font-bold text-[#1E2B1E] tabular-nums">
                          ₹{exp.amount.toLocaleString("en-IN")}
                        </td>
                        <td className="py-3.5 px-4 text-right text-emerald-800 font-semibold tabular-nums">
                          ₹{exp.paidAmount.toLocaleString("en-IN")}
                        </td>
                        <td className="py-3.5 px-4 text-right text-rose-700 font-semibold tabular-nums">
                          ₹{exp.remainingAmount.toLocaleString("en-IN")}
                        </td>
                        <td className="py-3.5 px-4 text-center">
                          {exp.status === "VOIDED" ? (
                            <span className="inline-block px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-gray-100 text-gray-600">
                              VOIDED
                            </span>
                          ) : (
                            <span
                              className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-semibold ${paymentStatusBadge(
                                exp.paymentStatus
                              )}`}
                            >
                              {exp.paymentStatus.replace("_", " ")}
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openDetail(exp)}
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

      {/* Record Expense Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-white rounded-3xl border border-[#E5DFD3] shadow-xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="px-6 py-4 bg-[#F7F3EA] border-b border-[#E5DFD3] flex items-center justify-between">
              <h3 className="font-serif text-lg font-bold text-[#1E2B1E]">Record Expense</h3>
              <button type="button" onClick={() => setCreateOpen(false)} className="p-1 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateExpense} className="p-6 space-y-3 text-xs overflow-y-auto">
              <div>
                <label className="block font-semibold text-[#354B35] mb-1">Title *</label>
                <input
                  type="text"
                  required
                  value={formTitle}
                  onChange={(e) => setFormTitle(e.target.value)}
                  placeholder="e.g., Instagram Ads Campaign"
                  className="w-full px-3 py-2 rounded-xl border border-[#E5DFD3]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-[#354B35] mb-1">Category *</label>
                  <select
                    value={formCategory}
                    onChange={(e) => setFormCategory(e.target.value as ExpenseCategory)}
                    className="w-full px-3 py-2 rounded-xl border border-[#E5DFD3]"
                  >
                    {EXPENSE_CATEGORIES.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-[#354B35] mb-1">Amount (₹) *</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={formAmount}
                    onChange={(e) => setFormAmount(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#E5DFD3]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-[#354B35] mb-1">Expense Date *</label>
                  <input
                    type="date"
                    required
                    value={formDate}
                    onChange={(e) => setFormDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#E5DFD3]"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#354B35] mb-1">Supplier (optional)</label>
                  <select
                    value={formSupplierId}
                    onChange={(e) => setFormSupplierId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#E5DFD3]"
                  >
                    <option value="">— None —</option>
                    {activeSuppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-[#354B35] mb-1">Vendor Name (optional)</label>
                <input
                  type="text"
                  value={formVendor}
                  onChange={(e) => setFormVendor(e.target.value)}
                  placeholder="e.g., Meta Platforms / BESCOM"
                  className="w-full px-3 py-2 rounded-xl border border-[#E5DFD3]"
                />
              </div>

              <div>
                <label className="block font-semibold text-[#354B35] mb-1">Description (optional)</label>
                <input
                  type="text"
                  value={formDescription}
                  onChange={(e) => setFormDescription(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#E5DFD3]"
                />
              </div>

              <div className="p-3 rounded-xl bg-[#F7F3EA]/60 border border-[#E5DFD3] space-y-2">
                <div className="font-semibold text-[#354B35]">Initial Payment (optional)</div>
                <div className="grid grid-cols-3 gap-2">
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={formInitialPay}
                    onChange={(e) => setFormInitialPay(e.target.value)}
                    placeholder="Paid now (₹)"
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
                  <input
                    type="text"
                    value={formInitialRef}
                    onChange={(e) => setFormInitialRef(e.target.value)}
                    placeholder="Ref / UTR #"
                    className="px-3 py-2 rounded-xl border border-[#E5DFD3] bg-white"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-[#354B35] mb-1">
                  Receipt Image (JPEG/PNG/WebP) or URL
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="url"
                    value={formReceiptUrl}
                    onChange={(e) => setFormReceiptUrl(e.target.value)}
                    placeholder="https://..."
                    className="flex-1 px-3 py-2 rounded-xl border border-[#E5DFD3]"
                  />
                  <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#E5DFD3] bg-[#F7F3EA] hover:bg-[#EDE8DE] font-semibold cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    <span>{uploadingReceipt ? "Uploading..." : "Upload"}</span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={handleReceiptFileChange}
                      disabled={uploadingReceipt}
                      className="hidden"
                    />
                  </label>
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
                  disabled={createMutation.isPending || uploadingReceipt}
                  className="px-4 py-2 rounded-xl bg-[#354B35] text-white font-semibold hover:bg-[#253525] disabled:opacity-50 cursor-pointer"
                >
                  {createMutation.isPending ? "Saving..." : "Record Expense"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Expense Detail, Payments & Void Modal */}
      {detailId && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-2xl bg-white rounded-3xl border border-[#E5DFD3] shadow-xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="px-6 py-4 bg-[#F7F3EA] border-b border-[#E5DFD3] flex items-center justify-between">
              <div>
                <h3 className="font-serif text-lg font-bold text-[#1E2B1E]">
                  {detailExpense ? detailExpense.title : "Expense Details"}
                </h3>
                {detailExpense && (
                  <p className="text-[11px] text-[#354B35]/70">
                    {detailExpense.expenseNumber} · {categoryLabel(detailExpense.category)} ·{" "}
                    {new Date(detailExpense.expenseDate).toLocaleDateString("en-IN")}
                  </p>
                )}
              </div>
              <button type="button" onClick={() => setDetailId("")} className="p-1 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-5 overflow-y-auto text-xs">
              {isDetailLoading || !detailExpense ? (
                <div className="py-8 text-center text-[#354B35]/60">Loading details...</div>
              ) : (
                <>
                  <div className="grid grid-cols-3 gap-3 p-3.5 rounded-2xl bg-[#F7F3EA]/70 border border-[#E5DFD3]">
                    <div>
                      <div className="text-[10px] uppercase text-[#354B35]/70 font-semibold">Amount</div>
                      <div className="font-bold text-sm text-[#1E2B1E] tabular-nums">
                        ₹{detailExpense.amount.toLocaleString("en-IN")}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase text-[#354B35]/70 font-semibold">Paid</div>
                      <div className="font-bold text-sm text-emerald-800 tabular-nums">
                        ₹{detailExpense.paidAmount.toLocaleString("en-IN")}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase text-[#354B35]/70 font-semibold">Outstanding</div>
                      <div className="font-bold text-sm text-rose-700 tabular-nums">
                        ₹{detailExpense.remainingAmount.toLocaleString("en-IN")}
                      </div>
                    </div>
                  </div>

                  {detailExpense.receiptUrl && (
                    <a
                      href={detailExpense.receiptUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-[#354B35] font-semibold hover:underline"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>View Receipt Attachment</span>
                    </a>
                  )}

                  {detailExpense.status === "VOIDED" && (
                    <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800">
                      <strong>VOIDED:</strong> {detailExpense.voidReason}
                    </div>
                  )}

                  {detailExpense.status === "ACTIVE" && detailExpense.remainingAmount > 0 && (
                    <form
                      onSubmit={handleRecordPayment}
                      className="p-4 rounded-2xl border border-[#E5DFD3] space-y-3"
                    >
                      <div className="font-semibold text-[#1E2B1E] flex items-center gap-1.5">
                        <CreditCard className="w-4 h-4 text-[#354B35]" />
                        <span>Record Payment</span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <input
                          type="number"
                          step="0.01"
                          min="0.01"
                          max={detailExpense.remainingAmount}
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
                          <div key={pay.id} className="p-3 rounded-xl border border-[#E5DFD3] flex flex-col gap-2">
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
                                detailExpense.status === "ACTIVE" && (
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
                              <div className="text-[10px] text-rose-700">Void reason: {pay.voidReason}</div>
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

                  {/* Controlled Edit & Void */}
                  {detailExpense.status === "ACTIVE" && (
                    <div className="pt-3 border-t border-[#E5DFD3] space-y-3">
                      <form onSubmit={handleUpdateExpense} className="space-y-2">
                        <div className="font-semibold text-[#1E2B1E]">Edit Expense</div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <input
                            type="text"
                            value={editTitle}
                            onChange={(e) => setEditTitle(e.target.value)}
                            placeholder="Title"
                            className="px-3 py-2 rounded-xl border border-[#E5DFD3]"
                          />
                          <select
                            value={editCategory}
                            onChange={(e) => setEditCategory(e.target.value as ExpenseCategory)}
                            className="px-3 py-2 rounded-xl border border-[#E5DFD3]"
                          >
                            {EXPENSE_CATEGORIES.map((c) => (
                              <option key={c.value} value={c.value}>
                                {c.label}
                              </option>
                            ))}
                          </select>
                          <input
                            type="number"
                            step="0.01"
                            min="0.01"
                            disabled={detailExpense.paidAmount > 0}
                            value={editAmount}
                            onChange={(e) => setEditAmount(e.target.value)}
                            title={
                              detailExpense.paidAmount > 0
                                ? "Amount cannot be edited after payments are recorded"
                                : "Amount"
                            }
                            className="px-3 py-2 rounded-xl border border-[#E5DFD3] disabled:bg-gray-50"
                          />
                          <input
                            type="text"
                            value={editVendor}
                            onChange={(e) => setEditVendor(e.target.value)}
                            placeholder="Vendor name"
                            className="px-3 py-2 rounded-xl border border-[#E5DFD3]"
                          />
                          <input
                            type="text"
                            value={editNotes}
                            onChange={(e) => setEditNotes(e.target.value)}
                            placeholder="Notes"
                            className="px-3 py-2 rounded-xl border border-[#E5DFD3]"
                          />
                          <input
                            type="text"
                            value={editReason}
                            onChange={(e) => setEditReason(e.target.value)}
                            placeholder="Edit reason (optional)"
                            className="px-3 py-2 rounded-xl border border-[#E5DFD3]"
                          />
                        </div>
                        <button
                          type="submit"
                          disabled={updateMutation.isPending}
                          className="px-3 py-1.5 rounded-xl border border-[#E5DFD3] font-semibold hover:bg-[#F7F3EA] cursor-pointer"
                        >
                          Save Changes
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
                            <span>Void Expense</span>
                          </button>
                        </div>
                      ) : (
                        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 space-y-2">
                          <div className="font-semibold text-rose-800">
                            Voiding marks this expense VOIDED and voids all active linked payments.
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
                              onClick={handleVoidExpense}
                              disabled={voidExpenseMutation.isPending}
                              className="px-3 py-2 rounded-xl bg-rose-700 text-white font-semibold cursor-pointer"
                            >
                              {voidExpenseMutation.isPending ? "Voiding..." : "Confirm Void"}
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
