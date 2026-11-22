import { useQuery } from "@tanstack/react-query";
import { api } from "./client.ts";

export type Role = "admin" | "agent";

export interface UserRow {
  id: string;
  email: string;
  displayName: string;
  role: Role;
  status: "invited" | "active" | "deactivated";
  language: "en" | "zh-CN";
  totpEnrolled: boolean;
  lockedUntil: string | null;
  createdAt: string;
  lastSeenAt: string | null;
  activeSessions: number;
}

export interface SessionRow {
  id: string;
  userAgent: string | null;
  ip: string | null;
  createdAt: string;
  lastSeenAt: string;
  /** The session this Admin is using right now. */
  current: boolean;
}

export const usersKey = ["users"] as const;
export const sessionsKey = (userId: string) => ["users", userId, "sessions"] as const;

/** `enabled` false skips the request (the list is Admin-only; an Agent would only get a 404). */
export function useUsers(enabled = true) {
  return useQuery({
    queryKey: usersKey,
    queryFn: async () => (await api<{ users: UserRow[] }>("GET", "/users")).users,
    enabled,
  });
}

export function useSessions(userId: string) {
  return useQuery({
    queryKey: sessionsKey(userId),
    queryFn: async () => (await api<{ sessions: SessionRow[] }>("GET", `/users/${userId}/sessions`)).sessions,
  });
}

/** US-04: every call is Admin-only on the server; the API answers 404 to anyone else. */
export const usersApi = {
  invite: (input: { email: string; displayName: string; role: Role }) =>
    api<{ user: UserRow }>("POST", "/users/invitations", input),
  changeRole: (id: string, role: Role) => api<{ user: UserRow }>("PATCH", `/users/${id}`, { role }),
  deactivate: (id: string) => api<{ user: UserRow }>("POST", `/users/${id}/deactivate`),
  reactivate: (id: string) => api<{ user: UserRow }>("POST", `/users/${id}/reactivate`),
  resetTotp: (id: string) => api<{ user: UserRow }>("POST", `/users/${id}/reset-totp`),
  revokeSession: (sessionId: string) => api<void>("DELETE", `/sessions/${sessionId}`),
};

/** "Mozilla/5.0 (Windows NT 10.0; …) Chrome/…" → "Chrome · Windows": enough to recognise one's own devices. */
export function deviceLabel(userAgent: string | null): string | null {
  if (!userAgent) return null;
  const browser = /Edg\//.test(userAgent)
    ? "Edge"
    : /Firefox\//.test(userAgent)
      ? "Firefox"
      : /Chrome\//.test(userAgent)
        ? "Chrome"
        : /Safari\//.test(userAgent)
          ? "Safari"
          : null;
  const os = /iPhone/.test(userAgent)
    ? "iPhone"
    : /iPad/.test(userAgent)
      ? "iPad"
      : /Android/.test(userAgent)
        ? "Android"
        : /Windows/.test(userAgent)
          ? "Windows"
          : /Mac OS X/.test(userAgent)
            ? "Mac"
            : /Linux/.test(userAgent)
              ? "Linux"
              : null;
  return [browser, os].filter(Boolean).join(" · ") || null;
}
