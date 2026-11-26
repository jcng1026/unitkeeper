import { ChevronRight, Search as SearchIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router";
import { useSearch } from "../api/properties.ts";
import { useViewingTime } from "../components/Viewing.tsx";
import { FormError } from "../components/AuthShell.tsx";
import { UnitStatusLabel } from "../components/UnitStatus.tsx";
import { errorMessage } from "../lib/errors.ts";
import { useDebounced } from "../lib/useDebounced.ts";

/**
 * FR-SRCH-001/002, units part: one box for unit numbers and property names (renters and prospects join with their
 * stories). The text is kept in the address (?q=), so Back returns to the same results. Agents only ever get their
 * own units back: the server applies the same scope as everywhere else.
 */
export function SearchPage() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const [text, setText] = useState(params.get("q") ?? "");
  const query = useDebounced(text);
  const results = useSearch(query);
  const time = useViewingTime();

  useEffect(() => {
    setParams(query.trim() ? { q: query.trim() } : {}, { replace: true });
  }, [query, setParams]);

  return (
    <>
      <div className="pagehead">
        <h2 className="title-in-bar">{t("search")}</h2>
      </div>
      <label className="field search-field">
        <span className="sr-only">{t("search")}</span>
        <SearchIcon size={18} strokeWidth={1.5} aria-hidden="true" />
        <input
          type="search"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t("searchPlaceholder")}
          // The page exists to search: put the cursor in the box straight away.
          autoFocus
          enterKeyHint="search"
        />
      </label>

      {!query.trim() && <p className="help">{t("searchHint")}</p>}
      {results.isError && <FormError>{errorMessage(t, results.error)}</FormError>}
      {query.trim() &&
        results.data &&
        results.data.units.length + results.data.renters.length + results.data.prospects.length === 0 && (
          <div className="card empty-state">
            <p>{t("searchNone", { q: query.trim() })}</p>
          </div>
        )}
      {query.trim() && results.data && results.data.units.length > 0 && (
        <section className="section">
          <div className="sechead">
            <h3>{t("units")}</h3>
          </div>
          <div className="card list">
            {results.data.units.map((u) => (
              <Link key={u.id} to={`/units/${u.id}`} className="row link">
                <span className="grow">
                  <span className="l1 mono">{u.unitNumber}</span>
                  <span className="l2">{u.propertyName}</span>
                </span>
                <span className="end">
                  <UnitStatusLabel status={u.status} />
                </span>
                <ChevronRight size={16} strokeWidth={1.5} aria-hidden="true" className="chev" />
              </Link>
            ))}
          </div>
        </section>
      )}
      {query.trim() && results.data && results.data.renters.length > 0 && (
        <section className="section">
          <div className="sechead">
            <h3>{t("renters")}</h3>
          </div>
          <div className="card list">
            {results.data.renters.map((r) => (
              <Link key={r.id} to={`/renters/${r.id}`} className="row link">
                <span className="grow">
                  <span className="l1">{r.fullName}</span>
                  <span className="l2">
                    {r.phone}
                    {r.idMasked && (
                      <>
                        {" · "}
                        <span className="mono">{r.idMasked}</span>
                      </>
                    )}
                  </span>
                </span>
                <ChevronRight size={16} strokeWidth={1.5} aria-hidden="true" className="chev" />
              </Link>
            ))}
          </div>
        </section>
      )}
      {/* US-32: prospects, each opening their latest viewing. */}
      {query.trim() && results.data && results.data.prospects.length > 0 && (
        <section className="section">
          <div className="sechead">
            <h3>{t("prospects")}</h3>
          </div>
          <div className="card list">
            {results.data.prospects.map((p) => (
              <Link key={p.viewingId} to={`/viewings/${p.viewingId}`} className="row link">
                <span className="grow">
                  <span className="l1">{p.name}</span>
                  <span className="l2">
                    {p.phone} · {p.unitNumber}, {p.propertyName} · {time.day(p.startsAt)}{" "}
                    {time.time(p.startsAt)}
                  </span>
                </span>
                <ChevronRight size={16} strokeWidth={1.5} aria-hidden="true" className="chev" />
              </Link>
            ))}
          </div>
        </section>
      )}
    </>
  );
}
