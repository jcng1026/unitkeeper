import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { api } from "../api/client.ts";
import { type AppNotification, notificationsApi, notificationsKey } from "../api/notifications.ts";
import { useDialogFocus } from "./useDialogFocus.ts";
import { useViewingTime } from "./Viewing.tsx";

/**
 * FR-VIEW-017: an Agent whose viewing's unit stopped being available sees this the next time they open the app,
 * until they acknowledge it (which marks those notifications read). The viewing stays booked; they check with an
 * Admin before going.
 */
export function UnitUnavailablePopup() {
  const unread = useQuery({
    queryKey: [...notificationsKey, "unit-unavailable"],
    queryFn: async () =>
      (
        await api<{ notifications: AppNotification[] }>("GET", "/notifications?unread=true")
      ).notifications.filter((n) => n.kind === "viewing_unit_unavailable"),
  });
  if (!unread.data || unread.data.length === 0) return null;
  return <Popup items={unread.data} />;
}

function Popup({ items }: { items: AppNotification[] }) {
  const { t } = useTranslation();
  const time = useViewingTime();
  const queryClient = useQueryClient();
  const ref = useRef<HTMLDivElement>(null);
  useDialogFocus(ref);
  const ok = useMutation({
    mutationFn: async () => {
      for (const n of items) await notificationsApi.read(n.id);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: notificationsKey }),
  });
  return (
    <div className="modal-backdrop">
      <div
        ref={ref}
        className="modal"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="unit-unavailable-title"
      >
        <div className="modal-head">
          <h3 id="unit-unavailable-title">{t("unitUnavailableTitle")}</h3>
          <p className="help">{t("unitUnavailableText")}</p>
        </div>
        <ul className="stack">
          {items.map((n) => {
            const p = n.params as { unitNumber?: string; propertyName?: string; startsAt?: string };
            return (
              <li key={n.id}>
                <Link to={n.link ?? "/viewings"} className="text-link" onClick={() => ok.mutate()}>
                  {p.unitNumber}, {p.propertyName}
                  {p.startsAt && ` · ${time.day(p.startsAt)} ${time.time(p.startsAt)}`}
                </Link>
              </li>
            );
          })}
        </ul>
        <div className="btns">
          <button type="button" className="btn" onClick={() => ok.mutate()} disabled={ok.isPending}>
            {t("understood")}
          </button>
        </div>
      </div>
    </div>
  );
}
