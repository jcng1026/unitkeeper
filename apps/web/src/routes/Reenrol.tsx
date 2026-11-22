import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router";
import { AuthShell, GuideStep, Stepper } from "../components/AuthShell.tsx";
import { AppStep, CodesStep } from "./AcceptInvite.tsx";

/**
 * FR-AUTH-013: an Admin reset this user's 2FA (usually a lost phone). The password was just accepted; now
 * the user links an authenticator app again and gets ten new recovery codes. Same steps as an invitation.
 */
export function Reenrol() {
  const { t } = useTranslation();
  const state = useLocation().state as { email?: string; totp?: { qr: string; secret: string } } | null;
  const [codes, setCodes] = useState<string[]>();

  // The QR code only lives in memory: after a page reload, signing in again gives a fresh one.
  if (!state?.totp || !state.email) {
    return (
      <AuthShell>
        <h2>{t("reenrolHeading")}</h2>
        <p className="lead">{t("reenrolRestart")}</p>
        <Link className="btn" to="/login">
          {t("toSignIn")}
        </Link>
      </AuthShell>
    );
  }

  const guide = (
    <>
      <h3>{t("reenrolGuideTitle")}</h3>
      <div className="gsteps">
        <GuideStep mark="a">{t("reenrolGuide1")}</GuideStep>
        <GuideStep mark="b">{t("reenrolGuide2")}</GuideStep>
      </div>
    </>
  );

  return (
    <AuthShell guide={guide}>
      <Stepper steps={[t("stepSignIn"), t("stepApp"), t("stepCodes")]} current={codes ? 2 : 1} />
      {codes ? (
        <CodesStep codes={codes} />
      ) : (
        <>
          <div className="note" role="status">
            {t("reenrolWhy")}
          </div>
          <AppStep totp={state.totp} email={state.email} onDone={setCodes} />
        </>
      )}
    </AuthShell>
  );
}
