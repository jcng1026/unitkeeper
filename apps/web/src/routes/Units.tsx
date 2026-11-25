import {
  AVAILABLE_STATUSES,
  UNIT_STATUSES,
  type UnitStatus,
  businessDate,
  can,
  formatDate,
  formatRM,
  parseRM,
} from "@unitkeeper/shared";
import { Building2, ChevronRight, Plus, SlidersHorizontal, X } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useOutletContext, useSearchParams } from "react-router";
import type { Me } from "../api/auth.ts";
import { type Unit, useProperties, useUnits } from "../api/properties.ts";
import { FormError } from "../components/AuthShell.tsx";
import { UnitStatusLabel } from "../components/UnitStatus.tsx";
import { errorMessage } from "../lib/errors.ts";
import { useWide } from "../lib/useWide.ts";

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
 *
 * CR-009 layout: on a phone the filters fold into one "Filter" button that opens a sheet, and the active ones show
 * as chips to tap away; on a desktop they sit in one row. Units are grouped by property. An Admin's rows say who
 * lives there and when rent is next due, or since when the unit has had its status; on a desktop, a table.
 */
export function Units() {
  const { t } = useTranslation();
  const me = useOutletContext<Me>();
  const wide = useWide();
  const [params, setParams] = useSearchParams();
  const [sheet, setSheet] = useState(false);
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

  const setFilters = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    setParams(next, { replace: true });
  };
  const setFilter = (key: string, value: string) => setFilters({ [key]: value });

  // The active filters, each a chip that removes it.
  const chips: { key: string; label: string; clear: Record<string, string> }[] = [];
  if (propertyId) {
    const name = properties.data?.find((p) => p.id === propertyId)?.name ?? t("property");
    chips.push({ key: "property", label: name, clear: { propertyId: "" } });
  }
  if (status) chips.push({ key: "status", label: t(`st_${status}`), clear: { status: "" } });
  if (minBedrooms !== undefined) {
    chips.push({ key: "beds", label: t("minBedroomsN", { n: minBedrooms }), clear: { minBedrooms: "" } });
  }
  if (minBathrooms !== undefined) {
    chips.push({ key: "baths", label: t("minBathroomsN", { n: minBathrooms }), clear: { minBathrooms: "" } });
  }
  if (minRent || maxRent) {
    chips.push({
      key: "rent",
      label: t("rentChip", { min: minRent || "0", max: maxRent || "…" }),
      clear: { minRent: "", maxRent: "" },
    });
  }
  const filtered = chips.length > 0;
  const noProperties = properties.data?.length === 0;

  return (
    <>
      <div className="pagehead units-head" data-behind-sheet="">
        <h2 className="title-in-bar">{t("units")}</h2>
        <div className="btns">
          {/* Phones: the filters live in a sheet (CR-009). Desktop: they are always shown, so no button. */}
          {!noProperties && !wide && (
            <button
              type="button"
              className="btn secondary small filter-btn"
              aria-expanded={sheet}
              onClick={() => setSheet(true)}
            >
              <SlidersHorizontal size={16} strokeWidth={1.5} aria-hidden="true" />
              {t("filter")}
              {filtered && <span className="badge">{chips.length}</span>}
            </button>
          )}
          {isAdmin && (
            <Link className="btn secondary small" to="/properties">
              <Building2 size={16} strokeWidth={1.5} aria-hidden="true" />
              {t("properties")}
            </Link>
          )}
          {isAdmin && !noProperties && (
            <Link className="btn small" to={`/units/new${propertyId ? `?propertyId=${propertyId}` : ""}`}>
              <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
              {t("addUnit")}
            </Link>
          )}
        </div>
      </div>

      {filtered && (
        <div className="chips" data-behind-sheet="">
          {chips.map((c) => (
            <button
              key={c.key}
              type="button"
              className="chip on"
              aria-label={t("removeFilter", { name: c.label })}
              onClick={() => setFilters(c.clear)}
            >
              {c.label}
              <X size={14} strokeWidth={1.5} aria-hidden="true" />
            </button>
          ))}
        </div>
      )}

      {/* Nothing to filter until there is a property. */}
      {!noProperties && (
        <FilterPanel open={sheet} onClose={() => setSheet(false)} count={units.data?.length}>
          <label className="field">
            <span className="sheet-label">{t("property")}</span>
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
            <span className="sheet-label">{t("status")}</span>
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
            <span className="sheet-label">{t("bedrooms")}</span>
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
            <span className="sheet-label">{t("bathrooms")}</span>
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
            onApply={(min, max) => setFilters({ minRent: min, maxRent: max })}
          />
        </FilterPanel>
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
        <div className="unit-list" data-behind-sheet="">
          {wide ? (
            <UnitTable units={units.data} isAdmin={isAdmin} />
          ) : (
            byProperty(units.data).map((group) => (
              <section key={group.propertyId} className="unit-group" aria-label={group.name}>
                <div className="ghead">
                  <span>{group.name}</span>
                  <span>{t("nUnits", { count: group.units.length })}</span>
                </div>
                <div className="card list">
                  {group.units.map((u) => (
                    <UnitRow key={u.id} unit={u} />
                  ))}
                </div>
              </section>
            ))
          )}
        </div>
      )}
    </>
  );
}

/** Units in their property groups, keeping the API's order (property name, then unit number). */
function byProperty(list: Unit[]) {
  const groups: { propertyId: string; name: string; units: Unit[] }[] = [];
  for (const u of list) {
    const last = groups.at(-1);
    if (last?.propertyId === u.propertyId) last.units.push(u);
    else groups.push({ propertyId: u.propertyId, name: u.propertyName, units: [u] });
  }
  return groups;
}

/** The Malaysia date a unit's status last changed, for "Vacant since …". */
const sinceDate = (u: Unit) => formatDate(businessDate(new Date(u.statusChangedAt)));

/**
 * What a row says about a unit. Lived in (Admins only): who, the rent and its next due date, or the move-out
 * date. Otherwise: since when it has had its status, the asking rent and the rooms. Each item wraps as a whole,
 * so a line never ends in a separator (CR-009).
 */
function useUnitLine() {
  const { t } = useTranslation();
  const facts = useUnitFacts();
  return (u: Unit): string[] => {
    if (u.occupant) {
      const rent = u.occupant.moveOutDate
        ? t("movingOut", { date: formatDate(u.occupant.moveOutDate) })
        : u.nextDue
          ? u.nextDue.status === "overdue"
            ? t("rentOverdueLine", {
                amount: formatRM(u.nextDue.amountSen - u.nextDue.paidSen),
                count: u.nextDue.daysOverdue,
              })
            : t("rentDueOn", { amount: formatRM(u.nextDue.amountSen), date: formatDate(u.nextDue.dueDate) })
          : "";
      return [u.occupant.renterName ?? "", rent].filter(Boolean);
    }
    return [
      t("statusSince", { date: sinceDate(u) }),
      u.askingRentSen !== null ? t("askingAmount", { amount: formatRM(u.askingRentSen) }) : "",
      ...facts(u),
    ].filter(Boolean);
  };
}

function UnitRow({ unit: u }: { unit: Unit }) {
  const line = useUnitLine();
  return (
    <Link to={`/units/${u.id}`} className="row link">
      <span className="grow">
        <span className="row-top">
          <span className="l1 mono">{u.unitNumber}</span>
          <UnitStatusLabel status={u.status} />
        </span>
        <span className="l2 meta">
          {line(u).map((item) => (
            <span key={item}>{item}</span>
          ))}
        </span>
      </span>
      <ChevronRight size={16} strokeWidth={1.5} aria-hidden="true" className="chev" />
    </Link>
  );
}

/**
 * CR-009, desktop: the units as a table, grouped by property. Admins see the renter, the rent and the next due
 * date; Agents the rooms and the asking rent (CR-006). The unit number is the link, so keyboards reach every row;
 * a click anywhere on the row opens it too.
 */
function UnitTable({ units: list, isAdmin }: { units: Unit[]; isAdmin: boolean }) {
  const { t } = useTranslation();
  const facts = useUnitFacts();
  const navigate = useNavigate();
  const columns = isAdmin
    ? [t("colUnit"), t("status"), t("colRenter"), t("colRent"), t("colNextDue")]
    : [t("colUnit"), t("status"), t("colDetails"), t("askingRent")];
  const amountColumn = 3;
  return (
    <div className="card table-card">
      <table className="units-table">
        <thead>
          <tr>
            {columns.map((c, i) => (
              <th key={c} scope="col" className={i === amountColumn ? "num" : undefined}>
                {c}
              </th>
            ))}
            <th aria-hidden="true" />
          </tr>
        </thead>
        {byProperty(list).map((group) => (
          <tbody key={group.propertyId}>
            <tr className="grouprow">
              <th colSpan={columns.length + 1} scope="colgroup">
                {`${group.name} · ${t("nUnits", { count: group.units.length })}`}
              </th>
            </tr>
            {group.units.map((u) => (
              <tr
                key={u.id}
                className="link-row"
                onClick={(e) => {
                  // The unit number is a link and navigates itself; only clicks elsewhere on the row do it here.
                  if (!(e.target as HTMLElement).closest("a")) navigate(`/units/${u.id}`);
                }}
              >
                <td>
                  <Link to={`/units/${u.id}`} className="mono plain-link">
                    {u.unitNumber}
                  </Link>
                </td>
                <td>
                  <UnitStatusLabel status={u.status} />
                </td>
                {isAdmin ? (
                  <>
                    <td>
                      {u.occupant ? (
                        <>
                          {u.occupant.renterName}
                          {u.occupant.moveOutDate && (
                            <span className="t3">
                              {` · ${t("movingOut", { date: formatDate(u.occupant.moveOutDate) })}`}
                            </span>
                          )}
                        </>
                      ) : (
                        <span className="t3">{t("statusSince", { date: sinceDate(u) })}</span>
                      )}
                    </td>
                    <td className="num">
                      {u.nextDue
                        ? formatRM(u.nextDue.amountSen)
                        : u.askingRentSen !== null
                          ? formatRM(u.askingRentSen)
                          : "—"}
                    </td>
                    <td>
                      {u.nextDue ? formatDate(u.nextDue.dueDate) : "—"}
                      {u.nextDue?.status === "overdue" && (
                        <span className="rent-status st-overdue block">
                          {t("daysOverdue", { count: u.nextDue.daysOverdue })}
                        </span>
                      )}
                    </td>
                  </>
                ) : (
                  <>
                    <td>{facts(u).join(" · ") || "—"}</td>
                    <td className="num">{u.askingRentSen !== null ? formatRM(u.askingRentSen) : "—"}</td>
                  </>
                )}
                <td className="chev-cell">
                  <ChevronRight size={16} strokeWidth={1.5} aria-hidden="true" className="chev" />
                </td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}

/**
 * The filter controls. Desktop: one row above the list, always there. Phone (CR-009): a bottom sheet opened by
 * "Filter"; each choice applies at once, and the button at the bottom says how many units match and closes it.
 */
function FilterPanel({
  open,
  onClose,
  count,
  children,
}: {
  open: boolean;
  onClose: () => void;
  count: number | undefined;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    panel.current?.querySelector<HTMLElement>("select, input")?.focus();
    // While the sheet is open, the page behind it can't be reached (keyboard, screen readers).
    const behind = [...document.querySelectorAll<HTMLElement>(".appbar, .tabbar, [data-behind-sheet]")];
    for (const el of behind) el.inert = true;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      for (const el of behind) el.inert = false;
    };
  }, [open, onClose]);
  return (
    <>
      {open && <div className="sheet-backdrop" onClick={onClose} aria-hidden="true" />}
      <div
        ref={panel}
        className={`filters ${open ? "open" : ""}`}
        role={open ? "dialog" : undefined}
        aria-modal={open || undefined}
        aria-label={open ? t("filterUnits") : undefined}
      >
        {open && <h3 className="sheet-head">{t("filterUnits")}</h3>}
        {children}
        {open && (
          <button type="button" className="btn sheet-done" onClick={onClose}>
            {count === undefined ? t("done") : t("showNUnits", { count })}
          </button>
        )}
      </div>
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
