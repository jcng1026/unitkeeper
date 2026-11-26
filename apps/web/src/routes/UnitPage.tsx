import { businessDate, can, formatDate, formatRM } from "@unitkeeper/shared";
import { ChevronLeft, Pencil, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useOutletContext, useParams } from "react-router";
import { agreementFileUrl, useAgreements } from "../api/agreements.ts";
import type { Me } from "../api/auth.ts";
import { ApiError } from "../api/client.ts";
import { usePhotoSets } from "../api/photos.ts";
import { type Unit, useUnit } from "../api/properties.ts";
import { type TenancySummary, useTenancies, useTenancy } from "../api/tenancies.ts";
import { FormError } from "../components/AuthShell.tsx";
import { UnitStatusLabel } from "../components/UnitStatus.tsx";
import { ViewingRow } from "../components/Viewing.tsx";
import { useViewings } from "../api/viewings.ts";
import { errorMessage } from "../lib/errors.ts";
import { UnitPhotos } from "./Photos.tsx";
import { RentStatus } from "./RentMonths.tsx";
import { TenancyList, TenancyStatusLabel } from "./TenancyPage.tsx";
import { UnitStatusSection } from "./UnitStatusSection.tsx";
import { useUnitFacts } from "./Units.tsx";

/**
 * US-10 (FR-PROP-008): one page per unit: who lives there now (Admins), with the agreement and condition photos,
 * the tenancies, the unit's details, photos and status. Rent status (payments, Sprint 4) and viewings (Sprint 5)
 * join with their sprints.
 */
export function UnitPage() {
  const { t } = useTranslation();
  const me = useOutletContext<Me>();
  const id = useParams().id ?? "";
  const unit = useUnit(id);
  const facts = useUnitFacts();

  const back = (
    <Link to="/units" className="text-link back-link">
      <ChevronLeft size={16} strokeWidth={1.5} aria-hidden="true" />
      {t("units")}
    </Link>
  );
  if (unit.isPending) return <p className="help">{t("loading")}</p>;
  if (unit.isError) {
    const missing = unit.error instanceof ApiError && unit.error.status === 404;
    return (
      <>
        {back}
        {missing ? (
          <div className="card empty-state">
            <p>{t("notFoundUnit")}</p>
          </div>
        ) : (
          <FormError>{errorMessage(t, unit.error)}</FormError>
        )}
      </>
    );
  }

  const u = unit.data;
  const details: [string, string | null][] = [
    [t("floor"), u.floor],
    [t("unitType"), u.type && t(`type_${u.type}`)],
    [t("furnishing"), u.furnishing && t(`furn_${u.furnishing}`)],
    [t("askingRent"), u.askingRentSen === null ? null : formatRM(u.askingRentSen)],
  ];
  // CR-009: only what was filled in; the rest is named on one line instead of a grid of dashes.
  const filled = details.filter(([, value]) => value);
  const missing = details.filter(([, value]) => !value).map(([label]) => label);
  const isAdmin = can(me.role, "tenancy:manage");
  return (
    <>
      {back}
      <div className="pagehead">
        <div>
          <h2 className="mono-head">{u.unitNumber}</h2>
          <p className="facts">{[u.propertyName, ...facts(u)].join(" · ")}</p>
        </div>
        <UnitStatusLabel status={u.status} />
      </div>

      {/* CR-009: on a wide screen, people and money on the left; the unit's own facts and history on the right. */}
      <div className="unit-cols">
        <div className="unit-main">
          {/* US-10: what an Admin needs first, at the top: who lives here and this month's rent. */}
          {isAdmin && <NowCard unit={u} />}
          {/* US-27: viewings to come (an Agent sees only their own), and booking one from here. */}
          <UnitViewings unitId={u.id} isAdmin={me.role === "admin"} />
          {isAdmin && <UnitTenancies unitId={u.id} />}
        </div>
        <div className="unit-side">
          <section className="section">
            <div className="sechead">
              <h3>{t("unitDetails")}</h3>
              {can(me.role, "unit:edit") && (
                <Link className="text-link sechead-action" to={`/units/${u.id}/edit`}>
                  <Pencil size={14} strokeWidth={1.5} aria-hidden="true" />
                  {t("editUnit")}
                </Link>
              )}
            </div>
            <div className="card pad stack">
              {filled.length > 0 && (
                <dl className="kv">
                  {filled.map(([label, value]) => (
                    <div key={label}>
                      <dt>{label}</dt>
                      <dd>{value}</dd>
                    </div>
                  ))}
                </dl>
              )}
              {missing.length > 0 && (
                <p className="help">{t("notRecorded", { fields: missing.join(", ") })}</p>
              )}
              {u.notes && <p className="notes">{u.notes}</p>}
            </div>
          </section>
          {/* US-19: unit photos for viewings; Agents see them read-only (CR-006). */}
          <UnitPhotos unitId={u.id} canEdit={can(me.role, "unit:edit")} />
          {/* Status changes and their history are Admin-only: reasons can mention the renter (CR-006). */}
          {can(me.role, "unit:status") && <UnitStatusSection unit={u} />}
        </div>
      </div>
    </>
  );
}

/** US-12: this unit's tenancies, newest first, and "New tenancy". Admin only (CR-006). */
function UnitTenancies({ unitId }: { unitId: string }) {
  const { t } = useTranslation();
  const tenancies = useTenancies({ unitId });
  const { current, next } = nowAndNext(tenancies.data ?? [], businessDate(new Date()));
  // CR-009: here "New tenancy" is a quiet link. Once we know nobody lives here or is about to, the empty-unit
  // card above offers it as the main button instead, so it isn't shown twice.
  const knownEmpty = Boolean(tenancies.data) && !(current ?? next);
  return (
    <section className="section">
      <div className="sechead">
        <h3>{t("tenancies")}</h3>
        {!knownEmpty && (
          <Link className="text-link sechead-action" to={`/units/${unitId}/tenancies/new`}>
            <Plus size={14} strokeWidth={1.5} aria-hidden="true" />
            {t("newTenancy")}
          </Link>
        )}
      </div>
      <div className="card list">
        {tenancies.isError && (
          <div className="row">
            <FormError>{errorMessage(t, tenancies.error)}</FormError>
          </div>
        )}
        {tenancies.isPending && <p className="row help">{t("loading")}</p>}
        {tenancies.data && <TenancyList tenancies={tenancies.data} show="renter" />}
      </div>
    </section>
  );
}

/**
 * The tenancy someone lives under now (Active; Expired without a move-out; or closed with a move-out still to
 * come: the renter is still there), else the next one to start. The list comes newest first.
 */
function nowAndNext(tenancies: TenancySummary[], today: string) {
  // A recorded move-out in the future closes the tenancy, but the renter still lives here until that day.
  const current = tenancies.find(
    (x) =>
      x.status === "active" ||
      x.status === "expired" ||
      (x.status === "closed" && x.startDate <= today && (x.moveOutDate ?? "") > today),
  );
  const upcoming = tenancies.filter((x) => x.status === "upcoming");
  return { current, next: upcoming.at(-1) };
}

/**
 * US-10 (FR-PROP-008): the current renter and tenancy, this month's due date and amount, its agreement and
 * condition photos; or the next tenancy; or "No tenancy" with a way to add one. Rent status and viewings join with
 * their sprints. Admin only (CR-006).
 */
function NowCard({ unit }: { unit: Unit }) {
  const { t } = useTranslation();
  const facts = useUnitFacts();
  const unitId = unit.id;
  const tenancies = useTenancies({ unitId });
  const today = businessDate(new Date());
  const { current, next } = nowAndNext(tenancies.data ?? [], today);
  // The current tenancy's rent schedule, for this month's due date.
  const detail = useTenancy(current?.id ?? "");
  const month = today.slice(0, 7);
  const thisMonth = detail.data?.periods.find((p) => p.dueDate.startsWith(month) && !p.cancelledAt);

  if (tenancies.isPending || tenancies.isError) return null;
  const shown = current ?? next;
  return (
    <section className="section">
      <div className="card pad stack now-card">
        {shown ? (
          <>
            <div className="now-head">
              <span className="t3 small">{t(current ? "currentTenancy" : "nextTenancy")}</span>
              <TenancyStatusLabel status={shown.status} />
            </div>
            <Link to={`/renters/${shown.renterId}`} className="plain-link now-renter">
              {shown.renterName} <span className="mono t3">{shown.renterIdMasked}</span>
            </Link>
            <p className="facts">
              {`${formatDate(shown.startDate)} – ${formatDate(shown.endDate)} · ${formatRM(shown.monthlyRentSen)}`}
            </p>
            {shown.moveOutDate && shown.moveOutDate > today && (
              <p className="now-rent">{t("movingOut", { date: formatDate(shown.moveOutDate) })}</p>
            )}
            {thisMonth && (
              <p className="now-rent">
                {t("thisMonthRent", {
                  date: formatDate(thisMonth.dueDate),
                  amount: formatRM(thisMonth.amountSen),
                })}{" "}
                {/* US-21: paid, due, overdue… at a glance. */}
                <RentStatus month={thisMonth} />
              </p>
            )}
            <TenancyPapers tenancyId={shown.id} />
            <div className="btns">
              <Link className="btn secondary small" to={`/tenancies/${shown.id}`}>
                {t("openTenancy")}
              </Link>
            </div>
          </>
        ) : (
          <>
            <p className="now-renter">
              {/* The date is the last status change: it is "empty since" only while the status is Vacant. */}
              {unit.status === "vacant"
                ? t("emptySince", { date: formatDate(businessDate(new Date(unit.statusChangedAt))) })
                : t("statusSinceLong", {
                    status: t(`st_${unit.status}`),
                    date: formatDate(businessDate(new Date(unit.statusChangedAt))),
                  })}
            </p>
            <p className="facts">
              {[
                unit.askingRentSen !== null && t("askingAmount", { amount: formatRM(unit.askingRentSen) }),
                ...facts(unit),
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
            <div className="btns">
              <Link className="btn small" to={`/units/${unitId}/tenancies/new`}>
                <Plus size={14} strokeWidth={1.5} aria-hidden="true" />
                {t("newTenancy")}
              </Link>
            </div>
          </>
        )}
      </div>
    </section>
  );
}

/**
 * US-10 (FR-PROP-008): the tenancy's current agreement (to download at once, audited) and how many condition
 * photos each set has, without leaving the unit page. Admin only, like the card (FR-ACL-006, CR-004).
 */
function TenancyPapers({ tenancyId }: { tenancyId: string }) {
  const { t } = useTranslation();
  const agreements = useAgreements(tenancyId);
  const sets = usePhotoSets(tenancyId);
  const latest = agreements.data?.[0];
  const count = (n: number) => (n > 0 ? String(n) : t("noneShort"));
  return (
    <dl className="kv now-papers">
      <div>
        <dt>{t("agreement")}</dt>
        <dd>
          {agreements.isPending ? (
            t("loading")
          ) : agreements.isError ? (
            errorMessage(t, agreements.error)
          ) : latest ? (
            <>
              {t("versionN", { n: latest.version })}
              {latest.source === "scan" && ` · ${t("scanned")}`}
              {" · "}
              <a
                className="text-link"
                href={agreementFileUrl(latest.fileId)}
                download
                aria-label={t("openVersion", { n: latest.version })}
              >
                {t("open")}
              </a>
            </>
          ) : (
            t("noneYet")
          )}
        </dd>
      </div>
      <div>
        <dt>{t("photos")}</dt>
        <dd>
          {sets.isPending
            ? t("loading")
            : sets.isError
              ? errorMessage(t, sets.error)
              : t("photoSetsSummary", {
                  in: count(sets.data.moveIn.length),
                  out: count(sets.data.moveOut.length),
                })}
        </dd>
      </div>
    </dl>
  );
}

/** US-27 (FR-VIEW-011): this unit's viewings to come, and the way to book one. */
function UnitViewings({ unitId, isAdmin }: { unitId: string; isAdmin: boolean }) {
  const { t } = useTranslation();
  const list = useViewings({ unitId });
  return (
    <section className="section">
      <div className="sechead">
        <h3>{t("viewings")}</h3>
        <Link className="text-link sechead-action" to={`/viewings/new?unitId=${unitId}`}>
          <Plus size={14} strokeWidth={1.5} aria-hidden="true" />
          {t(isAdmin ? "bookViewing" : "requestViewing")}
        </Link>
      </div>
      {list.isError && <FormError>{errorMessage(t, list.error)}</FormError>}
      {list.isSuccess &&
        (list.data.length === 0 ? (
          <p className="help">{t(isAdmin ? "noUnitViewings" : "noUnitViewingsAgent")}</p>
        ) : (
          <div className="card list">
            {list.data.map((v) => (
              <ViewingRow key={v.id} v={v} />
            ))}
          </div>
        ))}
    </section>
  );
}
