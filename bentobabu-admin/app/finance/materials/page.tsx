"use client";

import React, { useState } from "react";
import { AdminShell } from "@/components/layout/AdminShell";
import {
  PackageOpen,
  Plus,
  Search,
  AlertTriangle,
  IndianRupee,
  History,
  MinusCircle,
  Trash2,
  SlidersHorizontal,
  Edit2,
  Power,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  useMaterials,
  useMaterialMovements,
  useCreateMaterial,
  useUpdateMaterial,
  useToggleMaterialStatus,
  useRecordMaterialMovement,
} from "@/hooks/useFinanceQueries";
import { MaterialCategory, MaterialItem, MaterialUnit } from "@/types";

const CATEGORIES: MaterialCategory[] = [
  "INGREDIENT",
  "PACKAGING",
  "CLEANING",
  "KITCHEN_SUPPLY",
  "OTHER",
];
const UNITS: MaterialUnit[] = ["kg", "g", "L", "ml", "pcs", "pack", "box"];

function genIdempotencyKey(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export default function MaterialsPage() {
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<MaterialCategory | "ALL">("ALL");
  const [activeFilter, setActiveFilter] = useState<"all" | "true" | "false">("true");
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [page, setPage] = useState(1);

  const { data, isLoading, isError } = useMaterials({
    search: search.trim() || undefined,
    category: categoryFilter,
    isActive: activeFilter,
    lowStock: lowStockOnly ? "true" : undefined,
    page,
    limit: 100,
  });

  const createMutation = useCreateMaterial();
  const updateMutation = useUpdateMaterial();
  const toggleStatusMutation = useToggleMaterialStatus();
  const movementMutation = useRecordMaterialMovement();

  // Add / Edit modal
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<MaterialItem | null>(null);
  const [formName, setFormName] = useState("");
  const [formCategory, setFormCategory] = useState<MaterialCategory>("INGREDIENT");
  const [formUnit, setFormUnit] = useState<MaterialUnit>("kg");
  const [formThreshold, setFormThreshold] = useState("5");
  const [formInitialStock, setFormInitialStock] = useState("0");

  // Stock Movement modal
  const [moveTarget, setMoveTarget] = useState<MaterialItem | null>(null);
  const [moveMode, setMoveMode] = useState<"CONSUMPTION" | "WASTAGE" | "ADJUSTMENT">("CONSUMPTION");
  const [adjustType, setAdjustType] = useState<"ADD" | "REMOVE" | "SET">("ADD");
  const [moveQty, setMoveQty] = useState("");
  const [moveReason, setMoveReason] = useState("");
  const [moveKey, setMoveKey] = useState("");

  // History modal
  const [historyTarget, setHistoryTarget] = useState<MaterialItem | null>(null);
  const { data: historyData, isLoading: isHistoryLoading } = useMaterialMovements(
    historyTarget?.id || ""
  );

  const openCreate = () => {
    setEditing(null);
    setFormName("");
    setFormCategory("INGREDIENT");
    setFormUnit("kg");
    setFormThreshold("5");
    setFormInitialStock("0");
    setFormOpen(true);
  };

  const openEdit = (m: MaterialItem) => {
    setEditing(m);
    setFormName(m.name);
    setFormCategory(m.category);
    setFormUnit(m.unit);
    setFormThreshold(String(m.minStockThreshold));
    setFormInitialStock("0");
    setFormOpen(true);
  };

  const openMovement = (m: MaterialItem, mode: "CONSUMPTION" | "WASTAGE" | "ADJUSTMENT") => {
    setMoveTarget(m);
    setMoveMode(mode);
    setAdjustType("ADD");
    setMoveQty("");
    setMoveReason("");
    setMoveKey(genIdempotencyKey(`mat-${mode.toLowerCase()}`));
  };

  const handleSaveMaterial = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formName.trim()) {
      toast.error("Material name is required.");
      return;
    }
    try {
      if (editing) {
        await updateMutation.mutateAsync({
          id: editing.id,
          payload: {
            name: formName.trim(),
            category: formCategory,
            unit: formUnit,
            minStockThreshold: Number(formThreshold) || 0,
          },
        });
        toast.success("Material updated.");
      } else {
        await createMutation.mutateAsync({
          name: formName.trim(),
          category: formCategory,
          unit: formUnit,
          minStockThreshold: Number(formThreshold) || 0,
          initialStock: Number(formInitialStock) || 0,
        });
        toast.success("Material created.");
      }
      setFormOpen(false);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || err?.message || "Failed to save material.");
    }
  };

  const handleSubmitMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!moveTarget) return;
    const qty = Number(moveQty);
    const allowZero = moveMode === "ADJUSTMENT" && adjustType === "SET";
    if (!Number.isFinite(qty) || (allowZero ? qty < 0 : qty <= 0)) {
      toast.error(allowZero ? "Enter a valid non-negative quantity." : "Enter a quantity greater than 0.");
      return;
    }
    if (!moveReason.trim()) {
      toast.error("Please enter a reason.");
      return;
    }
    try {
      await movementMutation.mutateAsync({
        id: moveTarget.id,
        mode: moveMode,
        payload: {
          quantity: qty,
          reason: moveReason.trim(),
          ...(moveMode === "ADJUSTMENT" ? { adjustmentType: adjustType } : {}),
          idempotencyKey: moveKey || genIdempotencyKey("mat-move"),
        },
      });
      toast.success("Stock movement recorded.");
      setMoveTarget(null);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || err?.message || "Failed to record movement.");
    }
  };

  const handleToggleActive = async (m: MaterialItem) => {
    try {
      await toggleStatusMutation.mutateAsync({ id: m.id, isActive: !m.isActive });
      toast.success(m.isActive ? `${m.name} deactivated.` : `${m.name} reactivated.`);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || "Failed to update status.");
    }
  };

  const materials = data?.materials || [];
  const summary = data?.summary;
  const pagination = data?.pagination;

  return (
    <AdminShell
      title="Materials & Packaging Inventory"
      subtitle="Track raw ingredients, packaging, cleaning supplies, consumption, wastage, and stock movements."
    >
      <div className="space-y-6">
        {/* Header Action */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="text-xs text-[#354B35]/80">
            Raw material stock is isolated from finished-dish menu capacity.
          </div>
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#354B35] text-white text-xs font-semibold hover:bg-[#253525] transition-colors shadow-xs cursor-pointer w-fit"
          >
            <Plus className="w-4 h-4 text-[#DFC89B]" />
            <span>Add Material</span>
          </button>
        </div>

        {/* Summary KPIs */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="bg-white p-5 rounded-2xl border border-[#E5DFD3] shadow-xs flex items-center justify-between">
            <div>
              <div className="text-[11px] uppercase tracking-wider font-semibold text-[#354B35]/70">
                Total Active Materials
              </div>
              <div className="font-serif text-2xl font-bold text-[#1E2B1E] mt-1 tabular-nums">
                {(summary?.totalActiveMaterials ?? 0).toLocaleString("en-IN")}
              </div>
            </div>
            <div className="w-10 h-10 rounded-xl bg-[#354B35]/10 text-[#354B35] flex items-center justify-center">
              <PackageOpen className="w-5 h-5" />
            </div>
          </div>

          <div className="bg-white p-5 rounded-2xl border border-[#E5DFD3] shadow-xs flex items-center justify-between">
            <div>
              <div className="text-[11px] uppercase tracking-wider font-semibold text-[#354B35]/70">
                Low-Stock Materials
              </div>
              <div className="font-serif text-2xl font-bold text-amber-800 mt-1 tabular-nums">
                {(summary?.lowStockCount ?? 0).toLocaleString("en-IN")}
              </div>
            </div>
            <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center">
              <AlertTriangle className="w-5 h-5" />
            </div>
          </div>

          <div className="bg-[#243324] text-white p-5 rounded-2xl border border-[#354B35] shadow-xs flex items-center justify-between">
            <div>
              <div className="text-[11px] uppercase tracking-wider font-bold text-[#DFC89B]">
                Total Stock Valuation
              </div>
              <div className="font-serif text-2xl font-bold text-white mt-1 tabular-nums">
                ₹{(summary?.totalStockValuation ?? 0).toLocaleString("en-IN")}
              </div>
            </div>
            <div className="w-10 h-10 rounded-xl bg-[#354B35] text-[#DFC89B] flex items-center justify-center">
              <IndianRupee className="w-5 h-5" />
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
              placeholder="Search materials..."
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-[#E5DFD3] bg-[#F7F3EA]/40 text-xs text-[#1E2B1E]"
            />
          </div>
          <select
            value={categoryFilter}
            onChange={(e) => {
              setCategoryFilter(e.target.value as MaterialCategory | "ALL");
              setPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-[#E5DFD3] bg-[#F7F3EA]/40 text-xs text-[#1E2B1E]"
          >
            <option value="ALL">All Categories</option>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c.replace("_", " ")}
              </option>
            ))}
          </select>
          <select
            value={activeFilter}
            onChange={(e) => {
              setActiveFilter(e.target.value as "all" | "true" | "false");
              setPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-[#E5DFD3] bg-[#F7F3EA]/40 text-xs text-[#1E2B1E]"
          >
            <option value="true">Active Only</option>
            <option value="false">Inactive Only</option>
            <option value="all">All Statuses</option>
          </select>
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#354B35] cursor-pointer px-2">
            <input
              type="checkbox"
              checked={lowStockOnly}
              onChange={(e) => {
                setLowStockOnly(e.target.checked);
                setPage(1);
              }}
              className="rounded border-[#E5DFD3]"
            />
            <span>Low Stock Only</span>
          </label>
        </div>

        {/* Table */}
        <div className="bg-white rounded-2xl border border-[#E5DFD3] shadow-xs overflow-hidden">
          {isError ? (
            <div className="p-8 text-center text-xs text-rose-700">
              Unable to load materials inventory. Please refresh or try again.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px] text-left text-xs">
                <thead className="bg-[#F7F3EA] text-[#354B35] uppercase tracking-wider text-[10px] font-semibold">
                  <tr>
                    <th className="py-3 px-4">Material</th>
                    <th className="py-3 px-4">Category</th>
                    <th className="py-3 px-4 text-right">Current Stock</th>
                    <th className="py-3 px-4 text-right">Avg Unit Cost</th>
                    <th className="py-3 px-4 text-right">Stock Valuation</th>
                    <th className="py-3 px-4 text-center">Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5DFD3]/70">
                  {isLoading ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-[#354B35]/60">
                        Loading materials...
                      </td>
                    </tr>
                  ) : materials.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-[#354B35]/60">
                        No materials found. Click &ldquo;Add Material&rdquo; to create your first item.
                      </td>
                    </tr>
                  ) : (
                    materials.map((m) => (
                      <tr key={m.id} className="hover:bg-[#F7F3EA]/40">
                        <td className="py-3.5 px-4">
                          <div className="font-semibold text-[#1E2B1E]">{m.name}</div>
                          <div className="text-[11px] text-[#354B35]/65">
                            Consumed: {m.totalConsumedQty} {m.unit} · Wastage: {m.totalWastageQty} {m.unit}
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-[#354B35]/80">
                          {m.category.replace("_", " ")}
                        </td>
                        <td className="py-3.5 px-4 text-right font-bold text-[#1E2B1E] tabular-nums">
                          {m.currentStock} {m.unit}
                          <div className="text-[10px] font-normal text-[#354B35]/60">
                            Min: {m.minStockThreshold} {m.unit}
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-right tabular-nums">
                          ₹{m.avgUnitCost.toLocaleString("en-IN")} / {m.unit}
                        </td>
                        <td className="py-3.5 px-4 text-right font-semibold text-emerald-800 tabular-nums">
                          ₹{m.stockValuation.toLocaleString("en-IN")}
                        </td>
                        <td className="py-3.5 px-4 text-center">
                          {!m.isActive ? (
                            <span className="inline-block px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-gray-100 text-gray-600">
                              Inactive
                            </span>
                          ) : m.isLowStock ? (
                            <span className="inline-block px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                              Low Stock
                            </span>
                          ) : (
                            <span className="inline-block px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200">
                              In Stock
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            {m.isActive && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openMovement(m, "CONSUMPTION")}
                                  title="Record Consumption"
                                  className="px-2 py-1 rounded-lg bg-[#F7F3EA] hover:bg-[#EDE8DE] text-[#354B35] text-[11px] font-semibold cursor-pointer inline-flex items-center gap-1"
                                >
                                  <MinusCircle className="w-3 h-3" />
                                  Consume
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openMovement(m, "WASTAGE")}
                                  title="Record Wastage"
                                  className="px-2 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 text-[11px] font-semibold cursor-pointer inline-flex items-center gap-1"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  Wastage
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openMovement(m, "ADJUSTMENT")}
                                  title="Adjust Stock"
                                  className="px-2 py-1 rounded-lg bg-white border border-[#E5DFD3] hover:bg-[#F7F3EA] text-[#1E2B1E] text-[11px] font-semibold cursor-pointer inline-flex items-center gap-1"
                                >
                                  <SlidersHorizontal className="w-3 h-3" />
                                  Adjust
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              onClick={() => setHistoryTarget(m)}
                              title="Movement History"
                              className="p-1.5 rounded-lg hover:bg-[#F7F3EA] text-[#354B35] cursor-pointer"
                            >
                              <History className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openEdit(m)}
                              title="Edit Material"
                              className="p-1.5 rounded-lg hover:bg-[#F7F3EA] text-[#354B35] cursor-pointer"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggleActive(m)}
                              title={m.isActive ? "Deactivate" : "Reactivate"}
                              className="p-1.5 rounded-lg hover:bg-[#F7F3EA] text-[#354B35] cursor-pointer"
                            >
                              <Power className="w-3.5 h-3.5" />
                            </button>
                          </div>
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

      {/* Add / Edit Material Modal */}
      {formOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-3xl border border-[#E5DFD3] shadow-xl overflow-hidden">
            <div className="px-6 py-4 bg-[#F7F3EA] border-b border-[#E5DFD3] flex items-center justify-between">
              <h3 className="font-serif text-lg font-bold text-[#1E2B1E]">
                {editing ? "Edit Material" : "Add Material"}
              </h3>
              <button type="button" onClick={() => setFormOpen(false)} className="p-1 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveMaterial} className="p-6 space-y-4 text-xs">
              <div>
                <label className="block font-semibold text-[#354B35] mb-1">Material Name *</label>
                <input
                  type="text"
                  required
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  placeholder="e.g. Food Container 500ml"
                  className="w-full px-3 py-2 rounded-xl border border-[#E5DFD3] bg-[#F7F3EA]/40"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-[#354B35] mb-1">Category *</label>
                  <select
                    value={formCategory}
                    onChange={(e) => setFormCategory(e.target.value as MaterialCategory)}
                    className="w-full px-3 py-2 rounded-xl border border-[#E5DFD3] bg-[#F7F3EA]/40"
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c.replace("_", " ")}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-[#354B35] mb-1">Unit *</label>
                  <select
                    value={formUnit}
                    onChange={(e) => setFormUnit(e.target.value as MaterialUnit)}
                    className="w-full px-3 py-2 rounded-xl border border-[#E5DFD3] bg-[#F7F3EA]/40"
                  >
                    {UNITS.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-[#354B35] mb-1">Min Stock Threshold</label>
                  <input
                    type="number"
                    min="0"
                    step="0.001"
                    value={formThreshold}
                    onChange={(e) => setFormThreshold(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#E5DFD3] bg-[#F7F3EA]/40"
                  />
                </div>
                {!editing && (
                  <div>
                    <label className="block font-semibold text-[#354B35] mb-1">Opening Stock</label>
                    <input
                      type="number"
                      min="0"
                      step="0.001"
                      value={formInitialStock}
                      onChange={(e) => setFormInitialStock(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-[#E5DFD3] bg-[#F7F3EA]/40"
                    />
                  </div>
                )}
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setFormOpen(false)}
                  className="px-4 py-2 rounded-xl border border-[#E5DFD3] font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={createMutation.isPending || updateMutation.isPending}
                  className="px-4 py-2 rounded-xl bg-[#354B35] text-white font-semibold cursor-pointer disabled:opacity-50"
                >
                  {editing ? "Save Changes" : "Create Material"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Stock Movement Modal */}
      {moveTarget && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-3xl border border-[#E5DFD3] shadow-xl overflow-hidden">
            <div className="px-6 py-4 bg-[#F7F3EA] border-b border-[#E5DFD3] flex items-center justify-between">
              <h3 className="font-serif text-lg font-bold text-[#1E2B1E]">
                {moveMode === "CONSUMPTION"
                  ? "Record Consumption"
                  : moveMode === "WASTAGE"
                  ? "Record Wastage"
                  : "Adjust Stock"}
              </h3>
              <button type="button" onClick={() => setMoveTarget(null)} className="p-1 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSubmitMovement} className="p-6 space-y-4 text-xs">
              <div className="p-3 rounded-xl bg-[#F7F3EA] border border-[#E5DFD3]">
                <div className="font-bold text-[#1E2B1E]">{moveTarget.name}</div>
                <div className="text-[#354B35]/80">
                  Available: {moveTarget.currentStock} {moveTarget.unit}
                </div>
              </div>

              {moveMode === "ADJUSTMENT" && (
                <div>
                  <label className="block font-semibold text-[#354B35] mb-1">Adjustment Type</label>
                  <select
                    value={adjustType}
                    onChange={(e) => setAdjustType(e.target.value as "ADD" | "REMOVE" | "SET")}
                    className="w-full px-3 py-2 rounded-xl border border-[#E5DFD3] bg-[#F7F3EA]/40"
                  >
                    <option value="ADD">ADD (Increase Stock)</option>
                    <option value="REMOVE">REMOVE (Decrease Stock)</option>
                    <option value="SET">SET (Exact Quantity)</option>
                  </select>
                </div>
              )}

              <div>
                <label className="block font-semibold text-[#354B35] mb-1">
                  Quantity ({moveTarget.unit}) *
                </label>
                <input
                  type="number"
                  step="0.001"
                  min={moveMode === "ADJUSTMENT" && adjustType === "SET" ? "0" : "0.001"}
                  required
                  value={moveQty}
                  onChange={(e) => setMoveQty(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#E5DFD3] bg-[#F7F3EA]/40"
                />
              </div>

              <div>
                <label className="block font-semibold text-[#354B35] mb-1">Reason *</label>
                <textarea
                  rows={2}
                  required
                  maxLength={300}
                  value={moveReason}
                  onChange={(e) => setMoveReason(e.target.value)}
                  placeholder="e.g. Daily kitchen prep, damaged lids, physical stock count"
                  className="w-full px-3 py-2 rounded-xl border border-[#E5DFD3] bg-[#F7F3EA]/40"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setMoveTarget(null)}
                  className="px-4 py-2 rounded-xl border border-[#E5DFD3] font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={movementMutation.isPending}
                  className="px-4 py-2 rounded-xl bg-[#354B35] text-white font-semibold cursor-pointer disabled:opacity-50"
                >
                  Confirm
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Movement History Modal */}
      {historyTarget && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-2xl bg-white rounded-3xl border border-[#E5DFD3] shadow-xl overflow-hidden max-h-[85vh] flex flex-col">
            <div className="px-6 py-4 bg-[#F7F3EA] border-b border-[#E5DFD3] flex items-center justify-between">
              <div>
                <h3 className="font-serif text-lg font-bold text-[#1E2B1E]">
                  {historyTarget.name} — Stock Movements
                </h3>
                <p className="text-[11px] text-[#354B35]/75">
                  Current Stock: {historyTarget.currentStock} {historyTarget.unit} · Avg Cost: ₹
                  {historyTarget.avgUnitCost.toLocaleString("en-IN")}
                </p>
              </div>
              <button type="button" onClick={() => setHistoryTarget(null)} className="p-1 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 overflow-y-auto flex-1">
              {isHistoryLoading ? (
                <div className="py-8 text-center text-xs text-[#354B35]/60">Loading history...</div>
              ) : !historyData?.movements.length ? (
                <div className="py-8 text-center text-xs text-[#354B35]/60">
                  No stock movements recorded yet.
                </div>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#F7F3EA] text-[#354B35] text-[10px] uppercase font-semibold">
                    <tr>
                      <th className="py-2 px-3">Date</th>
                      <th className="py-2 px-3">Type</th>
                      <th className="py-2 px-3 text-right">Change</th>
                      <th className="py-2 px-3 text-right">Stock (Prev → New)</th>
                      <th className="py-2 px-3">Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5DFD3]/60">
                    {historyData.movements.map((mv) => (
                      <tr key={mv.id}>
                        <td className="py-2.5 px-3 whitespace-nowrap text-[#354B35]/80">
                          {new Date(mv.movementDate || mv.createdAt).toLocaleDateString("en-IN", {
                            day: "numeric",
                            month: "short",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </td>
                        <td className="py-2.5 px-3 font-semibold">{mv.movementType}</td>
                        <td
                          className={`py-2.5 px-3 text-right font-bold tabular-nums ${
                            mv.quantityChange >= 0 ? "text-emerald-700" : "text-rose-700"
                          }`}
                        >
                          {mv.quantityChange >= 0 ? `+${mv.quantityChange}` : mv.quantityChange}{" "}
                          {historyTarget.unit}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums">
                          {mv.previousStock} → {mv.newStock}
                        </td>
                        <td className="py-2.5 px-3 text-[#354B35]/80">{mv.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}
    </AdminShell>
  );
}
