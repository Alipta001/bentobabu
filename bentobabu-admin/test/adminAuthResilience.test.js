/**
 * BentoBabu Admin — Auth Resilience & Transient Error Regression Suite
 */

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const Module = require("module");
const ts = require("typescript");
const axios = require("axios");

const ROOT = path.resolve(__dirname, "..");

function transpileTs(filePath) {
  const source = fs.readFileSync(filePath, "utf8");
  return ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
      jsx: ts.JsxEmit.React,
    },
    fileName: filePath,
  }).outputText;
}

function createStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
  };
}

async function runTests() {
  console.log("\n================================================================");
  console.log("   BENTO BABU ADMIN — AUTH RESILIENCE REGRESSION SUITE          ");
  console.log("================================================================\n");

  const storage = createStorage();
  const redirectUrls = [];
  const broadcastMessages = [];

  const MockBroadcastChannel = class {
    constructor() {}
    postMessage(msg) {
      broadcastMessages.push(msg);
    }
  };
  global.BroadcastChannel = MockBroadcastChannel;
  global.window = {
    location: {
      pathname: "/orders",
      replace: (url) => redirectUrls.push(url),
    },
    BroadcastChannel: MockBroadcastChannel,
    addEventListener: () => {},
  };
  global.document = {
    cookie: "bb_csrf_token=test_csrf_token_123",
  };
  global.localStorage = storage;

  let lockBehavior = "normal";
  global.navigator = {
    locks: {
      request: async (_name, optsOrCb, maybeCb) => {
        const cb = typeof optsOrCb === "function" ? optsOrCb : maybeCb;
        if (lockBehavior === "abort") {
          const err = new Error("The lock request was aborted.");
          err.name = "AbortError";
          throw err;
        }
        return cb();
      },
    },
  };

  // Custom module loader for @/ aliases & transpiling TS
  const origLoad = Module._load;
  const loadedModules = {};

  function loadTsModule(relPath) {
    const absPath = path.join(ROOT, relPath);
    if (loadedModules[absPath]) return loadedModules[absPath].exports;
    const mod = new Module(absPath);
    mod.filename = absPath;
    mod.paths = Module._nodeModulePaths(path.dirname(absPath));
    loadedModules[absPath] = mod;
    const code = transpileTs(absPath);
    mod._compile(code, absPath);
    return mod.exports;
  }

  Module._load = function (request, parent, isMain) {
    if (request === "@/api/axios/axios") {
      return loadTsModule("api/axios/axios.ts");
    }
    if (request === "@/api/endPoints/endPoints") {
      return loadTsModule("api/endPoints/endPoints.ts");
    }
    if (request.startsWith("@/services/")) {
      return {};
    }
    if (request === "@/types") {
      return {};
    }
    if (request === "@tanstack/react-query") {
      return {
        useQuery: (opts) => opts,
        useMutation: (opts) => opts,
        useQueryClient: () => ({ invalidateQueries: () => {} }),
      };
    }
    return origLoad.call(this, request, parent, isMain);
  };

  const axiosMod = loadTsModule("api/axios/axios.ts");
  const authServiceMod = loadTsModule("services/authService.ts");
  const queriesMod = loadTsModule("hooks/useAdminQueries.ts");

  const { adminApiClient, isTransientAuthPaused, clearTransientAuthBackoff, onAuthFailure } = axiosMod;
  const { adminAuthService } = authServiceMod;
  const { createAuthAwareRefetchInterval } = queriesMod;

  let authFailureCount = 0;
  onAuthFailure(() => {
    authFailureCount++;
  });

  // Control axios adapter for adminApiClient & global axios.post (/auth/refresh)
  let handler = async () => ({ status: 200, data: { success: true } });
  adminApiClient.defaults.adapter = async (config) => {
    const res = await handler(config);
    if (res.status >= 400) {
      const err = new axios.AxiosError(res.message || `Request failed with status ${res.status}`, res.code || "ERR_BAD_RESPONSE", config, {}, {
        status: res.status,
        data: res.data || { message: res.message },
        headers: {},
        config,
      });
      throw err;
    }
    return { status: res.status, data: res.data, headers: {}, config };
  };

  let refreshHandler = async () => ({ status: 200, data: { success: true } });
  const origAxiosPost = axios.post;
  axios.post = async (url, data, config) => {
    if (String(url).includes("/auth/refresh")) {
      const res = await refreshHandler(url, data, config);
      if (res.status >= 400) {
        const err = new axios.AxiosError(res.message || `Refresh failed ${res.status}`, res.code || "ERR_BAD_RESPONSE", config, {}, {
          status: res.status,
          data: res.data || { message: res.message },
          headers: {},
          config,
        });
        throw err;
      }
      return { status: res.status, data: res.data, headers: {}, config };
    }
    return origAxiosPost(url, data, config);
  };

  let passed = 0;
  async function test(name, fn) {
    redirectUrls.length = 0;
    broadcastMessages.length = 0;
    authFailureCount = 0;
    lockBehavior = "normal";
    clearTransientAuthBackoff();
    storage.setItem("bb_admin_user", JSON.stringify({ id: "1", name: "Admin", email: "a@b.com", role: "ADMIN" }));
    await fn();
    console.log(`✅ [PASS] ${name}`);
    passed++;
  }

  try {
    await test("1. Admin Axios timeout aligned to 25000ms", async () => {
      assert.strictEqual(adminApiClient.defaults.timeout, 25000);
      assert.strictEqual(adminApiClient.defaults.withCredentials, true);
    });

    await test("2. getMe() receiving 502 throws transient error and preserves session", async () => {
      handler = async () => ({ status: 502, message: "Bad Gateway" });
      let caught = null;
      try {
        await adminAuthService.getMe();
      } catch (e) {
        caught = e;
      }
      assert.ok(caught, "getMe() must throw on 502 instead of returning null");
      assert.strictEqual(caught.isTransientAuthError, true);
      assert.strictEqual(caught.isDefinitiveAuthError, false);
      assert.ok(storage.getItem("bb_admin_user"), "bb_admin_user must remain intact");
      assert.strictEqual(redirectUrls.length, 0);
    });

    await test("3. getMe() receiving 429 throws transient error and preserves session", async () => {
      handler = async () => ({ status: 429, message: "Too Many Requests" });
      let caught = null;
      try {
        await adminAuthService.getMe();
      } catch (e) {
        caught = e;
      }
      assert.ok(caught);
      assert.strictEqual(caught.isTransientAuthError, true);
      assert.ok(storage.getItem("bb_admin_user"));
      assert.strictEqual(redirectUrls.length, 0);
    });

    await test("4. Network error and Axios timeout do not clear Admin session", async () => {
      adminApiClient.defaults.adapter = async (config) => {
        throw new axios.AxiosError("timeout of 25000ms exceeded", "ECONNABORTED", config);
      };
      let caughtTimeout = null;
      try {
        await adminAuthService.getMe();
      } catch (e) {
        caughtTimeout = e;
      }
      assert.ok(caughtTimeout);
      assert.strictEqual(caughtTimeout.isTransientAuthError, true);
      assert.ok(storage.getItem("bb_admin_user"));
      assert.strictEqual(redirectUrls.length, 0);

      // Restore mock adapter
      adminApiClient.defaults.adapter = async (config) => {
        const res = await handler(config);
        if (res.status >= 400) {
          throw new axios.AxiosError(res.message || `Status ${res.status}`, res.code || "ERR_BAD_RESPONSE", config, {}, {
            status: res.status,
            data: res.data || { message: res.message },
            headers: {},
            config,
          });
        }
        return { status: res.status, data: res.data, headers: {}, config };
      };
    });

    await test("5. Web Lock timeout (AbortError) does not trigger logout or redirect", async () => {
      lockBehavior = "abort";
      handler = async () => ({ status: 401, message: "Access token expired" });
      let caught = null;
      try {
        await adminApiClient.get("/admin/orders");
      } catch (e) {
        caught = e;
      }
      assert.ok(caught);
      assert.strictEqual(caught.isTransientAuthError, true);
      assert.strictEqual(redirectUrls.length, 0);
      assert.strictEqual(broadcastMessages.length, 0);
      assert.strictEqual(isTransientAuthPaused(), true);
    });

    await test("6. Refresh 429 / 502 does not broadcast SESSION_EXPIRED or redirect", async () => {
      handler = async () => ({ status: 401, message: "Access token expired" });
      refreshHandler = async () => ({ status: 429, message: "Too many refresh attempts" });
      let caught = null;
      try {
        await adminApiClient.get("/admin/kpis");
      } catch (e) {
        caught = e;
      }
      assert.ok(caught);
      assert.strictEqual(caught.isTransientAuthError, true);
      assert.strictEqual(redirectUrls.length, 0);
      assert.strictEqual(broadcastMessages.length, 0);
      assert.strictEqual(authFailureCount, 0);
      assert.ok(storage.getItem("bb_admin_user"));
      assert.strictEqual(isTransientAuthPaused(), true);
    });

    await test("7. Concurrent 401 polling requests share ONE coordinated refresh and retry", async () => {
      let refreshCalls = 0;
      let attemptMap = { "/admin/kpis": 0, "/admin/orders": 0, "/admin/delivery": 0 };
      handler = async (config) => {
        attemptMap[config.url] = (attemptMap[config.url] || 0) + 1;
        if (attemptMap[config.url] === 1) {
          return { status: 401, message: "Expired" };
        }
        return { status: 200, data: { ok: true, url: config.url } };
      };
      refreshHandler = async () => {
        refreshCalls++;
        await new Promise((r) => setTimeout(r, 30));
        return { status: 200, data: { success: true } };
      };

      const results = await Promise.all([
        adminApiClient.get("/admin/kpis"),
        adminApiClient.get("/admin/orders"),
        adminApiClient.get("/admin/delivery"),
      ]);
      assert.strictEqual(refreshCalls, 1, "Concurrent 401s must share one refresh call");
      assert.strictEqual(results.length, 3);
      assert.strictEqual(isTransientAuthPaused(), false);
    });

    await test("8. Polling backs off during transient auth failure and resumes after recovery", async () => {
      const intervalFn = createAuthAwareRefetchInterval(8000);
      assert.strictEqual(intervalFn({ state: { error: null } }), 8000);

      axiosMod.markTransientAuthBackoff(30000);
      assert.strictEqual(intervalFn({ state: { error: null } }), 30000);

      clearTransientAuthBackoff();
      assert.strictEqual(intervalFn({ state: { error: { isTransientAuthError: true } } }), 30000);
      assert.strictEqual(intervalFn({ state: { error: { isTransientAuthError: false } } }), false);
      assert.strictEqual(intervalFn({ state: { error: null } }), 8000);
    });

    await test("9. Definitive invalid refresh token (401) logs out and redirects to /login", async () => {
      handler = async () => ({ status: 401, message: "Access token expired" });
      refreshHandler = async () => ({ status: 401, message: "Session has been revoked" });
      let caught = null;
      try {
        await adminAuthService.getMe();
      } catch (e) {
        caught = e;
      }
      assert.strictEqual(caught, null, "getMe() returns null on definitive 401");
      assert.strictEqual(storage.getItem("bb_admin_user"), null, "bb_admin_user must be cleared");
      assert.strictEqual(authFailureCount > 0, true);
      assert.ok(broadcastMessages.some((m) => m.type === "SESSION_EXPIRED"));
      assert.deepStrictEqual(redirectUrls, ["/login"]);
    });

    await test("10. AdminAuthContext preserves cached admin on transient retry exhaustion and supports retry", async () => {
      const ctxSrc = fs.readFileSync(path.join(ROOT, "context", "AdminAuthContext.tsx"), "utf8");
      assert.ok(ctxSrc.includes("onAuthFailure"), "AdminAuthContext must subscribe to onAuthFailure");
      assert.ok(ctxSrc.includes("adminRef.current"), "AdminAuthContext must preserve existing admin on transient error");
      assert.ok(ctxSrc.includes("transientRetryCountRef"), "AdminAuthContext must bound initial mount retries");
      assert.ok(ctxSrc.includes('"verification_error"'), "Transient exhaustion must enter verification_error, not unauthenticated");
      assert.ok(ctxSrc.includes("setAdmin(cachedAdmin)"), "Transient exhaustion must preserve cachedAdmin");
      assert.ok(ctxSrc.includes("retryVerification"), "AdminAuthContext must expose retryVerification");
    });

    await test("11. AdminShell gates protected children while loading and during verification_error", async () => {
      const shellSrc = fs.readFileSync(path.join(ROOT, "components", "layout", "AdminShell.tsx"), "utf8");
      assert.ok(shellSrc.includes("isLoading ?"), "AdminShell must render loading skeleton while isLoading");
      assert.ok(shellSrc.includes('status === "verification_error"'), "AdminShell must render recoverable retry panel on verification_error");
      assert.ok(shellSrc.includes("isAuthorized ?"), "AdminShell must only mount protected children when isAuthorized");
      assert.ok(shellSrc.includes('if (status === "unauthenticated")'), "AdminShell must redirect only on definitive unauthenticated state");
    });

    await test("12. Reload with expired access token + valid refresh token restores session via single refresh", async () => {
      let meCalls = 0;
      let refreshCalls = 0;
      handler = async (config) => {
        if (config.url === "/auth/me") {
          meCalls++;
          if (meCalls === 1) return { status: 401, message: "Access token expired" };
          return {
            status: 200,
            data: { success: true, data: { user: { id: "1", name: "Admin", email: "a@b.com", role: "ADMIN" } } },
          };
        }
        return { status: 200, data: { success: true } };
      };
      refreshHandler = async () => {
        refreshCalls++;
        return { status: 200, data: { success: true } };
      };

      const user = await adminAuthService.getMe();
      assert.ok(user && user.role === "ADMIN");
      assert.strictEqual(refreshCalls, 1);
      assert.strictEqual(meCalls, 2);
      assert.strictEqual(redirectUrls.length, 0);
    });

    console.log(`\n================================================================`);
    console.log(`ADMIN AUTH RESILIENCE SUMMARY: ${passed} PASSED, 0 FAILED`);
    console.log(`================================================================\n`);
  } finally {
    Module._load = origLoad;
    axios.post = origAxiosPost;
  }
}

runTests().catch((err) => {
  console.error("ADMIN AUTH RESILIENCE TEST FAILURE:", err);
  process.exit(1);
});
