import { useMutation, useQueryClient } from "@tanstack/react-query";
import { addDays, businessDate, formatDate, parseRM, rentPeriods } from "@unitkeeper/shared";
import { CalendarX, Coins, Repeat } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { ApiError } from "../api/client.ts";
import { portfolioKey } from "../api/properties.ts";
import { type Tenancy, tenanciesApi, tenanciesKey } from "../api/tenancies.ts";
import { FormError } from "../components/AuthShell.tsx";
import { errorMessage, fieldFailed } from "../lib/errors.ts";
import { monthName } from "../lib/months.ts";

type Open = "close" | "renew" | "amend" | null;

/**
 * US-14 (FR-TEN-006, -008, -009): record the move-out, renew, or change the rent. One form open at a time, under
 * the buttons. Not for a closed tenancy; "Renew" only once. Admin only (CR-006), like the whole tenancy page.
 */
export function TenancyActions({ tenancy }: { tenancy: Tenancy }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<Open>(null);
  if (tenancy.status === "closed") return null;
  const toggle = (which: Open) => setOpen((now) => (now === which ? null : which));
  return (
    <section className="section">
      <div className="btns">
        <button
          type="button"
          className="btn secondary small"
          aria-expanded={open === "close"}
          onClick={() => toggle("close")}
        >
          <CalendarX size={14} strokeWidth={1.5} aria-hidden="true" />
          {t("recordMoveOut")}
        </button>
        {!tenancy.renewedById && (
          <button
            type="button"
            className="btn secondary small"
            aria-expanded={open === "renew"}
            onClick={() => toggle("renew")}
          >
            <Repeat size={14} strokeWidth={1.5} aria-hidden="true" />
            {t("renew")}
          </button>
        )}
        <button
          type="button"
          className="btn secondary small"
          aria-expanded={open === "amend"}
          onClick={() => toggle("amend")}
        >
          <Coins size={14} strokeWidth={1.5} aria-hidden="true" />
          {t("changeRent")}
        </button>
      </div>
      {open === "close" && <MoveOutForm tenancy={tenancy} done={() => setOpen(null)} />}
      {open === "renew" && <RenewForm tenancy={tenancy} />}
      {open === "amend" && <AmendForm tenancy={tenancy} done={() => setOpen(null)} />}
    </section>
  );
}

/** After any change: the tenancy, its lists and the unit (its status may have changed) are fetched again. */
function useRefresh() {
  const queryClient = useQueryClient();
  return async () => {
    await queryClient.invalidateQueries({ queryKey: tenanciesKey });
    await queryClient.invalidateQueries({ queryKey: portfolioKey });
  };
}

/** FR-TEN-006: the move-out date (the day the renter leaves). */
function MoveOutForm({ tenancy, done }: { tenancy: Tenancy; done: () => void }) {
  const { t } = useTranslation();
  const refresh = useRefresh();
  // Today, or the start date for a tenancy that hasn't started yet (a move-out can't come before it).
  const today = businessDate(new Date());
  const [date, setDate] = useState(today < tenancy.startDate ? tenancy.startDate : today);
  const save = useMutation({
    mutationFn: () => tenanciesApi.close(tenancy.id, { moveOutDate: date }),
    onSuccess: async () => {
      await refresh();
      done();
    },
  });
  const later = tenancy.periods.filter((p) => !p.cancelledAt && p.dueDate > date).length;
  const beforeStart = fieldFailed(save.error, "moveOutDate");
  return (
    <form
      className="card pad stack action-form"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      {save.error && !beforeStart && <FormError>{errorMessage(t, save.error)}</FormError>}
      <label className={`field ${beforeStart ? "err" : ""}`}>
        {t("moveOutDate")}
        <input type="date" value={date} min={tenancy.startDate} onChange={(e) => setDate(e.target.value)} />
        {beforeStart && <span className="errmsg">{t("moveOutBeforeStart")}</span>}
      </label>
      <p className="help">{t("moveOutHelp", { count: later })}</p>
      <div className="btns">
        <button type="submit" className="btn" disabled={save.isPending || !date}>
          {t("saveMoveOut")}
        </button>
      </div>
    </form>
  );
}

/** FR-TEN-008: the renewal starts the day after this tenancy's end date. */
function RenewForm({ tenancy }: { tenancy: Tenancy }) {
  const { t, i18n } = useTranslation();
  const refresh = useRefresh();
  const navigate = useNavigate();
  const lastRent =
    [...tenancy.periods].reverse().find((p) => !p.cancelledAt)?.amountSen ?? tenancy.monthlyRentSen;
  const [months, setMonths] = useState(String(tenancy.durationMonths));
  const [rent, setRent] = useState((lastRent / 100).toFixed(2));
  const [paidUpTo, setPaidUpTo] = useState("");
  const start = addDays(tenancy.endDate, 1);
  const today = businessDate(new Date());
  const duration = /^\d+$/.test(months.trim()) ? Number(months) : Number.NaN;
  const validDuration = Number.isInteger(duration) && duration >= 1 && duration <= 120;
  // Renewing late (the old tenancy already ended): like any past start, it needs "rent paid up to".
  const past = start < today;
  const save = useMutation({
    mutationFn: () =>
      tenanciesApi.renew(tenancy.id, {
        durationMonths: duration,
        monthlyRentSen: parseRM(rent) ?? Number.NaN,
        paidUpTo: past ? (paidUpTo === "none" ? null : paidUpTo || undefined) : undefined,
      }),
    onSuccess: async ({ tenancy: renewal }) => {
      await refresh();
      navigate(`/tenancies/${renewal.id}`);
    },
  });
  const bad = (path: string) => fieldFailed(save.error, path);
  return (
    <form
      className="card pad stack action-form"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      {save.error && !(save.error instanceof ApiError && save.error.code === "VALIDATION_FAILED") && (
        <FormError>{errorMessage(t, save.error)}</FormError>
      )}
      <p>{t("renewStarts", { date: formatDate(start) })}</p>
      <div className="grid2">
        <label className={`field ${bad("durationMonths") || !validDuration ? "err" : ""}`}>
          {t("durationMonths")}
          <input inputMode="numeric" value={months} onChange={(e) => setMonths(e.target.value)} />
        </label>
        <label className={`field ${bad("monthlyRentSen") || parseRM(rent) === null ? "err" : ""}`}>
          {t("monthlyRent")}
          <input inputMode="decimal" value={rent} onChange={(e) => setRent(e.target.value)} />
        </label>
      </div>
      {past && validDuration && (
        <label className={`field ${bad("paidUpTo") ? "err" : ""}`}>
          {t("paidUpTo")}
          <select value={paidUpTo} onChange={(e) => setPaidUpTo(e.target.value)}>
            <option value="">{t("chooseStatus")}</option>
            <option value="none">{t("paidNothing")}</option>
            {rentPeriods(start, duration).map((p) => (
              <option key={p.dueDate} value={p.dueDate.slice(0, 7)}>
                {monthName(p.dueDate.slice(0, 7), i18n.language)}
              </option>
            ))}
          </select>
          {bad("paidUpTo") && <span className="errmsg">{t("paidUpToErr")}</span>}
        </label>
      )}
      <div className="btns">
        <button
          type="submit"
          className="btn"
          disabled={save.isPending || !validDuration || parseRM(rent) === null}
        >
          {t("saveRenewal")}
        </button>
      </div>
    </form>
  );
}

/** FR-TEN-009: a new monthly rent from a chosen month onwards. Months already paid can't be chosen. */
function AmendForm({ tenancy, done }: { tenancy: Tenancy; done: () => void }) {
  const { t } = useTranslation();
  const refresh = useRefresh();
  // FR-TEN-009: only months after the last one paid (before UnitKeeper, or with a payment that isn't voided).
  const lastPaid = Math.max(
    0,
    ...tenancy.periods
      .filter((p) => p.isMigrated || (p.payments ?? []).some((x) => !x.voidedAt))
      .map((p) => p.periodNo),
  );
  const choices = tenancy.periods.filter((p) => !p.cancelledAt && p.periodNo > lastPaid);
  const [from, setFrom] = useState("");
  const [rent, setRent] = useState("");
  const [reason, setReason] = useState("");
  const save = useMutation({
    mutationFn: () =>
      tenanciesApi.amend(tenancy.id, {
        effectivePeriodNo: Number(from),
        monthlyRentSen: parseRM(rent) ?? Number.NaN,
        reason,
      }),
    onSuccess: async () => {
      await refresh();
      done();
    },
  });
  return (
    <form
      className="card pad stack action-form"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      {save.error && <FormError>{errorMessage(t, save.error)}</FormError>}
      <div className="grid2">
        <label className="field">
          {t("rentFromMonth")}
          <select value={from} onChange={(e) => setFrom(e.target.value)}>
            <option value="">{t("chooseStatus")}</option>
            {choices.map((p) => (
              <option key={p.id} value={p.periodNo}>
                {`${t("periodN", { n: p.periodNo })} · ${formatDate(p.dueDate)}`}
              </option>
            ))}
          </select>
        </label>
        <label className={`field ${rent && parseRM(rent) === null ? "err" : ""}`}>
          {t("newMonthlyRent")}
          <input
            inputMode="decimal"
            value={rent}
            onChange={(e) => setRent(e.target.value)}
            placeholder="1,900.00"
          />
        </label>
      </div>
      <label className="field">
        <span>
          {t("statusReason")}
          <span className="t3"> · {t("optional")}</span>
        </span>
        <input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} />
      </label>
      <div className="btns">
        <button type="submit" className="btn" disabled={save.isPending || !from || parseRM(rent) === null}>
          {t("saveRentChange")}
        </button>
      </div>
    </form>
  );
}
