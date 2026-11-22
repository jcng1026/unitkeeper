import { useMutation, useQueryClient } from "@tanstack/react-query";
import { House, LogOut, Menu, ShieldCheck } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { NavLink, useLocation, useNavigate } from "react-router";
import { type Me, authApi, meKey } from "../api/auth.ts";
import { setCsrfToken } from "../api/client.ts";
import { LanguageSwitch, useSaveLanguage } from "./LanguageSwitch.tsx";
import { Logo } from "./Logo.tsx";

/** Sign out here, forget the session's CSRF token and cached user, and go to the sign-in page. */
export function useSignOut() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: authApi.logout,
    onSettled: () => {
      setCsrfToken(undefined);
      queryClient.clear();
      queryClient.setQueryData(meKey, null);
      navigate("/login", { replace: true });
    },
  });
}

const navClass = ({ isActive }: { isActive: boolean }) => (isActive ? "nav on" : "nav");
const tabClass = ({ isActive }: { isActive: boolean }) => (isActive ? "tab on" : "tab");

/**
 * The signed-in frame (prototype shell): a sidebar on desktop, an app bar and a tab bar on phones. Admin
 * pages appear in the sidebar's Admin section and, on phones, under More. Hiding them from Agents is only
 * tidiness: the API refuses Agents anyway (404).
 */
export function AppShell({ me, children }: { me: Me; children: ReactNode }) {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const signOut = useSignOut();
  const saveLanguage = useSaveLanguage();
  const title =
    pathname === "/"
      ? null
      : pathname.startsWith("/users")
        ? t("usersTitle")
        : pathname === "/more"
          ? t("more")
          : null;

  return (
    <div className="app">
      <nav className="sidebar" aria-label={t("mainNav")}>
        <span className="brand">
          <Logo size={28} />
          UnitKeeper
        </span>
        <NavLink to="/" end className={navClass}>
          <House size={18} strokeWidth={1.5} aria-hidden="true" />
          {t("home")}
        </NavLink>
        {me.role === "admin" && (
          <>
            <span className="navlabel">{t("adminOnly")}</span>
            <NavLink to="/users" className={navClass}>
              <ShieldCheck size={18} strokeWidth={1.5} aria-hidden="true" />
              {t("usersTitle")}
            </NavLink>
          </>
        )}
        <div className="sidebar-foot">
          <LanguageSwitch onChange={saveLanguage} />
          <span className="who" title={me.email}>
            {me.displayName}
          </span>
          <button type="button" className="nav" onClick={() => signOut.mutate()} disabled={signOut.isPending}>
            <LogOut size={18} strokeWidth={1.5} aria-hidden="true" />
            {t("signOut")}
          </button>
        </div>
      </nav>

      <div className="main">
        <header className="appbar">
          <div className="title">
            {title ?? (
              <>
                <Logo size={28} />
                <span>UnitKeeper</span>
              </>
            )}
          </div>
        </header>
        <main className="content">{children}</main>
        <nav className="tabbar" aria-label={t("mainNav")}>
          <NavLink to="/" end className={tabClass}>
            <House size={22} strokeWidth={1.5} aria-hidden="true" />
            <span>{t("home")}</span>
          </NavLink>
          <NavLink
            to="/more"
            // Admin pages are reached through More on a phone, so More stays highlighted there.
            className={({ isActive }) => tabClass({ isActive: isActive || pathname.startsWith("/users") })}
          >
            <Menu size={22} strokeWidth={1.5} aria-hidden="true" />
            <span>{t("more")}</span>
          </NavLink>
        </nav>
      </div>
    </div>
  );
}
