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
import { Header } from "@/components/layout/Header";
import { Footer } from "@/components/layout/Footer";
import { authService } from "@/services/authService";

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

export default function ForgotPasswordPage() {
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
      setError("Please enter a valid email address.");
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await authService.forgotPassword(trimmed);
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
      const res = await authService.forgotPassword(email);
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
      const res = await authService.verifyResetOtp(email, cleanOtp);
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
      await authService.resetPassword({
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
    <div className="min-h-screen flex flex-col bg-[#F7F3EA]">
      <Header />

      <main className="flex-1 py-12 sm:py-16 flex items-center justify-center">
        <div className="max-w-md w-full mx-auto px-4 sm:px-6">
          <div className="bg-white rounded-3xl p-7 sm:p-10 border border-[#E5DFC5] shadow-xs space-y-6">
            {step !== "SUCCESS" && (
              <div className="flex items-center justify-between">
                {step === "EMAIL" ? (
                  <Link
                    href="/login"
                    className="inline-flex items-center gap-1.5 text-xs text-[#354B35] font-semibold hover:underline"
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
                    className="inline-flex items-center gap-1.5 text-xs text-[#354B35] font-semibold hover:underline cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Back</span>
                  </button>
                )}
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#8C713B]">
                  {step === "EMAIL" ? "Step 1 of 3" : step === "OTP" ? "Step 2 of 3" : "Step 3 of 3"}
                </span>
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="flex items-start gap-2.5 p-3.5 rounded-2xl bg-red-50 border border-red-200 text-xs text-red-700"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {step === "EMAIL" && (
              <>
                <div className="text-center space-y-2">
                  <div className="w-12 h-12 rounded-2xl bg-[#354B35]/10 text-[#354B35] flex items-center justify-center mx-auto">
                    <KeyRound className="w-5 h-5" />
                  </div>
                  <h1 className="font-serif text-3xl font-bold text-[#222922]">
                    Forgot Password?
                  </h1>
                  <p className="text-xs text-[#6B776A] leading-relaxed">
                    Enter your registered BentoBabu email address and we&apos;ll send a 6-digit verification code to reset your password.
                  </p>
                </div>

                <form onSubmit={handleRequestOtp} className="space-y-4">
                  <div className="space-y-1">
                    <label htmlFor="recovery-email" className="text-xs font-semibold text-[#222922]">
                      Email Address
                    </label>
                    <div className="relative">
                      <input
                        id="recovery-email"
                        type="email"
                        required
                        autoComplete="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="e.g. arjun.verma@example.com"
                        className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-[#F7F3EA] border border-[#E5DFC5] text-xs text-[#222922] focus:outline-none focus:border-[#354B35]"
                      />
                      <Mail className="w-4 h-4 text-[#8A9A86] absolute left-3.5 top-3 pointer-events-none" />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="w-full py-3.5 rounded-full bg-[#354B35] text-[#F7F3EA] text-xs font-bold shadow-md hover:bg-[#253525] disabled:opacity-50 cursor-pointer transition-all flex items-center justify-center gap-2"
                  >
                    <span>{isSubmitting ? "Sending Code..." : "Continue"}</span>
                    <ArrowRight className="w-4 h-4 text-[#B99A60]" />
                  </button>
                </form>
              </>
            )}

            {step === "OTP" && (
              <>
                <div className="text-center space-y-2">
                  <div className="w-12 h-12 rounded-2xl bg-[#354B35]/10 text-[#354B35] flex items-center justify-center mx-auto">
                    <ShieldCheck className="w-5 h-5" />
                  </div>
                  <h1 className="font-serif text-3xl font-bold text-[#222922]">
                    Verify Email Code
                  </h1>
                  <p className="text-xs text-[#6B776A] leading-relaxed">
                    {infoMessage || `Enter the 6-digit code sent to ${maskedEmail}.`}
                  </p>
                  <p className="text-xs font-semibold text-[#354B35]">
                    {maskedEmail}
                  </p>
                </div>

                <form onSubmit={handleVerifyOtp} className="space-y-4">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <label htmlFor="recovery-otp" className="font-semibold text-[#222922]">
                        6-Digit Verification Code
                      </label>
                      <span className={otpCountdown > 0 ? "text-[#354B35] font-semibold" : "text-red-600 font-semibold"}>
                        {otpCountdown > 0 ? `Expires in ${formatTimer(otpCountdown)}` : "Code expired"}
                      </span>
                    </div>
                    <input
                      id="recovery-otp"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      required
                      value={otp}
                      onChange={(e) => setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
                      placeholder="••••••"
                      className="w-full px-4 py-3 rounded-xl bg-[#F7F3EA] border border-[#E5DFC5] text-center tracking-[0.5em] font-mono text-base font-bold text-[#222922] focus:outline-none focus:border-[#354B35]"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={isSubmitting || otp.length !== 6 || otpCountdown <= 0}
                    className="w-full py-3.5 rounded-full bg-[#354B35] text-[#F7F3EA] text-xs font-bold shadow-md hover:bg-[#253525] disabled:opacity-50 cursor-pointer transition-all flex items-center justify-center gap-2"
                  >
                    <span>{isSubmitting ? "Verifying..." : "Verify OTP"}</span>
                    <ArrowRight className="w-4 h-4 text-[#B99A60]" />
                  </button>

                  <div className="text-center pt-1">
                    <button
                      type="button"
                      onClick={handleResendOtp}
                      disabled={isSubmitting || resendCooldown > 0}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#354B35] hover:underline disabled:opacity-50 disabled:no-underline cursor-pointer"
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
                <div className="text-center space-y-2">
                  <h1 className="font-serif text-3xl font-bold text-[#222922]">
                    Create New Password
                  </h1>
                  <p className="text-xs text-[#6B776A]">
                    Choose a strong password for your BentoBabu account.
                  </p>
                </div>

                <form onSubmit={handleResetPassword} className="space-y-4">
                  <div className="space-y-1">
                    <label htmlFor="new-password" className="text-xs font-semibold text-[#222922]">
                      New Password
                    </label>
                    <div className="relative">
                      <input
                        id="new-password"
                        type={showNewPassword ? "text" : "password"}
                        autoComplete="new-password"
                        required
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder="At least 8 characters"
                        className="w-full pl-10 pr-10 py-2.5 rounded-xl bg-[#F7F3EA] border border-[#E5DFC5] text-xs text-[#222922] focus:outline-none focus:border-[#354B35]"
                      />
                      <Lock className="w-4 h-4 text-[#8A9A86] absolute left-3.5 top-3 pointer-events-none" />
                      <button
                        type="button"
                        onClick={() => setShowNewPassword((prev) => !prev)}
                        aria-label={showNewPassword ? "Hide new password" : "Show new password"}
                        className="absolute right-3 top-2.5 text-[#8A9A86] hover:text-[#222922] cursor-pointer"
                      >
                        {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="confirm-password" className="text-xs font-semibold text-[#222922]">
                      Confirm Password
                    </label>
                    <div className="relative">
                      <input
                        id="confirm-password"
                        type={showConfirmPassword ? "text" : "password"}
                        autoComplete="new-password"
                        required
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Re-enter your new password"
                        className="w-full pl-10 pr-10 py-2.5 rounded-xl bg-[#F7F3EA] border border-[#E5DFC5] text-xs text-[#222922] focus:outline-none focus:border-[#354B35]"
                      />
                      <Lock className="w-4 h-4 text-[#8A9A86] absolute left-3.5 top-3 pointer-events-none" />
                      <button
                        type="button"
                        onClick={() => setShowConfirmPassword((prev) => !prev)}
                        aria-label={showConfirmPassword ? "Hide confirm password" : "Show confirm password"}
                        className="absolute right-3 top-2.5 text-[#8A9A86] hover:text-[#222922] cursor-pointer"
                      >
                        {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <div className="rounded-2xl bg-[#F7F3EA] border border-[#E5DFC5] p-3.5 space-y-1.5 text-[11px]">
                    <p className={passwordHasMinLength ? "text-emerald-700 font-semibold" : "text-[#6B776A]"}>
                      {passwordHasMinLength ? "✓" : "•"} At least 8 characters
                    </p>
                    <p className={passwordHasLetterAndNumber ? "text-emerald-700 font-semibold" : "text-[#6B776A]"}>
                      {passwordHasLetterAndNumber ? "✓" : "•"} Recommended: mix of letters and numbers
                    </p>
                    <p className={passwordsMatch ? "text-emerald-700 font-semibold" : "text-[#6B776A]"}>
                      {passwordsMatch ? "✓" : "•"} Passwords match
                    </p>
                  </div>

                  <button
                    type="submit"
                    disabled={isSubmitting || !passwordHasMinLength || !passwordsMatch}
                    className="w-full py-3.5 rounded-full bg-[#354B35] text-[#F7F3EA] text-xs font-bold shadow-md hover:bg-[#253525] disabled:opacity-50 cursor-pointer transition-all flex items-center justify-center gap-2"
                  >
                    <span>{isSubmitting ? "Resetting Password..." : "Reset Password"}</span>
                    <ArrowRight className="w-4 h-4 text-[#B99A60]" />
                  </button>
                </form>
              </>
            )}

            {step === "SUCCESS" && (
              <div className="text-center space-y-5 py-2">
                <div className="w-14 h-14 rounded-full bg-emerald-50 border border-emerald-200 flex items-center justify-center mx-auto">
                  <CheckCircle2 className="w-8 h-8 text-emerald-600" />
                </div>
                <div className="space-y-2">
                  <h1 className="font-serif text-3xl font-bold text-[#222922]">
                    Password Reset Complete
                  </h1>
                  <p className="text-xs text-[#6B776A] leading-relaxed">
                    Your BentoBabu password has been updated. Please sign in with your new password.
                  </p>
                </div>
                <Link
                  href="/login"
                  className="w-full py-3.5 rounded-full bg-[#354B35] text-[#F7F3EA] text-xs font-bold shadow-md hover:bg-[#253525] transition-all flex items-center justify-center gap-2"
                >
                  <span>Return to Customer Login</span>
                  <ArrowRight className="w-4 h-4 text-[#B99A60]" />
                </Link>
              </div>
            )}
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
}
