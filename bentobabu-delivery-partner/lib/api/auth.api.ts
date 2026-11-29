import apiClient, { clearCsrfToken, bumpAuthGeneration } from "./axios";
import { User } from "@/types";

export interface LoginPayload {
  identifier: string;
  password: string;
}

export interface AuthResponse {
  success: boolean;
  message?: string;
  data: {
    user: User;
  };
}

export const authApi = {
  async login(payload: LoginPayload): Promise<User> {
    const response = await apiClient.post<AuthResponse>("/auth/login", {
      identifier: payload.identifier.trim(),
      password: payload.password,
    });

    const user = response.data?.data?.user;
    if (!user) {
      throw new Error("Invalid response from server: user details missing.");
    }

    if (user.role !== "DELIVERY") {
      // Role Guard: Reject non-delivery roles immediately
      await apiClient.post("/auth/logout").catch(() => {});
      throw new Error(
        `Access Denied: Account role '${user.role}' is not authorized for the Delivery Partner Dashboard.`
      );
    }

    if (typeof window !== "undefined") {
      localStorage.setItem("bb_delivery_user", JSON.stringify(user));
    }

    bumpAuthGeneration();

    return user;
  },

  async getMe(): Promise<User | null> {
    try {
      const response = await apiClient.get<AuthResponse>("/auth/me");
      const user = response.data?.data?.user;
      if (!user) return null;

      if (user.role !== "DELIVERY") {
        await apiClient.post("/auth/logout").catch(() => {});
        if (typeof window !== "undefined") {
          localStorage.removeItem("bb_delivery_user");
        }
        return null;
      }

      if (typeof window !== "undefined") {
        localStorage.setItem("bb_delivery_user", JSON.stringify(user));
      }

      return user;
    } catch {
      return null;
    }
  },

  async logout(): Promise<void> {
    bumpAuthGeneration();
    try {
      await apiClient.post("/auth/logout");
    } finally {
      clearCsrfToken();
      if (typeof window !== "undefined") {
        localStorage.removeItem("bb_delivery_user");
      }
    }
  },

  async updateProfile(updates: { name?: string; phone?: string }): Promise<User> {
    const response = await apiClient.patch<AuthResponse>("/auth/profile", updates);
    const updatedUser = response.data?.data?.user;
    if (typeof window !== "undefined" && updatedUser) {
      localStorage.setItem("bb_delivery_user", JSON.stringify(updatedUser));
    }
    return updatedUser;
  },

  async forgotPassword(email: string): Promise<{
    maskedEmail: string;
    expiresInSeconds: number;
    resendCooldownSeconds: number;
    message: string;
  }> {
    const cleanEmail = email.trim().toLowerCase();
    const response = await apiClient.post<{
      success: boolean;
      message?: string;
      data?: {
        expiresInSeconds: number;
        resendCooldownSeconds: number;
      };
    }>("/auth/forgot-password", {
      email: cleanEmail,
      accountType: "DELIVERY",
    });
    const data = response.data?.data;
    const [localPart, domainPart] = cleanEmail.split("@");
    const localMasked =
      localPart && domainPart
        ? `${localPart.slice(0, 2)}${"*".repeat(Math.max(1, localPart.length - 2))}@${domainPart}`
        : cleanEmail;
    return {
      maskedEmail: localMasked,
      expiresInSeconds: data?.expiresInSeconds || 300,
      resendCooldownSeconds: data?.resendCooldownSeconds || 60,
      message:
        response.data?.message ||
        "If an eligible account exists for this email, a 6-digit verification code has been sent.",
    };
  },

  async verifyResetOtp(
    email: string,
    otp: string
  ): Promise<{ resetToken: string; expiresInSeconds: number }> {
    const response = await apiClient.post<{
      success: boolean;
      data?: { resetToken: string; expiresInSeconds: number };
    }>("/auth/verify-reset-otp", {
      email: email.trim().toLowerCase(),
      otp: otp.trim(),
      accountType: "DELIVERY",
    });
    if (!response.data?.data?.resetToken) {
      throw new Error("Verification succeeded without a reset token.");
    }
    return response.data.data;
  },

  async resetPassword(payload: {
    email: string;
    resetToken: string;
    newPassword: string;
    confirmPassword: string;
  }): Promise<{ message: string }> {
    const response = await apiClient.post<{ success: boolean; message?: string }>(
      "/auth/reset-password",
      {
        email: payload.email.trim().toLowerCase(),
        accountType: "DELIVERY",
        resetToken: payload.resetToken,
        newPassword: payload.newPassword,
        confirmPassword: payload.confirmPassword,
      }
    );
    return {
      message:
        response.data?.message ||
        "Password has been reset successfully. Please sign in with your new password.",
    };
  },
};
