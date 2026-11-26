import { useMutation, useQueryClient } from "@tanstack/react-query";
import { formatDate, formatRM } from "@unitkeeper/shared";
import { ChevronLeft } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useOutletContext, useParams } from "react-router";
import type { Me } from "../api/auth.ts";
import { type Viewing, useViewing, viewingsApi, viewingsKey } from "../api/viewings.ts";
import { FormError } from "../components/AuthShell.tsx";
import { ViewingPeople, ViewingStatusLabel, reasonText, useViewingTime } from "../components/Viewing.tsx";
import { errorMessage } from "../lib/errors.ts";

/**
 * US-27/38/28: one viewing: when, where, who (assigned and attending, FR-VIEW-003), the prospect (FR-ACL-003: only
 * Admins and the people on the viewing reach this page), and what can be done now: an Admin approves or declines
 * a request (FR-VIEW-012); the assigned Agent or an Admin cancels it before it starts.
 */
export function ViewingPage() {
  const { t } = useTranslation();
  const id = useParams().id ?? "";
  const viewing = useViewing(id);
  if (viewing.isPending) return <p className="help">{t("loading")}</p>;
  if (viewing.isError || !viewing.data) {
    return (
      <div className="card empty-state">
        <p>{t("notFoundViewing")}</p>
        <Link to="/viewings" className="text-link">
          {t("viewings")}
        </Link>
      </div>
    );
  }
  return <ViewingDetails v={viewing.data} />;
}

function ViewingDetails({ v }: { v: Viewing }) {
  const { t } = useTranslation();
  const me = useOutletContext<Me>();
  const notice = (useLocation().state as { notice?: string } | null)?.notice;
  const time = useViewingTime();
  const queryClient = useQueryClient();
  const [form, setForm] = useState<"decline" | "cancel" | null>(null);
  const [reason, setReason] = useState("");
  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: viewingsKey });
    await queryClient.invalidateQueries({ queryKey: ["home"] });
  };
  const act = useMutation({
    mutationFn: (what: "approve" | "decline" | "cancel") =>
      what === "approve"
        ? viewingsApi.approve(v.id)
        : what === "decline"
          ? viewingsApi.decline(v.id, reason)
          : viewingsApi.cancel(v.id, reason),
    onSuccess: async () => {
      setForm(null);
      setReason("");
      await refresh();
    },
  });

  const isAdmin = me.role === "admin";
  const upcoming =
    (v.status === "requested" || v.status === "scheduled") && new Date(v.startsAt) > new Date();
  const canDecide = isAdmin && v.status === "requested" && upcoming;
  const canCancel = upcoming && (isAdmin || v.assigned.id === me.id);
  const p = v.prospect;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (form) act.mutate(form);
  };

  return (
    <>
      <Link to="/viewings" className="text-link back-link">
        <ChevronLeft size={16} strokeWidth={1.5} aria-hidden="true" />
        {t("viewings")}
      </Link>
      <div className="pagehead">
        <h2>
          {v.unitNumber}, {v.propertyName}
        </h2>
      </div>
      {notice && (
        <p className="note" role="status">
          {notice}
        </p>
      )}
      {act.error && <FormError>{errorMessage(t, act.error)}</FormError>}
      <div className="unit-cols">
        <div className="unit-main">
          <section className="card pad stack">
            <dl className="facts">
              <div>
                <dt>{t("when")}</dt>
                <dd>{time.full(v)}</dd>
              </div>
              <div>
                <dt>{t("status")}</dt>
                <dd>
                  <ViewingStatusLabel status={v.status} />
                </dd>
              </div>
              {v.decisionReason && (
                <div>
                  <dt>{t("reason")}</dt>
                  <dd>{reasonText(t, v.decisionReason)}</dd>
                </div>
              )}
            </dl>
            <ViewingPeople v={v} />
            {v.status === "requested" && !isAdmin && <p className="help">{t("waitingForAdmin")}</p>}
          </section>
          {(canDecide || canCancel) && !form && (
            <div className="btns">
              {canDecide && (
                <button
                  type="button"
                  className="btn"
                  onClick={() => act.mutate("approve")}
                  disabled={act.isPending}
                >
                  {t("approve")}
                </button>
              )}
              {canDecide && (
                <button type="button" className="btn secondary" onClick={() => setForm("decline")}>
                  {t("decline")}
                </button>
              )}
              {canCancel && (
                <button type="button" className="btn secondary" onClick={() => setForm("cancel")}>
                  {t(v.status === "requested" && !isAdmin ? "withdrawRequest" : "cancelViewing")}
                </button>
              )}
            </div>
          )}
          {form && (
            <form className="card pad stack action-form" onSubmit={submit}>
              <label className="field">
                <span>
                  {t("reason")}
                  <span className="t3"> · {t("optional")}</span>
                </span>
                <input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} />
              </label>
              <div className="btns">
                <button type="submit" className="btn danger" disabled={act.isPending}>
                  {t(form === "decline" ? "decline" : "cancelViewing")}
                </button>
                <button type="button" className="btn secondary" onClick={() => setForm(null)}>
                  {t("back")}
                </button>
              </div>
            </form>
          )}
        </div>
        <div className="unit-side">
          <section className="card pad stack">
            <h3>{t("prospect")}</h3>
            <dl className="facts">
              <div>
                <dt>{t("prospectName")}</dt>
                <dd>{p.name}</dd>
              </div>
              <div>
                <dt>{t("phone")}</dt>
                <dd>
                  <a className="text-link mono" href={`tel:${p.phone.replace(/[^\d+]/g, "")}`}>
                    {p.phone}
                  </a>
                </dd>
              </div>
              {p.preferredMoveIn && (
                <div>
                  <dt>{t("preferredMoveIn")}</dt>
                  <dd>{formatDate(p.preferredMoveIn)}</dd>
                </div>
              )}
              {p.budgetSen != null && (
                <div>
                  <dt>{t("budgetRM")}</dt>
                  <dd>{formatRM(p.budgetSen)}</dd>
                </div>
              )}
              {p.occupants != null && (
                <div>
                  <dt>{t("prospectOccupants")}</dt>
                  <dd>{p.occupants}</dd>
                </div>
              )}
              {p.notes && (
                <div>
                  <dt>{t("prospectNotes")}</dt>
                  <dd>{p.notes}</dd>
                </div>
              )}
              {v.notes && (
                <div>
                  <dt>{t("viewingNotes")}</dt>
                  <dd>{v.notes}</dd>
                </div>
              )}
            </dl>
          </section>
          <Link to={`/units/${v.unitId}`} className="text-link">
            {t("openUnit")}
          </Link>
        </div>
      </div>
    </>
  );
}
