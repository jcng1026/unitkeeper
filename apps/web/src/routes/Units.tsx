import { UNIT_STATUSES, type UnitStatus, can } from "@unitkeeper/shared";
import { Building2, ChevronRight, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useOutletContext, useSearchParams } from "react-router";
import type { Me } from "../api/auth.ts";
import { type Unit, useProperties, useUnits } from "../api/properties.ts";
import { useUsers } from "../api/users.ts";
import { FormError } from "../components/AuthShell.tsx";
import { UnitStatusLabel } from "../components/UnitStatus.tsx";
import { errorMessage } from "../lib/errors.ts";

/** "3 bed · 2 bath · 1,100 sq ft": only the facts that were filled in. */
export function useUnitFacts() {
  const { t } = useTranslation();
  return (u: Pick<Unit, "bedrooms" | "bathrooms" | "builtUpSqft">) =>
    [
      u.bedrooms !== null && t("factBd", { n: u.bedrooms }),
      u.bathrooms !== null && t("factBa", { n: u.bathrooms }),
      u.builtUpSqft !== null && t("factSq", { n: u.builtUpSqft.toLocaleString("en-MY") }),
    ].filter(Boolean) as string[];
}

/**
 * FR-PROP-009: units, filterable by property and status. The filters live in the address (?propertyId=&status=),
 * so Back, reload and a shared link all keep them. An Agent's list holds only their assigned units (US-08).
 */
export function Units() {
  const { t } = useTranslation();
  const me = useOutletContext<Me>();
  const [params, setParams] = useSearchParams();
  const propertyId = params.get("propertyId") ?? "";
  const status = (params.get("status") ?? "") as UnitStatus | "";
  // "agent" is an Agent's id, or "none" for FR-PROP-007's "Needs assignment".
  const agent = params.get("agent") ?? "";
  // Adding units and properties, and the Agent filter, are Admin work (permission matrix); hiding them is tidiness,
  // the API refuses anyway.
  const isAdmin = can(me.role, "property:manage");
  const properties = useProperties();
  const users = useUsers(isAdmin);
  const agents = (users.data ?? []).filter((u) => u.role === "agent" && u.status !== "deactivated");
  const units = useUnits({
    propertyId: propertyId || undefined,
    status: status || undefined,
    agentId: agent && agent !== "none" ? agent : undefined,
    needsAssignment: agent === "none" || undefined,
  });
  const filtered = Boolean(propertyId || status || agent);

  const setFilter = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  const noProperties = properties.data?.length === 0;
  return (
    <>
      <div className="pagehead">
        <h2 className="title-in-bar">{t("units")}</h2>
        {isAdmin && (
          <div className="btns">
            {!noProperties && (
              <Link className="btn" to={`/units/new${propertyId ? `?propertyId=${propertyId}` : ""}`}>
                <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
                {t("addUnit")}
              </Link>
            )}
            <Link className="btn secondary" to="/properties">
              <Building2 size={16} strokeWidth={1.5} aria-hidden="true" />
              {t("properties")}
            </Link>
          </div>
        )}
      </div>

      {/* Nothing to filter until there is a property. */}
      {!noProperties && (
        <div className="filters">
          <label className="field">
            <span className="sr-only">{t("property")}</span>
            <select value={propertyId} onChange={(e) => setFilter("propertyId", e.target.value)}>
              <option value="">{t("allProps")}</option>
              {properties.data?.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="sr-only">{t("status")}</span>
            <select value={status} onChange={(e) => setFilter("status", e.target.value)}>
              <option value="">{t("allStatus")}</option>
              {UNIT_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t(`st_${s}`)}
                </option>
              ))}
            </select>
          </label>
          {isAdmin && (
            <label className="field">
              <span className="sr-only">{t("agentFilter")}</span>
              <select value={agent} onChange={(e) => setFilter("agent", e.target.value)}>
                <option value="">{t("allAgents")}</option>
                <option value="none">{t("needsAssignment")}</option>
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.displayName}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}

      {units.isError && <FormError>{errorMessage(t, units.error)}</FormError>}
      {units.isPending && <p className="help">{t("loading")}</p>}
      {units.data?.length === 0 && (
        <div className="card empty-state">
          <p>
            {filtered
              ? t("filterNone")
              : !isAdmin
                ? t("emptyUnitsAgent")
                : noProperties
                  ? t("needPropFirst")
                  : t("emptyUnitsAdmin")}
          </p>
          {filtered ? (
            <button type="button" className="btn secondary" onClick={() => setParams({}, { replace: true })}>
              {t("clearFilters")}
            </button>
          ) : (
            isAdmin &&
            noProperties && (
              <Link className="btn" to="/properties/new">
                <Building2 size={16} strokeWidth={1.5} aria-hidden="true" />
                {t("addProperty")}
              </Link>
            )
          )}
        </div>
      )}
      {units.data && units.data.length > 0 && (
        <div className="card list">
          {units.data.map((u) => (
            <Link key={u.id} to={`/units/${u.id}`} className="row link">
              <span className="grow">
                <span className="l1 mono">{u.unitNumber}</span>
                <span className="l2">
                  {u.propertyName} ·{" "}
                  {u.agents.length > 0 ? (
                    u.agents.map((a) => a.displayName).join(", ")
                  ) : (
                    <span className="warn-text-inline">{t("noAgent")}</span>
                  )}
                </span>
              </span>
              <span className="end">
                <UnitStatusLabel status={u.status} />
              </span>
              <ChevronRight size={16} strokeWidth={1.5} aria-hidden="true" className="chev" />
            </Link>
          ))}
        </div>
      )}
    </>
  );
}
