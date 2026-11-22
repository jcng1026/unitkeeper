import { useQuery } from "@tanstack/react-query";
import { ApiError, api } from "./client.ts";

export interface Me {
  id: string;
  email: string;
  displayName: string;
  role: "admin" | "agent";
  language: "en" | "zh-CN";
}

export const meKey = ["me"] as const;

/** The signed-in user, or null when nobody is signed in. Other errors (network, server) stay errors. */
export function useMe() {
  return useQuery({
    queryKey: meKey,
    queryFn: async () => {
      try {
        return (await api<{ user: Me }>("GET", "/me")).user;
      } catch (err) {
        if (err instanceof ApiError && (err.status === 401 || err.code === "TOTP_REQUIRED")) return null;
        throw err;
      }
    },
    retry: false,
    staleTime: 60_000,
  });
}

export const authApi = {
  /**
   * Step 1. `totpRequired` → the code step; neither → signed in (trusted device);
   * `enrolmentRequired` → an Admin reset this user's 2FA, set it up again with the QR code in `totp`.
   */
  login: (email: string, password: string) =>
    api<{ totpRequired: boolean; enrolmentRequired?: boolean; totp?: { qr: string; secret: string } }>(
      "POST",
      "/auth/login",
      { email, password },
    ),
  loginCode: (input: { code?: string; recoveryCode?: string; trustDevice: boolean }) =>
    api<{ csrfToken: string }>("POST", "/auth/login/totp", input),
  logout: () => api<void>("POST", "/auth/logout"),
  checkInvitation: (token: string) =>
    api<{ invitation: { email: string; displayName: string; role: string; language: "en" | "zh-CN" } }>(
      "GET",
      `/auth/invitations/${encodeURIComponent(token)}`,
    ),
  acceptInvitation: (token: string, password: string) =>
    api<{ totp: { qr: string; secret: string } }>(
      "POST",
      `/auth/invitations/${encodeURIComponent(token)}/accept`,
      { password },
    ),
  enrol: (code: string) => api<{ recoveryCodes: string[] }>("POST", "/auth/totp/enrol", { code }),
  requestReset: (email: string) => api<{ accepted: true }>("POST", "/auth/password-reset", { email }),
  checkReset: (token: string) =>
    api<{ valid: true }>("GET", `/auth/password-reset/${encodeURIComponent(token)}`),
  /** US-05: save the signed-in user's own language. */
  updateMe: (language: "en" | "zh-CN") => api<{ user: Me }>("PATCH", "/me", { language }),
  confirmReset: (token: string, password: string) =>
    api<void>("POST", `/auth/password-reset/${encodeURIComponent(token)}`, { password }),
};
