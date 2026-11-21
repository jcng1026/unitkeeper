import { useMutation, useQueryClient } from "@tanstack/react-query";
import { LogOut } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { type Me, authApi, meKey } from "../api/auth.ts";
import { setCsrfToken } from "../api/client.ts";
import { Logo } from "../components/Logo.tsx";

/** Placeholder home until Sprint 2 brings units and rent: proves the session works end to end. */
export function Home({ me }: { me: Me }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const logout = useMutation({
    mutationFn: authApi.logout,
    onSettled: () => {
      setCsrfToken(undefined);
      queryClient.setQueryData(meKey, null);
      navigate("/login", { replace: true });
    },
  });

  return (
    <main className="home">
      <header className="home-top">
        <span className="wordmark">
          <Logo size={28} />
          UnitKeeper
        </span>
        <button
          type="button"
          className="btn secondary"
          onClick={() => logout.mutate()}
          disabled={logout.isPending}
        >
          <LogOut size={16} strokeWidth={1.5} aria-hidden="true" />
          {t("signOut")}
        </button>
      </header>
      <h1>{t("hello", { name: me.displayName })}</h1>
      <p className="lead">
        {t("signedInRole", { email: me.email, role: t(me.role === "admin" ? "roleAdmin" : "roleAgent") })}
      </p>
      <p className="help">{t("homeSoon")}</p>
    </main>
  );
}
