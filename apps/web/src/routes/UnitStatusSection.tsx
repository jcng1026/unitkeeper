import { useMutation, useQueryClient } from "@tanstack/react-query";
import { automaticReasonKey, type UnitStatus, formatDateTime } from "@unitkeeper/shared";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { type Unit, portfolioApi, portfolioKey, useStatusHistory } from "../api/properties.ts";
import { FormError } from "../components/AuthShell.tsx";
import { UnitStatusLabel } from "../components/UnitStatus.tsx";
import { errorMessage } from "../lib/errors.ts";
import { ApiError } from "../api/client.ts";
import { viewingsKey } from "../api/viewings.ts";
import { useViewingTime } from "../components/Viewing.tsx";

/**
 * US-09 (FR-PROP-005): set Reserved, Notice Given or Unavailable by hand, or return from them, with an optional
 * reason; and the history of every change with who, when and why. The server says which moves are possible
 * (`statusOptions`), so this only offers those.
 */
/** FR-VIEW-017: a viewing the status change would affect, as the API lists it (no prospect). */
interface Upcoming {
  id: string;
  startsAt: string;
  status: "requested" | "scheduled";
  attending: string;
}

export function UnitStatusSection({ unit }: { unit: Unit }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const history = useStatusHistory(unit.id);
  const [picked, setTo] = useState<UnitStatus | "">("");
  const [reason, setReason] = useState("");
  const options = unit.statusOptions ?? [];
  // After someone else changes the unit, the earlier pick may no longer be offered: then nothing is picked.
  const to = picked && options.includes(picked) ? picked : "";

  // Refresh the unit, its history and every list either way: after a 409 someone else changed it first.
  const refresh = () => queryClient.invalidateQueries({ queryKey: portfolioKey });
  // FR-VIEW-017: viewings to come that the change would leave without an available unit, shown before confirming.
  const [upcoming, setUpcoming] = useState<Upcoming[] | null>(null);
  const change = useMutation({
    mutationFn: (confirmViewings: boolean) =>
      portfolioApi.setStatus(unit.id, {
        status: to as UnitStatus,
        reason,
        ...(confirmViewings ? { confirmViewings: true } : {}),
      }),
    onSuccess: async () => {
      setTo("");
      setReason("");
      setUpcoming(null);
      await refresh();
      await queryClient.invalidateQueries({ queryKey: viewingsKey });
    },
    onError: async (err) => {
      if (err instanceof ApiError && err.code === "UNIT_HAS_UPCOMING_VIEWINGS") {
        setUpcoming((err.details?.viewings ?? []) as Upcoming[]);
      }
      await refresh();
    },
  });
  const time = useViewingTime();
  const shownError =
    change.error && !(change.error instanceof ApiError && change.error.code === "UNIT_HAS_UPCOMING_VIEWINGS")
      ? change.error
      : null;

  return (
    <>
      {options.length > 0 && (
        <section className="section">
          <div className="sechead">
            <h3>{t("changeStatus")}</h3>
          </div>
          <form
            className="card pad stack"
            onSubmit={(e) => {
              e.preventDefault();
              setUpcoming(null);
              if (to) change.mutate(false);
            }}
          >
            {shownError && <FormError>{errorMessage(t, shownError)}</FormError>}
            {upcoming && (
              <div className="notice warn" role="alert">
                <p>{t("upcomingViewingsWarn", { count: upcoming.length })}</p>
                <ul>
                  {upcoming.map((v) => (
                    <li key={v.id}>
                      {time.day(v.startsAt)} {time.time(v.startsAt)} · {v.attending} · {t(`vst_${v.status}`)}
                    </li>
                  ))}
                </ul>
                <button
                  type="button"
                  className="btn"
                  onClick={() => change.mutate(true)}
                  disabled={change.isPending}
                >
                  {t("changeStatusAnyway")}
                </button>
              </div>
            )}
            <div className="grid2">
              <label className="field">
                {t("newStatus")}
                <select value={to} onChange={(e) => setTo(e.target.value as UnitStatus | "")}>
                  <option value="">{t("chooseStatus")}</option>
                  {options.map((s) => (
                    <option key={s} value={s}>
                      {t(`st_${s}`)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>
                  {t("statusReason")}
                  <span className="t3"> · {t("optional")}</span>
                </span>
                <input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} />
              </label>
            </div>
            <div className="btns">
              <button className="btn" type="submit" disabled={!to || change.isPending}>
                {change.isPending && <span className="spin" aria-hidden="true" />}
                {t("saveStatus")}
              </button>
            </div>
          </form>
        </section>
      )}

      <section className="section">
        <div className="sechead">
          <h3>{t("statusHistory")}</h3>
        </div>
        <div className="card list">
          {history.isError && (
            <div className="row">
              <FormError>{errorMessage(t, history.error)}</FormError>
            </div>
          )}
          {history.isPending && <p className="row help">{t("loading")}</p>}
          {history.data?.map((h) => (
            <div key={h.id} className="row">
              <span className="grow">
                <span className="l1">
                  <UnitStatusLabel status={h.toStatus} />
                </span>
                <span className="l2">
                  {[
                    h.fromStatus === null && t("unitAdded"),
                    h.changedBy ?? t("statusAutomatic"),
                    formatDateTime(h.changedAt),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                {h.reason && (
                  <span className="l2 wrap">
                    {/* The app's own reasons in the reader's language; an Admin's words as they wrote them. */}
                    “
                    {h.changedBy === null && automaticReasonKey(h.reason)
                      ? t(`reason_${automaticReasonKey(h.reason)}`)
                      : h.reason}
                    ”
                  </span>
                )}
              </span>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}
