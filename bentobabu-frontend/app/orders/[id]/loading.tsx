import { Header } from "@/components/layout/Header";
import { Footer } from "@/components/layout/Footer";

export default function OrderDetailLoading() {
  return (
    <div className="min-h-screen flex flex-col bg-[#F7F3EA]">
      <Header />
      <main className="flex-1 py-10" aria-busy="true" aria-label="Loading order details">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
          <div className="flex items-center justify-between">
            <div className="h-4 w-32 rounded-full bg-[#E5DFC5] animate-pulse" />
            <div className="h-8 w-28 rounded-full bg-[#E5DFC5] animate-pulse" />
          </div>
          <div className="rounded-3xl bg-white border border-[#E5DFC5] p-6 sm:p-8 space-y-6 animate-pulse">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-2">
                <div className="h-7 w-48 rounded-xl bg-[#E5DFC5]" />
                <div className="h-4 w-36 rounded-full bg-[#EDE8DE]" />
              </div>
              <div className="h-8 w-32 rounded-full bg-[#EDE8DE]" />
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-2">
              {Array.from({ length: 4 }).map((_, idx) => (
                <div key={idx} className="h-20 rounded-2xl bg-[#F7F3EA] border border-[#E5DFC5]" />
              ))}
            </div>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 h-64 rounded-3xl bg-white border border-[#E5DFC5] animate-pulse" />
            <div className="h-64 rounded-3xl bg-white border border-[#E5DFC5] animate-pulse" />
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}
