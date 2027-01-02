"use client";

import React, { useState } from "react";
import { AdminShell } from "@/components/layout/AdminShell";
import { Building2, Plus, Search, Edit2, Power, X } from "lucide-react";
import { toast } from "sonner";
import {
  useSuppliers,
  useCreateSupplier,
  useUpdateSupplier,
  useToggleSupplierStatus,
} from "@/hooks/useFinanceQueries";
import { Supplier } from "@/types";

export default function SuppliersPage() {
  const [search, setSearch] = useState("");
  const [activeFilter, setActiveFilter] = useState<"all" | "true" | "false">("true");
  const [page, setPage] = useState(1);

  const { data, isLoading, isError } = useSuppliers({
    search: search.trim() || undefined,
    isActive: activeFilter,
    page,
    limit: 100,
  });

  const createMutation = useCreateSupplier();
  const updateMutation = useUpdateSupplier();
  const toggleMutation = useToggleSupplierStatus();

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Supplier | null>(null);
  const [formName, setFormName] = useState("");
  const [formPhone, setFormPhone] = useState("");
  const [formEmail, setFormEmail] = useState("");
  const [formAddress, setFormAddress] = useState("");
  const [formCategories, setFormCategories] = useState("");
  const [formNotes, setFormNotes] = useState("");

  const openCreate = () => {
    setEditing(null);
    setFormName("");
    setFormPhone("");
    setFormEmail("");
    setFormAddress("");
    setFormCategories("");
    setFormNotes("");
    setModalOpen(true);
  };

  const openEdit = (s: Supplier) => {
    setEditing(s);
    setFormName(s.name);
    setFormPhone(s.phone || "");
    setFormEmail(s.email || "");
    setFormAddress(s.address || "");
    setFormCategories((s.categoriesSupplied || []).join(", "));
    setFormNotes(s.notes || "");
    setModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formName.trim()) {
      toast.error("Supplier name is required.");
      return;
    }
    const categoriesSupplied = formCategories
      .split(",")
      .map((c) => c.trim())
      .filter(Boolean);

    try {
      if (editing) {
        await updateMutation.mutateAsync({
          id: editing.id,
          payload: {
            name: formName.trim(),
            phone: formPhone.trim(),
            email: formEmail.trim(),
            address: formAddress.trim(),
            categoriesSupplied,
            notes: formNotes.trim(),
          },
        });
        toast.success("Supplier updated.");
      } else {
        await createMutation.mutateAsync({
          name: formName.trim(),
          phone: formPhone.trim(),
          email: formEmail.trim(),
          address: formAddress.trim(),
          categoriesSupplied,
          notes: formNotes.trim(),
        });
        toast.success("Supplier created.");
      }
      setModalOpen(false);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || err?.message || "Failed to save supplier.");
    }
  };

  const handleToggle = async (s: Supplier) => {
    try {
      await toggleMutation.mutateAsync({ id: s.id, isActive: !s.isActive });
      toast.success(s.isActive ? `${s.name} deactivated.` : `${s.name} reactivated.`);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || "Failed to update supplier status.");
    }
  };

  const suppliers = data?.suppliers || [];
  const pagination = data?.pagination;

  return (
    <AdminShell
      title="Suppliers"
      subtitle="Manage vendors for ingredients, packaging, and kitchen supplies."
    >
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-2 text-xs text-[#354B35]/80">
            <Building2 className="w-4 h-4 text-[#B99A60]" />
            <span>{suppliers.length} supplier(s) shown</span>
          </div>
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#354B35] text-white text-xs font-semibold hover:bg-[#253525] transition-colors shadow-xs cursor-pointer w-fit"
          >
            <Plus className="w-4 h-4 text-[#DFC89B]" />
            <span>Add Supplier</span>
          </button>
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
              placeholder="Search suppliers by name, phone, or email..."
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-[#E5DFD3] bg-[#F7F3EA]/40 text-xs text-[#1E2B1E]"
            />
          </div>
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
        </div>

        {/* Suppliers Table */}
        <div className="bg-white rounded-2xl border border-[#E5DFD3] shadow-xs overflow-hidden">
          {isError ? (
            <div className="p-8 text-center text-xs text-rose-700">
              Unable to load suppliers. Please refresh or try again.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-left text-xs">
                <thead className="bg-[#F7F3EA] text-[#354B35] uppercase tracking-wider text-[10px] font-semibold">
                  <tr>
                    <th className="py-3 px-4">Supplier</th>
                    <th className="py-3 px-4">Contact</th>
                    <th className="py-3 px-4">Categories Supplied</th>
                    <th className="py-3 px-4 text-center">Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5DFD3]/70">
                  {isLoading ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-[#354B35]/60">
                        Loading suppliers...
                      </td>
                    </tr>
                  ) : suppliers.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-[#354B35]/60">
                        No suppliers found. Click &ldquo;Add Supplier&rdquo; to register one.
                      </td>
                    </tr>
                  ) : (
                    suppliers.map((s) => (
                      <tr key={s.id} className="hover:bg-[#F7F3EA]/40">
                        <td className="py-3.5 px-4">
                          <div className="font-semibold text-[#1E2B1E]">{s.name}</div>
                          {s.address && (
                            <div className="text-[11px] text-[#354B35]/65">{s.address}</div>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-[#354B35]/80">
                          <div>{s.phone || "—"}</div>
                          {s.email && <div className="text-[11px]">{s.email}</div>}
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="flex flex-wrap gap-1">
                            {s.categoriesSupplied?.length ? (
                              s.categoriesSupplied.map((c, idx) => (
                                <span
                                  key={idx}
                                  className="px-2 py-0.5 rounded-md bg-[#F7F3EA] border border-[#E5DFD3] text-[10px] font-medium text-[#354B35]"
                                >
                                  {c}
                                </span>
                              ))
                            ) : (
                              <span className="text-[#354B35]/50">—</span>
                            )}
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-center">
                          <span
                            className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-semibold ${
                              s.isActive
                                ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                                : "bg-gray-100 text-gray-600"
                            }`}
                          >
                            {s.isActive ? "Active" : "Inactive"}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEdit(s)}
                              title="Edit Supplier"
                              className="p-1.5 rounded-lg hover:bg-[#F7F3EA] text-[#354B35] cursor-pointer"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggle(s)}
                              title={s.isActive ? "Deactivate" : "Reactivate"}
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

      {/* Add / Edit Supplier Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-3xl border border-[#E5DFD3] shadow-xl overflow-hidden">
            <div className="px-6 py-4 bg-[#F7F3EA] border-b border-[#E5DFD3] flex items-center justify-between">
              <h3 className="font-serif text-lg font-bold text-[#1E2B1E]">
                {editing ? "Edit Supplier" : "Add Supplier"}
              </h3>
              <button type="button" onClick={() => setModalOpen(false)} className="p-1 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSubmit} className="p-6 space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-[#354B35] mb-1">Supplier Name *</label>
                <input
                  type="text"
                  required
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#E5DFD3] bg-[#F7F3EA]/40"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-[#354B35] mb-1">Phone</label>
                  <input
                    type="text"
                    value={formPhone}
                    onChange={(e) => setFormPhone(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#E5DFD3] bg-[#F7F3EA]/40"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#354B35] mb-1">Email</label>
                  <input
                    type="email"
                    value={formEmail}
                    onChange={(e) => setFormEmail(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#E5DFD3] bg-[#F7F3EA]/40"
                  />
                </div>
              </div>
              <div>
                <label className="block font-semibold text-[#354B35] mb-1">Address</label>
                <input
                  type="text"
                  value={formAddress}
                  onChange={(e) => setFormAddress(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#E5DFD3] bg-[#F7F3EA]/40"
                />
              </div>
              <div>
                <label className="block font-semibold text-[#354B35] mb-1">
                  Categories Supplied (comma-separated)
                </label>
                <input
                  type="text"
                  value={formCategories}
                  onChange={(e) => setFormCategories(e.target.value)}
                  placeholder="e.g. Packaging, Poultry, Dairy"
                  className="w-full px-3 py-2 rounded-xl border border-[#E5DFD3] bg-[#F7F3EA]/40"
                />
              </div>
              <div>
                <label className="block font-semibold text-[#354B35] mb-1">Notes</label>
                <textarea
                  rows={2}
                  value={formNotes}
                  onChange={(e) => setFormNotes(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#E5DFD3] bg-[#F7F3EA]/40"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-[#E5DFD3] font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={createMutation.isPending || updateMutation.isPending}
                  className="px-4 py-2 rounded-xl bg-[#354B35] text-white font-semibold cursor-pointer disabled:opacity-50"
                >
                  {editing ? "Save Changes" : "Create Supplier"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </AdminShell>
  );
}
