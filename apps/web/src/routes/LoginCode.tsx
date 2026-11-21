import { useMutation, useQueryClient } from "@tanstack/react-query";
import { KeyRound, ShieldCheck } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router";
import { authApi, meKey } from "../api/auth.ts";
import { ApiError } from "../api/client.ts";
import { AuthShell, FormError, GuideStep, Stepper } from "../components/AuthShell.tsx";
import { OtpInput } from "../components/OtpInput.tsx";
import { errorMessage } from "../lib/errors.ts";

/** Sign-in step 2: the 6-digit code, or a recovery code; optionally trust this device for 30 days. */
export function LoginCode() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const email = (useLocation().state as { email?: string } | null)?.email;
  const [code, setCode] = useState("");
  const [recoveryCode, setRecoveryCode] = useState("");
  const [useRecovery, setUseRecovery] = useState(false);
  const [trust, setTrust] = useState(false);

  const verify = useMutation({
    mutationFn: () =>
      authApi.loginCode(
        useRecovery
          ? { recoveryCode: recoveryCode.trim(), trustDevice: trust }
          : { code, trustDevice: trust },
      ),
    onSuccess: async () => {
      await queryClient.resetQueries({ queryKey: meKey });
      navigate("/", { replace: true });
    },
    onError: (err) => {
      setCode("");
      // Step 1 has to be done again: the pending sign-in ran out (15 minutes).
      if (err instanceof ApiError && err.code === "LOGIN_EXPIRED") {
        navigate("/login", { replace: true, state: { notice: "err_LOGIN_EXPIRED" } });
      }
    },
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (useRecovery ? recoveryCode.trim().length >= 10 : code.length === 6) verify.mutate();
  }

  const guide = useRecovery ? (
    <>
      <h3>{t("recovTitle")}</h3>
      <div className="gsteps">
        <GuideStep mark="a">{t("recovHint")}</GuideStep>
        <GuideStep mark="b">{t("recovLost")}</GuideStep>
      </div>
    </>
  ) : (
    <>
      <h3>{t("guide2Title")}</h3>
      <div className="gsteps">
        <GuideStep mark="a">{t("guide2a")}</GuideStep>
        <GuideStep mark="b">{t("guide2b")}</GuideStep>
        <GuideStep mark="c">{t("guide2c")}</GuideStep>
      </div>
    </>
  );

  return (
    <AuthShell guide={guide}>
      <Stepper steps={[t("stepSignIn"), t("stepVerify")]} current={1} />
      <h2>{t(useRecovery ? "recovHeading" : "codeHeading")}</h2>
      {email && <p className="lead">{t("signedInAs", { email })}</p>}

      <form noValidate onSubmit={onSubmit} className="stack">
        {verify.error && (
          <FormError>
            {/* The API answers TOTP_INVALID for both kinds of code; the message must match what was typed. */}
            {useRecovery && verify.error instanceof ApiError && verify.error.code === "TOTP_INVALID"
              ? t("err_RECOVERY_INVALID")
              : errorMessage(t, verify.error)}
          </FormError>
        )}
        {useRecovery ? (
          <>
            <div className="note phone-only">
              <KeyRound size={20} strokeWidth={1.5} aria-hidden="true" />
              <span>{t("recovHint")}</span>
            </div>
            <label className="field">
              {t("recoveryLabel")}
              <input
                className="mono"
                placeholder="xxxxx-xxxxx"
                autoComplete="one-time-code"
                autoCapitalize="none"
                spellCheck={false}
                value={recoveryCode}
                disabled={verify.isPending}
                onChange={(e) => setRecoveryCode(e.target.value)}
              />
            </label>
          </>
        ) : (
          <>
            <div className="note phone-only">
              <ShieldCheck size={20} strokeWidth={1.5} aria-hidden="true" />
              <span>{t("findEntry")}</span>
            </div>
            <OtpInput
              label={t("codeHeading")}
              value={code}
              onChange={setCode}
              invalid={!!verify.error}
              disabled={verify.isPending}
            />
          </>
        )}
        <label className="check">
          <input type="checkbox" checked={trust} onChange={(e) => setTrust(e.target.checked)} />
          {t("trust")}
        </label>
        <p className="help check-help">{t("trustHelp")}</p>
        <button className="btn" type="submit" disabled={verify.isPending}>
          {verify.isPending && <span className="spin" aria-hidden="true" />}
          {t(verify.isPending ? "verifying" : "verify")}
        </button>
        <div className="row-links">
          <button
            type="button"
            className="text-link"
            onClick={() => {
              setUseRecovery((v) => !v);
              verify.reset();
            }}
          >
            {t(useRecovery ? "useApp" : "useRecovery")}
          </button>
          <button type="button" className="text-link" onClick={() => navigate("/login")}>
            {t("otherAccount")}
          </button>
        </div>
      </form>
    </AuthShell>
  );
}
