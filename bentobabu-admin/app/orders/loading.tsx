import { AdminShell } from "@/components/layout/AdminShell";

export default function AdminOrdersLoading() {
  return (
    <AdminShell>
      <div className="space-y-6 animate-pulse" aria-busy="true" aria-label="Loading orders">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="h-8 w-44 rounded-xl bg-stone-200" />
          <div className="h-10 w-64 rounded-xl bg-stone-200" />
        </div>
        <div className="flex flex-wrap gap-2">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div key={idx} className="h-8 w-24 rounded-full bg-stone-200" />
          ))}
        </div>
        <div className="space-y-3">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div key={idx} className="h-24 rounded-2xl bg-white border border-stone-200" />
          ))}
        </div>
      </div>
    </AdminShell>
  );
}
