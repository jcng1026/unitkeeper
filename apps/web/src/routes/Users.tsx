import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, UserPlus } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useOutletContext } from "react-router";
import type { Me } from "../api/auth.ts";
import { type Role, type UserRow, usersApi, usersKey, useUsers } from "../api/users.ts";
import { FormError } from "../components/AuthShell.tsx";
import { errorMessage, fieldFailed } from "../lib/errors.ts";

/** One short status word per person, worst first: what an Admin needs to notice in the list. */
function statusOf(u: UserRow, now = Date.now()): { key: string; tone: "" | "warn" | "neg" | "pos" } {
  if (u.status === "deactivated") return { key: "statusDeactivated", tone: "neg" };
  if (u.status === "invited") return { key: "statusInvited", tone: "warn" };
  if (u.lockedUntil && new Date(u.lockedUntil).getTime() > now) return { key: "statusLocked", tone: "neg" };
  if (!u.totpEnrolled) return { key: "status2faReset", tone: "warn" };
  return { key: "statusActive", tone: "pos" };
}

/** US-04 / FR-AUTH-001: everyone with access, and inviting someone new. Admin only. */
export function Users() {
  const { t } = useTranslation();
  const me = useOutletContext<Me>();
  const users = useUsers();
  const [inviting, setInviting] = useState(false);
  const [sentTo, setSentTo] = useState<string>();

  return (
    <>
      <div className="pagehead">
        <h2 className="title-in-bar">{t("usersTitle")}</h2>
        {!inviting && (
          <button type="button" className="btn" onClick={() => setInviting(true)}>
            <UserPlus size={16} strokeWidth={1.5} aria-hidden="true" />
            {t("inviteSomeone")}
          </button>
        )}
      </div>

      {sentTo && !inviting && (
        <p className="note" role="status">
          {t("inviteSent", { email: sentTo })}
        </p>
      )}
      {inviting && (
        <InviteForm
          onCancel={() => setInviting(false)}
          onSent={(email) => {
            setSentTo(email);
            setInviting(false);
          }}
        />
      )}

      {users.isPending && <p className="help">{t("loading")}</p>}
      {users.isError && <FormError>{errorMessage(t, users.error)}</FormError>}
      {users.data && (
        <div className="card list">
          {users.data.map((u) => {
            const status = statusOf(u);
            return (
              <Link key={u.id} to={`/users/${u.id}`} className="row link">
                <span className="avatar" aria-hidden="true">
                  {u.displayName.slice(0, 1).toUpperCase()}
                </span>
                <span className="grow">
                  <span className="l1">
                    {u.displayName}
                    {u.id === me.id && <span className="you"> · {t("you")}</span>}
                  </span>
                  <span className="l2">
                    {t(u.role === "admin" ? "roleAdmin" : "roleAgent")} · {u.email}
                  </span>
                </span>
                <span className="end">
                  <span className={`status ${status.tone}`}>{t(status.key)}</span>
                  {u.status === "active" && (
                    <span className="small t2">{t("sessionsN", { count: u.activeSessions })}</span>
                  )}
                </span>
                <ChevronRight size={16} strokeWidth={1.5} aria-hidden="true" className="chev" />
              </Link>
            );
          })}
        </div>
      )}
    </>
  );
}

function InviteForm({ onCancel, onSent }: { onCancel: () => void; onSent: (email: string) => void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState<Role>("agent");
  const [local, setLocal] = useState<{ email?: boolean; name?: boolean }>({});

  const invite = useMutation({
    mutationFn: () => usersApi.invite({ email: email.trim(), displayName: name.trim(), role }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: usersKey });
      onSent(email.trim());
    },
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const next = { email: !/^\S+@\S+\.\S+$/.test(email.trim()), name: !name.trim() };
    setLocal(next);
    if (!next.email && !next.name) invite.mutate();
  }

  const emailError = local.email
    ? t("emailErr")
    : fieldFailed(invite.error, "email")
      ? t("emailErr")
      : undefined;

  return (
    <form noValidate onSubmit={onSubmit} className="card stack form-card" aria-label={t("inviteSomeone")}>
      <h3>{t("inviteSomeone")}</h3>
      {invite.error && !fieldFailed(invite.error, "email") && (
        <FormError>{errorMessage(t, invite.error)}</FormError>
      )}
      <label className={`field ${emailError ? "err" : ""}`}>
        {t("email")}
        <input
          type="email"
          inputMode="email"
          autoComplete="off"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          aria-invalid={!!emailError}
        />
        {emailError && <span className="errmsg">{emailError}</span>}
      </label>
      <label className={`field ${local.name ? "err" : ""}`}>
        {t("displayName")}
        <input value={name} onChange={(e) => setName(e.target.value)} aria-invalid={!!local.name} />
        {local.name && <span className="errmsg">{t("nameErr")}</span>}
      </label>
      <RoleChoice value={role} onChange={setRole} />
      <p className="help">{t("inviteHelp")}</p>
      <div className="btns">
        <button className="btn" type="submit" disabled={invite.isPending}>
          {invite.isPending && <span className="spin" aria-hidden="true" />}
          {t("sendInvite")}
        </button>
        <button className="btn secondary" type="button" onClick={onCancel}>
          {t("cancel")}
        </button>
      </div>
    </form>
  );
}

/** Agent or Admin, as two large choices (prototype "choice" rows) with what each can do. */
export function RoleChoice({
  value,
  onChange,
  disabled,
  hideLegend,
}: {
  value: Role;
  onChange: (role: Role) => void;
  disabled?: boolean;
  /** Under a "Role" section heading the legend would repeat it; screen readers still get it. */
  hideLegend?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <fieldset className="choices">
      <legend className={hideLegend ? "sr-only" : undefined}>{t("role")}</legend>
      {(["agent", "admin"] as const).map((r) => (
        <label key={r} className={`choice ${value === r ? "on" : ""}`}>
          <input
            type="radio"
            name="role"
            value={r}
            checked={value === r}
            disabled={disabled}
            onChange={() => onChange(r)}
          />
          <span>
            <span className="l1">{t(r === "admin" ? "roleAdmin" : "roleAgent")}</span>
            <span className="l2">{t(r === "admin" ? "roleAdminHelp" : "roleAgentHelp")}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}
