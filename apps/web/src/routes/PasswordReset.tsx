import { useMutation, useQuery } from "@tanstack/react-query";
import { MailCheck } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router";
import { authApi } from "../api/auth.ts";
import { ApiError } from "../api/client.ts";
import { AuthShell, FormError } from "../components/AuthShell.tsx";
import { PasswordField } from "../components/PasswordField.tsx";
import { errorMessage, fieldFailed } from "../lib/errors.ts";

/** FR-AUTH-008 step 1: ask for a reset link. The answer is the same whether or not the email has an account. */
export function ForgotPassword() {
  const { t } = useTranslation();
  const [email, setEmail] = useState("");
  const [emailErr, setEmailErr] = useState(false);
  const request = useMutation({ mutationFn: () => authApi.requestReset(email.trim()) });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    setEmailErr(!email.trim());
    if (email.trim()) request.mutate();
  }

  return (
    <AuthShell>
      <h2>{t("forgotHeading")}</h2>
      {request.isSuccess ? (
        <>
          <div className="note" role="status">
            <MailCheck size={20} strokeWidth={1.5} aria-hidden="true" />
            <span>{t("resetSent", { email: email.trim() })}</span>
          </div>
          <Link className="text-link" to="/login">
            {t("toSignIn")}
          </Link>
        </>
      ) : (
        <>
          <p className="lead">{t("forgotLead")}</p>
          <form noValidate onSubmit={onSubmit} className="stack">
            {request.error && <FormError>{errorMessage(t, request.error)}</FormError>}
            <label className={`field ${emailErr ? "err" : ""}`}>
              {t("email")}
              <input
                type="email"
                autoComplete="username"
                inputMode="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                aria-invalid={emailErr}
              />
              {emailErr && <span className="errmsg">{t("emailErr")}</span>}
            </label>
            <button className="btn" type="submit" disabled={request.isPending}>
              {request.isPending && <span className="spin" aria-hidden="true" />}
              {t("sendLink")}
            </button>
            <Link className="text-link" to="/login">
              {t("toSignIn")}
            </Link>
          </form>
        </>
      )}
    </AuthShell>
  );
}

/** FR-AUTH-008 step 2: the emailed link. Afterwards every session ends and 2FA is still required. */
export function ResetPassword() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const token = useParams().token ?? "";
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [local, setLocal] = useState<{ password?: string; confirm?: string }>({});
  // Check the link as soon as the page opens, so nobody types a new password twice into a dead link.
  const link = useQuery({
    queryKey: ["reset-link", token],
    queryFn: () => authApi.checkReset(token),
    retry: false,
    staleTime: Infinity,
  });
  const reset = useMutation({
    mutationFn: () => authApi.confirmReset(token, password),
    onSuccess: () => navigate("/login", { replace: true, state: { notice: "resetDone" } }),
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const next = {
      password: password.length < 12 ? t("pwTooShort") : undefined,
      confirm: confirm !== password ? t("pwMismatch") : undefined,
    };
    setLocal(next);
    if (!next.password && !next.confirm) reset.mutate();
  }

  // A link can also run out while the page is open (1 hour): then the answer comes when the form is sent.
  const linkError =
    link.error ??
    (reset.error instanceof ApiError && ["RESET_INVALID", "RESET_EXPIRED"].includes(reset.error.code)
      ? reset.error
      : null);

  if (link.isPending) {
    return (
      <AuthShell>
        <p className="help" role="status">
          {t("checkingLink")}
        </p>
      </AuthShell>
    );
  }
  if (linkError) {
    return (
      <AuthShell>
        <h2>{t("resetProblem")}</h2>
        <FormError>{errorMessage(t, linkError)}</FormError>
        <Link className="btn" to="/forgot">
          {t("newResetLink")}
        </Link>
        <Link className="text-link" to="/login">
          {t("toSignIn")}
        </Link>
      </AuthShell>
    );
  }

  const serverPwError = fieldFailed(reset.error, "password") ? errorMessage(t, reset.error) : undefined;
  return (
    <AuthShell>
      <h2>{t("resetHeading")}</h2>
      <p className="lead">{t("resetLead")}</p>
      <form noValidate onSubmit={onSubmit} className="stack">
        {reset.error && !serverPwError && <FormError>{errorMessage(t, reset.error)}</FormError>}
        <PasswordField
          label={t("newPassword")}
          value={password}
          onChange={setPassword}
          autoComplete="new-password"
          error={local.password ?? serverPwError}
          help={t("pwRules")}
          disabled={reset.isPending}
        />
        <PasswordField
          label={t("confirmPassword")}
          value={confirm}
          onChange={setConfirm}
          autoComplete="new-password"
          error={local.confirm}
          disabled={reset.isPending}
        />
        <button className="btn" type="submit" disabled={reset.isPending}>
          {reset.isPending && <span className="spin" aria-hidden="true" />}
          {t("setPassword")}
        </button>
      </form>
    </AuthShell>
  );
}
