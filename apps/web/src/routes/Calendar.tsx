import { addDays, businessDate, formatRM } from "@unitkeeper/shared";
import {
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Clock,
  Plus,
  RefreshCw,
  TriangleAlert,
  Wallet,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useOutletContext } from "react-router";
import type { Me } from "../api/auth.ts";
import { type CalendarData, type CalendarFilters, useCalendar } from "../api/calendar.ts";
import { useProperties } from "../api/properties.ts";
import { usePeople } from "../api/viewings.ts";
import { FormError } from "../components/AuthShell.tsx";
import { ViewingPeople, ViewingStatusLabel, useViewingTime } from "../components/Viewing.tsx";
import { errorMessage } from "../lib/errors.ts";

// US-31 Calendar (FR-CAL-001 to -007): month, week, day and list views; weeks start on Monday; times in 24-hour
// Malaysia time. Rent due, rent overdue, renewals and viewings each have their own colour, icon and label
// (FR-CAL-004). An Admin sees everything and filters by Agent, property and type; an Agent sees their own
// viewings and requests, and other people's only as time slots (FR-CAL-002). Every event opens what it is about.

type View = "month" | "week" | "day" | "list";
const VIEWS: View[] = ["month", "week", "day", "list"];
/** The day view's hours (a viewing outside them still shows, under the nearest hour). */
const HOURS = Array.from({ length: 15 }, (_, i) => i + 7); // 07:00–21:00

/** Day of the week, Monday = 0. */
const weekday = (iso: string) => (new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7;
const monthStart = (iso: string) => `${iso.slice(0, 7)}-01`;
const monthEnd = (iso: string) => addDays(`${addDays(monthStart(iso), 32).slice(0, 7)}-01`, -1);

/** The days a view shows, Monday first. */
export function rangeOf(view: View, day: string) {
  if (view === "day") return { from: day, to: day };
  if (view === "week") {
    const from = addDays(day, -weekday(day));
    return { from, to: addDays(from, 6) };
  }
  if (view === "list") return { from: monthStart(day), to: monthEnd(day) };
  const first = monthStart(day);
  const from = addDays(first, -weekday(first));
  const last = monthEnd(day);
  return { from, to: addDays(last, 6 - weekday(last)) };
}

/** One thing on the calendar, flattened for display: when, what, where it opens. */
interface Item {
  key: string;
  date: string;
  /** Minutes after midnight, for ordering and the day view; rent and renewals come first in a day. */
  minute: number;
  kind: "rent_due" | "rent_overdue" | "renewal" | "viewing" | "slot";
  node: ReactNode;
}

function useItems(data: CalendarData | undefined): Item[] {
  const { t } = useTranslation();
  const time = useViewingTime();
  if (!data) return [];
  const minuteOf = (iso: string) => {
    const [h, m] = time.time(iso).split(":").map(Number);
    return (h ?? 0) * 60 + (m ?? 0);
  };
  const items: Item[] = [];
  for (const r of data.rent ?? []) {
    items.push({
      key: `rent-${r.rentPeriodId}`,
      date: r.date,
      minute: -2,
      kind: r.type,
      node: (
        <EventRow
          to={`/tenancies/${r.tenancyId}`}
          kind={r.type}
          label={t(r.type === "rent_due" ? "ev_rent_due" : "ev_rent_overdue")}
          title={`${r.unitNumber}, ${r.propertyName}`}
          meta={formatRM(r.amountSen)}
        />
      ),
    });
  }
  for (const r of data.renewals ?? []) {
    items.push({
      key: `renewal-${r.tenancyId}`,
      date: r.date,
      minute: -1,
      kind: "renewal",
      node: (
        <EventRow
          to={`/tenancies/${r.tenancyId}`}
          kind="renewal"
          label={t("ev_renewal")}
          title={`${r.unitNumber}, ${r.propertyName}`}
        />
      ),
    });
  }
  for (const v of data.viewings) {
    items.push({
      key: `viewing-${v.id}`,
      date: businessDate(new Date(v.startsAt)),
      minute: minuteOf(v.startsAt),
      kind: "viewing",
      node: (
        <EventRow
          to={`/viewings/${v.id}`}
          kind="viewing"
          label={t("ev_viewing")}
          title={`${time.span(v)} · ${v.unitNumber}, ${v.propertyName}`}
          meta={
            <>
              <ViewingStatusLabel status={v.status} /> <ViewingPeople v={v} compact />
            </>
          }
        />
      ),
    });
  }
  for (const [n, s] of (data.slots ?? []).entries()) {
    items.push({
      // Two people's requests for the same unit and time are two slots.
      key: `slot-${s.unitId}-${s.startsAt}-${n}`,
      date: businessDate(new Date(s.startsAt)),
      minute: minuteOf(s.startsAt),
      kind: "slot",
      node: (
        <EventRow
          to={`/units/${s.unitId}`}
          kind="slot"
          label={t(s.state === "busy" ? "slotBusy" : "slotPending")}
          title={`${time.span(s)} · ${s.unitNumber}, ${s.propertyName}`}
        />
      ),
    });
  }
  return items.sort((a, b) => a.date.localeCompare(b.date) || a.minute - b.minute);
}

const ICON = {
  rent_due: Wallet,
  rent_overdue: TriangleAlert,
  renewal: RefreshCw,
  viewing: CalendarClock,
  slot: Clock,
} as const;

/** FR-CAL-004/006: an event in its colour, with its icon and label (never colour alone); it opens its record. */
function EventRow(props: { to: string; kind: Item["kind"]; label: string; title: string; meta?: ReactNode }) {
  const Icon = ICON[props.kind];
  return (
    <Link to={props.to} className={`row link cal-event ev-${props.kind}`}>
      <Icon size={18} strokeWidth={1.5} aria-hidden="true" className="ev-icon" />
      <span className="grow">
        <span className="l1">
          <span className="ev-label">{props.label}</span> {props.title}
        </span>
        {props.meta && <span className="l2 wrap">{props.meta}</span>}
      </span>
    </Link>
  );
}

export function Calendar() {
  const { t, i18n } = useTranslation();
  const me = useOutletContext<Me>();
  const isAdmin = me.role === "admin";
  const today = businessDate(new Date());
  const [view, setView] = useState<View>("month");
  const [day, setDay] = useState(today);
  const [agentId, setAgentId] = useState("");
  const [propertyId, setPropertyId] = useState("");
  const [types, setTypes] = useState<NonNullable<CalendarFilters["types"]>>(["rent", "renewal", "viewing"]);
  const people = usePeople(isAdmin);
  const properties = useProperties();
  const { from, to } = rangeOf(view, day);
  const cal = useCalendar(from, to, {
    agentId: agentId || undefined,
    propertyId: propertyId || undefined,
    types: isAdmin && types.length < 3 ? types : undefined,
  });
  const items = useItems(cal.data);
  const locale = i18n.language === "zh-CN" ? "zh-CN" : "en-GB";
  const fmt = (iso: string, o: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale, { ...o, timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
  const onDay = (d: string) => items.filter((i) => i.date === d);

  const step = (dir: 1 | -1) => {
    if (view === "day") setDay(addDays(day, dir));
    else if (view === "week") setDay(addDays(day, 7 * dir));
    else setDay(dir === 1 ? addDays(monthEnd(day), 1) : monthStart(addDays(monthStart(day), -1)));
  };
  const title =
    view === "day"
      ? fmt(day, { weekday: "long", day: "numeric", month: "long", year: "numeric" })
      : view === "week"
        ? `${fmt(from, { day: "numeric", month: "short" })} – ${fmt(to, { day: "numeric", month: "short", year: "numeric" })}`
        : fmt(day, { month: "long", year: "numeric" });
  const weekdayNames = Array.from({ length: 7 }, (_, i) =>
    fmt(addDays("2027-03-01", i), { weekday: "short" }),
  );

  const agenda = (d: string, empty = true) => {
    const list = onDay(d);
    if (list.length === 0 && !empty) return null;
    return (
      <section key={d} className="section">
        <div className="sechead">
          <h3>{fmt(d, { weekday: "long", day: "numeric", month: "long" })}</h3>
          <Link className="text-link sechead-action" to={`/viewings/new?date=${d}`}>
            <Plus size={14} strokeWidth={1.5} aria-hidden="true" />
            {t(isAdmin ? "bookViewing" : "requestViewing")}
          </Link>
        </div>
        {list.length > 0 ? (
          <div className="card list">
            {list.map((i) => (
              <div key={i.key}>{i.node}</div>
            ))}
          </div>
        ) : (
          <p className="help">{t("nothingThisDay")}</p>
        )}
      </section>
    );
  };

  return (
    <>
      <div className="pagehead">
        <h2 className="title-in-bar">{t("calendar")}</h2>
        <Link to="/viewings" className="text-link">
          {t("allViewings")}
        </Link>
      </div>
      <div className="cal-toolbar">
        <div className="segs" role="group" aria-label={t("calendarView")}>
          {VIEWS.map((v) => (
            <button
              key={v}
              type="button"
              className="seg"
              aria-pressed={view === v}
              onClick={() => setView(v)}
            >
              {t(`calView_${v}`)}
            </button>
          ))}
        </div>
        <div className="cal-nav">
          <button
            type="button"
            className="btn small secondary"
            aria-label={t("previous")}
            onClick={() => step(-1)}
          >
            <ChevronLeft size={16} strokeWidth={1.5} aria-hidden="true" />
          </button>
          <span className="cal-title" aria-live="polite">
            {title}
          </span>
          <button
            type="button"
            className="btn small secondary"
            aria-label={t("next")}
            onClick={() => step(1)}
          >
            <ChevronRight size={16} strokeWidth={1.5} aria-hidden="true" />
          </button>
          <button type="button" className="btn small secondary" onClick={() => setDay(today)}>
            {t("today")}
          </button>
        </div>
      </div>
      {isAdmin && (
        <div className="cal-filters">
          <label className="field">
            {t("agentFilter")}
            <select value={agentId} onChange={(e) => setAgentId(e.target.value)}>
              <option value="">{t("allAgents")}</option>
              {(people.data ?? [])
                .filter((p) => p.role === "agent")
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </select>
          </label>
          <label className="field">
            {t("property")}
            <select value={propertyId} onChange={(e) => setPropertyId(e.target.value)}>
              <option value="">{t("allProperties")}</option>
              {(properties.data ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <fieldset className="cal-types">
            <legend>{t("eventTypes")}</legend>
            {(["rent", "renewal", "viewing"] as const).map((k) => (
              <label key={k} className="check">
                <input
                  type="checkbox"
                  checked={types.includes(k)}
                  onChange={(e) => setTypes(e.target.checked ? [...types, k] : types.filter((x) => x !== k))}
                />
                {t(`evType_${k}`)}
              </label>
            ))}
          </fieldset>
        </div>
      )}
      {cal.isError && <FormError>{errorMessage(t, cal.error)}</FormError>}

      {view === "month" && (
        <>
          <div className="cal-month card" role="grid" aria-label={title}>
            {/* Rows for assistive technology only: the cells lay out as one 7-column grid. */}
            <div className="cal-week" role="row">
              {weekdayNames.map((w) => (
                <div key={w} className="cal-h" role="columnheader">
                  {w}
                </div>
              ))}
            </div>
            {Array.from({ length: ((Date.parse(to) - Date.parse(from)) / 86_400_000 + 1) / 7 }, (_, w) => (
              <div key={w} className="cal-week" role="row">
                {Array.from({ length: 7 }, (_, i) => addDays(from, w * 7 + i)).map((d) => {
                  const list = onDay(d);
                  const kinds = [...new Set(list.map((i) => i.kind))];
                  return (
                    <button
                      key={d}
                      type="button"
                      role="gridcell"
                      aria-selected={d === day}
                      aria-label={`${fmt(d, { weekday: "long", day: "numeric", month: "long" })}${
                        list.length ? `, ${t("eventsCount", { count: list.length })}` : ""
                      }`}
                      className={`cal-day ${d.slice(0, 7) !== day.slice(0, 7) ? "out" : ""} ${d === today ? "today" : ""} ${d === day ? "sel" : ""}`}
                      onClick={() => setDay(d)}
                    >
                      <span className="n">{Number(d.slice(8))}</span>
                      <span className="dots" aria-hidden="true">
                        {kinds.slice(0, 4).map((k) => (
                          <i key={k} className={`dot ev-${k}`} />
                        ))}
                      </span>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
          <div className="cal-legend" aria-hidden="true">
            {(isAdmin
              ? (["rent_due", "rent_overdue", "renewal", "viewing"] as const)
              : (["viewing", "slot"] as const)
            ).map((k) => (
              <span key={k} className={`ev-${k}`}>
                <i className={`dot ev-${k}`} />
                {t(k === "slot" ? "slotLegend" : `ev_${k}`)}
              </span>
            ))}
          </div>
          {agenda(day)}
        </>
      )}

      {view === "week" && Array.from({ length: 7 }, (_, i) => addDays(from, i)).map((d) => agenda(d))}

      {view === "day" && (
        <section className="section">
          <div className="card list cal-hours">
            {/* Rent and renewals that day, before the hours. */}
            {onDay(day)
              .filter((i) => i.minute < 0)
              .map((i) => (
                <div key={i.key}>{i.node}</div>
              ))}
            {HOURS.map((h) => {
              const inHour = onDay(day).filter(
                (i) =>
                  i.minute >= 0 &&
                  (Math.floor(i.minute / 60) === h ||
                    (h === 7 && i.minute < 420) ||
                    (h === 21 && i.minute >= 1320)),
              );
              const hh = `${String(h).padStart(2, "0")}:00`;
              return (
                <div key={h} className="cal-hour">
                  <span className="cal-hour-label tnum">{hh}</span>
                  <div className="grow">
                    {inHour.map((i) => (
                      <div key={i.key}>{i.node}</div>
                    ))}
                    {/* FR-CAL-007: an empty hour books a viewing then. */}
                    {inHour.length === 0 && day >= today && (
                      <Link
                        className="cal-free"
                        to={`/viewings/new?date=${day}&time=${hh}`}
                        aria-label={t("bookAt", { time: hh })}
                      >
                        <Plus size={14} strokeWidth={1.5} aria-hidden="true" />
                      </Link>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {view === "list" && (
        <>
          {items.length === 0 && cal.isSuccess && (
            <div className="card empty-state">
              <p>{t("nothingThisMonth")}</p>
            </div>
          )}
          {[...new Set(items.map((i) => i.date))].map((d) => agenda(d, false))}
        </>
      )}
    </>
  );
}
