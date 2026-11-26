import { businessDate } from "@unitkeeper/shared";
import { Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useOutletContext } from "react-router";
import type { Me } from "../api/auth.ts";
import { type Viewing, useViewings } from "../api/viewings.ts";
import { FormError } from "../components/AuthShell.tsx";
import { ViewingRow } from "../components/Viewing.tsx";
import { errorMessage } from "../lib/errors.ts";

/**
 * FR-VIEW-011: viewings, soonest first: requests waiting, today, then later. An Admin sees everyone's (or only
 * their own); an Agent only those they are assigned to or attend (FR-CAL-002). "Past" shows the ones that ended,
 * were declined, cancelled or expired.
 */
export function Viewings() {
  const { t } = useTranslation();
  const me = useOutletContext<Me>();
  const [when, setWhen] = useState<"upcoming" | "past">("upcoming");
  const [mine, setMine] = useState(false);
  const list = useViewings({ when, mine: me.role === "admin" && mine });
  const today = businessDate(new Date());
  const items = list.data ?? [];
  const requests = items.filter((v) => v.status === "requested");
  const approved = items.filter((v) => v.status !== "requested");
  const todays = approved.filter((v) => businessDate(new Date(v.startsAt)) === today);
  const later = approved.filter((v) => businessDate(new Date(v.startsAt)) !== today);

  const section = (title: string, rows: Viewing[]) =>
    rows.length > 0 && (
      <section className="section">
        <div className="sechead">
          <h3>{title}</h3>
        </div>
        <div className="card list">
          {rows.map((v) => (
            <ViewingRow key={v.id} v={v} />
          ))}
        </div>
      </section>
    );

  return (
    <>
      <div className="pagehead">
        <h2 className="title-in-bar">{t("viewings")}</h2>
        <Link to="/viewings/new" className="btn">
          <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
          {t(me.role === "admin" ? "bookViewing" : "requestViewing")}
        </Link>
      </div>
      <div className="viewings-filters">
        <div className="segs" role="group" aria-label={t("viewings")}>
          <button
            type="button"
            className="seg"
            aria-pressed={when === "upcoming"}
            onClick={() => setWhen("upcoming")}
          >
            {t("upcoming")}
          </button>
          <button
            type="button"
            className="seg"
            aria-pressed={when === "past"}
            onClick={() => setWhen("past")}
          >
            {t("past")}
          </button>
        </div>
        {me.role === "admin" && (
          <label className="check">
            <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} />
            {t("onlyMine")}
          </label>
        )}
      </div>
      {list.isError && <FormError>{errorMessage(t, list.error)}</FormError>}
      {list.isSuccess && items.length === 0 && (
        <div className="card empty-state">
          <p>{t(when === "upcoming" ? "noViewings" : "noPastViewings")}</p>
        </div>
      )}
      {when === "upcoming" ? (
        <>
          {section(t(me.role === "admin" ? "viewingRequests" : "yourRequests"), requests)}
          {section(t("today"), todays)}
          {section(t("later"), later)}
        </>
      ) : (
        section(t("past"), items)
      )}
    </>
  );
}
