import { useMutation, useQueryClient } from "@tanstack/react-query";
import { can, formatRM } from "@unitkeeper/shared";
import { ChevronLeft, Pencil, UserMinus, UserPlus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useOutletContext, useParams } from "react-router";
import type { Me } from "../api/auth.ts";
import { ApiError } from "../api/client.ts";
import { type Unit, portfolioApi, portfolioKey, useUnit } from "../api/properties.ts";
import { useUsers } from "../api/users.ts";
import { FormError } from "../components/AuthShell.tsx";
import { UnitStatusLabel } from "../components/UnitStatus.tsx";
import { errorMessage } from "../lib/errors.ts";
import { UnitStatusSection } from "./UnitStatusSection.tsx";
import { useUnitFacts } from "./Units.tsx";

/**
 * US-10 (first part): one page per unit. For now its details and status; the current tenancy, rent, photos and
 * viewings join as those features arrive (Sprints 2–5).
 */
export function UnitPage() {
  const { t } = useTranslation();
  const me = useOutletContext<Me>();
  const id = useParams().id ?? "";
  const unit = useUnit(id);
  const facts = useUnitFacts();

  const back = (
    <Link to="/units" className="text-link back-link">
      <ChevronLeft size={16} strokeWidth={1.5} aria-hidden="true" />
      {t("units")}
    </Link>
  );
  if (unit.isPending) return <p className="help">{t("loading")}</p>;
  if (unit.isError) {
    const missing = unit.error instanceof ApiError && unit.error.status === 404;
    return (
      <>
        {back}
        {missing ? (
          <div className="card empty-state">
            <p>{t("notFoundUnit")}</p>
          </div>
        ) : (
          <FormError>{errorMessage(t, unit.error)}</FormError>
        )}
      </>
    );
  }

  const u = unit.data;
  const details: [string, string | null][] = [
    [t("floor"), u.floor],
    [t("unitType"), u.type && t(`type_${u.type}`)],
    [t("furnishing"), u.furnishing && t(`furn_${u.furnishing}`)],
    [t("askingRent"), u.askingRentSen === null ? null : formatRM(u.askingRentSen)],
  ];
  return (
    <>
      {back}
      <div className="pagehead">
        <div>
          <h2 className="mono-head">{u.unitNumber}</h2>
          <p className="facts">{[u.propertyName, ...facts(u)].join(" · ")}</p>
        </div>
        <UnitStatusLabel status={u.status} />
      </div>

      <UnitAgents unit={u} canManage={can(me.role, "unit:assign")} />

      <section className="section">
        <div className="sechead">
          <h3>{t("unitDetails")}</h3>
        </div>
        <div className="card pad stack">
          <dl className="kv">
            {details.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd className={value ? undefined : "t3"}>{value ?? "—"}</dd>
              </div>
            ))}
          </dl>
          {u.notes && <p className="notes">{u.notes}</p>}
          {can(me.role, "unit:edit") && (
            <div className="btns">
              <Link className="btn secondary" to={`/units/${u.id}/edit`}>
                <Pencil size={16} strokeWidth={1.5} aria-hidden="true" />
                {t("editUnit")}
              </Link>
            </div>
          )}
        </div>
      </section>

      <UnitStatusSection unit={u} canChange={can(me.role, "unit:status")} />
    </>
  );
}

/**
 * FR-PROP-006: who looks after this unit. Everyone sees the names; Admins assign and remove. Several Agents per
 * unit are allowed (decision A8).
 */
function UnitAgents({ unit, canManage }: { unit: Unit; canManage: boolean }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const users = useUsers(canManage);
  const [pick, setPick] = useState("");
  const assignedIds = new Set(unit.agents.map((a) => a.id));
  const available = (users.data ?? []).filter(
    (u) => u.role === "agent" && u.status !== "deactivated" && !assignedIds.has(u.id),
  );

  // The unit page and every units list (with its "Needs assignment" filter) live under the portfolio key.
  const refresh = () => queryClient.invalidateQueries({ queryKey: portfolioKey });
  const assign = useMutation({
    mutationFn: (agentId: string) => portfolioApi.assign(unit.id, agentId),
    onSuccess: async () => {
      setPick("");
      await refresh();
    },
  });
  const unassign = useMutation({
    mutationFn: (agentId: string) => portfolioApi.unassign(unit.id, agentId),
    onSuccess: refresh,
  });
  const error = assign.error ?? unassign.error;

  return (
    <section className="section">
      <div className="sechead">
        <h3>{t("agents")}</h3>
      </div>
      <div className="card list">
        {error && (
          <div className="row">
            <FormError>{errorMessage(t, error)}</FormError>
          </div>
        )}
        {unit.agents.length === 0 && <p className="row warn-text">{t("noAgentLong")}</p>}
        {unit.agents.map((a) => (
          <div key={a.id} className="row">
            <span className="avatar" aria-hidden="true">
              {a.displayName.slice(0, 1).toUpperCase()}
            </span>
            <span className="grow">
              <span className="l1">{a.displayName}</span>
            </span>
            {canManage && (
              <button
                type="button"
                className="btn secondary small"
                disabled={unassign.isPending}
                onClick={() => unassign.mutate(a.id)}
                aria-label={t("removeAgentNamed", { name: a.displayName })}
              >
                <UserMinus size={14} strokeWidth={1.5} aria-hidden="true" />
                {t("remove")}
              </button>
            )}
          </div>
        ))}
        {canManage && (
          <form
            className="row assign-row"
            onSubmit={(e) => {
              e.preventDefault();
              if (pick) assign.mutate(pick);
            }}
          >
            {available.length === 0 ? (
              <span className="help">{t("noAgentsToAssign")}</span>
            ) : (
              <>
                <label className="field grow">
                  <span className="sr-only">{t("assignAgent")}</span>
                  <select value={pick} onChange={(e) => setPick(e.target.value)}>
                    <option value="">{t("chooseAgent")}</option>
                    {available.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.displayName}
                        {a.status === "invited" ? ` (${t("statusInvited")})` : ""}
                      </option>
                    ))}
                  </select>
                </label>
                <button className="btn small" type="submit" disabled={!pick || assign.isPending}>
                  <UserPlus size={14} strokeWidth={1.5} aria-hidden="true" />
                  {t("assign")}
                </button>
              </>
            )}
          </form>
        )}
      </div>
    </section>
  );
}
