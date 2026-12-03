"use client";

import React, { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { AdminSidebar } from "./AdminSidebar";
import { AdminHeader } from "./AdminHeader";
import { useAdminAuth } from "@/context/AdminAuthContext";
import { useForegroundNotifications } from "@/hooks/useForegroundNotifications";

interface AdminShellProps {
  children: React.ReactNode;
  title?: string;
  subtitle?: string;
}

export function AdminShell({
  children,
  title = "Bento Babu Administration",
  subtitle,
}: AdminShellProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const router = useRouter();
  const { admin, status, isLoading, verificationError, retryVerification, logout } = useAdminAuth();

  // Role & Authentication Guard: Only redirect on definitive unauthenticated/unauthorized state.
  // Never redirect during "loading" or transient "verification_error".
  useEffect(() => {
    if (status === "unauthenticated") {
      router.push("/login");
    } else if (status === "authenticated" && (!admin || !["ADMIN", "KITCHEN"].includes(admin.role))) {
      router.push("/login");
    }
  }, [status, admin, router]);

  const isAuthorized =
    status === "authenticated" && Boolean(admin && ["ADMIN", "KITCHEN"].includes(admin.role));

  // Activate real-time FCM foreground listener only after admin authentication is verified
  useForegroundNotifications(isAuthorized);

  return (
    <div className="min-h-screen flex bg-[#F9F7F1]">
      <AdminSidebar
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
      />

      <div className="flex-1 flex flex-col min-w-0">
        <AdminHeader
          title={title}
          subtitle={subtitle}
          onOpenMobileSidebar={() => setMobileOpen(true)}
        />

        <main className="flex-1 p-4 sm:p-8 overflow-y-auto space-y-8">
          {isLoading ? (
            <div className="space-y-6 animate-pulse" aria-busy="true" aria-label="Verifying admin session">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {[0, 1, 2, 3].map((idx) => (
                  <div key={idx} className="h-28 rounded-2xl bg-white/80 border border-[#E5DFC5]" />
                ))}
              </div>
              <div className="h-72 rounded-2xl bg-white/80 border border-[#E5DFC5]" />
            </div>
          ) : status === "verification_error" ? (
            <div className="max-w-lg mx-auto mt-12 bg-white rounded-3xl p-8 border border-[#E5DFC5] shadow-xs space-y-4 text-center">
              <h2 className="font-serif text-lg font-bold text-[#1E2B1E]">
                Session Verification Paused
              </h2>
              <p className="text-xs text-[#6B776A] leading-relaxed">
                {verificationError ||
                  "Unable to reach the authentication server due to a temporary issue."}
              </p>
              <div className="flex items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => retryVerification()}
                  className="px-5 py-2.5 rounded-xl bg-[#354B35] text-white text-xs font-semibold hover:bg-[#273827] transition-colors cursor-pointer"
                >
                  Retry Verification
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await logout();
                    router.push("/login");
                  }}
                  className="px-4 py-2.5 rounded-xl border border-[#E5DFC5] text-xs font-semibold text-[#667266] hover:bg-[#F7F3EA] transition-colors cursor-pointer"
                >
                  Sign In Again
                </button>
              </div>
            </div>
          ) : isAuthorized ? (
            children
          ) : null}
        </main>
      </div>
    </div>
  );
}
