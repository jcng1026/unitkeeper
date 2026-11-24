import { useMutation } from "@tanstack/react-query";
import { ChevronLeft, Eye, EyeOff, Pencil } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router";
import { rentersApi, useRenter } from "../api/renters.ts";
import { useTenancies } from "../api/tenancies.ts";
import { FormError } from "../components/AuthShell.tsx";
import { errorMessage } from "../lib/errors.ts";
import { TenancyList } from "./TenancyPage.tsx";

/**
 * US-11: one renter's details. The ID number is masked; "Show" fetches the full number on request, and the
 * server records every time it is shown (FR-RNT-004). Admin only (CR-006). Below: their tenancies (FR-RNT-005).
 */
export function RenterPage() {
  const { t } = useTranslation();
  const id = useParams().id ?? "";
  const renter = useRenter(id);
  const tenancies = useTenancies({ renterId: id });
  const [shown, setShown] = useState<string | null>(null);
  const reveal = useMutation({
    mutationFn: () => rentersApi.revealId(id),
    onSuccess: ({ idNumber }) => setShown(idNumber),
  });

  const back = (
    <Link to="/renters" className="text-link back-link">
      <ChevronLeft size={16} strokeWidth={1.5} aria-hidden="true" />
      {t("renters")}
    </Link>
  );
  if (renter.isPending) return <p className="help">{t("loading")}</p>;
  if (renter.isError) {
    return (
      <>
        {back}
        <div className="card empty-state">
          <p>{t("notFoundRenter")}</p>
        </div>
      </>
    );
  }

  const r = renter.data;
  const details: [string, string | null][] = [
    [t("phone"), r.phone],
    [t("email"), r.email],
    [t("nationality"), r.nationality],
    [t("employer"), r.employer],
    [t("emergencyName"), r.emergencyName],
    [t("emergencyPhone"), r.emergencyPhone],
  ];
  return (
    <>
      {back}
      <div className="pagehead">
        <h2>{r.fullName}</h2>
        <div className="btns">
          <Link className="btn secondary" to={`/renters/${r.id}/edit`}>
            <Pencil size={16} strokeWidth={1.5} aria-hidden="true" />
            {t("edit")}
          </Link>
        </div>
      </div>

      <section className="section">
        <div className="card pad stack">
          {/* CR-007: no ID recorded, nothing to show or reveal. */}
          {r.idType && r.idMasked && (
            <div className="id-row">
              <div>
                <span className="t3 small">{t(`idType_${r.idType}`)}</span>
                <div className="mono id-value">{shown ?? r.idMasked}</div>
              </div>
              {shown ? (
                <button type="button" className="btn secondary small" onClick={() => setShown(null)}>
                  <EyeOff size={14} strokeWidth={1.5} aria-hidden="true" />
                  {t("hideId")}
                </button>
              ) : (
                <button
                  type="button"
                  className="btn secondary small"
                  onClick={() => reveal.mutate()}
                  disabled={reveal.isPending}
                >
                  <Eye size={14} strokeWidth={1.5} aria-hidden="true" />
                  {t("showId")}
                </button>
              )}
            </div>
          )}
          {reveal.isError && <FormError>{errorMessage(t, reveal.error)}</FormError>}
          {shown && <p className="help">{t("showIdNote")}</p>}
          <dl className="kv">
            {details.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd className={value ? undefined : "t3"}>{value ?? "—"}</dd>
              </div>
            ))}
          </dl>
          {r.notes && <p className="notes">{r.notes}</p>}
        </div>
      </section>

      {/* FR-RNT-005: their tenancies across units, newest first. */}
      <section className="section">
        <div className="sechead">
          <h3>{t("tenancies")}</h3>
        </div>
        <div className="card list">
          {tenancies.isError && (
            <div className="row">
              <FormError>{errorMessage(t, tenancies.error)}</FormError>
            </div>
          )}
          {tenancies.data && <TenancyList tenancies={tenancies.data} show="unit" />}
        </div>
      </section>
    </>
  );
}
