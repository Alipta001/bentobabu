import axios, { AxiosError, InternalAxiosRequestConfig } from "axios";

const BASE_URL =
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000/api/v1";

const CONTEXT = "admin";
const LOCK_NAME = `bb_refresh_lock_${CONTEXT}`;
const CHANNEL_NAME = `bb_auth_channel_${CONTEXT}`;
const MARKER_KEY = `bb_refresh_marker_${CONTEXT}`;

// Cache for CSRF double-submit token
let csrfTokenCache: string | null = null;
let csrfTokenPromise: Promise<string | null> | null = null;

/**
 * Fetches or returns cached CSRF token from backend
 */
export const getCsrfToken = async (forceRefresh = false): Promise<string | null> => {
  if (forceRefresh) {
    csrfTokenCache = null;
    csrfTokenPromise = null;
  } else {
    if (typeof document !== "undefined") {
      const match = document.cookie
        .split("; ")
        .find((row) => row.startsWith("bb_csrf_token="));
      if (match) {
        const val = match.split("=")[1];
        if (val) {
          const decoded = decodeURIComponent(val);
          csrfTokenCache = decoded;
          return decoded;
        }
      }
    }

    if (csrfTokenCache) return csrfTokenCache;
    if (csrfTokenPromise) return csrfTokenPromise;
  }

  csrfTokenPromise = axios
    .get<{ success: boolean; data: { csrfToken: string } }>(
      `${BASE_URL}/auth/csrf-token`,
      { withCredentials: true }
    )
    .then((res) => {
      const token = res.data?.data?.csrfToken || null;
      csrfTokenCache = token;
      csrfTokenPromise = null;
      return token;
    })
    .catch(() => {
      csrfTokenPromise = null;
      return null;
    });

  return csrfTokenPromise;
};

/**
 * Invalidate cached CSRF token
 */
export const clearCsrfToken = () => {
  csrfTokenCache = null;
  csrfTokenPromise = null;
};

export const adminApiClient = axios.create({
  baseURL: BASE_URL,
  timeout: 25000,
  headers: {
    "Content-Type": "application/json",
    Accept: "application/json",
  },
  withCredentials: true, // Supports HttpOnly cookie authentication
});

export interface ClassifiedAuthError extends Error {
  status?: number;
  code?: string;
  response?: any;
  isTransientAuthError?: boolean;
  isDefinitiveAuthError?: boolean;
}

const TRANSIENT_STATUS_CODES = new Set([408, 425, 429, 500, 502, 503, 504]);

/**
 * Classifies whether an error from /auth/refresh or /auth/me is a definitive
 * authentication/authorization failure vs a transient infrastructure/rate-limit/lock failure.
 */
export const isCsrfError = (err: any): boolean => {
  const status = err?.response?.status ?? err?.status;
  if (status !== 403) return false;
  const msg = String(err?.response?.data?.message || err?.message || "");
  return /csrf/i.test(msg);
};

export const isPermissionDeniedError = (err: any): boolean => {
  const status = err?.response?.status ?? err?.status;
  if (status !== 403) return false;
  if (isCsrfError(err)) return false;
  const url = String(err?.config?.url || err?.response?.config?.url || "");
  const isAuthEndpoint = url.includes("/auth/me") || url.includes("/auth/refresh");
  return !isAuthEndpoint;
};

export const isDefinitiveAuthError = (err: any, isAuthEndpoint = false): boolean => {
  if (!err) return false;
  if (err.isDefinitiveAuthError === true) return true;
  if (err.isTransientAuthError === true) return false;

  const status = err?.response?.status ?? err?.status;
  if (status === 401) {
    return true;
  }
  if (status === 403) {
    // Only treat 403 on auth session/role endpoints as definitive session failure;
    // resource-level 403 permission denials or non-auth CSRF rejections must not log out the admin.
    const url = String(err?.config?.url || err?.response?.config?.url || "");
    if (isAuthEndpoint || url.includes("/auth/me") || url.includes("/auth/refresh")) {
      return true;
    }
    return false;
  }
  return false;
};

export const isTransientAuthError = (err: any): boolean => {
  if (!err) return false;
  if (err.isTransientAuthError === true) return true;
  if (isDefinitiveAuthError(err)) return false;

  const status = err?.response?.status ?? err?.status;
  if (typeof status === "number" && TRANSIENT_STATUS_CODES.has(status)) {
    return true;
  }

  const name = err?.name || "";
  const code = err?.code || "";
  if (
    name === "AbortError" ||
    name === "CanceledError" ||
    name === "TimeoutError" ||
    code === "ERR_CANCELED" ||
    code === "ECONNABORTED" ||
    code === "ERR_NETWORK" ||
    code === "ETIMEDOUT" ||
    !err?.response
  ) {
    return true;
  }

  return false;
};

const tagAuthError = (err: any, message?: string, isAuthEndpoint = false): ClassifiedAuthError => {
  const status = err?.response?.status ?? err?.status;
  const code = err?.code;
  const isDefinitive = isDefinitiveAuthError(err, isAuthEndpoint);
  const isTransient = !isDefinitive && isTransientAuthError(err);

  const wrapped = (err instanceof Error ? err : new Error(message || "Request failed")) as ClassifiedAuthError;
  if (message && wrapped.message !== message) {
    wrapped.message = message;
  }
  if (status !== undefined) wrapped.status = status;
  if (code !== undefined) wrapped.code = code;
  if (err?.response !== undefined) wrapped.response = err.response;
  wrapped.isDefinitiveAuthError = isDefinitive;
  wrapped.isTransientAuthError = isTransient;
  return wrapped;
};

const tagTransientError = (err: any, message?: string): ClassifiedAuthError => {
  const status = err?.response?.status ?? err?.status;
  const code = err?.code;
  const wrapped = (err instanceof Error ? err : new Error(message || "Temporary request failure")) as ClassifiedAuthError;
  if (message && wrapped.message !== message) {
    wrapped.message = message;
  }
  if (status !== undefined) wrapped.status = status;
  if (code !== undefined) wrapped.code = code;
  if (err?.response !== undefined) wrapped.response = err.response;
  wrapped.isDefinitiveAuthError = false;
  wrapped.isTransientAuthError = true;
  return wrapped;
};

// Backoff window for background polling after transient refresh/auth errors
const TRANSIENT_BACKOFF_MS = 30000;
let transientAuthBackoffUntil = 0;

export const isTransientAuthPaused = (): boolean => Date.now() < transientAuthBackoffUntil;

export const markTransientAuthBackoff = (durationMs: number = TRANSIENT_BACKOFF_MS): void => {
  transientAuthBackoffUntil = Date.now() + durationMs;
};

export const clearTransientAuthBackoff = (): void => {
  transientAuthBackoffUntil = 0;
};

// Global authentication failure listener for AdminAuthContext synchronization
type AuthFailureListener = () => void;
const authFailureListeners = new Set<AuthFailureListener>();

export const onAuthFailure = (listener: AuthFailureListener) => {
  authFailureListeners.add(listener);
  return () => {
    authFailureListeners.delete(listener);
  };
};

const notifyAuthFailure = () => {
  authFailureListeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // Ignore listener errors
    }
  });
};

// Authentication generation counter to strictly prevent cross-session request replay
let authGeneration = 1;

export const bumpAuthGeneration = (): number => {
  authGeneration++;
  return authGeneration;
};

export const getAuthGeneration = (): number => authGeneration;

// Cross-tab coordination via Web Locks, BroadcastChannel, and localStorage markers
const getSharedMarker = (): number => {
  if (typeof window === "undefined") return 0;
  try {
    const val = localStorage.getItem(MARKER_KEY);
    return val ? parseInt(val, 10) || 0 : 0;
  } catch {
    return 0;
  }
};

const advanceSharedMarker = (): number => {
  const next = Date.now();
  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(MARKER_KEY, String(next));
    } catch { }
  }
  return next;
};

let lastBroadcastRefreshMarker = 0;

let broadcastChannel: BroadcastChannel | null = null;
if (typeof window !== "undefined" && "BroadcastChannel" in window) {
  try {
    broadcastChannel = new BroadcastChannel(CHANNEL_NAME);
    broadcastChannel.onmessage = (event) => {
      if (event.data?.type === "REFRESH_SUCCESS" && typeof event.data?.marker === "number") {
        lastBroadcastRefreshMarker = Math.max(lastBroadcastRefreshMarker, event.data.marker);
        clearCsrfToken();
        clearTransientAuthBackoff();
      } else if (event.data?.type === "SESSION_EXPIRED") {
        bumpAuthGeneration();
        if (typeof window !== "undefined") {
          localStorage.removeItem("bb_admin_user");
          const currentPath = window.location.pathname;
          if (!currentPath.startsWith("/login")) {
            window.location.replace("/login");
          }
        }
      }
    };
  } catch { }
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key === `bb_session_expired_${CONTEXT}`) {
      bumpAuthGeneration();
      localStorage.removeItem("bb_admin_user");
      const currentPath = window.location.pathname;
      if (!currentPath.startsWith("/login")) {
        window.location.replace("/login");
      }
    }
  });
}

const broadcastSessionExpired = () => {
  bumpAuthGeneration();
  if (broadcastChannel) {
    try {
      broadcastChannel.postMessage({ type: "SESSION_EXPIRED" });
    } catch { }
  }
  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(`bb_session_expired_${CONTEXT}`, String(Date.now()));
    } catch { }
  }
};

const broadcastRefreshSuccess = (marker: number) => {
  if (broadcastChannel) {
    try {
      broadcastChannel.postMessage({ type: "REFRESH_SUCCESS", marker });
    } catch { }
  }
};

// Request interceptor to attach CSRF token on mutating requests and track auth generation
adminApiClient.interceptors.request.use(
  async (config: InternalAxiosRequestConfig) => {
    if (typeof (config as any)._authGeneration === "undefined") {
      (config as any)._authGeneration = authGeneration;
    }
    if (typeof (config as any)._requestSentAt === "undefined") {
      (config as any)._requestSentAt = Date.now();
    }

    if (config.headers) {
      if (typeof (config.headers as any).set === "function") {
        (config.headers as any).set("X-Auth-Context", CONTEXT);
      } else {
        config.headers["X-Auth-Context"] = CONTEXT;
      }
    }

    const method = config.method?.toLowerCase();
    const isMutating = ["post", "put", "patch", "delete"].includes(method || "");

    if (isMutating && !config.url?.includes("/auth/csrf-token")) {
      const csrfToken = await getCsrfToken();
      if (csrfToken && config.headers) {
        if (typeof (config.headers as any).set === "function") {
          (config.headers as any).set("X-CSRF-Token", csrfToken);
        } else {
          config.headers["X-CSRF-Token"] = csrfToken;
        }
      }
    }

    return config;
  },
  (error) => Promise.reject(error)
);

// Coordinated single-flight refresh across local promises and browser tabs
let localRefreshPromise: Promise<void> | null = null;

const executeCoordinatedRefresh = async (): Promise<void> => {
  if (localRefreshPromise) {
    return localRefreshPromise;
  }

  localRefreshPromise = (async () => {
    const initialMarker = Math.max(getSharedMarker(), lastBroadcastRefreshMarker);
    const hasRefreshMarkerAdvanced = () =>
      Math.max(getSharedMarker(), lastBroadcastRefreshMarker) > initialMarker;

    const performActualRefresh = async (): Promise<void> => {
      if (hasRefreshMarkerAdvanced()) {
        clearTransientAuthBackoff();
        return;
      }

      const sendRefresh = async (token: string | null) => {
        const headers: Record<string, string> = {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-Auth-Context": CONTEXT,
        };
        if (token) {
          headers["X-CSRF-Token"] = token;
        }
        await axios.post(
          `${BASE_URL}/auth/refresh`,
          {},
          {
            withCredentials: true,
            timeout: 25000,
            headers,
          }
        );
      };

      const csrfToken = await getCsrfToken();
      let csrfRetried = false;

      while (true) {
        try {
          await sendRefresh(csrfRetried ? await getCsrfToken(true) : csrfToken);
          const newMarker = advanceSharedMarker();
          clearTransientAuthBackoff();
          broadcastRefreshSuccess(newMarker);
          return;
        } catch (err: any) {
          if (
            err?.response?.status === 409 &&
            err?.response?.data?.code === "CONCURRENT_REFRESH_IN_PROGRESS"
          ) {
            const startTime = Date.now();
            while (Date.now() - startTime < 2000) {
              if (hasRefreshMarkerAdvanced()) {
                break;
              }
              await new Promise((r) => setTimeout(r, 100));
            }
            if (hasRefreshMarkerAdvanced()) {
              clearTransientAuthBackoff();
              return;
            }
            // Marker did not advance (e.g. concurrent refresh aborted or cross-device):
            // do NOT retry with potentially stale cookies or trigger false logout.
            markTransientAuthBackoff();
            throw tagTransientError(
              err,
              "Concurrent session refresh did not complete; preserving session."
            );
          }

          if (
            err?.code === "ERR_CANCELED" ||
            err?.name === "CanceledError" ||
            err?.name === "AbortError"
          ) {
            markTransientAuthBackoff();
            throw tagTransientError(err, "Session refresh request was aborted.");
          }

          // Recover once from a confirmed CSRF 403 rejection on /auth/refresh
          if (!csrfRetried && isCsrfError(err)) {
            csrfRetried = true;
            clearCsrfToken();
            continue;
          }

          if (isDefinitiveAuthError(err, true)) {
            clearTransientAuthBackoff();
            broadcastSessionExpired();
            notifyAuthFailure();
            throw tagAuthError(err, err?.response?.data?.message || "Admin session expired. Please sign in again.", true);
          }

          // Transient refresh failure (429, 5xx, network, timeout): do NOT broadcast logout
          markTransientAuthBackoff();
          throw tagAuthError(err, err?.response?.data?.message || "Temporary error refreshing admin session.");
        }
      }
    };

    try {
      if (
        typeof navigator !== "undefined" &&
        navigator.locks &&
        typeof navigator.locks.request === "function"
      ) {
        const lockOptions =
          typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
            ? { signal: AbortSignal.timeout(8000) }
            : undefined;

        try {
          if (lockOptions) {
            await navigator.locks.request(LOCK_NAME, lockOptions, performActualRefresh);
          } else {
            await navigator.locks.request(LOCK_NAME, performActualRefresh);
          }
        } catch (lockErr: any) {
          if (!isDefinitiveAuthError(lockErr)) {
            markTransientAuthBackoff();
            throw tagAuthError(lockErr, "Temporary lock or network delay while refreshing session.");
          }
          throw lockErr;
        }
      } else {
        await performActualRefresh();
      }
    } finally {
      localRefreshPromise = null;
    }
  })();

  return localRefreshPromise;
};

// Response interceptor for unified error formatting, generation fencing, and coordinated refresh
adminApiClient.interceptors.response.use(
  (response) => {
    clearTransientAuthBackoff();
    return response;
  },
  async (error: AxiosError<{ message?: string }>) => {
    const originalRequest = error.config as InternalAxiosRequestConfig & {
      _retry?: boolean;
      _authGeneration?: number;
      _requestSentAt?: number;
    };

    if (error.response?.status === 401 && originalRequest && !originalRequest._retry) {
      const isAuthUrl =
        originalRequest.url?.includes("/auth/login") ||
        originalRequest.url?.includes("/auth/register") ||
        originalRequest.url?.includes("/auth/logout") ||
        originalRequest.url?.includes("/auth/refresh");

      if (isAuthUrl) {
        clearCsrfToken();
        if (
          (originalRequest.url?.includes("/auth/refresh") ||
            originalRequest.url?.includes("/auth/logout")) &&
          typeof window !== "undefined"
        ) {
          localStorage.removeItem("bb_admin_user");
        }
        const msg = error.response?.data?.message || "Admin credentials invalid or session expired.";
        return Promise.reject(tagAuthError(error, msg));
      }

      // BLOCKER SAFETY CHECK:
      // If authGeneration changed since request dispatch, REJECT immediately.
      // NEVER retry an old admin's request under a new session!
      if (originalRequest._authGeneration !== authGeneration) {
        return Promise.reject(new Error("Request aborted: Authentication session changed."));
      }

      originalRequest._retry = true;

      try {
        await executeCoordinatedRefresh();

        // Re-verify generation after refresh completion
        if (originalRequest._authGeneration !== authGeneration) {
          return Promise.reject(new Error("Request aborted: Authentication session changed during refresh."));
        }

        const method = originalRequest.method?.toLowerCase();
        if (["post", "put", "patch", "delete"].includes(method || "")) {
          const freshCsrf = await getCsrfToken();
          if (freshCsrf && originalRequest.headers) {
            if (typeof (originalRequest.headers as any).set === "function") {
              (originalRequest.headers as any).set("X-CSRF-Token", freshCsrf);
            } else {
              originalRequest.headers["X-CSRF-Token"] = freshCsrf;
            }
          }
        }

        return adminApiClient(originalRequest);
      } catch (refreshErr: any) {
        if (isDefinitiveAuthError(refreshErr)) {
          clearCsrfToken();
          broadcastSessionExpired();
          notifyAuthFailure();
          if (typeof window !== "undefined") {
            localStorage.removeItem("bb_admin_user");
            const currentPath = window.location.pathname;
            if (!currentPath.startsWith("/login")) {
              window.location.replace("/login");
            }
          }
          return Promise.reject(
            tagAuthError(refreshErr, refreshErr?.response?.data?.message || "Admin session expired. Please sign in again.")
          );
        }

        // Transient refresh failure (429, 5xx, network, timeout, Web Lock timeout):
        // Preserve session state and allow safe recovery without redirecting to /login.
        markTransientAuthBackoff();
        return Promise.reject(
          tagAuthError(refreshErr, refreshErr?.message || "Temporary connection issue while verifying admin session.")
        );
      }
    }

    const errorMessage =
      error.response?.data?.message ||
      (error.response?.status === 404
        ? "Resource not found on server."
        : error.response?.status === 403
          ? "Admin permission denied."
          : error.response?.status === 401
            ? "Admin session expired. Please sign in again."
            : error.message || "An unexpected network error occurred.");

    return Promise.reject(tagAuthError(error, errorMessage));
  }
);

export default adminApiClient;
