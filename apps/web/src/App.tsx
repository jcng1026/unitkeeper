import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import { useMe } from "./api/auth.ts";
import { AcceptInvite } from "./routes/AcceptInvite.tsx";
import { Home } from "./routes/Home.tsx";
import { Login } from "./routes/Login.tsx";
import { LoginCode } from "./routes/LoginCode.tsx";
import { ForgotPassword, ResetPassword } from "./routes/PasswordReset.tsx";

export function createQueryClient() {
  return new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false } } });
}

/** Signed in → the page; not signed in → the login page. The API decides; the browser only asks /me. */
function SignedIn() {
  const { t } = useTranslation();
  const me = useMe();
  if (me.isPending) return <p className="help page-status">{t("loading")}</p>;
  if (me.isError) return <p className="help page-status">{t("err_NETWORK")}</p>;
  if (!me.data) return <Navigate to="/login" replace />;
  return <Home me={me.data} />;
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/login/code" element={<LoginCode />} />
      <Route path="/invite/:token" element={<AcceptInvite />} />
      <Route path="/forgot" element={<ForgotPassword />} />
      <Route path="/reset/:token" element={<ResetPassword />} />
      <Route path="*" element={<SignedIn />} />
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
