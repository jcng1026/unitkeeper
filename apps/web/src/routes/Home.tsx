import { useTranslation } from "react-i18next";
import { useOutletContext } from "react-router";
import type { Me } from "../api/auth.ts";

/** Placeholder home until Sprint 2 brings units and rent: proves the session works end to end. */
export function Home() {
  const { t } = useTranslation();
  const me = useOutletContext<Me>();

  return (
    <>
      <div className="pagehead">
        <h2>{t("hello", { name: me.displayName })}</h2>
      </div>
      <p className="lead">
        {t("signedInRole", { email: me.email, role: t(me.role === "admin" ? "roleAdmin" : "roleAgent") })}
      </p>
      <p className="help">{t("homeSoon")}</p>
    </>
  );
}
