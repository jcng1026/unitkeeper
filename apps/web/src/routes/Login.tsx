import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Smartphone } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate } from "react-router";
import { authApi, meKey } from "../api/auth.ts";
import { AuthShell, FormError, GuideStep, Stepper } from "../components/AuthShell.tsx";
import { PasswordField } from "../components/PasswordField.tsx";
import { errorMessage } from "../lib/errors.ts";

/** Sign-in step 1 (design option C): email and password. A trusted device goes straight in. */
export function Login() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const notice = (location.state as { notice?: string } | null)?.notice;
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<{ email?: boolean; password?: boolean }>({});

  const login = useMutation({
    mutationFn: () => authApi.login(email.trim(), password),
    onSuccess: async ({ totpRequired, enrolmentRequired, totp }) => {
      if (enrolmentRequired && totp) {
        // FR-AUTH-013: an Admin reset this user's 2FA; set it up again before going in.
        navigate("/login/setup", { state: { email: email.trim(), totp } });
      } else if (totpRequired) {
        navigate("/login/code", { state: { email: email.trim() } });
      } else {
        await queryClient.resetQueries({ queryKey: meKey });
        navigate("/", { replace: true });
      }
    },
    onError: () => setPassword(""),
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const next = { email: !email.trim(), password: !password };
    setErrors(next);
    if (!next.email && !next.password) login.mutate();
  }

  const guide = (
    <>
      <h3>{t("guideTitle")}</h3>
      <div className="gsteps">
        <GuideStep mark="1" on>
          {t("guideStep1")}
        </GuideStep>
        <GuideStep mark="2">{t("guideStep2")}</GuideStep>
      </div>
    </>
  );

  return (
    <AuthShell guide={guide}>
      <Stepper steps={[t("stepSignIn"), t("stepVerify")]} current={0} />
      <h2>{t("loginHeading")}</h2>
      <p className="lead">{t("signInLead")}</p>

      <form noValidate onSubmit={onSubmit} className="stack">
        {notice && !login.error && (
          <p className="help" role="status">
            {t(notice)}
          </p>
        )}
        {login.error && <FormError>{errorMessage(t, login.error)}</FormError>}
        <label className={`field ${errors.email ? "err" : ""}`}>
          {t("email")}
          <input
            type="email"
            autoComplete="username"
            inputMode="email"
            value={email}
            disabled={login.isPending}
            onChange={(e) => setEmail(e.target.value)}
            aria-invalid={!!errors.email}
          />
          {errors.email && <span className="errmsg">{t("emailErr")}</span>}
        </label>
        <PasswordField
          label={t("password")}
          value={password}
          onChange={setPassword}
          autoComplete="current-password"
          error={errors.password ? t("passwordErr") : undefined}
          disabled={login.isPending}
        />
        <button className="btn" type="submit" disabled={login.isPending}>
          {login.isPending && <span className="spin" aria-hidden="true" />}
          {t(login.isPending ? "signingIn" : "continue")}
        </button>
        <div className="row-links">
          <Link to="/forgot" className="text-link">
            {t("forgot")}
          </Link>
          <span className="help">{t("noAccount")}</span>
        </div>
      </form>

      <div className="note phone-only">
        <Smartphone size={20} strokeWidth={1.5} aria-hidden="true" />
        <span>{t("readyHint")}</span>
      </div>
    </AuthShell>
  );
}
