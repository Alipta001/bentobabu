"use client";

import React from "react";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en" className="h-full">
      <body className="min-h-full flex items-center justify-center bg-[#F9F7F1] text-[#1F271F] font-sans antialiased p-6">
        <main
          role="alert"
          className="w-full max-w-md rounded-3xl bg-white border border-[#E5DFC5] p-8 shadow-sm text-center space-y-5"
        >
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#354B35]/10 text-[#354B35] font-serif text-xl font-bold">
            !
          </div>
          <div className="space-y-2">
            <h1 className="font-serif text-2xl font-bold text-[#1F271F]">
              Something went wrong
            </h1>
            <p className="text-sm text-[#667266] leading-relaxed">
              An unexpected error occurred in the BentoBabu Admin console. Please try again.
            </p>
            {error?.digest ? (
              <p className="text-xs text-[#8A9A86]">Reference: {error.digest}</p>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => reset()}
              className="px-5 py-2.5 rounded-xl bg-[#354B35] text-white text-xs font-semibold hover:bg-[#253525] transition-colors cursor-pointer"
            >
              Try again
            </button>
            <button
              type="button"
              onClick={() => window.location.assign("/")}
              className="px-5 py-2.5 rounded-xl border border-[#E5DFC5] bg-[#F7F3EA] text-[#354B35] text-xs font-semibold hover:bg-[#EDE8DE] transition-colors cursor-pointer"
            >
              Back to Dashboard
            </button>
          </div>
        </main>
      </body>
    </html>
  );
}
