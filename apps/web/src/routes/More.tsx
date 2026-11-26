import { CalendarClock, ChevronRight, LogOut, Settings, ShieldCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useOutletContext } from "react-router";
import type { Me } from "../api/auth.ts";
import { useSignOut } from "../components/AppShell.tsx";
import { LanguageSwitch, useSaveLanguage } from "../components/LanguageSwitch.tsx";

/** The phone's "More" tab (prototype): everything that isn't a main tab. It grows as features arrive. */
export function More() {
  const { t } = useTranslation();
  const me = useOutletContext<Me>();
  const signOut = useSignOut();
  const saveLanguage = useSaveLanguage();

  return (
    <>
      <div className="pagehead">
        <h2 className="title-in-bar">{t("more")}</h2>
      </div>
      {me.role === "admin" && (
        <section className="section">
          <div className="sechead">
            <h3>{t("adminOnly")}</h3>
          </div>
          <div className="card list">
            {/* Renters have their own tab since CR-009. */}
            <Link to="/users" className="row link">
              <ShieldCheck size={20} strokeWidth={1.5} aria-hidden="true" className="t3" />
              <span className="grow">{t("usersTitle")}</span>
              <ChevronRight size={16} strokeWidth={1.5} aria-hidden="true" className="chev" />
            </Link>
            <Link to="/settings" className="row link">
              <Settings size={20} strokeWidth={1.5} aria-hidden="true" className="t3" />
              <span className="grow">{t("settings")}</span>
              <ChevronRight size={16} strokeWidth={1.5} aria-hidden="true" className="chev" />
            </Link>
          </div>
        </section>
      )}
      {/* The phone's tab bar has the calendar; the list of viewings is here (and on the calendar). */}
      <div className="card list">
        <Link to="/viewings" className="row link">
          <CalendarClock size={20} strokeWidth={1.5} aria-hidden="true" className="t3" />
          <span className="grow">{t("viewings")}</span>
          <ChevronRight size={16} strokeWidth={1.5} aria-hidden="true" className="chev" />
        </Link>
      </div>
      <section className="section">
        <div className="sechead">
          <h3>{t("language")}</h3>
        </div>
        <div className="card pad">
          <LanguageSwitch onChange={saveLanguage} />
        </div>
      </section>
      <div className="card list">
        <button
          type="button"
          className="row link"
          onClick={() => signOut.mutate()}
          disabled={signOut.isPending}
        >
          <LogOut size={20} strokeWidth={1.5} aria-hidden="true" className="t3" />
          <span className="grow">{t("signOut")}</span>
        </button>
      </div>
    </>
  );
}
