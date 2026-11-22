import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, KeyRound } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router";
import { authApi, meKey } from "../api/auth.ts";
import { AuthShell, FormError, GuideStep, Stepper } from "../components/AuthShell.tsx";
import { OtpInput } from "../components/OtpInput.tsx";
import { PasswordField } from "../components/PasswordField.tsx";
import { errorMessage, fieldFailed } from "../lib/errors.ts";

type Step = "password" | "app" | "codes";

/**
 * US-02 from the invitee's side, three steps on one page:
 * 1. choose a password, 2. scan the QR code and type the first code, 3. save the ten recovery codes.
 */
export function AcceptInvite() {
  const { t } = useTranslation();
  const token = useParams().token ?? "";
  const [step, setStep] = useState<Step>("password");
  const [totp, setTotp] = useState<{ qr: string; secret: string }>();
  const [codes, setCodes] = useState<string[]>([]);

  const invitation = useQuery({
    queryKey: ["invitation", token],
    queryFn: () => authApi.checkInvitation(token),
    retry: false,
    staleTime: Infinity,
  });

  const steps = [t("stepPassword"), t("stepApp"), t("stepCodes")];
  const current = { password: 0, app: 1, codes: 2 }[step];

  if (invitation.isPending) {
    return (
      <AuthShell>
        <p className="help" role="status">
          {t("checkingLink")}
        </p>
      </AuthShell>
    );
  }
  if (invitation.isError) {
    return (
      <AuthShell>
        <h2>{t("inviteProblem")}</h2>
        <FormError>{errorMessage(t, invitation.error)}</FormError>
        <p className="help">{t("askNewInvite")}</p>
        <Link className="text-link" to="/login">
          {t("toSignIn")}
        </Link>
      </AuthShell>
    );
  }

  const { email, displayName } = invitation.data.invitation;
  return (
    <AuthShell guide={<InviteGuide step={step} />}>
      <Stepper steps={steps} current={current} />
      {step === "password" && (
        <PasswordStep
          token={token}
          name={displayName}
          email={email}
          onDone={(next) => {
            setTotp(next);
            setStep("app");
          }}
        />
      )}
      {step === "app" && totp && (
        <AppStep
          totp={totp}
          email={email}
          onDone={(recoveryCodes) => {
            setCodes(recoveryCodes);
            setStep("codes");
          }}
        />
      )}
      {step === "codes" && <CodesStep codes={codes} />}
    </AuthShell>
  );
}

function PasswordStep(props: {
  token: string;
  name: string;
  email: string;
  onDone: (totp: { qr: string; secret: string }) => void;
}) {
  const { t } = useTranslation();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [local, setLocal] = useState<{ password?: string; confirm?: string }>({});

  const accept = useMutation({
    mutationFn: () => authApi.acceptInvitation(props.token, password),
    onSuccess: ({ totp }) => props.onDone(totp),
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const next = {
      password: password.length < 12 ? t("pwTooShort") : undefined,
      confirm: confirm !== password ? t("pwMismatch") : undefined,
    };
    setLocal(next);
    if (!next.password && !next.confirm) accept.mutate();
  }

  const serverPwError = fieldFailed(accept.error, "password") ? errorMessage(t, accept.error) : undefined;
  return (
    <>
      <h2>{t("welcomeName", { name: props.name })}</h2>
      <p className="lead">{t("inviteLead", { email: props.email })}</p>
      <form noValidate onSubmit={onSubmit} className="stack">
        {accept.error && !serverPwError && <FormError>{errorMessage(t, accept.error)}</FormError>}
        <PasswordField
          label={t("newPassword")}
          value={password}
          onChange={setPassword}
          autoComplete="new-password"
          error={local.password ?? serverPwError}
          help={t("pwRules")}
          disabled={accept.isPending}
        />
        <PasswordField
          label={t("confirmPassword")}
          value={confirm}
          onChange={setConfirm}
          autoComplete="new-password"
          error={local.confirm}
          disabled={accept.isPending}
        />
        <button className="btn" type="submit" disabled={accept.isPending}>
          {accept.isPending && <span className="spin" aria-hidden="true" />}
          {t("continue")}
        </button>
      </form>
    </>
  );
}

/** Scan the QR code (or type the key) and confirm the first code. Also used for re-enrolment (FR-AUTH-013). */
export function AppStep(props: {
  totp: { qr: string; secret: string };
  email: string;
  onDone: (codes: string[]) => void;
}) {
  const { t } = useTranslation();
  const [code, setCode] = useState("");
  const [showKey, setShowKey] = useState(false);
  const enrol = useMutation({
    mutationFn: () => authApi.enrol(code),
    onSuccess: ({ recoveryCodes }) => props.onDone(recoveryCodes),
    onError: () => setCode(""),
  });

  return (
    <>
      <h2>{t("appHeading")}</h2>
      <p className="lead">{t("appLead")}</p>
      <form
        noValidate
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (code.length === 6) enrol.mutate();
        }}
      >
        <div className="qr">
          <img src={props.totp.qr} width={200} height={200} alt={t("qrAlt", { email: props.email })} />
        </div>
        <button
          type="button"
          className="text-link"
          onClick={() => setShowKey((v) => !v)}
          aria-expanded={showKey}
        >
          {t("cantScan")}
        </button>
        {showKey && (
          <p className="help">
            {t("typeKey")}{" "}
            <code className="secret">{props.totp.secret.replace(/(.{4})/g, "$1 ").trim()}</code>
          </p>
        )}
        {enrol.error && <FormError>{errorMessage(t, enrol.error)}</FormError>}
        <OtpInput
          label={t("firstCode")}
          value={code}
          onChange={setCode}
          invalid={!!enrol.error}
          disabled={enrol.isPending}
        />
        <button className="btn" type="submit" disabled={enrol.isPending || code.length !== 6}>
          {enrol.isPending && <span className="spin" aria-hidden="true" />}
          {t("verify")}
        </button>
      </form>
    </>
  );
}

/** Show the ten recovery codes once; continuing needs "I have saved them". Also used for re-enrolment. */
export function CodesStep({ codes }: { codes: string[] }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [saved, setSaved] = useState(false);
  // "failed" happens when the browser refuses clipboard access: say so, never pretend the codes were copied.
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");

  async function copyCodes() {
    try {
      if (!navigator.clipboard) throw new Error("no clipboard");
      await navigator.clipboard.writeText(codes.join("\n"));
      setCopy("copied");
    } catch {
      setCopy("failed");
    }
  }

  return (
    <>
      <h2>{t("codesHeading")}</h2>
      <p className="lead">{t("codesLead")}</p>
      <ol className="codes mono" aria-label={t("stepCodes")}>
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ol>
      <button type="button" className="btn secondary" onClick={() => void copyCodes()}>
        <Copy size={16} strokeWidth={1.5} aria-hidden="true" />
        {t(copy === "copied" ? "copied" : "copyCodes")}
      </button>
      {copy === "failed" && <FormError>{t("copyFailed")}</FormError>}
      <div className="note">
        <KeyRound size={20} strokeWidth={1.5} aria-hidden="true" />
        <span>{t("codesWhere")}</span>
      </div>
      <label className="check">
        <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
        {t("codesSaved")}
      </label>
      <button
        className="btn"
        type="button"
        disabled={!saved}
        onClick={async () => {
          await queryClient.resetQueries({ queryKey: meKey });
          navigate("/", { replace: true });
        }}
      >
        {t("openUnitKeeper")}
      </button>
    </>
  );
}

function InviteGuide({ step }: { step: Step }) {
  const { t } = useTranslation();
  return (
    <>
      <h3>{t("inviteGuideTitle")}</h3>
      <div className="gsteps">
        <GuideStep mark="1" on={step === "password"}>
          {t("inviteGuide1")}
        </GuideStep>
        <GuideStep mark="2" on={step === "app"}>
          {t("inviteGuide2")}
        </GuideStep>
        <GuideStep mark="3" on={step === "codes"}>
          {t("inviteGuide3")}
        </GuideStep>
      </div>
    </>
  );
}
