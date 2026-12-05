"use client";

import React, { useState } from "react";
import { AdminShell } from "@/components/layout/AdminShell";
import {
  TrendingUp,
  Receipt,
  Percent,
  Truck,
  IndianRupee,
  Download,
  CheckCircle2,
  Clock,
  AlertTriangle,
  RotateCcw,
  Plus,
  Edit2,
  Ban,
  X,
  Banknote,
} from "lucide-react";
import { toast } from "sonner";
import {
  useRevenueSummary,
  useRevenueAnalytics,
  useAdminOrders,
  useManualRevenueEntries,
  useCreateManualRevenue,
  useCorrectManualRevenue,
  useVoidManualRevenue,
} from "@/hooks/useAdminQueries";
import {
  ManualRevenueEntry,
  ManualRevenuePaymentMethod,
  ManualRevenueStatus,
} from "@/types";
import {
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";

function generateIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `manual-rev-${crypto.randomUUID()}`;
  }
  return `manual-rev-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function toLocalDateTimeInputValue(isoOrDate?: string): string {
  const d = isoOrDate ? new Date(isoOrDate) : new Date();
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function RevenuePage() {
  const { data: summary, isLoading: isSummaryLoading } = useRevenueSummary();
  const { data: analytics } = useRevenueAnalytics();
  const { data: orders = [] } = useAdminOrders();
  const [selectedRange, setSelectedRange] = useState<"all" | "month" | "today">("all");

  // Manual Offline Revenue state & filters
  const [manualPage, setManualPage] = useState(1);
  const [manualStartDate, setManualStartDate] = useState("");
  const [manualEndDate, setManualEndDate] = useState("");
  const [manualMethodFilter, setManualMethodFilter] = useState<
    ManualRevenuePaymentMethod | "ALL"
  >("ALL");
  const [manualStatusFilter, setManualStatusFilter] = useState<
    ManualRevenueStatus | "ALL"
  >("ALL");

  const { data: manualData, isLoading: isManualLoading } = useManualRevenueEntries({
    page: manualPage,
    limit: 10,
    startDate: manualStartDate || undefined,
    endDate: manualEndDate || undefined,
    paymentMethod: manualMethodFilter,
    status: manualStatusFilter,
  });

  const createManualMutation = useCreateManualRevenue();
  const correctManualMutation = useCorrectManualRevenue();
  const voidManualMutation = useVoidManualRevenue();

  // Create / Correct Modal state
  const [manualModalOpen, setManualModalOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<ManualRevenueEntry | null>(null);
  const [pendingIdempotencyKey, setPendingIdempotencyKey] = useState<string>("");
  const [formAmount, setFormAmount] = useState("");
  const [formSaleDate, setFormSaleDate] = useState("");
  const [formMethod, setFormMethod] = useState<ManualRevenuePaymentMethod>("CASH");
  const [formDescription, setFormDescription] = useState("");
  const [formReference, setFormReference] = useState("");
  const [formCustomerName, setFormCustomerName] = useState("");
  const [formCustomerPhone, setFormCustomerPhone] = useState("");
  const [formNotes, setFormNotes] = useState("");
  const [formReason, setFormReason] = useState("");

  // Void Modal state
  const [voidTarget, setVoidTarget] = useState<ManualRevenueEntry | null>(null);
  const [voidReason, setVoidReason] = useState("");

  const openCreateManualModal = () => {
    setEditingEntry(null);
    setPendingIdempotencyKey(generateIdempotencyKey());
    setFormAmount("");
    setFormSaleDate(toLocalDateTimeInputValue());
    setFormMethod("CASH");
    setFormDescription("");
    setFormReference("");
    setFormCustomerName("");
    setFormCustomerPhone("");
    setFormNotes("");
    setFormReason("");
    setManualModalOpen(true);
  };

  const openEditManualModal = (entry: ManualRevenueEntry) => {
    setEditingEntry(entry);
    setPendingIdempotencyKey("");
    setFormAmount(String(entry.amount));
    setFormSaleDate(toLocalDateTimeInputValue(entry.saleDate));
    setFormMethod(entry.paymentMethod);
    setFormDescription(entry.description);
    setFormReference(entry.referenceNumber || "");
    setFormCustomerName(entry.customerName || "");
    setFormCustomerPhone(entry.customerPhone || "");
    setFormNotes(entry.notes || "");
    setFormReason("");
    setManualModalOpen(true);
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedAmount = Number(formAmount);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      toast.error("Please enter a valid positive amount.");
      return;
    }
    if (!formDescription.trim()) {
      toast.error("Please enter a short description of the offline sale.");
      return;
    }
    const isoDate = formSaleDate ? new Date(formSaleDate).toISOString() : undefined;
    if (formSaleDate && (!isoDate || Number.isNaN(new Date(formSaleDate).getTime()))) {
      toast.error("Please provide a valid sale date and time.");
      return;
    }

    try {
      if (editingEntry) {
        if (!formReason.trim()) {
          toast.error("Please provide a reason for correcting this entry.");
          return;
        }
        await correctManualMutation.mutateAsync({
          id: editingEntry.id,
          payload: {
            amount: Math.round(parsedAmount * 100) / 100,
            saleDate: isoDate,
            paymentMethod: formMethod,
            description: formDescription.trim(),
            referenceNumber: formReference.trim(),
            customerName: formCustomerName.trim(),
            customerPhone: formCustomerPhone.trim(),
            notes: formNotes.trim(),
            reason: formReason.trim(),
          },
        });
        toast.success("Offline revenue entry corrected.");
      } else {
        const result = await createManualMutation.mutateAsync({
          amount: Math.round(parsedAmount * 100) / 100,
          saleDate: isoDate,
          paymentMethod: formMethod,
          description: formDescription.trim(),
          referenceNumber: formReference.trim() || undefined,
          customerName: formCustomerName.trim() || undefined,
          customerPhone: formCustomerPhone.trim() || undefined,
          notes: formNotes.trim() || undefined,
          idempotencyKey: pendingIdempotencyKey || generateIdempotencyKey(),
        });
        if (result.duplicate) {
          toast.info("This offline sale was already recorded.");
        } else {
          toast.success("Offline sale recorded successfully.");
        }
      }
      setManualModalOpen(false);
    } catch (err: unknown) {
      toast.error(
        err instanceof Error ? err.message : "Unable to save offline revenue entry."
      );
    }
  };

  const handleConfirmVoid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!voidTarget) return;
    if (!voidReason.trim()) {
      toast.error("Please enter a reason for voiding this entry.");
      return;
    }
    try {
      await voidManualMutation.mutateAsync({
        id: voidTarget.id,
        payload: { reason: voidReason.trim() },
      });
      toast.success("Offline revenue entry voided.");
      setVoidTarget(null);
      setVoidReason("");
    } catch (err: unknown) {
      toast.error(
        err instanceof Error ? err.message : "Unable to void offline revenue entry."
      );
    }
  };

  const exportCSV = () => {
    if (!orders.length) return;
    const headers = [
      "Order ID",
      "Customer",
      "Date",
      "Subtotal",
      "Discount",
      "Delivery Fee",
      "Tax",
      "Total",
      "Payment Status",
      "Method",
    ];
    const rows = orders.map((o) => [
      o.id,
      `"${o.customerName}"`,
      `"${new Date(o.createdAt).toLocaleDateString("en-IN")}"`,
      o.subtotal,
      o.discount,
      o.deliveryFee,
      o.tax,
      o.total,
      o.paymentStatus,
      o.paymentMethod,
    ]);

    const csvContent =
      "data:text/csv;charset=utf-8," +
      [headers.join(","), ...rows.map((e) => e.join(","))].join("\n");
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `bentobabu-revenue-${Date.now()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <AdminShell>
      <div className="space-y-8">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="font-serif text-2xl sm:text-3xl font-bold text-[#1E2B1E]">
              Revenue & Financials
            </h1>
            <p className="text-sm text-[#354B35]/70 mt-1">
              Detailed tracking of gross sales, net realization, taxes collected, and settlement metrics.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center bg-white border border-[#E5DFD3] rounded-xl p-1 text-xs">
              <button
                onClick={() => setSelectedRange("all")}
                className={`px-3 py-1.5 rounded-lg font-medium transition-all ${
                  selectedRange === "all"
                    ? "bg-[#354B35] text-white"
                    : "text-[#354B35]/70 hover:text-[#1E2B1E]"
                }`}
              >
                All Time
              </button>
              <button
                onClick={() => setSelectedRange("month")}
                className={`px-3 py-1.5 rounded-lg font-medium transition-all ${
                  selectedRange === "month"
                    ? "bg-[#354B35] text-white"
                    : "text-[#354B35]/70 hover:text-[#1E2B1E]"
                }`}
              >
                This Month
              </button>
              <button
                onClick={() => setSelectedRange("today")}
                className={`px-3 py-1.5 rounded-lg font-medium transition-all ${
                  selectedRange === "today"
                    ? "bg-[#354B35] text-white"
                    : "text-[#354B35]/70 hover:text-[#1E2B1E]"
                }`}
              >
                Today
              </button>
            </div>
            <button
              type="button"
              onClick={openCreateManualModal}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#B99A60] text-[#1E2B1E] text-xs font-bold hover:bg-[#a9894f] transition-colors shadow-xs cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Record Offline Sale
            </button>
            <button
              onClick={exportCSV}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#354B35] text-white text-xs font-semibold hover:bg-[#2A3C2A] transition-colors shadow-xs cursor-pointer"
            >
              <Download className="w-4 h-4" />
              Export Financials
            </button>
          </div>
        </div>

        {/* Financial KPI Grid */}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
          {/* Gross Sales */}
          <div className="bg-white p-5 rounded-2xl border border-[#E5DFD3] shadow-xs">
            <div className="w-8 h-8 rounded-lg bg-[#354B35]/10 flex items-center justify-center text-[#354B35] mb-3">
              <TrendingUp className="w-4 h-4" />
            </div>
            <div className="text-[11px] uppercase tracking-wider font-semibold text-[#354B35]/70">
              Combined Revenue
            </div>
            <div className="font-serif text-2xl font-bold text-[#1E2B1E] mt-1">
              {isSummaryLoading ? "..." : `₹${summary?.grossSales.toLocaleString("en-IN")}`}
            </div>
            <div className="text-[10px] text-emerald-700 mt-1 font-medium">
              Orders ₹{(summary?.orderRevenue ?? 0).toLocaleString("en-IN")} + Offline ₹
              {(summary?.manualRevenue ?? 0).toLocaleString("en-IN")}
            </div>
          </div>

          {/* Net Sales */}
          <div className="bg-white p-5 rounded-2xl border border-[#E5DFD3] shadow-xs">
            <div className="w-8 h-8 rounded-lg bg-emerald-50 flex items-center justify-center text-emerald-700 mb-3">
              <IndianRupee className="w-4 h-4" />
            </div>
            <div className="text-[11px] uppercase tracking-wider font-semibold text-[#354B35]/70">
              Net Sales
            </div>
            <div className="font-serif text-2xl font-bold text-emerald-800 mt-1">
              {isSummaryLoading ? "..." : `₹${summary?.netSales.toLocaleString("en-IN")}`}
            </div>
            <div className="text-[10px] text-[#354B35]/60 mt-1">
              Food cost & revenue
            </div>
          </div>

          {/* Taxes Collected */}
          <div className="bg-white p-5 rounded-2xl border border-[#E5DFD3] shadow-xs">
            <div className="w-8 h-8 rounded-lg bg-[#B99A60]/10 flex items-center justify-center text-[#B99A60] mb-3">
              <Receipt className="w-4 h-4" />
            </div>
            <div className="text-[11px] uppercase tracking-wider font-semibold text-[#354B35]/70">
              GST (5%)
            </div>
            <div className="font-serif text-2xl font-bold text-[#1E2B1E] mt-1">
              {isSummaryLoading ? "..." : `₹${summary?.taxCollected.toLocaleString("en-IN")}`}
            </div>
            <div className="text-[10px] text-[#354B35]/60 mt-1">
              Government tax liability
            </div>
          </div>

          {/* Delivery Charges */}
          <div className="bg-white p-5 rounded-2xl border border-[#E5DFD3] shadow-xs">
            <div className="w-8 h-8 rounded-lg bg-blue-50 flex items-center justify-center text-blue-700 mb-3">
              <Truck className="w-4 h-4" />
            </div>
            <div className="text-[11px] uppercase tracking-wider font-semibold text-[#354B35]/70">
              Delivery Fees
            </div>
            <div className="font-serif text-2xl font-bold text-[#1E2B1E] mt-1">
              {isSummaryLoading ? "..." : `₹${summary?.deliveryCharges.toLocaleString("en-IN")}`}
            </div>
            <div className="text-[10px] text-[#354B35]/60 mt-1">
              Logistics recovery
            </div>
          </div>

          {/* Discounts */}
          <div className="bg-white p-5 rounded-2xl border border-[#E5DFD3] shadow-xs">
            <div className="w-8 h-8 rounded-lg bg-amber-50 flex items-center justify-center text-amber-700 mb-3">
              <Percent className="w-4 h-4" />
            </div>
            <div className="text-[11px] uppercase tracking-wider font-semibold text-[#354B35]/70">
              Discounts Given
            </div>
            <div className="font-serif text-2xl font-bold text-amber-900 mt-1">
              {isSummaryLoading ? "..." : `₹${summary?.totalDiscounts.toLocaleString("en-IN")}`}
            </div>
            <div className="text-[10px] text-[#354B35]/60 mt-1">
              Promotional coupons
            </div>
          </div>

          {/* Average Order Value */}
          <div className="bg-white p-5 rounded-2xl border border-[#E5DFD3] shadow-xs">
            <div className="w-8 h-8 rounded-lg bg-purple-50 flex items-center justify-center text-purple-700 mb-3">
              <TrendingUp className="w-4 h-4" />
            </div>
            <div className="text-[11px] uppercase tracking-wider font-semibold text-[#354B35]/70">
              Avg Order Value
            </div>
            <div className="font-serif text-2xl font-bold text-[#1E2B1E] mt-1">
              {isSummaryLoading ? "..." : `₹${summary?.avgOrderValue.toLocaleString("en-IN")}`}
            </div>
            <div className="text-[10px] text-[#354B35]/60 mt-1">
              Per successful order
            </div>
          </div>
        </div>

        {/* Charts Row */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 bg-white p-6 rounded-2xl border border-[#E5DFD3] shadow-xs">
            <div className="flex items-center justify-between mb-6">
              <div>
                <h3 className="font-serif text-lg font-bold text-[#1E2B1E]">
                  Revenue Trajectory
                </h3>
                <p className="text-xs text-[#354B35]/70">Daily sales performance</p>
              </div>
              <div className="text-xs font-semibold text-[#354B35] bg-[#354B35]/10 px-3 py-1 rounded-full">
                Past 7 Days
              </div>
            </div>
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart
                  data={analytics?.dailyRevenue || []}
                  margin={{ top: 10, right: 10, left: -20, bottom: 0 }}
                >
                  <defs>
                    <linearGradient id="revenueFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#354B35" stopOpacity={0.25} />
                      <stop offset="95%" stopColor="#354B35" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#F0EBE0" vertical={false} />
                  <XAxis dataKey="date" stroke="#8A9A86" fontSize={11} tickLine={false} />
                  <YAxis
                    stroke="#8A9A86"
                    fontSize={11}
                    tickLine={false}
                    tickFormatter={(v) => `₹${v}`}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "#1E2B1E",
                      color: "#fff",
                      borderRadius: "12px",
                      border: "none",
                      fontSize: "12px",
                    }}
                    formatter={(value: unknown) => [`₹${Number(value || 0).toLocaleString("en-IN")}`, "Revenue"]}
                  />
                  <Area
                    type="monotone"
                    dataKey="revenue"
                    stroke="#354B35"
                    strokeWidth={2.5}
                    fillOpacity={1}
                    fill="url(#revenueFill)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="bg-white p-6 rounded-2xl border border-[#E5DFD3] shadow-xs">
            <div className="mb-6">
              <h3 className="font-serif text-lg font-bold text-[#1E2B1E]">
                Category Contribution
              </h3>
              <p className="text-xs text-[#354B35]/70">Sales by healthy segment</p>
            </div>
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={analytics?.categoryRevenue || []}
                  layout="vertical"
                  margin={{ top: 0, right: 10, left: 20, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#F0EBE0" horizontal={false} />
                  <XAxis
                    type="number"
                    stroke="#8A9A86"
                    fontSize={11}
                    tickLine={false}
                    tickFormatter={(v) => `₹${v}`}
                  />
                  <YAxis
                    dataKey="category"
                    type="category"
                    stroke="#354B35"
                    fontSize={11}
                    tickLine={false}
                    width={90}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "#1E2B1E",
                      color: "#fff",
                      borderRadius: "12px",
                      border: "none",
                      fontSize: "12px",
                    }}
                    formatter={(val: unknown) => [`₹${Number(val || 0).toLocaleString("en-IN")}`, "Revenue"]}
                  />
                  <Bar dataKey="revenue" fill="#B99A60" radius={[0, 6, 6, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>

        {/* Payment Reconciliation Statuses */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-emerald-50 border border-emerald-200/70 p-4 rounded-xl flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-emerald-600 text-white flex items-center justify-center">
              <CheckCircle2 className="w-5 h-5" />
            </div>
            <div>
              <div className="text-xs text-emerald-800 font-medium">Settled / Paid</div>
              <div className="text-xl font-bold text-emerald-950 font-serif">
                {summary?.successfulCount || 0} Orders
              </div>
            </div>
          </div>

          <div className="bg-amber-50 border border-amber-200/70 p-4 rounded-xl flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-amber-500 text-white flex items-center justify-center">
              <Clock className="w-5 h-5" />
            </div>
            <div>
              <div className="text-xs text-amber-800 font-medium">Pending Settlements</div>
              <div className="text-xl font-bold text-amber-950 font-serif">
                {summary?.pendingCount || 0} Orders
              </div>
            </div>
          </div>

          <div className="bg-rose-50 border border-rose-200/70 p-4 rounded-xl flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-rose-600 text-white flex items-center justify-center">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <div className="text-xs text-rose-800 font-medium">Failed Transactions</div>
              <div className="text-xl font-bold text-rose-950 font-serif">
                {summary?.failedCount || 0} Orders
              </div>
            </div>
          </div>

          <div className="bg-indigo-50 border border-indigo-200/70 p-4 rounded-xl flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-indigo-600 text-white flex items-center justify-center">
              <RotateCcw className="w-5 h-5" />
            </div>
            <div>
              <div className="text-xs text-indigo-800 font-medium">Processed Refunds</div>
              <div className="text-xl font-bold text-indigo-950 font-serif">
                {summary?.refundedCount || 0} Orders
              </div>
            </div>
          </div>
        </div>

        {/* Offline Manual Revenue History */}
        <div className="bg-white rounded-2xl border border-[#E5DFD3] shadow-xs overflow-hidden">
          <div className="p-6 border-b border-[#E5DFD3] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div>
              <h2 className="font-serif text-lg font-bold text-[#1E2B1E] flex items-center gap-2">
                <Banknote className="w-5 h-5 text-[#B99A60]" />
                <span>Offline Revenue History</span>
              </h2>
              <p className="text-xs text-[#354B35]/70 mt-0.5">
                Manually recorded offline sales (Cash, UPI, Bank Transfer, Card) — kept separate from website orders.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold">
                Active Period Total: ₹{(manualData?.totals.activeTotalAmount ?? 0).toLocaleString("en-IN")} (
                {manualData?.totals.activeCount ?? 0} entries)
              </span>
              <input
                type="date"
                value={manualStartDate}
                onChange={(e) => {
                  setManualStartDate(e.target.value);
                  setManualPage(1);
                }}
                aria-label="Filter offline revenue start date"
                className="px-2.5 py-1.5 rounded-xl border border-[#E5DFD3] bg-[#F7F3EA]/50 text-[#1E2B1E]"
              />
              <input
                type="date"
                value={manualEndDate}
                onChange={(e) => {
                  setManualEndDate(e.target.value);
                  setManualPage(1);
                }}
                aria-label="Filter offline revenue end date"
                className="px-2.5 py-1.5 rounded-xl border border-[#E5DFD3] bg-[#F7F3EA]/50 text-[#1E2B1E]"
              />
              <select
                value={manualMethodFilter}
                onChange={(e) => {
                  setManualMethodFilter(e.target.value as ManualRevenuePaymentMethod | "ALL");
                  setManualPage(1);
                }}
                aria-label="Filter offline revenue payment method"
                className="px-2.5 py-1.5 rounded-xl border border-[#E5DFD3] bg-[#F7F3EA]/50 text-[#1E2B1E]"
              >
                <option value="ALL">All Methods</option>
                <option value="CASH">Cash</option>
                <option value="UPI">UPI</option>
                <option value="BANK_TRANSFER">Bank Transfer</option>
                <option value="CARD">Card</option>
                <option value="OTHER">Other</option>
              </select>
              <select
                value={manualStatusFilter}
                onChange={(e) => {
                  setManualStatusFilter(e.target.value as ManualRevenueStatus | "ALL");
                  setManualPage(1);
                }}
                aria-label="Filter offline revenue status"
                className="px-2.5 py-1.5 rounded-xl border border-[#E5DFD3] bg-[#F7F3EA]/50 text-[#1E2B1E]"
              >
                <option value="ALL">All Statuses</option>
                <option value="ACTIVE">Active</option>
                <option value="VOIDED">Voided</option>
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F7F3EA] text-[#354B35] uppercase tracking-wider text-[10px] font-semibold">
                <tr>
                  <th className="py-3 px-4">Sale Date</th>
                  <th className="py-3 px-4">Description</th>
                  <th className="py-3 px-4">Method</th>
                  <th className="py-3 px-4">Reference / Customer</th>
                  <th className="py-3 px-4">Recorded By</th>
                  <th className="py-3 px-4 text-right">Amount</th>
                  <th className="py-3 px-4 text-center">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5DFD3]">
                {isManualLoading ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-[#354B35]/70">
                      Loading offline revenue entries...
                    </td>
                  </tr>
                ) : !manualData?.entries.length ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-[#354B35]/70">
                      No offline revenue entries found for the selected filters.
                    </td>
                  </tr>
                ) : (
                  manualData.entries.map((entry) => {
                    const creatorName =
                      typeof entry.createdBy === "object" && entry.createdBy
                        ? entry.createdBy.name || entry.createdBy.email || "Admin"
                        : "Admin";
                    const isVoided = entry.status === "VOIDED";
                    return (
                      <tr
                        key={entry.id}
                        className={`transition-colors ${
                          isVoided ? "bg-gray-50/70 opacity-70" : "hover:bg-[#F9F7F1]/60"
                        }`}
                      >
                        <td className="py-3.5 px-4 text-[#354B35]/80 whitespace-nowrap">
                          {new Date(entry.saleDate).toLocaleDateString("en-IN", {
                            day: "numeric",
                            month: "short",
                            year: "numeric",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </td>
                        <td className="py-3.5 px-4 max-w-xs">
                          <div className="font-medium text-[#1E2B1E]">{entry.description}</div>
                          {entry.notes && (
                            <div className="text-[11px] text-[#354B35]/60 truncate">{entry.notes}</div>
                          )}
                          {isVoided && entry.voidReason && (
                            <div className="text-[11px] text-rose-700 mt-0.5">
                              Void reason: {entry.voidReason}
                            </div>
                          )}
                        </td>
                        <td className="py-3.5 px-4 font-semibold text-[#354B35]">
                          {entry.paymentMethod.replace("_", " ")}
                        </td>
                        <td className="py-3.5 px-4 text-[#354B35]/80">
                          {entry.referenceNumber && (
                            <div className="font-mono text-[11px]">Ref: {entry.referenceNumber}</div>
                          )}
                          {(entry.customerName || entry.customerPhone) && (
                            <div className="text-[11px]">
                              {entry.customerName} {entry.customerPhone ? `(${entry.customerPhone})` : ""}
                            </div>
                          )}
                          {!entry.referenceNumber && !entry.customerName && !entry.customerPhone && "—"}
                        </td>
                        <td className="py-3.5 px-4 text-[#354B35]/80">{creatorName}</td>
                        <td
                          className={`py-3.5 px-4 text-right font-bold ${
                            isVoided ? "line-through text-gray-500" : "text-[#1E2B1E]"
                          }`}
                        >
                          ₹{entry.amount.toLocaleString("en-IN")}
                        </td>
                        <td className="py-3.5 px-4 text-center">
                          <span
                            className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wider ${
                              isVoided
                                ? "bg-rose-50 text-rose-700 border border-rose-200"
                                : "bg-emerald-50 text-emerald-800 border border-emerald-200"
                            }`}
                          >
                            {entry.status}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          {!isVoided ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => openEditManualModal(entry)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#E5DFD3] bg-[#F7F3EA] hover:bg-[#EDE8DE] text-[#354B35] text-[11px] font-semibold cursor-pointer"
                              >
                                <Edit2 className="w-3 h-3" />
                                Correct
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setVoidTarget(entry);
                                  setVoidReason("");
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-[11px] font-semibold cursor-pointer"
                              >
                                <Ban className="w-3 h-3" />
                                Void
                              </button>
                            </div>
                          ) : (
                            <span className="text-[11px] text-gray-400">Locked</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {manualData && manualData.pagination.totalPages > 1 && (
            <div className="p-4 border-t border-[#E5DFD3] flex items-center justify-between text-xs text-[#354B35]/80">
              <span>
                Page {manualData.pagination.page} of {manualData.pagination.totalPages} (
                {manualData.pagination.total} total)
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={manualPage <= 1}
                  onClick={() => setManualPage((p) => Math.max(1, p - 1))}
                  className="px-3 py-1 rounded-lg border border-[#E5DFD3] disabled:opacity-40 hover:bg-[#F7F3EA] cursor-pointer"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={manualPage >= manualData.pagination.totalPages}
                  onClick={() => setManualPage((p) => p + 1)}
                  className="px-3 py-1 rounded-lg border border-[#E5DFD3] disabled:opacity-40 hover:bg-[#F7F3EA] cursor-pointer"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Detailed Financial Ledger */}
        <div className="bg-white rounded-2xl border border-[#E5DFD3] shadow-xs overflow-hidden">
          <div className="p-6 border-b border-[#E5DFD3] flex items-center justify-between">
            <div>
              <h2 className="font-serif text-lg font-bold text-[#1E2B1E]">
                Financial Order Breakdown
              </h2>
              <p className="text-xs text-[#354B35]/70">
                Itemized breakdown showing taxes, discounts, delivery fees, and net values
              </p>
            </div>
            <span className="text-xs text-[#354B35]/70 font-medium">
              Showing {orders.length} transaction records
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F7F3EA] text-[#354B35] uppercase tracking-wider text-[10px] font-semibold">
                <tr>
                  <th className="py-3 px-4">Order ID</th>
                  <th className="py-3 px-4">Customer</th>
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4 text-right">Subtotal</th>
                  <th className="py-3 px-4 text-right">Discount</th>
                  <th className="py-3 px-4 text-right">Delivery</th>
                  <th className="py-3 px-4 text-right">GST (5%)</th>
                  <th className="py-3 px-4 text-right">Total</th>
                  <th className="py-3 px-4 text-center">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5DFD3]">
                {orders.map((o) => (
                  <tr key={o.id} className="hover:bg-[#F9F7F1]/60 transition-colors">
                    <td className="py-3.5 px-4 font-mono font-bold text-[#1E2B1E]">
                      {o.id}
                    </td>
                    <td className="py-3.5 px-4 font-medium text-[#1E2B1E]">
                      {o.customerName}
                    </td>
                    <td className="py-3.5 px-4 text-[#354B35]/70">
                      {new Date(o.createdAt).toLocaleDateString("en-IN", {
                        day: "numeric",
                        month: "short",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </td>
                    <td className="py-3.5 px-4 text-right text-[#354B35]/80">
                      ₹{o.subtotal.toLocaleString("en-IN")}
                    </td>
                    <td className="py-3.5 px-4 text-right text-amber-700">
                      {o.discount > 0 ? `-₹${o.discount.toLocaleString("en-IN")}` : "₹0"}
                    </td>
                    <td className="py-3.5 px-4 text-right text-[#354B35]/80">
                      ₹{o.deliveryFee.toLocaleString("en-IN")}
                    </td>
                    <td className="py-3.5 px-4 text-right text-[#354B35]/80">
                      ₹{o.tax.toLocaleString("en-IN")}
                    </td>
                    <td className="py-3.5 px-4 text-right font-bold text-[#1E2B1E]">
                      ₹{o.total.toLocaleString("en-IN")}
                    </td>
                    <td className="py-3.5 px-4 text-center">
                      <span
                        className={`inline-block px-2.5 py-1 rounded-full text-[10px] font-semibold uppercase tracking-wider ${
                          o.paymentStatus === "paid"
                            ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                            : o.paymentStatus === "refunded"
                            ? "bg-indigo-50 text-indigo-800 border border-indigo-200"
                            : o.paymentStatus === "failed"
                            ? "bg-rose-50 text-rose-800 border border-rose-200"
                            : "bg-amber-50 text-amber-800 border border-amber-200"
                        }`}
                      >
                        {o.paymentStatus}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Record / Correct Offline Sale Modal */}
      {manualModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-lg bg-white rounded-3xl border border-[#E5DFD3] shadow-2xl overflow-hidden">
            <div className="px-6 py-4 bg-[#F7F3EA] border-b border-[#E5DFD3] flex items-center justify-between">
              <h3 className="font-serif text-lg font-bold text-[#1E2B1E]">
                {editingEntry ? "Correct Offline Revenue Entry" : "Record Offline Sale"}
              </h3>
              <button
                type="button"
                onClick={() => setManualModalOpen(false)}
                className="p-1.5 rounded-lg text-[#354B35]/70 hover:text-[#1E2B1E] hover:bg-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleManualSubmit} className="p-6 space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-[#354B35] mb-1">
                    Amount (INR) *
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={formAmount}
                    onChange={(e) => setFormAmount(e.target.value)}
                    placeholder="e.g. 450"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#E5DFD3] bg-[#F7F3EA]/40 text-[#1E2B1E]"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#354B35] mb-1">
                    Payment Method *
                  </label>
                  <select
                    value={formMethod}
                    onChange={(e) => setFormMethod(e.target.value as ManualRevenuePaymentMethod)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#E5DFD3] bg-[#F7F3EA]/40 text-[#1E2B1E]"
                  >
                    <option value="CASH">Cash</option>
                    <option value="UPI">UPI</option>
                    <option value="BANK_TRANSFER">Bank Transfer</option>
                    <option value="CARD">Card</option>
                    <option value="OTHER">Other</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-[#354B35] mb-1">
                    Sale Date &amp; Time *
                  </label>
                  <input
                    type="datetime-local"
                    required
                    value={formSaleDate}
                    onChange={(e) => setFormSaleDate(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#E5DFD3] bg-[#F7F3EA]/40 text-[#1E2B1E]"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#354B35] mb-1">
                    Reference / UTR (Optional)
                  </label>
                  <input
                    type="text"
                    maxLength={100}
                    value={formReference}
                    onChange={(e) => setFormReference(e.target.value)}
                    placeholder="UPI ref or receipt #"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#E5DFD3] bg-[#F7F3EA]/40 text-[#1E2B1E]"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-[#354B35] mb-1">
                  Description *
                </label>
                <input
                  type="text"
                  required
                  maxLength={250}
                  value={formDescription}
                  onChange={(e) => setFormDescription(e.target.value)}
                  placeholder="e.g. Walk-in lunch bento x2"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#E5DFD3] bg-[#F7F3EA]/40 text-[#1E2B1E]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-[#354B35] mb-1">
                    Customer Name (Optional)
                  </label>
                  <input
                    type="text"
                    maxLength={100}
                    value={formCustomerName}
                    onChange={(e) => setFormCustomerName(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#E5DFD3] bg-[#F7F3EA]/40 text-[#1E2B1E]"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#354B35] mb-1">
                    Customer Phone (Optional)
                  </label>
                  <input
                    type="text"
                    maxLength={20}
                    value={formCustomerPhone}
                    onChange={(e) => setFormCustomerPhone(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#E5DFD3] bg-[#F7F3EA]/40 text-[#1E2B1E]"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-[#354B35] mb-1">
                  Notes (Optional)
                </label>
                <textarea
                  rows={2}
                  maxLength={500}
                  value={formNotes}
                  onChange={(e) => setFormNotes(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl border border-[#E5DFD3] bg-[#F7F3EA]/40 text-[#1E2B1E]"
                />
              </div>

              {editingEntry && (
                <div>
                  <label className="block font-semibold text-rose-700 mb-1">
                    Correction Reason *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={300}
                    value={formReason}
                    onChange={(e) => setFormReason(e.target.value)}
                    placeholder="Explain why this entry is being corrected"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-rose-200 bg-rose-50/40 text-[#1E2B1E]"
                  />
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setManualModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-[#E5DFD3] text-[#354B35] font-semibold hover:bg-[#F7F3EA] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={createManualMutation.isPending || correctManualMutation.isPending}
                  className="px-5 py-2 rounded-xl bg-[#354B35] text-white font-semibold hover:bg-[#2A3C2A] disabled:opacity-50 cursor-pointer"
                >
                  {createManualMutation.isPending || correctManualMutation.isPending
                    ? "Saving..."
                    : editingEntry
                    ? "Save Correction"
                    : "Record Sale"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Void Confirmation Modal */}
      {voidTarget && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-3xl border border-[#E5DFD3] shadow-2xl overflow-hidden">
            <div className="px-6 py-4 bg-rose-50 border-b border-rose-200 flex items-center justify-between">
              <h3 className="font-serif text-lg font-bold text-rose-900">
                Void Offline Revenue Entry
              </h3>
              <button
                type="button"
                onClick={() => setVoidTarget(null)}
                className="p-1.5 rounded-lg text-rose-700 hover:bg-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmVoid} className="p-6 space-y-4 text-xs">
              <p className="text-[#354B35]">
                Voiding <strong>₹{voidTarget.amount.toLocaleString("en-IN")}</strong> (
                {voidTarget.description}) will exclude it from revenue totals while preserving the full audit history.
              </p>
              <div>
                <label className="block font-semibold text-rose-700 mb-1">
                  Void Reason *
                </label>
                <input
                  type="text"
                  required
                  maxLength={300}
                  value={voidReason}
                  onChange={(e) => setVoidReason(e.target.value)}
                  placeholder="e.g. Duplicate entry or cancelled offline order"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-rose-200 bg-rose-50/40 text-[#1E2B1E]"
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setVoidTarget(null)}
                  className="px-4 py-2 rounded-xl border border-[#E5DFD3] text-[#354B35] font-semibold hover:bg-[#F7F3EA] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={voidManualMutation.isPending}
                  className="px-5 py-2 rounded-xl bg-rose-600 text-white font-semibold hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
                >
                  {voidManualMutation.isPending ? "Voiding..." : "Confirm Void"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </AdminShell>
  );
}
