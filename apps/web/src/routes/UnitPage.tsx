import { can, formatRM } from "@unitkeeper/shared";
import { ChevronLeft, Pencil, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useOutletContext, useParams } from "react-router";
import type { Me } from "../api/auth.ts";
import { ApiError } from "../api/client.ts";
import { useUnit } from "../api/properties.ts";
import { useTenancies } from "../api/tenancies.ts";
import { FormError } from "../components/AuthShell.tsx";
import { UnitStatusLabel } from "../components/UnitStatus.tsx";
import { errorMessage } from "../lib/errors.ts";
import { TenancyList } from "./TenancyPage.tsx";
import { UnitStatusSection } from "./UnitStatusSection.tsx";
import { useUnitFacts } from "./Units.tsx";

/**
 * US-10 (first part): one page per unit. For now its details and status; the current tenancy, rent, photos and
 * viewings join as those features arrive (Sprints 2–5).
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

      <section className="section">
        <div className="sechead">
          <h3>{t("unitDetails")}</h3>
        </div>
        <div className="card pad stack">
          <dl className="kv">
            {details.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd className={value ? undefined : "t3"}>{value ?? "—"}</dd>
              </div>
            ))}
          </dl>
          {u.notes && <p className="notes">{u.notes}</p>}
          {can(me.role, "unit:edit") && (
            <div className="btns">
              <Link className="btn secondary" to={`/units/${u.id}/edit`}>
                <Pencil size={16} strokeWidth={1.5} aria-hidden="true" />
                {t("editUnit")}
              </Link>
            </div>
          )}
        </div>
      </section>

      {/* Status changes and their history are Admin-only: reasons can mention the renter (CR-006). */}
      {can(me.role, "tenancy:manage") && <UnitTenancies unitId={u.id} />}
      {can(me.role, "unit:status") && <UnitStatusSection unit={u} />}
    </>
  );
}

/** US-12: this unit's tenancies, newest first, and "New tenancy". Admin only (CR-006). */
function UnitTenancies({ unitId }: { unitId: string }) {
  const { t } = useTranslation();
  const tenancies = useTenancies({ unitId });
  return (
    <section className="section">
      <div className="sechead">
        <h3>{t("tenancies")}</h3>
        <Link className="btn small" to={`/units/${unitId}/tenancies/new`}>
          <Plus size={14} strokeWidth={1.5} aria-hidden="true" />
          {t("newTenancy")}
        </Link>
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
