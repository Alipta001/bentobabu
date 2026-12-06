"use client";

import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import Image from "next/image";

export const WELCOME_STORAGE_KEY = "bb_welcome_seen_v1";

const INTRO_VIDEO_DESKTOP_SRC = "/website-Intro-video.mp4";
const INTRO_VIDEO_MOBILE_SRC = "/website-Intro-video-mobile.mp4";
const INTRO_VIDEO_POSTER_SRC = "/images/intro-video-poster.webp";
const INTRO_FALLBACK_IMAGE_SRC = "/images/welcome-hero.webp";

type OverlayMode = "idle" | "cinematic" | "reduced" | "exiting" | "done";

function isMobileViewport(): boolean {
  if (typeof window === "undefined") return false;
  return (
    window.innerWidth < 768 ||
    (typeof window.matchMedia === "function" &&
      window.matchMedia("(max-width: 767px)").matches)
  );
}

function subscribeReducedMotion(callback: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return () => {};
  }
  const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
  mq.addEventListener?.("change", callback);
  return () => mq.removeEventListener?.("change", callback);
}

function getReducedMotionSnapshot(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function shouldUseStaticWelcomeExperience(): boolean {
  if (typeof window === "undefined") return true;
  if (getReducedMotionSnapshot()) return true;

  // Respect Data Saver and very slow 2G connections; allow 3G/4G/Wi-Fi to play the optimized intro video
  const nav = window.navigator as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string };
  };
  const conn = nav.connection;
  if (conn?.saveData === true) return true;
  if (conn?.effectiveType && ["slow-2g", "2g"].includes(conn.effectiveType)) {
    return true;
  }

  return false;
}

export function SignatureWelcomeOverlay() {
  const [mode, setMode] = useState<OverlayMode>("idle");
  const [videoReady, setVideoReady] = useState(false);
  const [brandRevealed, setBrandRevealed] = useState(false);
  const [selectedVideoSrc, setSelectedVideoSrc] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  const reducedMotion = useSyncExternalStore(
    subscribeReducedMotion,
    getReducedMotionSnapshot,
    () => false
  );

  const dismiss = useCallback(() => {
    try {
      window.sessionStorage.setItem(WELCOME_STORAGE_KEY, "1");
    } catch {
      // ignore storage errors
    }
    setMode((prev) => (prev === "done" || prev === "exiting" ? prev : "exiting"));
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;

    try {
      if (window.sessionStorage.getItem(WELCOME_STORAGE_KEY) === "1") {
        return;
      }
    } catch {
      // Storage unavailable or blocked: immediately show normal homepage
      return;
    }

    let cancelled = false;
    const useStaticExperience = shouldUseStaticWelcomeExperience();
    // Lock single video source once on mount so orientation changes never trigger duplicate downloads
    const chosenSrc = useStaticExperience
      ? null
      : isMobileViewport()
        ? INTRO_VIDEO_MOBILE_SRC
        : INTRO_VIDEO_DESKTOP_SRC;

    // Run as a microtask so the overlay mounts before the first paint while remaining React Strict Mode-safe
    queueMicrotask(() => {
      if (cancelled) return;
      try {
        window.sessionStorage.setItem(WELCOME_STORAGE_KEY, "1");
      } catch {
        // Ignore storage write error after check
      }
      setVideoReady(false);
      setSelectedVideoSrc(chosenSrc);
      setBrandRevealed(useStaticExperience);
      setMode(useStaticExperience ? "reduced" : "cinematic");
    });

    return () => {
      cancelled = true;
    };
  }, []);

  // Ensure muted inline playback starts immediately when cinematic mode is selected
  useEffect(() => {
    if (mode !== "cinematic" || !selectedVideoSrc) return;

    const video = videoRef.current;
    let cancelled = false;
    let retriedOnCanPlay = false;

    const fallbackToReduced = () => {
      if (cancelled) return;
      setBrandRevealed(true);
      setMode("reduced");
    };

    const attemptPlay = () => {
      if (!video || cancelled) return;
      video.defaultMuted = true;
      video.muted = true;
      video.playsInline = true;

      if (video.readyState >= 2) {
        queueMicrotask(() => {
          if (!cancelled) setVideoReady(true);
        });
      }

      const playPromise = video.play();
      if (playPromise && typeof playPromise.catch === "function") {
        playPromise.catch((err: unknown) => {
          if (cancelled) return;
          const errName = err instanceof Error ? err.name : "";
          if (errName === "AbortError" && !retriedOnCanPlay) {
            retriedOnCanPlay = true;
            video.addEventListener("canplay", attemptPlay, { once: true });
            return;
          }
          fallbackToReduced();
        });
      }
    };

    attemptPlay();

    // Fallback reveal timer if timeupdate fires late
    const revealFallbackTimer = window.setTimeout(() => {
      setBrandRevealed(true);
    }, 3200);

    // Safety ceiling so visitors are never stuck if video stalls
    const maxSafetyTimer = window.setTimeout(() => {
      dismiss();
    }, 8500);

    return () => {
      cancelled = true;
      if (video) {
        video.removeEventListener("canplay", attemptPlay);
      }
      window.clearTimeout(revealFallbackTimer);
      window.clearTimeout(maxSafetyTimer);
    };
  }, [mode, selectedVideoSrc, dismiss]);

  // Reduced-motion / fallback timer sequence
  useEffect(() => {
    if (mode !== "reduced") return;
    const duration = reducedMotion ? 1100 : 1800;
    const exitTimer = window.setTimeout(() => setMode("exiting"), duration);
    return () => window.clearTimeout(exitTimer);
  }, [mode, reducedMotion]);

  // Smooth fade-out -> unmount
  useEffect(() => {
    if (mode !== "exiting") return;
    const doneTimer = window.setTimeout(() => setMode("done"), 600);
    return () => window.clearTimeout(doneTimer);
  }, [mode]);

  // Escape key dismissal
  useEffect(() => {
    if (mode === "idle" || mode === "done") return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        dismiss();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mode, dismiss]);

  const handleVideoFrameReady = useCallback(() => {
    setVideoReady(true);
  }, []);

  const handleVideoTimeUpdate = useCallback(() => {
    const video = videoRef.current;
    if (!video || brandRevealed) return;
    const { currentTime, duration } = video;
    if (Number.isFinite(duration) && duration > 0) {
      if (currentTime >= Math.max(0, duration - 1.8) || currentTime / duration >= 0.62) {
        setBrandRevealed(true);
      }
    } else if (currentTime >= 3.1) {
      setBrandRevealed(true);
    }
  }, [brandRevealed]);

  const handleVideoEnded = useCallback(() => {
    setBrandRevealed(true);
    window.setTimeout(() => {
      dismiss();
    }, 300);
  }, [dismiss]);

  const handleVideoError = useCallback(() => {
    setBrandRevealed(true);
    setMode("reduced");
  }, []);

  if (mode === "idle" || mode === "done") {
    return null;
  }

  const showBrand = mode === "reduced" || brandRevealed;

  return (
    <div
      role="region"
      aria-label="BentoBabu cinematic welcome introduction"
      className={`fixed inset-0 z-50 overflow-hidden bg-[#2B432B] transition-opacity duration-600 ease-out ${
        mode === "exiting" ? "opacity-0 pointer-events-none" : "opacity-100"
      }`}
    >
      {/* Full-Screen Cinematic Food Intro Video: mounts immediately in cinematic mode, stays hidden until first frame is ready */}
      {mode === "cinematic" && selectedVideoSrc && (
        <div className="absolute inset-0 bg-[#2B432B]">
          <video
            ref={videoRef}
            className={`h-full w-full object-cover object-[50%_46%] sm:object-center select-none transition-opacity duration-300 ease-out ${
              videoReady ? "opacity-100" : "opacity-0"
            }`}
            src={selectedVideoSrc}
            autoPlay
            muted
            playsInline
            preload="auto"
            onLoadedData={handleVideoFrameReady}
            onCanPlay={handleVideoFrameReady}
            onTimeUpdate={handleVideoTimeUpdate}
            onEnded={handleVideoEnded}
            onError={handleVideoError}
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#162416]/75 via-transparent to-[#162416]/45"
          />
        </div>
      )}

      {/* Seamless First-Frame Video Poster while cinematic video prepares (never shows welcome-hero.webp) */}
      {mode === "cinematic" && !videoReady && (
        <div className="absolute inset-0 bg-[#2B432B]">
          <Image
            src={INTRO_VIDEO_POSTER_SRC}
            alt=""
            fill
            priority
            sizes="100vw"
            className="object-cover object-[50%_46%] sm:object-center select-none"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#162416]/75 via-transparent to-[#162416]/45"
          />
        </div>
      )}

      {/* Calm Static Fallback Reserved Strictly for Reduced Motion, Save-Data, Slow Networks, or Playback Failure */}
      {mode === "reduced" && (
        <div className="absolute inset-0 bg-[#2B432B]">
          <Image
            src={INTRO_FALLBACK_IMAGE_SRC}
            alt="Handcrafted BentoBabu gourmet bowl"
            fill
            priority
            sizes="100vw"
            className="object-cover object-center select-none"
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-t from-[#162416]/85 via-[#2B432B]/25 to-[#162416]/55"
          />
        </div>
      )}

      {/* Original BentoBabu Logo Reveal */}
      <div
        aria-hidden={!showBrand}
        className={`pointer-events-none absolute inset-x-0 top-7 sm:top-10 flex justify-center px-6 transition-all duration-700 ease-out ${
          showBrand ? "opacity-100 translate-y-0" : "opacity-0 -translate-y-3"
        }`}
      >
        <div className="relative overflow-hidden rounded-3xl bg-[#FBF9F6]/95 px-6 py-3.5 sm:px-9 sm:py-4.5 shadow-2xl border border-[#DFC89B]/55">
          <Image
            src="/bentobabu_logo.png"
            alt="BentoBabu"
            width={1165}
            height={599}
            priority
            className="w-40 sm:w-56 md:w-64 h-auto object-contain select-none"
          />
          {!reducedMotion && showBrand && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-[#DFC89B]/45 to-transparent bb-anim-sweep"
            />
          )}
        </div>
      </div>

      {/* Editorial Tagline */}
      <div
        aria-hidden={!showBrand}
        className={`pointer-events-none absolute inset-x-0 bottom-16 sm:bottom-12 flex flex-col items-center px-6 text-center transition-all duration-700 ease-out ${
          showBrand ? "opacity-100 translate-y-0" : "opacity-0 translate-y-3"
        }`}
      >
        <p className="font-serif text-2xl sm:text-4xl md:text-5xl font-bold tracking-wide text-[#FBF9F6] drop-shadow-lg">
          Good Food. Better Living.
        </p>
        <p className="mt-2 text-xs sm:text-sm uppercase tracking-[0.24em] text-[#DFC89B] font-semibold drop-shadow">
          Freshly Crafted. Thoughtfully Served.
        </p>
      </div>

      {/* Accessible Skip Intro Control */}
      <button
        type="button"
        onClick={dismiss}
        className="fixed bottom-5 right-5 sm:bottom-8 sm:right-8 z-10 px-4 py-2 rounded-full bg-[#1C2C1C]/85 hover:bg-[#1C2C1C] text-[#FBF9F6] text-xs font-semibold tracking-wide border border-[#DFC89B]/45 backdrop-blur-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#DFC89B]"
      >
        Skip Intro
      </button>
    </div>
  );
}
