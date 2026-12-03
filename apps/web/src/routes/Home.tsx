import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type UnitStatus, formatRM, overlaps } from "@unitkeeper/shared";
import { ChevronRight, CircleCheck, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useOutletContext } from "react-router";
import type { Me } from "../api/auth.ts";
import { api } from "../api/client.ts";
import { type HomeData, type HomeEnded, type HomeRent, homeKey, useHome } from "../api/home.ts";
import { type Viewing, viewingsApi, viewingsKey } from "../api/viewings.ts";
import { type AppNotification, notificationsKey, useUnreadCount } from "../api/notifications.ts";
import { FormError } from "../components/AuthShell.tsx";
import { UnitStatusLabel } from "../components/UnitStatus.tsx";
import { ViewingPeople, ViewingRow, useViewingTime } from "../components/Viewing.tsx";
import { errorMessage } from "../lib/errors.ts";
import { useWide } from "../lib/useWide.ts";
import { notificationText } from "./Notifications.tsx";

// US-33 Home (FR-DASH-001/002, FR-TEN-007), from the Figma layout plan, board 7: what needs me today, in
// FR-DASH-002's order: viewing requests first. Sections with nothing in them disappear; a quiet day says "All
// clear".

type AdminHome = Extract<HomeData, { role: "admin" }>;
type AgentHome = Extract<HomeData, { role: "agent" }>;

/** A date in the reader's language: "Sunday 12 December" (long) or "15 Dec" (short). */
function useDay() {
  const { i18n } = useTranslation();
  const locale = i18n.language === "zh-CN" ? "zh-CN" : "en-GB";
  const at = (iso: string) => new Date(`${iso}T00:00:00Z`);
  return {
    long: (iso: string) =>
      new Intl.DateTimeFormat(locale, {
        weekday: "long",
        day: "numeric",
        month: "long",
        timeZone: "UTC",
      }).format(at(iso)),
    short: (iso: string) =>
      new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", timeZone: "UTC" }).format(at(iso)),
    daysBetween: (from: string, to: string) =>
      Math.round((at(to).getTime() - at(from).getTime()) / 86_400_000),
  };
}

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="section">
      <div className="sechead">
        <h3>{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

/** "B-12-3 · Lee Mei Ling": the unit, and who lives there when the renter still has a name (not purged). */
const who = (r: { unitNumber: string; renterName: string | null }) =>
  r.renterName ? `${r.unitNumber} · ${r.renterName}` : r.unitNumber;

function RentRow({ r, today }: { r: HomeRent; today: string }) {
  const { t } = useTranslation();
  const day = useDay();
  const inDays = day.daysBetween(today, r.dueDate);
  const when =
    r.daysOverdue > 0
      ? t("homeOverdue", { count: r.daysOverdue })
      : inDays === 0
        ? t("homeDueToday")
        : t("homeDueIn", { date: day.short(r.dueDate), count: inDays });
  return (
    <Link to={`/tenancies/${r.tenancyId}`} className="row link">
      <span className="grow">
        <span className="l1">{who(r)}</span>
        {/* When first: on a narrow phone the line may be cut short, and the property matters less. */}
        <span className="l2">
          <span className={r.daysOverdue > 0 ? "neg-text" : ""}>{when}</span> · {r.propertyName}
        </span>
      </span>
      <span className="end tnum">{formatRM(r.amountSen)}</span>
    </Link>
  );
}

function EndedRow({ e }: { e: HomeEnded }) {
  const { t } = useTranslation();
  const day = useDay();
  return (
    <Link to={`/tenancies/${e.tenancyId}`} className="row link">
      <span className="grow">
        <span className="l1">{who(e)}</span>
        <span className="l2 wrap">
          {t("homeEndedNotClosed", { date: day.short(e.endDate) })} · {e.propertyName}
        </span>
        <span className="l2 wrap acc-text">{t("homeEndedAction")}</span>
      </span>
      <ChevronRight size={16} strokeWidth={1.5} aria-hidden="true" className="chev" />
    </Link>
  );
}

/** "and 4 more": a list Home cut short. */
function More({ shown, total }: { shown: number; total: number }) {
  const { t } = useTranslation();
  return total > shown ? <p className="row help">{t("homeMore", { count: total - shown })}</p> : null;
}

const TILES: UnitStatus[] = ["occupied", "vacant", "notice_given", "reserved"];

function UnitTiles({ counts }: { counts: Record<UnitStatus, number> }) {
  const { t } = useTranslation();
  return (
    <Section
      title={t("units")}
      action={
        <Link className="text-link sechead-action" to="/units">
          {t("homeAllUnits")}
        </Link>
      }
    >
      <div className="tiles">
        {TILES.map((s) => (
          <Link key={s} to={`/units?status=${s}`} className="tile">
            <span className="tile-num tnum">{counts[s]}</span>
            <UnitStatusLabel status={s} />
          </Link>
        ))}
      </div>
    </Section>
  );
}

/**
 * FR-VIEW-013: requests whose times overlap for the same unit, together: approving one declines the others. Each
 * group is a list of requests, soonest first.
 */
function groupOverlapping(requests: Viewing[]) {
  const groups: Viewing[][] = [];
  for (const v of requests) {
    const group = groups.find((g) => g[0]!.unitId === v.unitId && g.some((o) => overlaps(o, v)));
    if (group) group.push(v);
    else groups.push([v]);
  }
  return groups;
}

/**
 * US-38 on Home (FR-DASH-002): viewing requests first. Overlapping ones for a unit come as one card, "Approve Tan",
 * "Approve Lim" and "Decline" (all of them); a request on its own has Approve and Decline. Each opens its viewing.
 */
function ViewingRequests({ requests }: { requests: Viewing[] }) {
  const { t } = useTranslation();
  const time = useViewingTime();
  const queryClient = useQueryClient();
  const act = useMutation({
    mutationFn: async ({ approve, decline }: { approve?: string; decline?: string[] }) => {
      if (approve) await viewingsApi.approve(approve);
      for (const id of decline ?? []) await viewingsApi.decline(id, "");
    },
    onSettled: async () => {
      await queryClient.invalidateQueries({ queryKey: homeKey });
      await queryClient.invalidateQueries({ queryKey: viewingsKey });
    },
  });
  return (
    <Section title={t("viewingRequestsCount", { count: requests.length })}>
      {act.error && <FormError>{errorMessage(t, act.error)}</FormError>}
      <div className="stack">
        {groupOverlapping(requests).map((group) => {
          const first = group[0]!;
          const single = group.length === 1;
          return (
            <div key={first.id} className="card list request-group">
              <div className="row">
                <span className="grow">
                  <span className="l1">
                    {first.unitNumber}, {first.propertyName} · {time.full(first)}
                  </span>
                  {!single && <span className="l2">{t("sameTime", { count: group.length })}</span>}
                </span>
              </div>
              {group.map((v) => (
                <Link key={v.id} to={`/viewings/${v.id}`} className="row link">
                  <span className="grow">
                    <span className="l2 wrap">
                      {/* FR-VIEW-015: a move or handover of an approved viewing, not a new one. */}
                      {v.replacesId && (
                        <span className="tag">
                          {t(v.changeKind === "handover" ? "handoverRequest" : "changeRequest")}
                        </span>
                      )}
                      {/* A request on its own has its time in the card's first line already. */}
                      {!single && `${time.span(v)} · `}
                      <ViewingPeople v={v} compact />
                    </span>
                  </span>
                </Link>
              ))}
              <div className="row btns">
                {group.map((v) =>
                  // US-29: a handover needs the Admin to choose who attends, on the viewing page.
                  v.changeKind === "handover" ? (
                    <Link key={v.id} to={`/viewings/${v.id}`} className="btn small">
                      {t("chooseAndApprove")}
                    </Link>
                  ) : (
                    <button
                      key={v.id}
                      type="button"
                      className="btn small"
                      disabled={act.isPending}
                      onClick={() => act.mutate({ approve: v.id })}
                    >
                      {single ? t("approve") : t("approveWho", { name: v.assigned.name })}
                    </button>
                  ),
                )}
                <button
                  type="button"
                  className="btn small secondary"
                  disabled={act.isPending}
                  onClick={() => act.mutate({ decline: group.map((v) => v.id) })}
                >
                  {t("decline")}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </Section>
  );
}

function AdminDashboard({ home }: { home: AdminHome }) {
  const { t } = useTranslation();
  const wide = useWide();
  const quiet =
    home.rent.total === 0 &&
    home.ended.total === 0 &&
    home.deliveryProblems === 0 &&
    home.viewingRequests.length === 0 &&
    home.viewingsToReassign.length === 0;
  const reassign = home.viewingsToReassign.length > 0 && (
    <Section title={t("toReassign", { count: home.viewingsToReassign.length })}>
      <div className="card list">
        {home.viewingsToReassign.map((v) => (
          <ViewingRow key={v.id} v={v} />
        ))}
      </div>
    </Section>
  );
  const requests = home.viewingRequests.length > 0 && <ViewingRequests requests={home.viewingRequests} />;
  const todays = home.viewingsToday.length > 0 && (
    <Section title={t("todaysViewings")}>
      <div className="card list">
        {home.viewingsToday.map((v) => (
          <ViewingRow key={v.id} v={v} />
        ))}
      </div>
    </Section>
  );

  const problem = home.deliveryProblems > 0 && (
    <div className="card pad notice warn" role="status">
      <TriangleAlert size={20} strokeWidth={1.5} aria-hidden="true" />
      <p>
        {t("deliveryProblem", { count: home.deliveryProblems })}{" "}
        <Link className="text-link" to="/notifications">
          {t("openNotifications")}
        </Link>
      </p>
    </div>
  );
  const allClear = quiet && (
    <div className="card pad all-clear">
      <CircleCheck size={20} strokeWidth={1.5} aria-hidden="true" className="pos-text" />
      <div>
        <h3>{t("homeAllClear")}</h3>
        <p className="help">{t("homeAllClearText")}</p>
      </div>
    </div>
  );
  const rent = home.rent.total > 0 && (
    <Section title={t("homeRent")}>
      <div className="card list">
        {home.rent.items.map((r) => (
          <RentRow key={`${r.tenancyId}-${r.dueDate}`} r={r} today={home.today} />
        ))}
        <More shown={home.rent.items.length} total={home.rent.total} />
      </div>
    </Section>
  );
  const ended = home.ended.total > 0 && (
    <Section title={t("homeDecide")}>
      <div className="card list">
        {home.ended.items.map((e) => (
          <EndedRow key={e.tenancyId} e={e} />
        ))}
        <More shown={home.ended.items.length} total={home.ended.total} />
      </div>
    </Section>
  );
  const units = <UnitTiles counts={home.units} />;
  const fine = home.deliveryProblems === 0 && <p className="help home-fine">{t("homeAllFine")}</p>;

  // Board 7: on a phone one column in FR-DASH-002's order; on a desktop, decisions on the left, rent and units
  // on the right (one column when there is nothing to decide, rather than an empty half).
  return wide && (requests || reassign || ended || todays) ? (
    <>
      {problem}
      {allClear}
      <div className="home-cols">
        <div className="home-col">
          {requests}
          {reassign}
          {ended}
          {todays}
        </div>
        <div className="home-col">
          {rent}
          {units}
          {fine}
        </div>
      </div>
    </>
  ) : (
    <div className="home-col">
      {problem}
      {allClear}
      {requests}
      {reassign}
      {rent}
      {ended}
      {todays}
      {units}
      {fine}
    </div>
  );
}

function AgentDashboard({ home }: { home: AgentHome }) {
  const { t } = useTranslation();
  const unread = useQuery({
    queryKey: [...notificationsKey, "home-unread"],
    queryFn: async () =>
      (await api<{ notifications: AppNotification[] }>("GET", "/notifications?unread=true")).notifications,
  });
  const total = home.available.vacant + home.available.noticeGiven;
  const latest = unread.data?.slice(0, 3) ?? [];
  const unreadCount = useUnreadCount().data;
  return (
    <div className="home-col">
      {/* FR-DASH-001: their viewings and requests first, soonest first. */}
      <Section
        title={t("yourViewings")}
        action={
          <Link className="text-link sechead-action" to="/viewings/new">
            {t("requestViewing")}
          </Link>
        }
      >
        {home.viewings.length > 0 ? (
          <div className="card list">
            {home.viewings.map((v) => (
              <ViewingRow key={v.id} v={v} />
            ))}
          </div>
        ) : (
          <p className="help">{t("noViewings")}</p>
        )}
      </Section>
      <Link to="/units" className="card pad available-card">
        <span className="big tnum">{t("homeAvailable", { count: total })}</span>
        <span className="help">
          {t("homeAvailableSplit", { vacant: home.available.vacant, notice: home.available.noticeGiven })}
        </span>
      </Link>
      {latest.length > 0 && (
        <Section
          // The badge's count: the list is one page (at most 30) and only its first 3 show.
          title={t("homeNotifications", { count: unreadCount ?? latest.length })}
          action={
            <Link className="text-link sechead-action" to="/notifications">
              {t("openNotifications")}
            </Link>
          }
        >
          <div className="card list">
            {latest.map((n) => (
              <Link key={n.id} to="/notifications" className="row link">
                <span className="grow">
                  <span className="l2 wrap">{notificationText(t, n)}</span>
                </span>
              </Link>
            ))}
          </div>
        </Section>
      )}
    </div>
  );
}

/** US-33 Home: the greeting, the day, then what needs the user today; Admins and Agents each get their own. */
export function Home() {
  const { t } = useTranslation();
  const me = useOutletContext<Me>();
  const home = useHome();
  const day = useDay();
  const data = home.data;
  const needs =
    data?.role === "admin"
      ? data.viewingRequests.length +
        data.viewingsToReassign.length +
        data.rent.total +
        data.ended.total +
        (data.deliveryProblems > 0 ? 1 : 0)
      : null;

  return (
    <>
      <div className="pagehead">
        <h2>{t("hello", { name: me.displayName })}</h2>
        {data && (
          <p className="sub">
            {day.long(data.today)}
            {needs !== null && ` · ${needs > 0 ? t("homeNeedYou", { count: needs }) : t("homeNeedNothing")}`}
          </p>
        )}
      </div>
      {home.isError && <FormError>{errorMessage(t, home.error)}</FormError>}
      {data?.role === "admin" && <AdminDashboard home={data} />}
      {data?.role === "agent" && <AgentDashboard home={data} />}
    </>
  );
}
