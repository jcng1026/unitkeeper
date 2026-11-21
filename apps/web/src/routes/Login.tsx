import { Eye, EyeOff, Lock, Smartphone } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Logo } from "../components/Logo.tsx";
import type { Language } from "../i18n.ts";

type ApiState = "checking" | "ok" | "down";

/** Step 1 of the guided two-step sign-in (design option C). Sign-in itself is built in Sprint 1. */
export function Login() {
  const { t, i18n } = useTranslation();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [errors, setErrors] = useState<{ email?: boolean; password?: boolean }>({});
  const [submitted, setSubmitted] = useState(false);
  const [api, setApi] = useState<ApiState>("checking");

  // Walking-skeleton proof that the browser can reach the API through the proxy.
  useEffect(() => {
    const ctrl = new AbortController();
    fetch("/api/v1/health", { signal: ctrl.signal })
      .then((r) => setApi(r.ok ? "ok" : "down"))
      .catch(() => {
        if (!ctrl.signal.aborted) setApi("down");
      });
    return () => ctrl.abort();
  }, []);

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const next = { email: !email.trim(), password: !password };
    setErrors(next);
    setSubmitted(!next.email && !next.password);
  }

  const setLanguage = (lng: Language) => {
    void i18n.changeLanguage(lng);
    document.documentElement.lang = lng;
  };

  return (
    <div className="auth">
      <section className="auth-task">
        <div className="auth-top">
          <span className="wordmark">
            <Logo size={32} />
            UnitKeeper
          </span>
          <div className="segs" role="group" aria-label="Language">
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

        <div className="auth-form">
          <div className="stepper">
            <span className="step-dot on">1</span>
            <span className="current">{t("stepSignIn")}</span>
            <span className="line" />
            <span className="step-dot">2</span>
            <span>{t("stepVerify")}</span>
          </div>
          <h2>{t("loginHeading")}</h2>
          <p className="lead">{t("signInLead")}</p>

          <form noValidate onSubmit={onSubmit} style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            <label className={`field ${errors.email ? "err" : ""}`}>
              {t("email")}
              <input
                type="email"
                autoComplete="username"
                inputMode="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                aria-invalid={!!errors.email}
              />
              {errors.email && <span className="errmsg">{t("emailErr")}</span>}
            </label>
            <div className={`field ${errors.password ? "err" : ""}`}>
              <label htmlFor="password">{t("password")}</label>
              <div className="pw-wrap">
                <input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  aria-invalid={!!errors.password}
                />
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={t(showPassword ? "hidePassword" : "showPassword")}
                  aria-pressed={showPassword}
                  onClick={() => setShowPassword((v) => !v)}
                >
                  {showPassword ? (
                    <EyeOff size={18} strokeWidth={1.5} />
                  ) : (
                    <Eye size={18} strokeWidth={1.5} />
                  )}
                </button>
              </div>
              {errors.password && <span className="errmsg">{t("passwordErr")}</span>}
            </div>
            <button className="btn" type="submit">
              {t("continue")}
            </button>
            {submitted && (
              <p className="help" role="status">
                {t("notYet")}
              </p>
            )}
            <div className="row-links">
              <button type="button" className="text-link">
                {t("forgot")}
              </button>
              <span className="help">{t("noAccount")}</span>
            </div>
          </form>

          <div className="note phone-only">
            <Smartphone size={20} strokeWidth={1.5} aria-hidden="true" />
            <span>{t("readyHint")}</span>
          </div>
        </div>

        <div className="auth-foot">
          <Lock size={14} strokeWidth={1.5} aria-hidden="true" />
          {t("privateNet")}
          {import.meta.env.DEV && (
            <span data-testid="api-status" style={{ marginLeft: "auto" }}>
              {api === "checking" ? "…" : t(api === "ok" ? "apiOk" : "apiDown")}
            </span>
          )}
        </div>
      </section>

      <aside className="guide" aria-hidden="true">
        <h3>{t("guideTitle")}</h3>
        <p>1 · {t("guideStep1")}</p>
        <p>2 · {t("guideStep2")}</p>
      </aside>
    </div>
  );
}
