"use client";

import React, { useState, useEffect } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Provider } from "react-redux";
import { store } from "@/store/store";
import { hydrateCart } from "@/store/cartSlice";
import { ToastProvider } from "@/context/ToastContext";
import { AuthProvider } from "@/context/AuthContext";
import { OrderingStatusProvider } from "@/context/OrderingStatusContext";
import { ServiceUnavailableModal } from "@/components/ui/ServiceUnavailableModal";
import { CartSyncOwner } from "@/hooks/useCartSync";

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 60 * 1000,
            retry: (failureCount, error: unknown) => {
              const status =
                typeof error === "object" &&
                error !== null &&
                "response" in error &&
                typeof (error as { response?: { status?: unknown } }).response?.status === "number"
                  ? (error as { response?: { status?: number } }).response?.status
                  : undefined;
              if (status === 401 || status === 403 || status === 404) return false;
              return failureCount < 1;
            },
            refetchOnWindowFocus: false,
          },
        },
      })
  );

  useEffect(() => {
    store.dispatch(hydrateCart());
  }, []);

  return (
    <Provider store={store}>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <CartSyncOwner />
          <ToastProvider>
            <OrderingStatusProvider>
              {children}
              <ServiceUnavailableModal />
            </OrderingStatusProvider>
          </ToastProvider>
        </AuthProvider>
      </QueryClientProvider>
    </Provider>
  );
}

