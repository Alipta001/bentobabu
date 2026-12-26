"use client";

import React, { Suspense, useEffect, useRef } from "react";
import Script from "next/script";
import { usePathname, useSearchParams } from "next/navigation";
import {
  hasAnalyticsConsent,
  isAnalyticsEnabled,
  sanitizeUrlPath,
} from "@/lib/analytics";

export const META_PIXEL_ID = "1175220011899419";

type FbqFunction = ((...args: unknown[]) => void) & {
  callMethod?: (...args: unknown[]) => void;
  queue?: unknown[];
  loaded?: boolean;
  version?: string;
  push?: (...args: unknown[]) => void;
};

declare global {
  interface Window {
    fbq?: FbqFunction;
    _fbq?: unknown;
  }
}

const initializedWindows = new WeakSet<object>();

export function ensureMetaPixelInitialized(
  win: Window | undefined = typeof window !== "undefined" ? window : undefined
): boolean {
  if (!win || !isAnalyticsEnabled() || !hasAnalyticsConsent()) {
    return false;
  }

  if (!win.fbq) {
    const fbqStub: FbqFunction = function (...args: unknown[]) {
      if (fbqStub.callMethod) {
        fbqStub.callMethod(...args);
      } else {
        fbqStub.queue?.push(args);
      }
    };
    fbqStub.push = fbqStub;
    fbqStub.loaded = true;
    fbqStub.version = "2.0";
    fbqStub.queue = [];
    win.fbq = fbqStub;
    if (!win._fbq) {
      win._fbq = fbqStub;
    }
  }

  if (!initializedWindows.has(win)) {
    initializedWindows.add(win);
    win.fbq("init", META_PIXEL_ID);
  }

  return true;
}

export function createMetaPixelTracker() {
  let lastTrackedRoute: string | null = null;

  return function trackRouteChange(
    sanitizedPath: string,
    canTrack: boolean,
    win: Window | undefined = typeof window !== "undefined" ? window : undefined
  ): boolean {
    if (!canTrack || !isAnalyticsEnabled() || !hasAnalyticsConsent()) {
      return false;
    }
    if (!ensureMetaPixelInitialized(win) || !win?.fbq) {
      return false;
    }
    if (lastTrackedRoute === sanitizedPath) {
      return false;
    }
    lastTrackedRoute = sanitizedPath;
    win.fbq("track", "PageView");
    return true;
  };
}

function MetaPixelRouteTracker({ canTrack }: { canTrack: boolean }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const trackerRef = useRef<ReturnType<typeof createMetaPixelTracker> | null>(null);

  useEffect(() => {
    if (!canTrack) return;
    if (trackerRef.current === null) {
      trackerRef.current = createMetaPixelTracker();
    }
    const sanitizedPath = sanitizeUrlPath(pathname || "/", searchParams);
    trackerRef.current(sanitizedPath, canTrack);
  }, [pathname, searchParams, canTrack]);

  return null;
}

export function MetaPixel({ canTrack }: { canTrack: boolean }) {
  if (!canTrack || !isAnalyticsEnabled() || !hasAnalyticsConsent()) {
    return null;
  }

  return (
    <>
      <Script
        id="meta-pixel-fbevents"
        src="https://connect.facebook.net/en_US/fbevents.js"
        strategy="afterInteractive"
      />
      <Suspense fallback={null}>
        <MetaPixelRouteTracker canTrack={canTrack} />
      </Suspense>
    </>
  );
}
