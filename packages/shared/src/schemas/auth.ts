import { z } from "zod";

/**
 * FR-AUTH-003: at least 12 characters. The upper limit stops someone sending megabytes to the slow hash.
 * The common-password check needs the 100,000-entry list, so only the server does it.
 */
export const Password = z.string().min(12).max(128);

export const InvitationAccept = z.object({ password: Password });
export type InvitationAccept = z.infer<typeof InvitationAccept>;

/** The 6-digit code from the authenticator app. */
export const TotpCode = z.string().regex(/^\d{6}$/);

export const TotpEnrol = z.object({ code: TotpCode });
export type TotpEnrol = z.infer<typeof TotpEnrol>;

/** Login step 1. No length rule here: the rule applies when a password is set, not when it is typed. */
export const LoginRequest = z.object({ email: z.email().max(254), password: z.string().min(1).max(128) });
export type LoginRequest = z.infer<typeof LoginRequest>;

/** Login step 2: a 6-digit code or one of the ten recovery codes, never both. */
export const LoginTotp = z
  .object({
    code: TotpCode.optional(),
    recoveryCode: z.string().min(10).max(20).optional(),
    trustDevice: z.boolean().default(false),
  })
  .refine((v) => (v.code === undefined) !== (v.recoveryCode === undefined), {
    message: "Send either code or recoveryCode",
    path: ["code"],
  });
export type LoginTotp = z.infer<typeof LoginTotp>;

export const PasswordResetRequest = z.object({ email: z.email().max(254) });
export const PasswordResetConfirm = z.object({ password: Password });
