import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router";
import { portfolioApi, portfolioKey, useProperties } from "../api/properties.ts";
import { useUsers } from "../api/users.ts";
import { FormError } from "../components/AuthShell.tsx";
import { errorMessage } from "../lib/errors.ts";

/**
 * FR-PROP-006: assign one Agent to every unit a property has now (/properties/:id/assign). Units added later are
 * not included; the page says so, because that's the part people would otherwise assume. Admin only.
 */
export function AssignAll() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const id = useParams().id ?? "";
  const properties = useProperties();
  const users = useUsers();
  const property = properties.data?.find((p) => p.id === id);
  const agents = (users.data ?? []).filter((u) => u.role === "agent" && u.status !== "deactivated");
  const [agentId, setAgentId] = useState("");
  const [missing, setMissing] = useState(false);

  const assign = useMutation({
    mutationFn: () => portfolioApi.assignAll(id, agentId),
    onSuccess: async ({ unitsAssigned }) => {
      await queryClient.invalidateQueries({ queryKey: portfolioKey });
      const name = agents.find((a) => a.id === agentId)?.displayName ?? "";
      navigate("/properties", {
        replace: true,
        state: { notice: t("assignedAll", { name, count: unitsAssigned, p: property?.name }) },
      });
    },
  });

  if (properties.isPending) return <p className="help">{t("loading")}</p>;
  if (!property) {
    return (
      <div className="card empty-state">
        <p>{t("notFoundProperty")}</p>
      </div>
    );
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    setMissing(!agentId);
    if (agentId) assign.mutate();
  }

  return (
    <>
      <Link to="/properties" className="text-link back-link">
        <ChevronLeft size={16} strokeWidth={1.5} aria-hidden="true" />
        {t("properties")}
      </Link>
      <div className="pagehead">
        <h2>{t("assignAllTitle", { p: property.name })}</h2>
      </div>
      <form noValidate onSubmit={onSubmit} className="card stack form-card narrow">
        <p className="note">{t("assignAllHelp", { count: property.unitCount ?? 0 })}</p>
        {assign.error && <FormError>{errorMessage(t, assign.error)}</FormError>}
        {agents.length === 0 && !users.isPending ? (
          <p className="help">{t("noAgentsToAssign")}</p>
        ) : (
          <label className={`field ${missing ? "err" : ""}`}>
            {t("agentFilter")}
            <select value={agentId} onChange={(e) => setAgentId(e.target.value)}>
              <option value="">{t("chooseAgent")}</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.displayName}
                  {a.status === "invited" ? ` (${t("statusInvited")})` : ""}
                </option>
              ))}
            </select>
            {missing && <span className="errmsg">{t("chooseAgent")}</span>}
          </label>
        )}
        <div className="btns">
          <button className="btn" type="submit" disabled={assign.isPending || agents.length === 0}>
            {assign.isPending && <span className="spin" aria-hidden="true" />}
            {t("assignAll")}
          </button>
          <Link className="btn secondary" to="/properties">
            {t("cancel")}
          </Link>
        </div>
      </form>
    </>
  );
}
