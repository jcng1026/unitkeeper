import { useMutation, useQueryClient } from "@tanstack/react-query";
import { formatDate, formatDateTime, formatRM } from "@unitkeeper/shared";
import type { TFunction } from "i18next";
import { Bell, CheckCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate, useOutletContext } from "react-router";
import type { Me } from "../api/auth.ts";
import {
  type AppNotification,
  notificationsApi,
  notificationsKey,
  useNotifications,
} from "../api/notifications.ts";
import { FormError } from "../components/AuthShell.tsx";
import { errorMessage } from "../lib/errors.ts";

/**
 * A notification in the reader's language, from its kind and values (FR-NOT-009: never renter details): "Rent
 * overdue 3 days: B-12-3, Residensi Aman · RM 1,800.00".
 */
export function notificationText(t: TFunction, n: Pick<AppNotification, "kind" | "params">) {
  const p = n.params;
  const place = [p.unitNumber, p.propertyName].filter(Boolean).join(", ");
  const amount = typeof p.amountSen === "number" ? formatRM(p.amountSen) : "";
  const date = (key: string) => (typeof p[key] === "string" ? formatDate(p[key] as string) : "");
  switch (n.kind) {
    case "rent_d7":
      return t("notif_rent_d7", { place, amount, date: date("dueDate") });
    case "rent_due":
      return t("notif_rent_due", { place, amount });
    case "rent_overdue":
      return t("notif_rent_overdue", { place, amount, count: Number(p.daysOverdue ?? 0) });
    case "renewal":
      return t("notif_renewal", { place, date: date("endDate") });
    case "digest": {
      // US-23: "Today: 2 rent due soon, 1 overdue, …", only the parts with something in them.
      const counts = (p.counts ?? {}) as Record<string, number>;
      const parts = ["requests", "viewings", "due", "overdue", "renewals", "ended"]
        .filter((k) => (counts[k] ?? 0) > 0)
        .map((k) => t(`digest_${k}`, { count: counts[k] }));
      return t("notif_digest", { list: parts.join(t("listSep")) });
    }
    case "viewing_requested":
    case "viewing_scheduled":
    case "viewing_approved":
    case "viewing_declined":
    case "viewing_cancelled":
    case "viewing_expired":
    case "viewing_today":
    case "viewing_move_requested":
    case "viewing_handover_requested":
    case "viewing_moved":
    case "viewing_handed_over":
    case "viewing_converted":
    case "viewing_unit_unavailable":
      // FR-NOT-007: the unit, the time and who asked; never the prospect (FR-NOT-009).
      return t(`notif_${n.kind}`, {
        place,
        when: typeof p.startsAt === "string" ? formatDateTime(p.startsAt) : "",
        by: typeof p.byName === "string" ? p.byName : "",
      });
    default:
      return t("notif_other");
  }
}

/**
 * US-26 (FR-NOT-014): the user's notifications, newest first, unread ones marked. Opening one marks it read and
 * goes to what it is about; "Mark all read" clears the badge. Admins and Agents alike, each their own.
 */
export function Notifications() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const me = useOutletContext<Me>();
  const queryClient = useQueryClient();
  const list = useNotifications();
  const refresh = () => queryClient.invalidateQueries({ queryKey: notificationsKey });
  const read = useMutation({ mutationFn: notificationsApi.read, onSuccess: refresh });
  const readAll = useMutation({ mutationFn: notificationsApi.readAll, onSuccess: refresh });
  const items = list.data?.pages.flatMap((p) => p.notifications) ?? [];
  const anyUnread = items.some((n) => !n.readAt);

  const open = async (n: AppNotification) => {
    if (!n.readAt) await read.mutateAsync(n.id).catch(() => undefined);
    if (n.link) navigate(n.link);
  };

  return (
    <>
      <div className="pagehead">
        <h2>{t("notifications")}</h2>
        {anyUnread && (
          <button
            type="button"
            className="btn secondary small"
            disabled={readAll.isPending}
            onClick={() => readAll.mutate()}
          >
            <CheckCheck size={16} strokeWidth={1.5} aria-hidden="true" />
            {t("markAllRead")}
          </button>
        )}
      </div>
      {list.isError && <FormError>{errorMessage(t, list.error)}</FormError>}
      {readAll.error && <FormError>{errorMessage(t, readAll.error)}</FormError>}
      {list.isPending ? (
        <p className="help">{t("loading")}</p>
      ) : items.length === 0 ? (
        <div className="card empty-state">
          <Bell size={24} strokeWidth={1.5} aria-hidden="true" />
          {/* Agents never get rent reminders (CR-006): their list is about their viewings. */}
          <p>{t(me.role === "admin" ? "noNotifications" : "noNotificationsAgent")}</p>
        </div>
      ) : (
        <ul className="card list notif-list">
          {items.map((n) => (
            <li key={n.id}>
              <button
                type="button"
                className={`row link notif ${n.readAt ? "" : "unread"}`}
                onClick={() => void open(n)}
              >
                <span className="notif-dot" aria-hidden="true" />
                <span className="grow">
                  <span className="l1 wrap">{notificationText(t, n)}</span>
                  <span className="l2">
                    {formatDateTime(n.createdAt)}
                    {!n.readAt && <span className="sr-only">{` · ${t("unread")}`}</span>}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {list.hasNextPage && (
        <button
          type="button"
          className="btn secondary"
          disabled={list.isFetchingNextPage}
          onClick={() => void list.fetchNextPage()}
        >
          {t("showOlder")}
        </button>
      )}
    </>
  );
}
