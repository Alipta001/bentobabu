import { Header } from "@/components/layout/Header";
import { Footer } from "@/components/layout/Footer";

export default function CategoryLoading() {
  return (
    <div className="min-h-screen flex flex-col bg-[#F7F3EA]">
      <Header />
      <main className="flex-1 py-10" aria-busy="true" aria-label="Loading collection">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
          <div className="h-4 w-40 rounded-full bg-[#E5DFC5] animate-pulse" />
          <div className="rounded-3xl min-h-[320px] bg-[#EDE8DE] border border-[#E5DFC5] animate-pulse" />
          <div className="h-4 w-48 rounded-full bg-[#E5DFC5] animate-pulse" />
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div
                key={idx}
                className="rounded-3xl bg-white border border-[#E5DFC5] overflow-hidden p-4 space-y-4 animate-pulse"
              >
                <div className="aspect-[4/3] rounded-2xl bg-[#EDE8DE]" />
                <div className="h-5 w-2/3 rounded-full bg-[#E5DFC5]" />
                <div className="h-4 w-full rounded-full bg-[#EDE8DE]" />
                <div className="flex items-center justify-between pt-2">
                  <div className="h-6 w-20 rounded-full bg-[#E5DFC5]" />
                  <div className="h-9 w-24 rounded-full bg-[#354B35]/20" />
                </div>
              </div>
            ))}
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}
