import { ChevronRight, Plus, Search as SearchIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router";
import { useRenters } from "../api/renters.ts";
import { FormError } from "../components/AuthShell.tsx";
import { errorMessage } from "../lib/errors.ts";
import { useDebounced } from "../lib/useDebounced.ts";

/**
 * US-11 (FR-RNT-001 to -004): every renter by name, with phone and the ID number masked. One box narrows the list
 * by name, phone or the ID's last 4; the text stays in the address (?q=). Admin only (CR-006).
 */
export function Renters() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const [text, setText] = useState(params.get("q") ?? "");
  const query = useDebounced(text);
  const renters = useRenters(query);

  useEffect(() => {
    setParams(query.trim() ? { q: query.trim() } : {}, { replace: true });
  }, [query, setParams]);

  return (
    <>
      <div className="pagehead">
        <h2 className="title-in-bar">{t("renters")}</h2>
        <div className="btns">
          <Link className="btn" to="/renters/new">
            <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
            {t("addRenter")}
          </Link>
        </div>
      </div>
      <label className="field search-field">
        <span className="sr-only">{t("findRenter")}</span>
        <SearchIcon size={18} strokeWidth={1.5} aria-hidden="true" />
        <input
          type="search"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t("findRenterPlaceholder")}
          enterKeyHint="search"
        />
      </label>

      {renters.isError && <FormError>{errorMessage(t, renters.error)}</FormError>}
      {renters.isPending && <p className="help">{t("loading")}</p>}
      {renters.data?.length === 0 && (
        <div className="card empty-state">
          <p>{query.trim() ? t("searchNone", { q: query.trim() }) : t("noRenters")}</p>
        </div>
      )}
      {renters.data && renters.data.length > 0 && (
        <div className="card list">
          {renters.data.map((r) => (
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
      )}
    </>
  );
}
