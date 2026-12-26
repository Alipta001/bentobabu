const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const Module = require("module");
const ts = require("typescript");

function loadTsModule(filePath, mocks = {}) {
  const tsSource = fs.readFileSync(filePath, "utf8");
  const { outputText } = ts.transpileModule(tsSource, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
  });

  const mod = new Module(filePath, module);
  mod.filename = filePath;
  const origLoad = Module._load;
  Module._load = function (request) {
    if (request in mocks) return mocks[request];
    return origLoad.apply(this, arguments);
  };

  try {
    mod._compile(outputText, filePath);
  } finally {
    Module._load = origLoad;
  }

  return mod.exports;
}

function createHarness({ analyticsEnabled = true, consentGranted = true } = {}) {
  let state = { analyticsEnabled, consentGranted };
  const realAnalytics = loadTsModule(
    path.resolve(__dirname, "..", "lib", "analytics.ts")
  );

  const analyticsMock = {
    ...realAnalytics,
    isAnalyticsEnabled: () => state.analyticsEnabled,
    hasAnalyticsConsent: () => state.analyticsEnabled && state.consentGranted,
  };

  const pixelMod = loadTsModule(
    path.resolve(__dirname, "..", "components", "analytics", "MetaPixel.tsx"),
    {
      react: {
        default: { createElement: () => null },
        Suspense: () => null,
        useEffect: () => {},
        useRef: (v) => ({ current: v }),
      },
      "next/script": { __esModule: true, default: () => null },
      "next/navigation": {
        usePathname: () => "/",
        useSearchParams: () => new URLSearchParams(),
      },
      "@/lib/analytics": analyticsMock,
    }
  );

  return {
    pixelMod,
    sanitizeUrlPath: realAnalytics.sanitizeUrlPath,
    setFlags(next) {
      state = { ...state, ...next };
    },
  };
}

test("1 & 2: Analytics disabled or consent unavailable prevents Meta Pixel initialization and events", () => {
  const { pixelMod } = createHarness({ analyticsEnabled: false, consentGranted: true });
  const win1 = {};
  assert.equal(pixelMod.ensureMetaPixelInitialized(win1), false);
  assert.equal(win1.fbq, undefined);

  const { pixelMod: pixelNoConsent } = createHarness({
    analyticsEnabled: true,
    consentGranted: false,
  });
  const win2 = {};
  const tracker = pixelNoConsent.createMetaPixelTracker();
  assert.equal(tracker("/", true, win2), false);
  assert.equal(win2.fbq, undefined);
});

test("3, 4 & 5: Consent granted initializes once, delayed consent tracks current page, and withdrawn consent blocks events", () => {
  const { pixelMod, setFlags } = createHarness({
    analyticsEnabled: true,
    consentGranted: false,
  });
  const win = {};
  const tracker = pixelMod.createMetaPixelTracker();

  // Before consent: blocked
  assert.equal(tracker("/menu", false, win), false);
  assert.equal(win.fbq, undefined);

  // Consent granted after page load: initializes once and tracks /menu once
  setFlags({ consentGranted: true });
  assert.equal(tracker("/menu", true, win), true);
  assert.equal(typeof win.fbq, "function");
  assert.deepEqual(win.fbq.queue, [
    ["init", pixelMod.META_PIXEL_ID],
    ["track", "PageView"],
  ]);

  // Consent withdrawn mid-session: subsequent events blocked
  setFlags({ consentGranted: false });
  assert.equal(tracker("/cart", true, win), false);
  assert.equal(win.fbq.queue.length, 2);
});

test("6, 7 & 8: Initial PageView fires once, navigation before external script loads is queued, and Strict Mode does not duplicate", () => {
  const { pixelMod } = createHarness({ analyticsEnabled: true, consentGranted: true });
  const win = {};
  const tracker = pixelMod.createMetaPixelTracker();

  // Initial mount: init + 1 PageView queued on fbq stub before fbevents.js loads
  assert.equal(tracker("/", true, win), true);
  // Strict Mode double-invocation on same route: no duplicate
  assert.equal(tracker("/", true, win), false);

  // Rapid navigation to /menu before external script finishes loading (callMethod still undefined)
  assert.equal(tracker("/menu", true, win), true);
  assert.deepEqual(win.fbq.queue, [
    ["init", pixelMod.META_PIXEL_ID],
    ["track", "PageView"],
    ["track", "PageView"],
  ]);
});

test("9 & 10: Irrelevant query params are stripped by sanitizeUrlPath; meaningful route changes fire once", () => {
  const { pixelMod, sanitizeUrlPath } = createHarness({
    analyticsEnabled: true,
    consentGranted: true,
  });
  const win = {};
  const tracker = pixelMod.createMetaPixelTracker();

  const p1 = sanitizeUrlPath("/login", new URLSearchParams("returnTo=/checkout&token=abc&utm_source=ig"));
  const p2 = sanitizeUrlPath("/login", new URLSearchParams("returnTo=/cart&token=xyz"));
  assert.equal(p1, "/login");
  assert.equal(p2, "/login");

  assert.equal(tracker(p1, true, win), true);
  // Irrelevant query param change -> same sanitized path -> no extra PageView
  assert.equal(tracker(p2, true, win), false);

  // Meaningful allowlisted query param (?category=bowls) -> fires once
  const p3 = sanitizeUrlPath("/menu", new URLSearchParams("category=bowls&utm_medium=cpc"));
  assert.equal(p3, "/menu?category=bowls");
  assert.equal(tracker(p3, true, win), true);
  assert.equal(win.fbq.queue.length, 3); // 1 init + 2 PageViews
});

test("Wiring: AnalyticsProvider mounts MetaPixel under canTrack and RootLayout has no unguarded noscript bypass", () => {
  const root = path.resolve(__dirname, "..");
  const layoutSrc = fs.readFileSync(path.join(root, "app", "layout.tsx"), "utf8");
  const providerSrc = fs.readFileSync(
    path.join(root, "components", "analytics", "AnalyticsProvider.tsx"),
    "utf8"
  );
  const pixelSrc = fs.readFileSync(
    path.join(root, "components", "analytics", "MetaPixel.tsx"),
    "utf8"
  );
  const configSrc = fs.readFileSync(path.join(root, "next.config.ts"), "utf8");

  assert.equal(layoutSrc.includes("<MetaPixel"), false);
  assert.equal(layoutSrc.includes("facebook.com/tr"), false);
  assert.ok(providerSrc.includes("{canTrack && <MetaPixel canTrack={canTrack} />}"));
  assert.ok(pixelSrc.includes("sanitizeUrlPath"));
  assert.ok(pixelSrc.includes('strategy="afterInteractive"'));
  assert.ok(pixelSrc.includes("<Suspense fallback={null}>"));
  assert.ok(configSrc.includes("https://connect.facebook.net"));
  assert.ok(configSrc.includes("https://www.facebook.com"));
});
