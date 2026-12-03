import { useMutation, useQueryClient } from "@tanstack/react-query";
import { VIEWING_DURATIONS, VIEWING_OUTCOMES, businessDate, formatDate, formatRM } from "@unitkeeper/shared";
import { ChevronLeft, TriangleAlert } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate, useOutletContext, useParams } from "react-router";
import type { Me } from "../api/auth.ts";
import { ApiError } from "../api/client.ts";
import { useUnits } from "../api/properties.ts";
import {
  type Viewing,
  type ViewingWarning,
  usePeople,
  useViewing,
  viewingsApi,
  viewingsKey,
} from "../api/viewings.ts";
import { FormError } from "../components/AuthShell.tsx";
import { ViewingPeople, ViewingStatusLabel, reasonText, useViewingTime } from "../components/Viewing.tsx";
import { errorMessage } from "../lib/errors.ts";

/**
 * US-27/38/28/29/30: one viewing: when, where, who (assigned and attending, FR-VIEW-003), the prospect
 * (FR-ACL-003: only Admins and the people on the viewing reach this page), and what can be done now. An Admin
 * approves or declines a request, changes the time or hands it over at once; the assigned Agent asks for those
 * (FR-VIEW-015). Once it has started, the attending person or an Admin records how it went (FR-VIEW-005). The
 * prospect can see another unit next (FR-VIEW-010).
 */
export function ViewingPage() {
  const { t } = useTranslation();
  const id = useParams().id ?? "";
  const viewing = useViewing(id);
  if (viewing.isPending) return <p className="help">{t("loading")}</p>;
  if (viewing.isError || !viewing.data) {
    return (
      <div className="card empty-state">
        <p>{t("notFoundViewing")}</p>
        <Link to="/viewings" className="text-link">
          {t("viewings")}
        </Link>
      </div>
    );
  }
  return <ViewingDetails key={id} v={viewing.data.viewing} pendingChangeId={viewing.data.pendingChangeId} />;
}

type Form = "decline" | "cancel" | "move" | "handover" | "duplicate" | "approveHandover" | null;

function ViewingDetails({ v, pendingChangeId }: { v: Viewing; pendingChangeId: string | null }) {
  const { t } = useTranslation();
  const me = useOutletContext<Me>();
  const navigate = useNavigate();
  const notice = (useLocation().state as { notice?: string } | null)?.notice;
  const time = useViewingTime();
  const queryClient = useQueryClient();
  const isAdmin = me.role === "admin";
  const [form, setForm] = useState<Form>(null);
  const [reason, setReason] = useState("");
  const [date, setDate] = useState(businessDate(new Date(v.startsAt)));
  const [startTime, setStartTime] = useState(time.time(v.startsAt));
  const [duration, setDuration] = useState(v.durationMin);
  // FR-AUTH-011: a viewing to reassign starts with nobody chosen (its people may be deactivated).
  const [attendingId, setAttendingId] = useState(v.needsReassignment ? "" : v.attending.id);
  const [assignedId, setAssignedId] = useState(v.needsReassignment ? "" : v.assigned.id);
  const [otherUnit, setOtherUnit] = useState("");
  const [warnings, setWarnings] = useState<ViewingWarning[] | null>(null);
  const [note, setNote] = useState("");
  // CR-006: only Admins see the list of people (an Agent's handover is chosen by an Admin when approving).
  const people = usePeople(me.role === "admin" && (form === "handover" || form === "approveHandover"));
  const units = useUnits();

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: viewingsKey });
    await queryClient.invalidateQueries({ queryKey: ["home"] });
  };
  const act = useMutation({
    mutationFn: async ({ what, confirm }: { what: Exclude<Form, null> | "approve"; confirm?: boolean }) => {
      const extra = confirm ? { confirm: true } : {};
      switch (what) {
        case "approve":
          return viewingsApi.approve(v.id);
        case "approveHandover":
          return viewingsApi.approve(v.id, { attendingUserId: attendingId, ...extra });
        case "decline":
          return viewingsApi.decline(v.id, reason);
        case "cancel":
          return viewingsApi.cancel(v.id, reason);
        case "move":
          return viewingsApi.change(v.id, { date, startTime, durationMin: duration, ...extra });
        case "handover":
          return isAdmin
            ? viewingsApi.handover(v.id, {
                attendingUserId: attendingId,
                ...(assignedId && assignedId !== v.assigned.id ? { assignedUserId: assignedId } : {}),
                ...extra,
              })
            : viewingsApi.handover(v.id, { note });
        case "duplicate":
          return viewingsApi.duplicate(v.id, { unitId: otherUnit, ...extra });
      }
    },
    onSuccess: async (result) => {
      setForm(null);
      setReason("");
      setWarnings(null);
      await refresh();
      // A request (an Agent's move, handover or duplicate) or a new viewing: open it.
      const next = result && "viewing" in result ? result.viewing : null;
      if (next && next.id !== v.id) {
        navigate(`/viewings/${next.id}`, {
          state: { notice: t(next.status === "requested" ? "changeRequested" : "viewingBooked") },
        });
      }
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === "VIEWING_WARNINGS")
        setWarnings((err.details?.warnings ?? []) as ViewingWarning[]);
    },
  });
  const outcome = useMutation({
    mutationFn: (status: (typeof VIEWING_OUTCOMES)[number]) => viewingsApi.outcome(v.id, status),
    onSuccess: refresh,
  });

  const now = new Date();
  const started = new Date(v.startsAt) <= now;
  const active = v.status === "requested" || v.status === "scheduled";
  const upcoming = active && !started;
  const isAssigned = v.assigned.id === me.id;
  const canDecide = isAdmin && v.status === "requested" && upcoming;
  // US-29: an Agent's handover request: the Admin chooses who attends when approving.
  const isHandoverRequest = v.changeKind === "handover";
  const canCancel = upcoming && (isAdmin || isAssigned);
  // FR-VIEW-015: an Admin changes it; the assigned Agent asks (one request at a time).
  // FR-VIEW-017: not by the Agent once the unit stopped being available (they check with an Admin).
  const canChange =
    upcoming &&
    (isAdmin || (isAssigned && v.status === "scheduled" && !pendingChangeId && !v.unitUnavailable));
  const canHandOver = canChange && v.status === "scheduled";
  // FR-VIEW-005: once it has started, by the attending person or an Admin (and corrected later).
  const outcomeOpen =
    started &&
    (v.status === "scheduled" ||
      ((VIEWING_OUTCOMES as readonly string[]).includes(v.status) && v.status !== "cancelled")) &&
    (isAdmin || v.attending.id === me.id);
  const canDuplicate = !["requested", "declined", "expired"].includes(v.status);
  const p = v.prospect;
  const shownError =
    act.error && !(act.error instanceof ApiError && act.error.code === "VIEWING_WARNINGS") ? act.error : null;
  const warningText = (w: ViewingWarning) =>
    w.code === "UNIT_NOT_AVAILABLE"
      ? t("warnUnitNotAvailable", { status: t(`st_${w.status}`) })
      : t(w.code === "ATTENDING_OVERLAP" ? "warnAttendingOverlap" : "warnUnitOverlap", {
          time: time.full(w),
        });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setWarnings(null);
    if (form) act.mutate({ what: form });
  };
  const open = (f: Form) => {
    setWarnings(null);
    act.reset();
    if (f === "approveHandover") setAttendingId("");
    setForm(f);
  };
  const label = (admin: string, agent: string) => t(isAdmin ? admin : agent);

  return (
    <>
      <Link to="/viewings" className="text-link back-link">
        <ChevronLeft size={16} strokeWidth={1.5} aria-hidden="true" />
        {t("viewings")}
      </Link>
      <div className="pagehead">
        <h2>
          {v.unitNumber}, {v.propertyName}
        </h2>
      </div>
      {notice && (
        <p className="note" role="status">
          {notice}
        </p>
      )}
      {v.unitUnavailable && active && (
        <div className="card pad notice warn">
          <TriangleAlert size={20} strokeWidth={1.5} aria-hidden="true" />
          <p>{t("unitUnavailableNote")}</p>
        </div>
      )}
      {v.needsReassignment && active && (
        <div className="card pad notice warn">
          <TriangleAlert size={20} strokeWidth={1.5} aria-hidden="true" />
          <p>{t("needsReassignmentNote")}</p>
        </div>
      )}
      {pendingChangeId && (
        <p className="note">
          {t("changePendingNote")}{" "}
          <Link className="text-link" to={`/viewings/${pendingChangeId}`}>
            {t("openRequest")}
          </Link>
        </p>
      )}
      {v.replacesId && v.status === "requested" && (
        <p className="note">
          {t("replacesNote")}{" "}
          <Link className="text-link" to={`/viewings/${v.replacesId}`}>
            {t("openOriginal")}
          </Link>
        </p>
      )}
      {(shownError || outcome.error) && <FormError>{errorMessage(t, shownError ?? outcome.error)}</FormError>}
      <div className="unit-cols">
        <div className="unit-main">
          <section className="card pad stack">
            <dl className="facts">
              <div>
                <dt>{t("when")}</dt>
                <dd>{time.full(v)}</dd>
              </div>
              <div>
                <dt>{t("status")}</dt>
                <dd>
                  <ViewingStatusLabel status={v.status} />
                </dd>
              </div>
              {v.decisionReason && (
                <div>
                  <dt>{t("reason")}</dt>
                  <dd>{reasonText(t, v.decisionReason)}</dd>
                </div>
              )}
            </dl>
            <ViewingPeople v={v} />
            {v.status === "requested" && !isAdmin && <p className="help">{t("waitingForAdmin")}</p>}
          </section>

          {!form && (canDecide || canCancel || canChange || canDuplicate) && (
            <div className="btns">
              {canDecide && (
                <button
                  type="button"
                  className="btn"
                  onClick={() =>
                    isHandoverRequest ? open("approveHandover") : act.mutate({ what: "approve" })
                  }
                  disabled={act.isPending}
                >
                  {t("approve")}
                </button>
              )}
              {canDecide && (
                <button type="button" className="btn secondary" onClick={() => open("decline")}>
                  {t("decline")}
                </button>
              )}
              {canChange && (
                <button type="button" className="btn secondary" onClick={() => open("move")}>
                  {label("changeTime", "askToMove")}
                </button>
              )}
              {canHandOver && (
                <button type="button" className="btn secondary" onClick={() => open("handover")}>
                  {label("handOver", "askToHandOver")}
                </button>
              )}
              {canDuplicate && (
                <button type="button" className="btn secondary" onClick={() => open("duplicate")}>
                  {t("duplicateViewing")}
                </button>
              )}
              {canCancel && (
                <button type="button" className="btn secondary" onClick={() => open("cancel")}>
                  {t(v.status === "requested" && !isAdmin ? "withdrawRequest" : "cancelViewing")}
                </button>
              )}
            </div>
          )}

          {form && (
            <form className="card pad stack action-form" onSubmit={submit}>
              {(form === "decline" || form === "cancel") && (
                <label className="field">
                  <span>
                    {t("reason")}
                    <span className="t3"> · {t("optional")}</span>
                  </span>
                  <input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} />
                </label>
              )}
              {form === "move" && (
                <>
                  {!isAdmin && <p className="help">{t("askToMoveHelp")}</p>}
                  <div className="grid2">
                    <label className="field">
                      {t("viewingDate")}
                      <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
                    </label>
                    <label className="field">
                      {t("viewingStart")}
                      <input
                        type="time"
                        step={900}
                        value={startTime}
                        onChange={(e) => setStartTime(e.target.value)}
                      />
                    </label>
                  </div>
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
                </>
              )}
              {form === "handover" && !isAdmin && (
                <>
                  <p className="help">{t("askToHandOverHelp")}</p>
                  <label className="field">
                    <span>
                      {t("handoverNote")}
                      <span className="t3"> · {t("optional")}</span>
                    </span>
                    <input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
                  </label>
                </>
              )}
              {((form === "handover" && isAdmin) || form === "approveHandover") && (
                <>
                  {form === "approveHandover" && <p className="help">{t("approveHandoverHelp")}</p>}
                  <div className="grid2">
                    {form === "handover" && (
                      <label className="field">
                        <span>
                          <span className="pdot assigned" aria-hidden="true" />
                          {t("assignedLabel")}
                        </span>
                        <select value={assignedId} onChange={(e) => setAssignedId(e.target.value)}>
                          <option value="">—</option>
                          {(people.data ?? []).map((u) => (
                            <option key={u.id} value={u.id}>
                              {u.name}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    <label className="field">
                      <span>
                        <span className="pdot attending" aria-hidden="true" />
                        {t("attendingLabel")}
                      </span>
                      <select value={attendingId} onChange={(e) => setAttendingId(e.target.value)}>
                        <option value="">—</option>
                        {(people.data ?? []).map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                </>
              )}
              {form === "duplicate" && (
                <>
                  <p className="help">
                    {t("duplicateHelp", {
                      time: time.span({
                        ...v,
                        startsAt: new Date(
                          new Date(v.startsAt).getTime() + v.durationMin * 60_000,
                        ).toISOString(),
                      }),
                    })}
                  </p>
                  <label className="field">
                    {t("unit")}
                    <select value={otherUnit} onChange={(e) => setOtherUnit(e.target.value)}>
                      <option value="">—</option>
                      {(units.data ?? [])
                        .filter((u) => u.id !== v.unitId)
                        .map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.unitNumber} · {u.propertyName}
                          </option>
                        ))}
                    </select>
                  </label>
                </>
              )}
              {warnings && (
                <div className="notice warn" role="alert">
                  <p>{t("viewingWarnings")}</p>
                  <ul>
                    {warnings.map((w) => (
                      <li key={`${w.code}-${"startsAt" in w ? w.startsAt : ""}`}>{warningText(w)}</li>
                    ))}
                  </ul>
                  <button
                    type="button"
                    className="btn"
                    onClick={() =>
                      form &&
                      form !== "decline" &&
                      form !== "cancel" &&
                      act.mutate({ what: form, confirm: true })
                    }
                    disabled={act.isPending}
                  >
                    {t("saveAnyway")}
                  </button>
                </div>
              )}
              <div className="btns">
                <button
                  type="submit"
                  className={`btn ${form === "decline" || form === "cancel" ? "danger" : ""}`}
                  disabled={
                    act.isPending ||
                    (form === "duplicate" && !otherUnit) ||
                    (form === "handover" && isAdmin && (!attendingId || !assignedId)) ||
                    (form === "approveHandover" && !attendingId)
                  }
                >
                  {act.isPending && <span className="spin" aria-hidden="true" />}
                  {t(
                    {
                      decline: "decline",
                      cancel: "cancelViewing",
                      move: isAdmin ? "saveChange" : "sendRequest",
                      handover: isAdmin ? "handOver" : "sendRequest",
                      duplicate: isAdmin ? "bookViewing" : "requestViewing",
                      approveHandover: "approve",
                    }[form],
                  )}
                </button>
                <button type="button" className="btn secondary" onClick={() => open(null)}>
                  {t("back")}
                </button>
              </div>
            </form>
          )}

          {outcomeOpen && (
            <section className="section">
              <div className="sechead">
                <h3>{t("outcome")}</h3>
              </div>
              <div className="card pad stack">
                <p className="help">{t("outcomeHelp")}</p>
                <div className="btns outcome-btns">
                  {VIEWING_OUTCOMES.map((o) => (
                    <button
                      key={o}
                      type="button"
                      className={`btn small ${v.status === o ? "" : "secondary"}`}
                      aria-pressed={v.status === o}
                      disabled={outcome.isPending}
                      onClick={() => outcome.mutate(o)}
                    >
                      {t(`vst_${o}`)}
                    </button>
                  ))}
                </div>
                {v.status === "converted" && (
                  <p className="help">
                    {t(isAdmin ? "convertedAdmin" : "convertedAgent")}{" "}
                    {isAdmin && (
                      <Link className="text-link" to={`/units/${v.unitId}`}>
                        {t("setReserved")}
                      </Link>
                    )}
                  </p>
                )}
              </div>
            </section>
          )}
        </div>
        <div className="unit-side">
          <section className="card pad stack">
            <h3>{t("prospect")}</h3>
            <dl className="facts">
              <div>
                <dt>{t("prospectName")}</dt>
                <dd>{p.name}</dd>
              </div>
              <div>
                <dt>{t("phone")}</dt>
                <dd>
                  <a className="text-link mono" href={`tel:${p.phone.replace(/[^\d+]/g, "")}`}>
                    {p.phone}
                  </a>
                </dd>
              </div>
              {p.preferredMoveIn && (
                <div>
                  <dt>{t("preferredMoveIn")}</dt>
                  <dd>{formatDate(p.preferredMoveIn)}</dd>
                </div>
              )}
              {p.budgetSen != null && (
                <div>
                  <dt>{t("budgetRM")}</dt>
                  <dd>{formatRM(p.budgetSen)}</dd>
                </div>
              )}
              {p.occupants != null && (
                <div>
                  <dt>{t("prospectOccupants")}</dt>
                  <dd>{p.occupants}</dd>
                </div>
              )}
              {p.notes && (
                <div>
                  <dt>{t("prospectNotes")}</dt>
                  <dd>{p.notes}</dd>
                </div>
              )}
              {v.notes && (
                <div>
                  <dt>{t("viewingNotes")}</dt>
                  <dd>{v.notes}</dd>
                </div>
              )}
            </dl>
          </section>
          <Link to={`/units/${v.unitId}`} className="text-link">
            {t("openUnit")}
          </Link>
        </div>
      </div>
    </>
  );
}
