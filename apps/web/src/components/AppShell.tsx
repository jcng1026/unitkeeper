import { useMutation, useQueryClient } from "@tanstack/react-query";
import { can } from "@unitkeeper/shared";
import {
  Bell,
  Building2,
  CalendarClock,
  CalendarDays,
  Contact,
  House,
  LogOut,
  Menu,
  Search,
  Settings,
  ShieldCheck,
} from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, NavLink, useLocation, useNavigate } from "react-router";
import { type Me, authApi, meKey } from "../api/auth.ts";
import { setCsrfToken } from "../api/client.ts";
import { useUnreadCount } from "../api/notifications.ts";
import { LanguageSwitch, useSaveLanguage } from "./LanguageSwitch.tsx";
import { UnitUnavailablePopup } from "./UnitUnavailablePopup.tsx";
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

/** US-26: the unread count on the bell, or nothing at zero ("99+" past that). */
function UnreadBadge({ count }: { count: number | undefined }) {
  if (!count) return null;
  return (
    <span className="badge" aria-hidden="true">
      {count > 99 ? "99+" : count}
    </span>
  );
}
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
  const unread = useUnreadCount().data;
  // The bell's name says how many are unread, for screen readers ("Notifications, 3 unread").
  const bellLabel = unread ? t("notificationsUnread", { count: unread }) : t("notifications");
  // CR-009: a tenancy is reached from its unit, so it belongs to the Units section (tab and title).
  const inPortfolio =
    pathname.startsWith("/units") || pathname.startsWith("/properties") || pathname.startsWith("/tenancies");
  const title =
    pathname === "/"
      ? null
      : pathname.startsWith("/users")
        ? t("usersTitle")
        : pathname === "/settings"
          ? t("settings")
          : pathname.startsWith("/viewings")
            ? t("viewings")
            : pathname === "/calendar"
              ? t("calendar")
              : inPortfolio
                ? t(pathname.startsWith("/properties") ? "properties" : "units")
                : pathname.startsWith("/renters")
                  ? t("renters")
                  : pathname === "/more"
                    ? t("more")
                    : pathname === "/search"
                      ? t("search")
                      : pathname === "/notifications"
                        ? t("notifications")
                        : null;
  // US-08: everyone has Units; an Agent's list holds only available units (the API decides, CR-006).
  const showUnits = can(me.role, "unit:view");
  // CR-009: renters are daily work for an Admin, so on a phone they get their own tab (Agents never see them).
  const showRenters = can(me.role, "renter:manage");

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
        {showUnits && (
          <NavLink to="/units" className={() => navClass({ isActive: inPortfolio })}>
            <Building2 size={18} strokeWidth={1.5} aria-hidden="true" />
            {t("units")}
          </NavLink>
        )}
        {showRenters && (
          <NavLink to="/renters" className={navClass}>
            <Contact size={18} strokeWidth={1.5} aria-hidden="true" />
            {t("renters")}
          </NavLink>
        )}
        <NavLink to="/calendar" className={navClass}>
          <CalendarDays size={18} strokeWidth={1.5} aria-hidden="true" />
          {t("calendar")}
        </NavLink>
        <NavLink to="/viewings" className={navClass}>
          <CalendarClock size={18} strokeWidth={1.5} aria-hidden="true" />
          {t("viewings")}
        </NavLink>
        <NavLink to="/search" className={navClass}>
          <Search size={18} strokeWidth={1.5} aria-hidden="true" />
          {t("search")}
        </NavLink>
        <NavLink to="/notifications" className={navClass} aria-label={bellLabel}>
          <Bell size={18} strokeWidth={1.5} aria-hidden="true" />
          {t("notifications")}
          <UnreadBadge count={unread} />
        </NavLink>
        {me.role === "admin" && (
          <>
            <span className="navlabel">{t("adminOnly")}</span>
            <NavLink to="/users" className={navClass}>
              <ShieldCheck size={18} strokeWidth={1.5} aria-hidden="true" />
              {t("usersTitle")}
            </NavLink>
            <NavLink to="/settings" className={navClass}>
              <Settings size={18} strokeWidth={1.5} aria-hidden="true" />
              {t("settings")}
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
          {/* On a phone, search sits in the app bar (prototype); on a desktop it is in the sidebar. */}
          <div className="appbar-actions">
            {pathname !== "/search" && (
              <Link to="/search" className="iconbtn" aria-label={t("search")}>
                <Search size={20} strokeWidth={1.5} aria-hidden="true" />
              </Link>
            )}
            {/* US-26: on a phone the bell sits in the app bar; on a desktop it is in the sidebar. */}
            {pathname !== "/notifications" && (
              <Link to="/notifications" className="iconbtn bell" aria-label={bellLabel}>
                <Bell size={20} strokeWidth={1.5} aria-hidden="true" />
                <UnreadBadge count={unread} />
              </Link>
            )}
          </div>
        </header>
        <main className="content">{children}</main>
        {/* FR-VIEW-017: Agents are told when a unit they have a viewing for stops being available. */}
        {me.role === "agent" && <UnitUnavailablePopup />}
        <nav className="tabbar" aria-label={t("mainNav")}>
          <NavLink to="/" end className={tabClass}>
            <House size={22} strokeWidth={1.5} aria-hidden="true" />
            <span>{t("home")}</span>
          </NavLink>
          {showUnits && (
            <NavLink to="/units" className={() => tabClass({ isActive: inPortfolio })}>
              <Building2 size={22} strokeWidth={1.5} aria-hidden="true" />
              <span>{t("units")}</span>
            </NavLink>
          )}
          {showRenters && (
            <NavLink to="/renters" className={tabClass}>
              <Contact size={22} strokeWidth={1.5} aria-hidden="true" />
              <span>{t("renters")}</span>
            </NavLink>
          )}
          {/* Viewings are reached from the calendar and Home on a phone; the tab is the calendar's. */}
          <NavLink
            to="/calendar"
            className={({ isActive }) => tabClass({ isActive: isActive || pathname.startsWith("/viewings") })}
          >
            <CalendarDays size={22} strokeWidth={1.5} aria-hidden="true" />
            <span>{t("calendar")}</span>
          </NavLink>
          <NavLink
            to="/more"
            // Users and sessions and Settings are reached through More on a phone, so More stays highlighted there.
            className={({ isActive }) =>
              tabClass({ isActive: isActive || pathname.startsWith("/users") || pathname === "/settings" })
            }
          >
            <Menu size={22} strokeWidth={1.5} aria-hidden="true" />
            <span>{t("more")}</span>
          </NavLink>
        </nav>
      </div>
    </div>
  );
}
