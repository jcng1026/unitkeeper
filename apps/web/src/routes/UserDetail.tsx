import { useMutation, useQueryClient } from "@tanstack/react-query";
import { formatDateTime } from "@unitkeeper/shared";
import { ChevronLeft, KeyRound, Monitor, UserX, UserCheck } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useOutletContext, useParams } from "react-router";
import { type Me, meKey } from "../api/auth.ts";
import { type Role, deviceLabel, usersApi, usersKey, useSessions, useUsers } from "../api/users.ts";
import { FormError } from "../components/AuthShell.tsx";
import { errorMessage } from "../lib/errors.ts";
import { RoleChoice } from "./Users.tsx";

/** US-04 for one person: role, sessions, 2FA reset, deactivate / reactivate. Admin only. */
export function UserDetail() {
  const { t } = useTranslation();
  const me = useOutletContext<Me>();
  const id = useParams().id ?? "";
  const queryClient = useQueryClient();
  const users = useUsers();
  const user = users.data?.find((u) => u.id === id);
  const sessions = useSessions(id);
  const [done, setDone] = useState<string>();
  const isMe = id === me.id;

  /**
   * After any change: refresh the list and this person's sessions (both live under ["users"], so one
   * invalidation covers them). Acting on yourself may end your own session: then /me sends you to sign-in.
   */
  const refresh = async (message: string) => {
    setDone(message);
    await queryClient.invalidateQueries({ queryKey: usersKey });
    if (isMe) await queryClient.resetQueries({ queryKey: meKey });
  };

  const role = useMutation({
    mutationFn: (r: Role) => usersApi.changeRole(id, r),
    onSuccess: () => refresh(t("roleChanged")),
  });
  const revoke = useMutation({
    mutationFn: usersApi.revokeSession,
    onSuccess: () => refresh(t("sessionEnded")),
  });
  const deactivate = useMutation({
    mutationFn: () => usersApi.deactivate(id),
    onSuccess: () => refresh(t("userDeactivated", { name: user?.displayName })),
  });
  const reactivate = useMutation({
    mutationFn: () => usersApi.reactivate(id),
    onSuccess: () => refresh(t("userReactivated", { name: user?.displayName })),
  });
  const resetTotp = useMutation({
    mutationFn: () => usersApi.resetTotp(id),
    onSuccess: () => refresh(t("totpWasReset", { name: user?.displayName })),
  });
  const error = role.error ?? revoke.error ?? deactivate.error ?? reactivate.error ?? resetTotp.error;

  const back = (
    <Link to="/users" className="text-link back-link">
      <ChevronLeft size={16} strokeWidth={1.5} aria-hidden="true" />
      {t("usersTitle")}
    </Link>
  );
  if (users.isPending) return <p className="help">{t("loading")}</p>;
  if (!user) {
    return (
      <>
        {back}
        <div className="card empty-state">
          <p>{t("userNotFound")}</p>
        </div>
      </>
    );
  }

  return (
    <>
      {back}
      <div className="pagehead">
        <h2>
          {user.displayName}
          {isMe && <span className="you"> · {t("you")}</span>}
        </h2>
      </div>
      <p className="facts">
        <span>{user.email}</span>
        <span>{t(`status_${user.status}`)}</span>
        {user.status === "active" && <span>{t(user.totpEnrolled ? "totpOn" : "totpOff")}</span>}
        {user.lastSeenAt && <span>{t("lastSeen", { when: formatDateTime(user.lastSeenAt) })}</span>}
      </p>

      {done && (
        <p className="note" role="status">
          {done}
        </p>
      )}
      {error && <FormError>{errorMessage(t, error)}</FormError>}

      <section className="section">
        <div className="sechead">
          <h3>{t("role")}</h3>
        </div>
        <div className="card pad">
          <RoleChoice
            value={user.role}
            onChange={(r) => role.mutate(r)}
            disabled={role.isPending || user.status === "deactivated"}
            hideLegend
          />
        </div>
      </section>

      {user.status === "active" && (
        <section className="section">
          <div className="sechead">
            <h3>{t("sessions")}</h3>
          </div>
          <div className="card list">
            {sessions.data?.length === 0 && <p className="row help">{t("noSessions")}</p>}
            {sessions.data?.map((s) => (
              <div key={s.id} className="row">
                <Monitor size={20} strokeWidth={1.5} aria-hidden="true" className="t3" />
                <span className="grow">
                  <span className="l1">{deviceLabel(s.userAgent) ?? t("unknownDevice")}</span>
                  <span className="l2 mono">
                    {formatDateTime(s.lastSeenAt)}
                    {s.ip ? ` · ${s.ip}` : ""}
                  </span>
                </span>
                {s.current ? (
                  <span className="status acc">{t("thisDevice")}</span>
                ) : (
                  <button
                    type="button"
                    className="btn secondary small"
                    disabled={revoke.isPending}
                    onClick={() => revoke.mutate(s.id)}
                    // The sidebar has "Sign out" too (yourself); this one names the device it ends.
                    aria-label={t("revokeDevice", { device: deviceLabel(s.userAgent) ?? t("unknownDevice") })}
                  >
                    {t("revoke")}
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="section">
        <div className="sechead">
          <h3>{t("account")}</h3>
        </div>
        <div className="card list">
          {user.status === "active" && user.totpEnrolled && (
            <Confirmable
              icon={<KeyRound size={20} strokeWidth={1.5} aria-hidden="true" className="t3" />}
              label={t("resetTotp")}
              help={t("resetTotpHelp")}
              warning={t("resetTotpWarning", { name: user.displayName })}
              confirmLabel={t("resetTotpConfirm")}
              busy={resetTotp.isPending}
              onConfirm={() => resetTotp.mutate()}
            />
          )}
          {user.status === "deactivated" ? (
            <Confirmable
              icon={<UserCheck size={20} strokeWidth={1.5} aria-hidden="true" className="t3" />}
              label={t("reactivate")}
              help={t("reactivateHelp")}
              confirmLabel={t("reactivate")}
              busy={reactivate.isPending}
              onConfirm={() => reactivate.mutate()}
            />
          ) : (
            <Confirmable
              icon={<UserX size={20} strokeWidth={1.5} aria-hidden="true" className="t3" />}
              label={t("deactivate")}
              help={t(user.status === "invited" ? "deactivateInvitedHelp" : "deactivateHelp")}
              warning={isMe ? t("deactivateSelfWarning") : undefined}
              confirmLabel={t("deactivateConfirm", { name: user.displayName })}
              danger
              busy={deactivate.isPending}
              onConfirm={() => deactivate.mutate()}
            />
          )}
        </div>
      </section>
    </>
  );
}

/**
 * An action that needs a second, deliberate click: the first opens a short explanation and a confirm button
 * (no pop-up dialog, so it works the same on a phone and with a keyboard).
 */
function Confirmable(props: {
  icon: ReactNode;
  label: string;
  help: string;
  warning?: string;
  confirmLabel: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <div className="confirmable">
      <button type="button" className="row link" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {props.icon}
        <span className="grow">
          <span className="l1">{props.label}</span>
          <span className="l2 wrap">{props.help}</span>
        </span>
      </button>
      {open && (
        <div className="confirm-box">
          {props.warning && <p className="warn-text">{props.warning}</p>}
          <div className="btns">
            <button
              type="button"
              className={`btn ${props.danger ? "danger" : ""}`}
              disabled={props.busy}
              onClick={() => {
                props.onConfirm();
                setOpen(false);
              }}
            >
              {props.busy && <span className="spin" aria-hidden="true" />}
              {props.confirmLabel}
            </button>
            <button type="button" className="btn secondary" onClick={() => setOpen(false)}>
              {t("cancel")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
