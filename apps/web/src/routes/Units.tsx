import {
  AVAILABLE_STATUSES,
  UNIT_STATUSES,
  type UnitStatus,
  can,
  formatRM,
  parseRM,
} from "@unitkeeper/shared";
import { Building2, ChevronRight, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useOutletContext, useSearchParams } from "react-router";
import type { Me } from "../api/auth.ts";
import { type Unit, useProperties, useUnits } from "../api/properties.ts";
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

/** "At least" choices for bedrooms and bathrooms (FR-PROP-009, CR-006). */
const AT_LEAST = [1, 2, 3, 4];

/** A whole number from the address, or undefined when it's missing or not a number someone could have chosen. */
const countParam = (value: string | null) => (value && /^\d+$/.test(value) ? Number(value) : undefined);

/**
 * FR-PROP-009: units, filterable by property, status, bedrooms and bathrooms (at least N) and asking rent
 * (RM range). The filters live in the address (?propertyId=&status=&minBedrooms=&minRent=…), so Back, reload and
 * a shared link all keep them. An Agent's list holds only available units (US-08, CR-006).
 */
export function Units() {
  const { t } = useTranslation();
  const me = useOutletContext<Me>();
  const facts = useUnitFacts();
  const [params, setParams] = useSearchParams();
  const propertyId = params.get("propertyId") ?? "";
  const status = (params.get("status") ?? "") as UnitStatus | "";
  const minBedrooms = countParam(params.get("minBedrooms"));
  const minBathrooms = countParam(params.get("minBathrooms"));
  // Rent is kept in the address as typed (RM, "1,500" or "1500.50") and sent to the API in sen.
  const minRent = params.get("minRent") ?? "";
  const maxRent = params.get("maxRent") ?? "";
  // Adding units and properties is Admin work (permission matrix); hiding it is tidiness, the API refuses anyway.
  const isAdmin = can(me.role, "property:manage");
  const properties = useProperties();
  const units = useUnits({
    propertyId: propertyId || undefined,
    status: status || undefined,
    minBedrooms,
    minBathrooms,
    minRentSen: parseRM(minRent) ?? undefined,
    maxRentSen: parseRM(maxRent) ?? undefined,
  });
  const filtered = Boolean(
    propertyId || status || minBedrooms !== undefined || minBathrooms !== undefined || minRent || maxRent,
  );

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
              {/* An Agent only ever sees available units: other statuses could never match (CR-006). */}
              {(isAdmin ? UNIT_STATUSES : AVAILABLE_STATUSES).map((s) => (
                <option key={s} value={s}>
                  {t(`st_${s}`)}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="sr-only">{t("bedrooms")}</span>
            <select value={minBedrooms ?? ""} onChange={(e) => setFilter("minBedrooms", e.target.value)}>
              <option value="">{t("anyBedrooms")}</option>
              {AT_LEAST.map((n) => (
                <option key={n} value={n}>
                  {t("minBedroomsN", { n })}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="sr-only">{t("bathrooms")}</span>
            <select value={minBathrooms ?? ""} onChange={(e) => setFilter("minBathrooms", e.target.value)}>
              <option value="">{t("anyBathrooms")}</option>
              {AT_LEAST.map((n) => (
                <option key={n} value={n}>
                  {t("minBathroomsN", { n })}
                </option>
              ))}
            </select>
          </label>
          <RentFilter
            min={minRent}
            max={maxRent}
            onApply={(min, max) => {
              const next = new URLSearchParams(params);
              for (const [key, value] of [
                ["minRent", min],
                ["maxRent", max],
              ] as const) {
                if (value) next.set(key, value);
                else next.delete(key);
              }
              setParams(next, { replace: true });
            }}
          />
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
                {/* Wraps rather than cutting off the asking rent on a phone. */}
                <span className="l2 wrap">
                  {[
                    u.propertyName,
                    ...facts(u),
                    // "RM" and the amount stay on one line.
                    u.askingRentSen !== null && formatRM(u.askingRentSen).replace(" ", "\u00a0"),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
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

/**
 * FR-PROP-009 (CR-006): asking rent from / up to, in RM. Applied when the user leaves a box or presses Enter, not
 * on every key press; text that isn't an amount is shown as an error and not applied.
 */
function RentFilter({
  min,
  max,
  onApply,
}: {
  min: string;
  max: string;
  onApply: (min: string, max: string) => void;
}) {
  const { t } = useTranslation();
  const [from, setFrom] = useState(min);
  const [to, setTo] = useState(max);
  useEffect(() => {
    setFrom(min);
    setTo(max);
  }, [min, max]);
  const bad = (text: string) => text.trim() !== "" && parseRM(text) === null;
  const apply = () => {
    if (!bad(from) && !bad(to) && (from.trim() !== min || to.trim() !== max)) onApply(from.trim(), to.trim());
  };
  return (
    <form
      className="rent-range"
      onSubmit={(e) => {
        e.preventDefault();
        apply();
      }}
    >
      {(
        [
          [t("rentFrom"), from, setFrom],
          [t("rentTo"), to, setTo],
        ] as const
      ).map(([label, value, set]) => (
        <label key={label} className="field">
          <span className="sr-only">{label}</span>
          <input
            inputMode="decimal"
            placeholder={label}
            value={value}
            aria-invalid={bad(value) || undefined}
            onChange={(e) => set(e.target.value)}
            onBlur={apply}
          />
        </label>
      ))}
      {/* Enter in either box applies; the button is for those who look for one. */}
      <button type="submit" className="sr-only">
        {t("applyRent")}
      </button>
    </form>
  );
}
