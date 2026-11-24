import { type TenancyStatus, formatDate, formatRM } from "@unitkeeper/shared";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { portfolioKey } from "../api/properties.ts";
import { type TenancySummary, tenanciesApi, tenanciesKey, useTenancy } from "../api/tenancies.ts";
import { DeleteRecord } from "../components/Confirmable.tsx";
import { Deposits } from "./Deposits.tsx";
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
            <span className="l2">
              {`${formatDate(x.startDate)} – ${formatDate(x.endDate)} · ${formatRM(x.monthlyRentSen)}`}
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
          <h2>{t("tenancy")}</h2>
          <p className="facts">{`${x.unitNumber} · ${x.propertyName}`}</p>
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

      <Deposits tenancy={x} />

      <section className="section">
        <div className="sechead">
          <h3>{t("rentSchedule")}</h3>
        </div>
        <div className="card list">
          {x.periods.map((p) => (
            <div key={p.id} className={`row ${p.cancelledAt ? "cancelled" : ""}`}>
              <span className="grow">
                <span className="l1">{formatDate(p.dueDate)}</span>
                <span className="l2">
                  {t("periodN", { n: p.periodNo })}
                  {p.isMigrated && ` · ${t("paidBefore")}`}
                  {p.cancelledAt && ` · ${t("periodCancelled")}`}
                </span>
              </span>
              <span className="end mono">{formatRM(p.amountSen)}</span>
            </div>
          ))}
        </div>
      </section>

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
