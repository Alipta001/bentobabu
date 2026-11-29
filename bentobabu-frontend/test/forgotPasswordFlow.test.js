/**
 * BentoBabu Customer Frontend — Forgot Password Flow Verification Suite
 */

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");

const loginSrc = fs.readFileSync(path.join(ROOT, "app", "login", "page.tsx"), "utf8");
const endpointsSrc = fs.readFileSync(path.join(ROOT, "api", "endPoints", "endPoints.ts"), "utf8");
const authServiceSrc = fs.readFileSync(path.join(ROOT, "services", "authService.ts"), "utf8");
const forgotSrc = fs.readFileSync(path.join(ROOT, "app", "forgot-password", "page.tsx"), "utf8");

assert.ok(loginSrc.includes('href="/forgot-password"'), "Customer login must link to /forgot-password");
assert.ok(endpointsSrc.includes('FORGOT_PASSWORD: "/auth/forgot-password"'));
assert.ok(endpointsSrc.includes('VERIFY_RESET_OTP: "/auth/verify-reset-otp"'));
assert.ok(endpointsSrc.includes('RESET_PASSWORD: "/auth/reset-password"'));

assert.ok(authServiceSrc.includes('accountType: "CUSTOMER"'), "Customer authService must always send CUSTOMER");
assert.ok(!authServiceSrc.includes('accountType: "DELIVERY"'), "Customer authService must never send DELIVERY");

assert.ok(forgotSrc.includes("Forgot Password?"), "Must render Forgot Password? heading");
assert.ok(forgotSrc.includes("otpCountdown"), "Must include 5-minute OTP countdown");
assert.ok(forgotSrc.includes("resendCooldown"), "Must include resend cooldown");
assert.ok(forgotSrc.includes("showNewPassword") && forgotSrc.includes("showConfirmPassword"), "Must include show/hide password controls");
assert.ok(forgotSrc.includes("passwordHasMinLength") && forgotSrc.includes("passwordsMatch"), "Must include password validation feedback");
assert.ok(forgotSrc.includes('href="/login"'), "Must include return to Customer Login");
assert.ok(forgotSrc.includes("sm:"), "Must include responsive breakpoints");

console.log("PASS: Customer Frontend forgot-password flow checks passed.");
