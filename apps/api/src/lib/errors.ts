/**
 * The one error shape the API returns (api.md §1.1): { error: { code, message, details? } }.
 * `message` is a translation key; the web app shows it in the user's language.
 */
export class AppError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    readonly messageKey: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(code);
  }
}

export const unauthenticated = () => new AppError(401, "UNAUTHENTICATED", "errors.auth.unauthenticated");
export const sessionExpired = () => new AppError(401, "SESSION_EXPIRED", "errors.auth.sessionExpired");
export const totpRequired = () => new AppError(403, "TOTP_REQUIRED", "errors.auth.totpRequired");
export const csrfInvalid = () => new AppError(403, "CSRF_INVALID", "errors.auth.csrfInvalid");
/** Used for "doesn't exist" and "not allowed" alike, so a denial never reveals that a record exists (FR-ACL-004). */
export const notFound = () => new AppError(404, "NOT_FOUND", "errors.notFound");
export const invalidCredentials = () =>
  new AppError(401, "INVALID_CREDENTIALS", "errors.auth.invalidCredentials");
export const totpInvalid = () =>
  new AppError(400, "TOTP_INVALID", "errors.auth.totpInvalid", {
    fields: [{ path: "code", code: "invalid" }],
  });
export const passwordCommon = () =>
  new AppError(400, "PASSWORD_COMMON", "errors.auth.passwordCommon", {
    fields: [{ path: "password", code: "common" }],
  });
