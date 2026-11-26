import { z } from "zod";

/**
 * US-34 business settings (FR-SET-001), editable by Admins. They apply from the next daily run (FR-SET-002).
 * - `runTime`: when the daily reminder run and the digest go out, Malaysia time (FR-NOT-001).
 * - `rentLeadDays`: the early rent reminder, this many days before the due date (FR-NOT-002).
 * - `renewalLeadDays`: the renewal reminder, this many days before a tenancy ends (FR-NOT-006).
 * - `retentionYears`: after this many years without a tenancy a renter is offered for archiving (FR-RET-001, US-36).
 */
export const Settings = z.strictObject({
  runTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  rentLeadDays: z.int().min(1).max(28),
  renewalLeadDays: z.int().min(14).max(180),
  retentionYears: z.int().min(1).max(20),
});
export type Settings = z.infer<typeof Settings>;

/** What a fresh installation uses until an Admin changes it. */
export const DEFAULT_SETTINGS: Settings = {
  runTime: "09:00",
  rentLeadDays: 7,
  renewalLeadDays: 60,
  retentionYears: 7,
};

/** PATCH /settings: any of them; the others stay as they are. */
export const SettingsUpdate = Settings.partial();
export type SettingsUpdate = z.infer<typeof SettingsUpdate>;
