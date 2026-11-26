import { useQuery } from "@tanstack/react-query";
import { TriangleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useOutletContext } from "react-router";
import type { Me } from "../api/auth.ts";
import { api } from "../api/client.ts";
import { notificationsKey } from "../api/notifications.ts";

/**
 * FR-NOT-012: reminder emails that gave up after 3 tries, for Admins. The reminders themselves are in the app,
 * so nothing is lost; the notice says to check the mail settings.
 */
function DeliveryProblem() {
  const { t } = useTranslation();
  const problems = useQuery({
    queryKey: [...notificationsKey, "delivery-problems"],
    queryFn: async () => (await api<{ count: number }>("GET", "/notifications/delivery-problems")).count,
  });
  if (!problems.data) return null;
  return (
    <div className="card pad notice warn" role="status">
      <TriangleAlert size={20} strokeWidth={1.5} aria-hidden="true" />
      <p>
        {t("deliveryProblem", { count: problems.data })}{" "}
        <Link className="text-link" to="/notifications">
          {t("openNotifications")}
        </Link>
      </p>
    </div>
  );
}

/** Home: for now the greeting; the dashboard (US-33) fills it in. Admins also see email delivery problems. */
export function Home() {
  const { t } = useTranslation();
  const me = useOutletContext<Me>();

  return (
    <>
      <div className="pagehead">
        <h2>{t("hello", { name: me.displayName })}</h2>
      </div>
      {me.role === "admin" && <DeliveryProblem />}
      <p className="lead">
        {t("signedInRole", { email: me.email, role: t(me.role === "admin" ? "roleAdmin" : "roleAgent") })}
      </p>
      <p className="help">{t("homeSoon")}</p>
    </>
  );
}
