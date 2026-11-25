import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { api } from "./client.ts";

/** US-26 (FR-NOT-014): one in-app notification. The text is drawn from kind and params in the reader's language. */
export interface AppNotification {
  id: string;
  kind: string;
  subjectId: string | null;
  forDate: string;
  params: Record<string, string | number | null>;
  link: string | null;
  createdAt: string;
  readAt: string | null;
}

export const notificationsKey = ["notifications"] as const;

/** The badge: polled every minute, and again whenever the app comes back into view. */
export function useUnreadCount() {
  return useQuery({
    queryKey: [...notificationsKey, "unread-count"],
    queryFn: async () => (await api<{ count: number }>("GET", "/notifications/unread-count")).count,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
}

/** Newest first, a page at a time ("Show older" loads the next). */
export function useNotifications() {
  return useInfiniteQuery({
    queryKey: [...notificationsKey, "list"],
    initialPageParam: undefined as { createdAt: string; id: string } | undefined,
    queryFn: ({ pageParam }) =>
      api<{ notifications: AppNotification[]; more: boolean }>(
        "GET",
        `/notifications${pageParam ? `?before=${encodeURIComponent(pageParam.createdAt)}&beforeId=${pageParam.id}` : ""}`,
      ),
    // The last one shown, by time and id: several made at the same moment are neither skipped nor repeated.
    getNextPageParam: (last) => {
      const end = last.notifications.at(-1);
      return last.more && end ? { createdAt: end.createdAt, id: end.id } : undefined;
    },
  });
}

export const notificationsApi = {
  read: (id: string) => api<{ notification: AppNotification }>("POST", `/notifications/${id}/read`),
  readAll: () => api<{ marked: number }>("POST", "/notifications/read-all"),
};
