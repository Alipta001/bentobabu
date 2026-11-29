/**
 * BentoBabu Delivery Partner Frontend — Forgot Password Flow Verification Suite
 */

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");

const loginSrc = fs.readFileSync(path.join(ROOT, "app", "login", "page.tsx"), "utf8");
const authApiSrc = fs.readFileSync(path.join(ROOT, "lib", "api", "auth.api.ts"), "utf8");
const forgotSrc = fs.readFileSync(path.join(ROOT, "app", "forgot-password", "page.tsx"), "utf8");

assert.ok(loginSrc.includes('href="/forgot-password"'), "Delivery login must link to /forgot-password");
assert.ok(authApiSrc.includes('"/auth/forgot-password"'));
assert.ok(authApiSrc.includes('"/auth/verify-reset-otp"'));
assert.ok(authApiSrc.includes('"/auth/reset-password"'));
assert.ok(authApiSrc.includes('accountType: "DELIVERY"'), "Delivery authApi must always send DELIVERY");
assert.ok(!authApiSrc.includes('accountType: "CUSTOMER"'), "Delivery authApi must never send CUSTOMER");

assert.ok(forgotSrc.includes("Forgot Password?"), "Must render Forgot Password? heading");
assert.ok(forgotSrc.includes("otpCountdown"), "Must include 5-minute OTP countdown");
assert.ok(forgotSrc.includes("resendCooldown"), "Must include resend cooldown");
assert.ok(forgotSrc.includes("showNewPassword") && forgotSrc.includes("showConfirmPassword"), "Must include show/hide password controls");
assert.ok(forgotSrc.includes("passwordHasMinLength") && forgotSrc.includes("passwordsMatch"), "Must include password validation feedback");
assert.ok(forgotSrc.includes('href="/login"'), "Must include return to Partner Login");
assert.ok(forgotSrc.includes("sm:"), "Must include responsive breakpoints");

console.log("PASS: Delivery Partner Frontend forgot-password flow checks passed.");
