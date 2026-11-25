import { type TenancyStatus, businessDate, formatDate, formatRM } from "@unitkeeper/shared";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { portfolioKey } from "../api/properties.ts";
import {
  type RentPeriod,
  type TenancySummary,
  tenanciesApi,
  tenanciesKey,
  useTenancy,
} from "../api/tenancies.ts";
import { DeleteRecord } from "../components/Confirmable.tsx";
import { Agreement } from "./Agreement.tsx";
import { Deposits } from "./Deposits.tsx";
import { Photos } from "./Photos.tsx";
import { RentMonthRow } from "./RentMonths.tsx";
import { TenancyActions } from "./TenancyActions.tsx";

/** Colour of the dot per tenancy status: active is calm, expired needs attention. */
const TONE: Record<TenancyStatus, string> = { upcoming: "acc", active: "pos", expired: "warn", closed: "" };

export function TenancyStatusLabel({ status }: { status: TenancyStatus }) {
  const { t } = useTranslation();
  return <span className={`status ${TONE[status]}`}>{t(`ten_${status}`)}</span>;
}

/**
 * A unit's or a renter's tenancies, newest first (FR-RNT-005, US-10 to come). `show` picks what each row names:
 * the renter on a unit's page, the unit on a renter's page.
 */
export function TenancyList({ tenancies, show }: { tenancies: TenancySummary[]; show: "renter" | "unit" }) {
  const { t } = useTranslation();
  if (tenancies.length === 0) return <p className="row help">{t("noTenancies")}</p>;
  return (
    <>
      {tenancies.map((x) => (
        <Link key={x.id} to={`/tenancies/${x.id}`} className="row link">
          <span className="grow">
            <span className={`l1 ${show === "unit" ? "mono" : ""}`}>
              {show === "renter" ? x.renterName : `${x.unitNumber} · ${x.propertyName}`}
            </span>
            {/* CR-009: dates and rent wrap as whole items instead of being cut off on a phone. */}
            <span className="l2 meta">
              <span>{`${formatDate(x.startDate)} – ${formatDate(x.endDate)}`}</span>
              <span>{formatRM(x.monthlyRentSen)}</span>
            </span>
          </span>
          <span className="end">
            <TenancyStatusLabel status={x.status} />
          </span>
          <ChevronRight size={16} strokeWidth={1.5} aria-hidden="true" className="chev" />
        </Link>
      ))}
    </>
  );
}

/**
 * US-12: one tenancy, its dates and its rent schedule (FR-RENT-001); US-14: its move-out, renewal links, rent
 * changes, and the actions for them; US-15: its deposits; CR-008: delete one entered by mistake. Admin only
 * (CR-006).
 */
export function TenancyPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const id = useParams().id ?? "";
  const tenancy = useTenancy(id);
  if (tenancy.isPending) return <p className="help">{t("loading")}</p>;
  if (tenancy.isError) {
    return (
      <div className="card empty-state">
        <p>{t("notFoundTenancy")}</p>
      </div>
    );
  }
  const x = tenancy.data;
  const facts: [string, string][] = [
    [t("startDate"), formatDate(x.startDate)],
    [t("endDate"), formatDate(x.endDate)],
    [t("durationMonths"), String(x.durationMonths)],
    [t("monthlyRent"), formatRM(x.monthlyRentSen)],
    ...(x.moveOutDate ? ([[t("movedOut"), formatDate(x.moveOutDate)]] as [string, string][]) : []),
  ];
  return (
    <>
      <Link to={`/units/${x.unitId}`} className="text-link back-link">
        <ChevronLeft size={16} strokeWidth={1.5} aria-hidden="true" />
        {x.unitNumber}
      </Link>
      <div className="pagehead">
        <div>
          <h2>{x.renterName}</h2>
          <p className="facts">{`${t("tenancy")} · ${x.unitNumber} · ${x.propertyName}`}</p>
        </div>
        <TenancyStatusLabel status={x.status} />
      </div>

      <section className="section">
        <div className="card pad stack">
          <Link to={`/renters/${x.renterId}`} className="plain-link">
            <span className="t3 small">{t("renter")}</span>
            <div>
              {x.renterName} <span className="mono t3">{x.renterIdMasked}</span>
            </div>
          </Link>
          <dl className="kv">
            {facts.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          {x.occupantsNote && <p className="notes">{`${t("occupants")}: ${x.occupantsNote}`}</p>}
          {x.notes && <p className="notes">{x.notes}</p>}
          {/* FR-TEN-008: the chain of renewals, both ways. */}
          {x.renewedFromId && (
            <Link to={`/tenancies/${x.renewedFromId}`} className="text-link">
              {t("renewedFrom")}
            </Link>
          )}
          {x.renewedById && (
            <Link to={`/tenancies/${x.renewedById}`} className="text-link">
              {t("renewedBy")}
            </Link>
          )}
        </div>
      </section>

      <TenancyActions tenancy={x} />

      {x.amendments.length > 0 && (
        <section className="section">
          <div className="sechead">
            <h3>{t("rentChanges")}</h3>
          </div>
          <div className="card list">
            {x.amendments.map((a) => {
              const from = x.periods.find((p) => p.periodNo === a.effectivePeriodNo);
              return (
                <div key={a.id} className="row">
                  <span className="grow">
                    <span className="l1">
                      {t("rentFromPeriod", {
                        amount: formatRM(a.monthlyRentSen),
                        n: a.effectivePeriodNo,
                        date: from ? formatDate(from.dueDate) : "",
                      })}
                    </span>
                    <span className="l2 wrap">
                      {[a.createdBy, a.reason && `“${a.reason}”`].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      )}

      <Agreement tenancyId={x.id} />
      <Photos tenancyId={x.id} />

      <Deposits tenancy={x} />

      <RentSchedule periods={x.periods} />

      <DeleteRecord
        label={t("deleteTenancy")}
        help={t("deleteTenancyHelp")}
        confirmLabel={t("deleteTenancyConfirm")}
        remove={() => tenanciesApi.remove(x.id)}
        onDeleted={async () => {
          navigate(`/units/${x.unitId}`, { replace: true });
          // The unit's status may have changed (the renter who lived there is gone).
          await queryClient.invalidateQueries({ queryKey: tenanciesKey });
          await queryClient.invalidateQueries({ queryKey: portfolioKey });
        }}
      />
    </>
  );
}

/** How many months the schedule shows before "Show all". */
const SHOWN_MONTHS = 3;

/**
 * The months that matter now, from the first one still owed (US-21: an overdue month first), or the last ones
 * once all are paid; months cancelled by a move-out are left out, and the whole schedule is one tap away
 * (CR-009). A long tenancy's 24 or 60 months would otherwise push deposits and the rest of the page far down.
 * A month without a status (not yet known) counts as owed from its due date.
 */
export function windowOfMonths<T extends Pick<RentPeriod, "dueDate" | "cancelledAt"> & { status?: string }>(
  periods: T[],
  today: string,
  size = SHOWN_MONTHS,
) {
  const due = periods.filter((p) => !p.cancelledAt);
  // Months after a move-out are cancelled: the window shows real rent, and "Show all" has the rest.
  const months = due.length > 0 ? due : periods;
  const owed = (p: T) => (p.status === undefined ? p.dueDate >= today : p.status !== "paid");
  const next = months.findIndex(owed);
  const start = next === -1 ? Math.max(0, months.length - size) : next;
  return months.slice(start, start + size);
}

function RentSchedule({ periods }: { periods: RentPeriod[] }) {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  const [openMonth, setOpenMonth] = useState<string | null>(null);
  const shown = all ? periods : windowOfMonths(periods, businessDate(new Date()));
  const more = periods.length > SHOWN_MONTHS;
  return (
    <section className="section">
      <div className="sechead">
        <h3>{t("rentSchedule")}</h3>
        {more && (
          <button
            type="button"
            className="text-link sechead-action"
            aria-expanded={all}
            onClick={() => setAll((v) => !v)}
          >
            {all ? t("showFewerMonths") : t("showAllMonths", { count: periods.length })}
          </button>
        )}
      </div>
      <div className="card list">
        {/* US-20/21: each month's status; tap one to see, record or void its payments. */}
        {shown.map((p) => (
          <RentMonthRow
            key={p.id}
            month={p}
            open={openMonth === p.id}
            onToggle={() => setOpenMonth((id) => (id === p.id ? null : p.id))}
          />
        ))}
      </div>
    </section>
  );
}
