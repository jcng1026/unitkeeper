import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  TenancyInput,
  businessDate,
  endDate,
  formatDate,
  formatRM,
  parseRM,
  rentPeriods,
} from "@unitkeeper/shared";
import { ChevronLeft, Search as SearchIcon, UserPlus } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router";
import { ApiError } from "../api/client.ts";
import { portfolioKey, useUnit } from "../api/properties.ts";
import { type RenterSummary, useRenters } from "../api/renters.ts";
import { tenanciesApi, tenanciesKey } from "../api/tenancies.ts";
import { FormError } from "../components/AuthShell.tsx";
import { errorMessage } from "../lib/errors.ts";
import { useDebounced } from "../lib/useDebounced.ts";

/** API refusals that belong to one field rather than the whole form. */
const FIELD_OF: Record<string, string> = { START_IN_PAST: "startDate" };

/**
 * US-12 (FR-TEN-001 to -003): a new tenancy on this unit. The end date and the first due dates are worked out
 * as you type, with the same rules the server uses (packages/shared), so what you confirm is what gets saved.
 * Admin only (CR-006).
 */
export function TenancyForm() {
  const { t } = useTranslation();
  const unitId = useParams().id ?? "";
  const unit = useUnit(unitId);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const today = businessDate(new Date());

  const [renter, setRenter] = useState<RenterSummary | null>(null);
  const [find, setFind] = useState("");
  const found = useRenters(useDebounced(find));
  const [startDate, setStartDate] = useState(today);
  const [months, setMonths] = useState("12");
  const [rent, setRent] = useState<string | null>(null);
  const [occupantsNote, setOccupantsNote] = useState("");
  const [notes, setNotes] = useState("");
  const [local, setLocal] = useState<Set<string>>(new Set());

  // The asking rent is the starting point, once the unit has loaded.
  const askingRent = unit.data?.askingRentSen != null ? (unit.data.askingRentSen / 100).toFixed(2) : "";
  const rentText = rent ?? askingRent;

  const body = () => ({
    unitId,
    renterId: renter?.id ?? "",
    startDate,
    durationMonths: /^\d+$/.test(months.trim()) ? Number(months) : Number.NaN,
    monthlyRentSen: parseRM(rentText) ?? Number.NaN,
    occupantsNote,
    notes,
  });

  const save = useMutation({
    mutationFn: () => tenanciesApi.create(TenancyInput.parse(body())),
    onSuccess: async ({ tenancy }) => {
      await queryClient.invalidateQueries({ queryKey: tenanciesKey });
      // A tenancy starting today changes the unit's status.
      await queryClient.invalidateQueries({ queryKey: portfolioKey });
      navigate(`/tenancies/${tenancy.id}`, { replace: true });
    },
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const check = TenancyInput.safeParse(body());
    const failed = new Set(check.success ? [] : check.error.issues.map((i) => String(i.path[0])));
    if (startDate && startDate < today) failed.add("startDate");
    setLocal(failed);
    if (failed.size === 0) save.mutate();
  }

  // Picking a renter answers "Choose the renter": that message goes at once, not at the next Save.
  const pickRenter = (r: RenterSummary) => {
    setRenter(r);
    setLocal((prev) => new Set([...prev].filter((f) => f !== "renterId")));
  };
  const refusedField = save.error instanceof ApiError ? FIELD_OF[save.error.code] : undefined;
  const bad = (path: string) => local.has(path) || refusedField === path;
  const optional = <span className="t3"> · {t("optional")}</span>;

  // The preview (UC-03 step 3): only once the dates make sense.
  const duration = body().durationMonths;
  const preview =
    /^\d{4}-\d{2}-\d{2}$/.test(startDate) && Number.isInteger(duration) && duration >= 1 && duration <= 120
      ? { end: endDate(startDate, duration), firstDue: rentPeriods(startDate, Math.min(duration, 3)) }
      : null;

  if (unit.isPending) return <p className="help">{t("loading")}</p>;
  if (unit.isError) {
    return (
      <div className="card empty-state">
        <p>{t("notFoundUnit")}</p>
      </div>
    );
  }
  const back = `/units/${unitId}`;

  return (
    <>
      <Link to={back} className="text-link back-link">
        <ChevronLeft size={16} strokeWidth={1.5} aria-hidden="true" />
        {unit.data.unitNumber}
      </Link>
      <div className="pagehead">
        <div>
          <h2>{t("newTenancy")}</h2>
          <p className="facts">{`${unit.data.unitNumber} · ${unit.data.propertyName}`}</p>
        </div>
      </div>
      <form noValidate onSubmit={onSubmit} className="card stack form-card narrow">
        {save.error && !refusedField && <FormError>{errorMessage(t, save.error)}</FormError>}

        <fieldset className={`field renter-pick ${bad("renterId") ? "err" : ""}`}>
          <legend>{t("renter")}</legend>
          {renter ? (
            <div className="row picked">
              <span className="grow">
                <span className="l1">{renter.fullName}</span>
                <span className="l2">
                  {renter.phone} · <span className="mono">{renter.idMasked}</span>
                </span>
              </span>
              <button type="button" className="btn secondary small" onClick={() => setRenter(null)}>
                {t("change")}
              </button>
            </div>
          ) : (
            <>
              <label className="search-field">
                <span className="sr-only">{t("findRenter")}</span>
                <SearchIcon size={18} strokeWidth={1.5} aria-hidden="true" />
                <input
                  type="search"
                  value={find}
                  onChange={(e) => setFind(e.target.value)}
                  placeholder={t("findRenterPlaceholder")}
                />
              </label>
              {find.trim() && found.data && (
                <div className="card list pick-list">
                  {found.data.length === 0 && (
                    <p className="row help">{t("searchNone", { q: find.trim() })}</p>
                  )}
                  {found.data.slice(0, 8).map((r) => (
                    <button key={r.id} type="button" className="row link" onClick={() => pickRenter(r)}>
                      <span className="grow">
                        <span className="l1">{r.fullName}</span>
                        <span className="l2">
                          {r.phone} · <span className="mono">{r.idMasked}</span>
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
              <Link to="/renters/new" className="text-link">
                <UserPlus size={14} strokeWidth={1.5} aria-hidden="true" /> {t("renterNotListed")}
              </Link>
            </>
          )}
          {bad("renterId") && <span className="errmsg">{t("renterErr")}</span>}
        </fieldset>

        <div className="grid2">
          <label className={`field ${bad("startDate") ? "err" : ""}`}>
            {t("startDate")}
            <input type="date" value={startDate} min={today} onChange={(e) => setStartDate(e.target.value)} />
            {bad("startDate") && <span className="errmsg">{t("startDateErr")}</span>}
          </label>
          <label className={`field ${bad("durationMonths") ? "err" : ""}`}>
            {t("durationMonths")}
            <input inputMode="numeric" value={months} onChange={(e) => setMonths(e.target.value)} />
            {bad("durationMonths") && <span className="errmsg">{t("durationErr")}</span>}
          </label>
        </div>
        <label className={`field ${bad("monthlyRentSen") ? "err" : ""}`}>
          {t("monthlyRent")}
          <input
            inputMode="decimal"
            value={rentText}
            onChange={(e) => setRent(e.target.value)}
            placeholder="1,800.00"
          />
          {bad("monthlyRentSen") && <span className="errmsg">{t("monthlyRentErr")}</span>}
        </label>

        {preview && (
          <div className="preview" aria-live="polite">
            <p>{t("tenancyEnds", { date: formatDate(preview.end) })}</p>
            <p className="t3">
              {t("firstDueDates", { dates: preview.firstDue.map((p) => formatDate(p.dueDate)).join(", ") })}
              {parseRM(rentText) !== null && ` · ${formatRM(parseRM(rentText) ?? 0)}`}
            </p>
          </div>
        )}

        <label className="field">
          <span>
            {t("occupants")}
            {optional}
          </span>
          <input value={occupantsNote} onChange={(e) => setOccupantsNote(e.target.value)} />
        </label>
        <label className="field">
          <span>
            {t("notes")}
            {optional}
          </span>
          <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </label>
        <div className="btns">
          <button className="btn" type="submit" disabled={save.isPending}>
            {save.isPending && <span className="spin" aria-hidden="true" />}
            {t("saveTenancy")}
          </button>
          <Link className="btn secondary" to={back}>
            {t("cancel")}
          </Link>
        </div>
      </form>
    </>
  );
}
