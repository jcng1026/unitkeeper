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
