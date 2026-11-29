import { AdminShell } from "@/components/layout/AdminShell";

export default function AdminDashboardLoading() {
  return (
    <AdminShell>
      <div className="space-y-6 animate-pulse" aria-busy="true" aria-label="Loading admin dashboard">
        <div className="flex items-center justify-between">
          <div className="h-8 w-56 rounded-xl bg-stone-200" />
          <div className="h-9 w-36 rounded-lg bg-stone-200" />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, idx) => (
            <div key={idx} className="h-28 rounded-2xl bg-white border border-stone-200 p-5 space-y-3">
              <div className="h-4 w-24 rounded bg-stone-200" />
              <div className="h-7 w-20 rounded bg-stone-200" />
            </div>
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 h-80 rounded-2xl bg-white border border-stone-200" />
          <div className="h-80 rounded-2xl bg-white border border-stone-200" />
        </div>
      </div>
    </AdminShell>
  );
}
