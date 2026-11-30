"use client";

import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useRef,
  useMemo,
} from "react";
import { adminAuthService, AdminUser, LoginResponse } from "@/services/authService";
import { onAuthFailure } from "@/api/axios/axios";
import { useQueryClient } from "@tanstack/react-query";

export type AdminAuthStatus =
  | "loading"
  | "authenticated"
  | "unauthenticated"
  | "verification_error";

export interface AdminAuthContextType {
  admin: AdminUser | null;
  status: AdminAuthStatus;
  isLoading: boolean;
  isAuthenticated: boolean;
  verificationError: string | null;
  login: (credentials: { email: string; password?: string }) => Promise<LoginResponse>;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<AdminUser | null>;
  retryVerification: () => Promise<AdminUser | null>;
}

const AdminAuthContext = createContext<AdminAuthContextType | undefined>(undefined);

export function AdminAuthProvider({ children }: { children: React.ReactNode }) {
  // Consistent initial state across server rendering and first client hydration pass
  const [admin, setAdmin] = useState<AdminUser | null>(null);
  const [status, setStatus] = useState<AdminAuthStatus>("loading");
  const [verificationError, setVerificationError] = useState<string | null>(null);
  const isInitializingRef = useRef(false);
  const adminRef = useRef<AdminUser | null>(null);
  const refreshProfileRef = useRef<(() => Promise<AdminUser | null>) | null>(null);
  const transientRetryCountRef = useRef(0);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const queryClient = useQueryClient();

  useEffect(() => {
    adminRef.current = admin;
  }, [admin]);

  const refreshProfile = useCallback(async (): Promise<AdminUser | null> => {
    try {
      const user = await adminAuthService.getMe();
      if (user && (user.role === "ADMIN" || user.role === "KITCHEN")) {
        transientRetryCountRef.current = 0;
        setVerificationError(null);
        setAdmin(user);
        setStatus("authenticated");
        return user;
      }

      // Definitive unauthenticated or unauthorized role
      transientRetryCountRef.current = 0;
      setVerificationError(null);
      setAdmin(null);
      setStatus("unauthenticated");
      return null;
    } catch {
      // Transient failure (429, 5xx, network, timeout, Web Lock timeout):
      // Preserve existing authenticated session if already logged in.
      if (adminRef.current) {
        setVerificationError(null);
        setStatus("authenticated");
        return adminRef.current;
      }

      // During initial mount, if a cached admin profile exists, keep loading and retry with bounded backoff
      // rather than falsely declaring the user logged out.
      const cachedAdmin = adminAuthService.getCurrentAdmin();
      const hasValidCachedAdmin =
        Boolean(cachedAdmin && (cachedAdmin.role === "ADMIN" || cachedAdmin.role === "KITCHEN"));

      if (transientRetryCountRef.current < 3) {
        const attempt = transientRetryCountRef.current;
        transientRetryCountRef.current += 1;
        const delayMs = 2000 * Math.pow(2, attempt); // 2s, 4s, 8s
        if (retryTimerRef.current) {
          clearTimeout(retryTimerRef.current);
        }
        retryTimerRef.current = setTimeout(() => {
          refreshProfileRef.current?.();
        }, delayMs);
        setStatus("loading");
        return null;
      }

      // Retry exhaustion on transient error:
      // NEVER clear cached admin or mark unauthenticated; enter recoverable verification_error state.
      if (hasValidCachedAdmin && cachedAdmin) {
        setAdmin(cachedAdmin);
        setVerificationError(
          "Temporary server or network issue while verifying your session. Your session has been preserved."
        );
        setStatus("verification_error");
        return cachedAdmin;
      }

      setAdmin(null);
      setVerificationError(
        "Unable to reach the authentication server right now. Please retry."
      );
      setStatus("verification_error");
      return null;
    }
  }, []);

  useEffect(() => {
    refreshProfileRef.current = refreshProfile;
  }, [refreshProfile]);

  const retryVerification = useCallback(async (): Promise<AdminUser | null> => {
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    transientRetryCountRef.current = 0;
    setVerificationError(null);
    setStatus("loading");
    return refreshProfile();
  }, [refreshProfile]);

  // Listen for definitive background refresh failures from Axios interceptor
  useEffect(() => {
    const unsubscribe = onAuthFailure(() => {
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      transientRetryCountRef.current = 0;
      setVerificationError(null);
      setAdmin(null);
      setStatus("unauthenticated");
      queryClient.clear();
    });
    return () => {
      unsubscribe();
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
      }
    };
  }, [queryClient]);

  // Asynchronous authentication verification on client mount only
  useEffect(() => {
    if (!isInitializingRef.current) {
      isInitializingRef.current = true;
      refreshProfile();
    }
  }, [refreshProfile]);

  const login = useCallback(
    async (credentials: { email: string; password?: string }): Promise<LoginResponse> => {
      const res = await adminAuthService.login(credentials);
      if (res.admin) {
        setAdmin(res.admin);
        setStatus("authenticated");
      }
      return res;
    },
    []
  );

  const logout = useCallback(async () => {
    try {
      await adminAuthService.logout();
    } finally {
      setAdmin(null);
      setStatus("unauthenticated");
      queryClient.clear();
    }
  }, [queryClient]);

  const contextValue = useMemo<AdminAuthContextType>(
    () => ({
      admin,
      status,
      isLoading: status === "loading",
      isAuthenticated: status === "authenticated",
      verificationError,
      login,
      logout,
      refreshProfile,
      retryVerification,
    }),
    [admin, status, verificationError, login, logout, refreshProfile, retryVerification]
  );

  return (
    <AdminAuthContext.Provider value={contextValue}>
      {children}
    </AdminAuthContext.Provider>
  );
}

export function useAdminAuth(): AdminAuthContextType {
  const context = useContext(AdminAuthContext);
  if (!context) {
    throw new Error("useAdminAuth must be used within an AdminAuthProvider");
  }
  return context;
}

