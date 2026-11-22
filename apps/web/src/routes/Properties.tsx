import { ChevronLeft, Pencil, Plus, Users } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router";
import { useProperties } from "../api/properties.ts";
import { FormError } from "../components/AuthShell.tsx";
import { errorMessage } from "../lib/errors.ts";

/** FR-PROP-001: every property with its unit count; add and edit. Admin only. */
export function Properties() {
  const { t } = useTranslation();
  const notice = (useLocation().state as { notice?: string } | null)?.notice;
  const properties = useProperties();

  return (
    <>
      <Link to="/units" className="text-link back-link">
        <ChevronLeft size={16} strokeWidth={1.5} aria-hidden="true" />
        {t("units")}
      </Link>
      <div className="pagehead">
        <h2>{t("properties")}</h2>
        <Link className="btn" to="/properties/new">
          <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
          {t("addProperty")}
        </Link>
      </div>
      {notice && (
        <p className="note" role="status">
          {notice}
        </p>
      )}
      {properties.isError && <FormError>{errorMessage(t, properties.error)}</FormError>}
      {properties.data?.length === 0 && (
        <div className="card empty-state">
          <p>{t("noProperties")}</p>
        </div>
      )}
      {properties.data && properties.data.length > 0 && (
        <div className="card list">
          {properties.data.map((p) => (
            <div key={p.id} className="row">
              <Link to={`/units?propertyId=${p.id}`} className="grow plain-link">
                <span className="l1">{p.name}</span>
                <span className="l2">
                  {[p.address, p.postcode, p.city, p.state].filter(Boolean).join(", ")} ·{" "}
                  {t("unitsN", { count: p.unitCount ?? 0 })}
                </span>
              </Link>
              <Link
                className="btn secondary small"
                to={`/properties/${p.id}/assign`}
                aria-label={t("assignAllTitle", { p: p.name })}
              >
                <Users size={14} strokeWidth={1.5} aria-hidden="true" />
                {t("assignAllShort")}
              </Link>
              <Link
                className="btn secondary small"
                to={`/properties/${p.id}/edit`}
                aria-label={t("editPropertyNamed", { name: p.name })}
              >
                <Pencil size={14} strokeWidth={1.5} aria-hidden="true" />
                {t("edit")}
              </Link>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
