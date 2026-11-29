"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import {
  Mail,
  Lock,
  Eye,
  EyeOff,
  ArrowRight,
  ArrowLeft,
  CheckCircle2,
  ShieldCheck,
  KeyRound,
  AlertCircle,
  RefreshCw,
} from "lucide-react";
import { authApi } from "@/lib/api/auth.api";

type Step = "EMAIL" | "OTP" | "PASSWORD" | "SUCCESS";

function formatTimer(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function getApiErrorMessage(err: unknown, fallback: string): string {
  if (err && typeof err === "object" && "response" in err) {
    const resp = (err as { response?: { data?: { message?: string } } }).response;
    if (resp?.data?.message) return resp.data.message;
  }
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

export default function DeliveryForgotPasswordPage() {
  const [step, setStep] = useState<Step>("EMAIL");
  const [email, setEmail] = useState("");
  const [maskedEmail, setMaskedEmail] = useState("");
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [otp, setOtp] = useState("");
  const [resetToken, setResetToken] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [otpCountdown, setOtpCountdown] = useState(0);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (step !== "OTP") return undefined;
    const timer = setInterval(() => {
      setOtpCountdown((prev) => (prev > 0 ? prev - 1 : 0));
      setResendCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [step]);

  const handleRequestOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setError(null);

    const trimmed = email.trim().toLowerCase();
    if (!trimmed || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setError("Please enter a valid registered email address.");
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await authApi.forgotPassword(trimmed);
      setEmail(trimmed);
      setMaskedEmail(res.maskedEmail);
      setInfoMessage(res.message);
      setOtpCountdown(res.expiresInSeconds);
      setResendCooldown(res.resendCooldownSeconds);
      setOtp("");
      setStep("OTP");
    } catch (err) {
      setError(getApiErrorMessage(err, "Unable to send verification code. Please try again."));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResendOtp = async () => {
    if (isSubmitting || resendCooldown > 0) return;
    setError(null);
    setIsSubmitting(true);
    try {
      const res = await authApi.forgotPassword(email);
      setMaskedEmail(res.maskedEmail);
      setInfoMessage(res.message);
      setOtpCountdown(res.expiresInSeconds);
      setResendCooldown(res.resendCooldownSeconds);
      setOtp("");
    } catch (err) {
      setError(getApiErrorMessage(err, "Unable to resend verification code right now."));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setError(null);

    if (otpCountdown <= 0) {
      setError("Verification code has expired. Please request a new code.");
      return;
    }

    const cleanOtp = otp.trim();
    if (!/^\d{6}$/.test(cleanOtp)) {
      setError("Please enter the 6-digit verification code sent to your email.");
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await authApi.verifyResetOtp(email, cleanOtp);
      setResetToken(res.resetToken);
      setStep("PASSWORD");
    } catch (err) {
      setError(getApiErrorMessage(err, "Invalid or expired verification code."));
    } finally {
      setIsSubmitting(false);
    }
  };

  const passwordHasMinLength = newPassword.length >= 8;
  const passwordHasLetterAndNumber = /[A-Za-z]/.test(newPassword) && /\d/.test(newPassword);
  const passwordsMatch = newPassword.length > 0 && newPassword === confirmPassword;

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setError(null);

    if (!passwordHasMinLength) {
      setError("Password must be at least 8 characters long.");
      return;
    }
    if (!passwordsMatch) {
      setError("Passwords do not match.");
      return;
    }

    setIsSubmitting(true);
    try {
      await authApi.resetPassword({
        email,
        resetToken,
        newPassword,
        confirmPassword,
      });
      setStep("SUCCESS");
    } catch (err) {
      setError(getApiErrorMessage(err, "Unable to reset password. Please try again."));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col justify-center py-10 px-4 sm:px-6 lg:px-8 bg-gradient-to-b from-[#FBF9F6] via-[#F5EFE6] to-[#FBF9F6]">
      <div className="sm:mx-auto sm:w-full sm:max-w-md space-y-3 text-center">
        <div className="w-16 h-16 rounded-3xl bg-gradient-to-tr from-[#C86D51] to-[#D9532F] text-white flex items-center justify-center font-bold text-2xl mx-auto shadow-md">
          B
        </div>
        <h2 className="font-bold text-xl text-[#241C1A] tracking-tight">
          BentoBabu Delivery Partner
        </h2>
        <p className="text-xs text-gray-500">Account Password Recovery</p>
      </div>

      <div className="mt-6 sm:mx-auto sm:w-full sm:max-w-md">
        <div className="bg-white py-8 px-6 sm:px-8 shadow-xl rounded-3xl border border-[#EBE3DA] space-y-6">
          {step !== "SUCCESS" && (
            <div className="flex items-center justify-between">
              {step === "EMAIL" ? (
                <Link
                  href="/login"
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#C86D51] hover:underline"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back to Login</span>
                </Link>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setStep(step === "PASSWORD" ? "OTP" : "EMAIL");
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#C86D51] hover:underline cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back</span>
                </button>
              )}
              <span className="text-[11px] font-bold uppercase tracking-wider text-gray-400">
                {step === "EMAIL" ? "Step 1 of 3" : step === "OTP" ? "Step 2 of 3" : "Step 3 of 3"}
              </span>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="p-3.5 rounded-2xl bg-red-50 border border-red-200 text-xs text-red-700 flex items-start gap-2.5"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {step === "EMAIL" && (
            <>
              <div className="text-center space-y-1.5">
                <div className="w-12 h-12 rounded-2xl bg-[#FFF5F1] text-[#C86D51] flex items-center justify-center mx-auto">
                  <KeyRound className="w-5 h-5" />
                </div>
                <h1 className="font-bold text-2xl text-[#241C1A]">Forgot Password?</h1>
                <p className="text-xs text-gray-600 leading-relaxed">
                  Enter your registered Delivery Partner email address to receive a 6-digit verification code.
                </p>
              </div>

              <form onSubmit={handleRequestOtp} className="space-y-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="delivery-recovery-email"
                    className="block text-xs font-bold text-gray-700 uppercase tracking-wider"
                  >
                    Registered Email
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-gray-400 absolute left-3.5 top-3.5 pointer-events-none" />
                    <input
                      id="delivery-recovery-email"
                      type="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="agent@bentobabu.com"
                      className="w-full pl-10 pr-4 py-3 rounded-2xl border border-gray-300 bg-[#FBF9F6] focus:bg-white focus:border-[#C86D51] text-xs sm:text-sm text-[#241C1A] focus:outline-none focus:ring-2 focus:ring-[#C86D51]/30 transition-all"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full py-3.5 rounded-2xl bg-[#C86D51] text-white font-bold text-xs sm:text-sm hover:bg-[#B35D42] transition-all shadow-md disabled:opacity-50 flex items-center justify-center gap-2 cursor-pointer"
                >
                  <span>{isSubmitting ? "Sending Code..." : "Continue"}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </form>
            </>
          )}

          {step === "OTP" && (
            <>
              <div className="text-center space-y-1.5">
                <div className="w-12 h-12 rounded-2xl bg-[#FFF5F1] text-[#C86D51] flex items-center justify-center mx-auto">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <h1 className="font-bold text-2xl text-[#241C1A]">Verify Email Code</h1>
                <p className="text-xs text-gray-600 leading-relaxed">
                  {infoMessage || `Enter the 6-digit code sent to ${maskedEmail}.`}
                </p>
                <p className="text-xs font-bold text-[#C86D51]">{maskedEmail}</p>
              </div>

              <form onSubmit={handleVerifyOtp} className="space-y-4">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <label
                      htmlFor="delivery-recovery-otp"
                      className="font-bold text-gray-700 uppercase tracking-wider"
                    >
                      6-Digit Code
                    </label>
                    <span className={otpCountdown > 0 ? "text-[#C86D51] font-semibold" : "text-red-600 font-semibold"}>
                      {otpCountdown > 0 ? `Expires in ${formatTimer(otpCountdown)}` : "Code expired"}
                    </span>
                  </div>
                  <input
                    id="delivery-recovery-otp"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    required
                    value={otp}
                    onChange={(e) => setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    placeholder="••••••"
                    className="w-full px-4 py-3 rounded-2xl border border-gray-300 bg-[#FBF9F6] focus:bg-white focus:border-[#C86D51] text-center tracking-[0.5em] font-mono text-base font-bold text-[#241C1A] focus:outline-none focus:ring-2 focus:ring-[#C86D51]/30 transition-all"
                  />
                </div>

                <button
                  type="submit"
                  disabled={isSubmitting || otp.length !== 6 || otpCountdown <= 0}
                  className="w-full py-3.5 rounded-2xl bg-[#C86D51] text-white font-bold text-xs sm:text-sm hover:bg-[#B35D42] transition-all shadow-md disabled:opacity-50 flex items-center justify-center gap-2 cursor-pointer"
                >
                  <span>{isSubmitting ? "Verifying..." : "Verify OTP"}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>

                <div className="text-center">
                  <button
                    type="button"
                    onClick={handleResendOtp}
                    disabled={isSubmitting || resendCooldown > 0}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#C86D51] hover:underline disabled:opacity-50 disabled:no-underline cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>
                      {resendCooldown > 0 ? `Resend OTP in ${resendCooldown}s` : "Resend OTP"}
                    </span>
                  </button>
                </div>
              </form>
            </>
          )}

          {step === "PASSWORD" && (
            <>
              <div className="text-center space-y-1.5">
                <h1 className="font-bold text-2xl text-[#241C1A]">Create New Password</h1>
                <p className="text-xs text-gray-600">
                  Set a new password for your Delivery Partner account.
                </p>
              </div>

              <form onSubmit={handleResetPassword} className="space-y-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="delivery-new-password"
                    className="block text-xs font-bold text-gray-700 uppercase tracking-wider"
                  >
                    New Password
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-gray-400 absolute left-3.5 top-3.5 pointer-events-none" />
                    <input
                      id="delivery-new-password"
                      type={showNewPassword ? "text" : "password"}
                      autoComplete="new-password"
                      required
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="At least 8 characters"
                      className="w-full pl-10 pr-11 py-3 rounded-2xl border border-gray-300 bg-[#FBF9F6] focus:bg-white focus:border-[#C86D51] text-xs sm:text-sm text-[#241C1A] focus:outline-none focus:ring-2 focus:ring-[#C86D51]/30 transition-all"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPassword((prev) => !prev)}
                      aria-label={showNewPassword ? "Hide new password" : "Show new password"}
                      className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-gray-400 hover:text-gray-700 cursor-pointer"
                    >
                      {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="delivery-confirm-password"
                    className="block text-xs font-bold text-gray-700 uppercase tracking-wider"
                  >
                    Confirm Password
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-gray-400 absolute left-3.5 top-3.5 pointer-events-none" />
                    <input
                      id="delivery-confirm-password"
                      type={showConfirmPassword ? "text" : "password"}
                      autoComplete="new-password"
                      required
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter your new password"
                      className="w-full pl-10 pr-11 py-3 rounded-2xl border border-gray-300 bg-[#FBF9F6] focus:bg-white focus:border-[#C86D51] text-xs sm:text-sm text-[#241C1A] focus:outline-none focus:ring-2 focus:ring-[#C86D51]/30 transition-all"
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPassword((prev) => !prev)}
                      aria-label={showConfirmPassword ? "Hide confirm password" : "Show confirm password"}
                      className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-gray-400 hover:text-gray-700 cursor-pointer"
                    >
                      {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div className="rounded-2xl bg-[#FBF9F6] border border-[#EBE3DA] p-3.5 space-y-1.5 text-[11px]">
                  <p className={passwordHasMinLength ? "text-emerald-700 font-semibold" : "text-gray-500"}>
                    {passwordHasMinLength ? "✓" : "•"} At least 8 characters
                  </p>
                  <p className={passwordHasLetterAndNumber ? "text-emerald-700 font-semibold" : "text-gray-500"}>
                    {passwordHasLetterAndNumber ? "✓" : "•"} Recommended: mix of letters and numbers
                  </p>
                  <p className={passwordsMatch ? "text-emerald-700 font-semibold" : "text-gray-500"}>
                    {passwordsMatch ? "✓" : "•"} Passwords match
                  </p>
                </div>

                <button
                  type="submit"
                  disabled={isSubmitting || !passwordHasMinLength || !passwordsMatch}
                  className="w-full py-3.5 rounded-2xl bg-[#C86D51] text-white font-bold text-xs sm:text-sm hover:bg-[#B35D42] transition-all shadow-md disabled:opacity-50 flex items-center justify-center gap-2 cursor-pointer"
                >
                  <span>{isSubmitting ? "Resetting Password..." : "Reset Password"}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </form>
            </>
          )}

          {step === "SUCCESS" && (
            <div className="text-center space-y-5 py-2">
              <div className="w-14 h-14 rounded-full bg-emerald-50 border border-emerald-200 flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-8 h-8 text-emerald-600" />
              </div>
              <div className="space-y-1.5">
                <h1 className="font-bold text-2xl text-[#241C1A]">Password Reset Complete</h1>
                <p className="text-xs text-gray-600 leading-relaxed">
                  Your Delivery Partner password has been updated. Please sign in with your new password.
                </p>
              </div>
              <Link
                href="/login"
                className="w-full py-3.5 rounded-2xl bg-[#C86D51] text-white font-bold text-xs sm:text-sm hover:bg-[#B35D42] transition-all shadow-md flex items-center justify-center gap-2"
              >
                <span>Return to Partner Login</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
