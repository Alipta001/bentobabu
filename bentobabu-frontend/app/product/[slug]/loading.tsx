import { Header } from "@/components/layout/Header";
import { Footer } from "@/components/layout/Footer";

export default function ProductLoading() {
  return (
    <div className="min-h-screen flex flex-col bg-[#F7F3EA]">
      <Header />
      <main className="flex-1 py-10" aria-busy="true" aria-label="Loading meal details">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
          <div className="h-4 w-36 rounded-full bg-[#E5DFC5] animate-pulse" />
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-10 items-start">
            <div className="aspect-square w-full rounded-3xl bg-[#EDE8DE] border border-[#E5DFC5] animate-pulse" />
            <div className="space-y-5 pt-2">
              <div className="h-6 w-32 rounded-full bg-[#E5DFC5] animate-pulse" />
              <div className="h-10 w-3/4 rounded-2xl bg-[#E5DFC5] animate-pulse" />
              <div className="h-4 w-full rounded-full bg-[#EDE8DE] animate-pulse" />
              <div className="h-4 w-5/6 rounded-full bg-[#EDE8DE] animate-pulse" />
              <div className="h-8 w-28 rounded-xl bg-[#E5DFC5] animate-pulse pt-2" />
              <div className="grid grid-cols-3 gap-3 pt-2">
                <div className="h-16 rounded-2xl bg-white border border-[#E5DFC5] animate-pulse" />
                <div className="h-16 rounded-2xl bg-white border border-[#E5DFC5] animate-pulse" />
                <div className="h-16 rounded-2xl bg-white border border-[#E5DFC5] animate-pulse" />
              </div>
              <div className="h-12 w-full rounded-full bg-[#354B35]/20 animate-pulse pt-2" />
            </div>
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}
