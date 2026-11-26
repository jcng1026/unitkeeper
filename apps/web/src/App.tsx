import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { BrowserRouter, Navigate, Outlet, Route, Routes, useOutletContext } from "react-router";
import { type Me, useMe } from "./api/auth.ts";
import { ApiError } from "./api/client.ts";
import { AppShell } from "./components/AppShell.tsx";
import { applyLanguage } from "./components/LanguageSwitch.tsx";
import { AcceptInvite } from "./routes/AcceptInvite.tsx";
import { Calendar } from "./routes/Calendar.tsx";
import { Home } from "./routes/Home.tsx";
import { Login } from "./routes/Login.tsx";
import { LoginCode } from "./routes/LoginCode.tsx";
import { More } from "./routes/More.tsx";
import { ForgotPassword, ResetPassword } from "./routes/PasswordReset.tsx";
import { Properties } from "./routes/Properties.tsx";
import { PropertyForm } from "./routes/PropertyForm.tsx";
import { Reenrol } from "./routes/Reenrol.tsx";
import { RenterForm } from "./routes/RenterForm.tsx";
import { RenterPage } from "./routes/RenterPage.tsx";
import { Renters } from "./routes/Renters.tsx";
import { SearchPage } from "./routes/Search.tsx";
import { SettingsPage } from "./routes/Settings.tsx";
import { TenancyForm } from "./routes/TenancyForm.tsx";
import { TenancyPage } from "./routes/TenancyPage.tsx";
import { UnitForm } from "./routes/UnitForm.tsx";
import { Notifications } from "./routes/Notifications.tsx";
import { Scanner } from "./routes/Scanner.tsx";
import { UnitPage } from "./routes/UnitPage.tsx";
import { Units } from "./routes/Units.tsx";
import { UserDetail } from "./routes/UserDetail.tsx";
import { Users } from "./routes/Users.tsx";
import { ViewingForm } from "./routes/ViewingForm.tsx";
import { ViewingPage } from "./routes/ViewingPage.tsx";
import { Viewings } from "./routes/Viewings.tsx";

export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        refetchOnWindowFocus: false,
        // A 4xx (not found, no permission) gives the same answer on retry: show it at once. Network and 5xx
        // errors may be passing, so those still get the usual three tries.
        retry: (failures, error) => !(error instanceof ApiError && error.status < 500) && failures < 3,
      },
    },
  });
}

/**
 * Signed in → the app frame with the page inside; not signed in → the login page. The API decides; the
 * browser only asks /me. Pages read the signed-in user with useOutletContext<Me>().
 */
function SignedIn() {
  const { t } = useTranslation();
  const me = useMe();
  // FR-AUTH-014: once we know who this is, show their saved language (after sign-in, and after every reload).
  // An effect, not during rendering: switching language makes React render again.
  const language = me.data?.language;
  useEffect(() => {
    if (language) applyLanguage(language);
  }, [language]);

  if (me.isPending) return <p className="help page-status">{t("loading")}</p>;
  if (me.isError) return <p className="help page-status">{t("err_NETWORK")}</p>;
  if (!me.data) return <Navigate to="/login" replace />;
  return (
    <AppShell me={me.data}>
      <Outlet context={me.data} />
    </AppShell>
  );
}

/** Agents who type an Admin address go home. Only tidiness: the API itself refuses them (404). */
function AdminOnly() {
  const me = useOutletContext<Me>();
  if (me.role !== "admin") return <Navigate to="/" replace />;
  return <Outlet context={me} />;
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/login/code" element={<LoginCode />} />
      <Route path="/login/setup" element={<Reenrol />} />
      <Route path="/invite/:token" element={<AcceptInvite />} />
      <Route path="/forgot" element={<ForgotPassword />} />
      <Route path="/reset/:token" element={<ResetPassword />} />
      <Route element={<SignedIn />}>
        <Route index element={<Home />} />
        <Route path="more" element={<More />} />
        {/* US-08 (CR-006): everyone; an Agent only ever gets available units from the API. */}
        <Route path="units" element={<Units />} />
        <Route path="units/:id" element={<UnitPage />} />
        <Route path="search" element={<SearchPage />} />
        {/* US-26: everyone's own notifications. */}
        <Route path="notifications" element={<Notifications />} />
        <Route path="calendar" element={<Calendar />} />
        <Route path="viewings" element={<Viewings />} />
        <Route path="viewings/new" element={<ViewingForm />} />
        <Route path="viewings/:id" element={<ViewingPage />} />
        <Route element={<AdminOnly />}>
          <Route path="users" element={<Users />} />
          <Route path="users/:id" element={<UserDetail />} />
          <Route path="settings" element={<SettingsPage />} />
          {/* Adding and editing units and managing properties stay with Admins (permission matrix, CR-006). */}
          <Route path="units/new" element={<UnitForm />} />
          <Route path="units/:id/edit" element={<UnitForm />} />
          <Route path="properties" element={<Properties />} />
          <Route path="properties/new" element={<PropertyForm />} />
          <Route path="properties/:id/edit" element={<PropertyForm />} />
          {/* US-11: renters are Admin-only (CR-006). */}
          <Route path="renters" element={<Renters />} />
          <Route path="renters/new" element={<RenterForm />} />
          <Route path="renters/:id" element={<RenterPage />} />
          <Route path="renters/:id/edit" element={<RenterForm />} />
          {/* US-12: tenancies are Admin-only (CR-006). */}
          <Route path="units/:id/tenancies/new" element={<TenancyForm />} />
          <Route path="tenancies/:id" element={<TenancyPage />} />
          {/* US-17 (CR-001): scan the agreement with the phone camera. */}
          <Route path="tenancies/:id/scan" element={<Scanner />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

export function App({ queryClient }: { queryClient: QueryClient }) {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </QueryClientProvider>
  );
}
