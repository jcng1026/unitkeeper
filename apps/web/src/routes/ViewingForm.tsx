import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  DEFAULT_VIEWING_MINUTES,
  VIEWING_DURATIONS,
  addDays,
  businessDate,
  parseRM,
} from "@unitkeeper/shared";
import { ChevronLeft } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useOutletContext, useSearchParams } from "react-router";
import type { Me } from "../api/auth.ts";
import { ApiError } from "../api/client.ts";
import { useUnits } from "../api/properties.ts";
import { useUsers } from "../api/users.ts";
import { type ViewingWarning, useSlots, viewingsApi, viewingsKey } from "../api/viewings.ts";
import { FormError } from "../components/AuthShell.tsx";
import { useViewingTime } from "../components/Viewing.tsx";
import { errorMessage, fieldFailed } from "../lib/errors.ts";

/**
 * US-27 (FR-VIEW-001 to -004, -008, -009, -012, -014): book a viewing (/viewings/new?unitId=). An Agent's booking
 * is a request an Admin approves; an Admin's is booked at once, for themselves or for whoever they choose
 * (US-28). The unit's taken times that day show while choosing, without names.
 */
export function ViewingForm() {
  const { t } = useTranslation();
  const me = useOutletContext<Me>();
  const isAdmin = me.role === "admin";
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [params] = useSearchParams();
  const units = useUnits();
  const people = useUsers(isAdmin);
  const time = useViewingTime();
  const today = businessDate(new Date());

  const [unitId, setUnitId] = useState(params.get("unitId") ?? "");
  // FR-CAL-007: from the calendar, the day (and hour) tapped.
  const [date, setDate] = useState(params.get("date") ?? addDays(today, 1));
  const [startTime, setStartTime] = useState(params.get("time") ?? "");
  const [duration, setDuration] = useState(DEFAULT_VIEWING_MINUTES);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [moveIn, setMoveIn] = useState("");
  const [budget, setBudget] = useState("");
  const [occupants, setOccupants] = useState("");
  const [prospectNotes, setProspectNotes] = useState("");
  const [notes, setNotes] = useState("");
  const [assignedId, setAssignedId] = useState(me.id);
  const [attendingId, setAttendingId] = useState(me.id);
  const [warnings, setWarnings] = useState<ViewingWarning[] | null>(null);
  const [local, setLocal] = useState<Record<string, boolean>>({});
  const slots = useSlots(unitId, date);

  const budgetSen = budget.trim() === "" ? null : parseRM(budget);
  const occupantCount =
    occupants.trim() === "" ? null : /^\d+$/.test(occupants.trim()) ? Number(occupants) : NaN;

  const save = useMutation({
    mutationFn: (confirm: boolean) =>
      viewingsApi.create({
        unitId,
        date,
        startTime,
        durationMin: duration,
        prospect: {
          name: name.trim(),
          phone: phone.trim(),
          preferredMoveIn: moveIn || null,
          budgetSen,
          occupants: occupantCount,
          notes: prospectNotes,
        },
        notes,
        ...(isAdmin ? { assignedUserId: assignedId, attendingUserId: attendingId } : {}),
        ...(confirm ? { confirm: true } : {}),
      }),
    onSuccess: async ({ viewing }) => {
      await queryClient.invalidateQueries({ queryKey: viewingsKey });
      await queryClient.invalidateQueries({ queryKey: ["home"] });
      navigate(`/viewings/${viewing.id}`, {
        replace: true,
        state: { notice: t(viewing.status === "requested" ? "viewingRequested" : "viewingBooked") },
      });
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === "VIEWING_WARNINGS")
        setWarnings((err.details?.warnings ?? []) as ViewingWarning[]);
    },
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    setWarnings(null);
    const next = {
      unitId: !unitId,
      date: !date || date < today,
      startTime: !startTime,
      name: !name.trim(),
      phone: !phone.trim(),
      budget: budget.trim() !== "" && budgetSen === null,
      occupants: Number.isNaN(occupantCount) || occupantCount === 0,
    };
    setLocal(next);
    if (!Object.values(next).some(Boolean)) save.mutate(false);
  }

  const bad = (key: string, apiPath = key) => local[key] || fieldFailed(save.error, apiPath);
  const err = (key: string, message: string, apiPath = key) =>
    bad(key, apiPath) ? <span className="errmsg">{message}</span> : null;
  const shownError =
    save.error && !(save.error instanceof ApiError && save.error.code === "VIEWING_WARNINGS")
      ? save.error
      : null;
  const optional = <span className="t3"> · {t("optional")}</span>;
  const active = (people.data ?? []).filter((u) => u.status === "active");
  const warningText = (w: ViewingWarning) =>
    w.code === "UNIT_NOT_AVAILABLE"
      ? t("warnUnitNotAvailable", { status: t(`st_${w.status}`) })
      : t(w.code === "ATTENDING_OVERLAP" ? "warnAttendingOverlap" : "warnUnitOverlap", {
          time: time.full(w),
        });

  return (
    <>
      <Link
        to={unitId && params.get("unitId") ? `/units/${unitId}` : "/viewings"}
        className="text-link back-link"
      >
        <ChevronLeft size={16} strokeWidth={1.5} aria-hidden="true" />
        {t(params.get("unitId") ? "backToUnit" : "viewings")}
      </Link>
      <div className="pagehead">
        <h2>{t(isAdmin ? "bookViewing" : "requestViewing")}</h2>
      </div>
      {!isAdmin && <p className="help">{t("requestViewingHelp")}</p>}
      <form noValidate onSubmit={onSubmit} className="card stack form-card narrow">
        {shownError && <FormError>{errorMessage(t, shownError)}</FormError>}
        <label className={`field ${bad("unitId") ? "err" : ""}`}>
          {t("unit")}
          <select value={unitId} onChange={(e) => setUnitId(e.target.value)}>
            <option value="">—</option>
            {units.data?.map((u) => (
              <option key={u.id} value={u.id}>
                {u.unitNumber} · {u.propertyName}
              </option>
            ))}
          </select>
          {err("unitId", t("viewingUnitErr"))}
        </label>
        <div className="grid2">
          <label className={`field ${bad("date") ? "err" : ""}`}>
            {t("viewingDate")}
            <input type="date" value={date} min={today} onChange={(e) => setDate(e.target.value)} />
            {err("date", t("viewingDateErr"))}
          </label>
          <label className={`field ${bad("startTime") ? "err" : ""}`}>
            {t("viewingStart")}
            <input type="time" step={900} value={startTime} onChange={(e) => setStartTime(e.target.value)} />
            {err("startTime", t(fieldFailed(save.error, "startTime") ? "viewingPastErr" : "viewingStartErr"))}
          </label>
        </div>
        {unitId && date && (slots.data?.length ?? 0) > 0 && (
          <div className="slots-taken" aria-live="polite">
            <span className="help">{t("takenTimes")}</span>
            <ul>
              {slots.data?.map((s) => (
                <li key={s.startsAt} className={s.state}>
                  <span className="tnum">{time.span(s)}</span> ·{" "}
                  {t(s.state === "busy" ? "slotBusy" : "slotPending")}
                  {s.mine && ` (${t("slotMine")})`}
                </li>
              ))}
            </ul>
          </div>
        )}
        <label className="field">
          {t("durationMin")}
          <select value={duration} onChange={(e) => setDuration(Number(e.target.value))}>
            {VIEWING_DURATIONS.map((m) => (
              <option key={m} value={m}>
                {m < 60
                  ? t("minutes", { count: m })
                  : m % 60 === 0
                    ? t("hoursOnly", { h: m / 60 })
                    : t("hoursMinutes", { h: Math.floor(m / 60), m: m % 60 })}
              </option>
            ))}
          </select>
        </label>
        {isAdmin && (
          <div className="grid2">
            <label className="field">
              <span>
                <span className="pdot assigned" aria-hidden="true" />
                {t("assignedLabel")}
              </span>
              <select value={assignedId} onChange={(e) => setAssignedId(e.target.value)}>
                {active.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.displayName}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>
                <span className="pdot attending" aria-hidden="true" />
                {t("attendingLabel")}
              </span>
              <select value={attendingId} onChange={(e) => setAttendingId(e.target.value)}>
                {active.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.displayName}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
        <h3>{t("prospect")}</h3>
        <div className="grid2">
          <label className={`field ${bad("name", "prospect.name") ? "err" : ""}`}>
            {t("prospectName")}
            <input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
            {err("name", t("prospectNameErr"), "prospect.name")}
          </label>
          <label className={`field ${bad("phone", "prospect.phone") ? "err" : ""}`}>
            {t("phone")}
            <input
              className="mono"
              inputMode="tel"
              placeholder="012-345 6789"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
            {err("phone", t("phoneErr"), "prospect.phone")}
          </label>
        </div>
        <div className="grid2">
          <label className="field">
            <span>
              {t("preferredMoveIn")}
              {optional}
            </span>
            <input type="date" value={moveIn} onChange={(e) => setMoveIn(e.target.value)} />
          </label>
          <label className={`field ${bad("budget") ? "err" : ""}`}>
            <span>
              {t("budgetRM")}
              {optional}
            </span>
            <input inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value)} />
            {err("budget", t("amountErr"))}
          </label>
        </div>
        <label className={`field ${bad("occupants") ? "err" : ""}`}>
          <span>
            {t("prospectOccupants")}
            {optional}
          </span>
          <input inputMode="numeric" value={occupants} onChange={(e) => setOccupants(e.target.value)} />
          {err("occupants", t("wholeNumberErr"))}
        </label>
        <label className="field">
          <span>
            {t("prospectNotes")}
            {optional}
          </span>
          <input value={prospectNotes} maxLength={500} onChange={(e) => setProspectNotes(e.target.value)} />
        </label>
        <label className="field">
          <span>
            {t("viewingNotes")}
            {optional}
          </span>
          <input value={notes} maxLength={500} onChange={(e) => setNotes(e.target.value)} />
        </label>
        {warnings && (
          <div className="notice warn" role="alert">
            <p>{t("viewingWarnings")}</p>
            <ul>
              {warnings.map((w) => (
                <li key={`${w.code}-${"startsAt" in w ? w.startsAt : ""}`}>{warningText(w)}</li>
              ))}
            </ul>
            <button type="button" className="btn" onClick={() => save.mutate(true)} disabled={save.isPending}>
              {t(isAdmin ? "bookAnyway" : "requestAnyway")}
            </button>
          </div>
        )}
        <div className="btns">
          <button className="btn" type="submit" disabled={save.isPending}>
            {save.isPending && <span className="spin" aria-hidden="true" />}
            {t(isAdmin ? "bookViewing" : "requestViewing")}
          </button>
        </div>
      </form>
    </>
  );
}
