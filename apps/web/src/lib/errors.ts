import type { TFunction } from "i18next";
import { ApiError } from "../api/client.ts";

/** The message for an API error code in the user's language: "err_ACCOUNT_LOCKED" etc., or a generic one. */
export function errorMessage(t: TFunction, err: unknown): string {
  const code = err instanceof ApiError ? err.code : "INTERNAL";
  return t(`err_${code}`, { defaultValue: t("err_generic") });
}

/** True when the API rejected this particular form field (details.fields from api.md §1.1). */
export const fieldFailed = (err: unknown, path: string) =>
  err instanceof ApiError && (err.details?.fields ?? []).some((f) => f.path === path);
