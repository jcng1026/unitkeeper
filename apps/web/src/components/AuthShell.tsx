import { Check, CircleAlert, Lock } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { Language } from "../i18n.ts";
import { Logo } from "./Logo.tsx";

/**
 * The frame every sign-in screen shares (design option C): the task on the left, a guide panel on the right
 * on desktop. On a phone the guide is hidden and pages show a short hint card instead.
 */
export function AuthShell({ guide, children }: { guide?: ReactNode; children: ReactNode }) {
  const { t, i18n } = useTranslation();
  const setLanguage = (lng: Language) => {
    void i18n.changeLanguage(lng);
    document.documentElement.lang = lng;
  };

  return (
    <div className={guide ? "auth" : "auth solo"}>
      <section className="auth-task">
        <div className="auth-top">
          <span className="wordmark">
            <Logo size={32} />
            UnitKeeper
          </span>
          <div className="segs" role="group" aria-label={t("language")}>
            {(["en", "zh-CN"] as const).map((lng) => (
              <button
                key={lng}
                type="button"
                className="seg"
                aria-pressed={i18n.language === lng}
                onClick={() => setLanguage(lng)}
              >
                {lng === "en" ? "EN" : "中文"}
              </button>
            ))}
          </div>
        </div>
        <div className="auth-form">{children}</div>
        <div className="auth-foot">
          <Lock size={14} strokeWidth={1.5} aria-hidden="true" />
          {t("privateNet")}
        </div>
      </section>
      {guide && <aside className="guide">{guide}</aside>}
    </div>
  );
}

/** "1 Sign in — 2 Verify": where the user is in a multi-step flow. */
export function Stepper({ steps, current }: { steps: string[]; current: number }) {
  return (
    <ol className="stepper" aria-label={steps.join(" → ")}>
      {steps.map((label, i) => (
        <li key={label} aria-current={i === current ? "step" : undefined}>
          {i > 0 && <span className={`line ${i <= current ? "on" : ""}`} aria-hidden="true" />}
          <span className={`step-dot ${i === current ? "on" : i < current ? "done" : ""}`} aria-hidden="true">
            {i < current ? <Check size={14} strokeWidth={2} /> : i + 1}
          </span>
          <span className={i === current ? "current" : undefined}>{label}</span>
        </li>
      ))}
    </ol>
  );
}

export function FormError({ children }: { children: ReactNode }) {
  return (
    <div className="formerr" role="alert">
      <CircleAlert size={16} strokeWidth={1.5} aria-hidden="true" />
      <span>{children}</span>
    </div>
  );
}

/** A numbered step in the desktop guide panel. */
export function GuideStep({ mark, on, children }: { mark: string; on?: boolean; children: ReactNode }) {
  return (
    <div className="gstep">
      <span className={`step-dot ${on ? "on" : ""}`} aria-hidden="true">
        {mark}
      </span>
      <p>{children}</p>
    </div>
  );
}
