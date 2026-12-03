import { z } from "zod";
import { optionalText } from "./properties.ts";
import { phoneNumber } from "./renters.ts";

/**
 * FR-VIEW-005/012/016 (CR-006): a viewing's life. An Agent's booking starts as `requested`; an Admin approves it
 * (`scheduled`) or declines it; undecided, it `expired` at its start. An Admin's own booking is `scheduled` at
 * once. The outcomes (US-30) follow a scheduled viewing.
 */
export const VIEWING_STATUSES = [
  "requested",
  "scheduled",
  "declined",
  "expired",
  "cancelled",
  "completed_interested",
  "completed_not_interested",
  "no_show",
  "converted",
] as const;
export type ViewingStatus = (typeof VIEWING_STATUSES)[number];

/** FR-VIEW-001: 15 minutes to 4 hours, in 15-minute steps; 30 by default. */
export const VIEWING_DURATIONS = Array.from({ length: 16 }, (_, i) => (i + 1) * 15);
export const DEFAULT_VIEWING_MINUTES = 30;

/** FR-VIEW-002: who comes to see the unit. Name and phone are required; the rest optional. Prospects never log in. */
export const ProspectInput = z.strictObject({
  name: z.string().trim().min(1).max(120),
  phone: phoneNumber,
  preferredMoveIn: z.iso.date().nullable().optional(),
  budgetSen: z.number().int().min(0).max(100_000_000).nullable().optional(),
  occupants: z.number().int().min(1).max(50).nullable().optional(),
  notes: optionalText(500),
});
export type ProspectInput = z.input<typeof ProspectInput>;

/**
 * US-27 (FR-VIEW-001 to -004, -012): booking a viewing. The date and time are Malaysia time. Only an Admin may
 * choose who is assigned and who attends (both default to whoever books); an Agent's booking is theirs. A booking
 * with warnings (FR-VIEW-008/009) is refused once with the warnings, then saved when sent again with `confirm`.
 */
export const ViewingCreate = z.strictObject({
  unitId: z.uuid(),
  date: z.iso.date(),
  startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  durationMin: z
    .number()
    .int()
    .min(15)
    .max(240)
    .refine((m) => m % 15 === 0),
  prospect: ProspectInput,
  notes: optionalText(500),
  assignedUserId: z.uuid().optional(),
  attendingUserId: z.uuid().optional(),
  confirm: z.boolean().optional(),
});
export type ViewingCreate = z.input<typeof ViewingCreate>;

/** FR-VIEW-012/013: an Admin declines a request, with an optional reason the Agent sees. */
export const ViewingDecline = z.strictObject({ reason: optionalText(200) });
/** FR-VIEW-012: the Agent cancels their request or approved viewing; an Admin cancels any. */
export const ViewingCancel = z.strictObject({ reason: optionalText(200) });

/** FR-VIEW-013: the reason a request gets when another one for the same time is approved. */
export const OVERLAP_DECLINE_REASON = "overlap";

/** The moment a viewing starts: a Malaysian date and time. */
export const viewingStart = (date: string, time: string) => new Date(`${date}T${time}:00+08:00`);

/** FR-VIEW-008/013/014: whether two viewings' times overlap (touching end to start does not). */
export const overlaps = (
  a: { startsAt: Date | string; durationMin: number },
  b: { startsAt: Date | string; durationMin: number },
) => {
  const start = (v: typeof a) => new Date(v.startsAt).getTime();
  const end = (v: typeof a) => start(v) + v.durationMin * 60_000;
  return start(a) < end(b) && start(b) < end(a);
};

const duration = z
  .number()
  .int()
  .min(15)
  .max(240)
  .refine((m) => m % 15 === 0);

/**
 * FR-VIEW-001/015: a new time or length (and notes). An Admin changes the viewing; the Agent it is assigned to asks
 * for it as a new request. Warnings as when booking (`confirm`).
 */
export const ViewingChange = z.strictObject({
  date: z.iso.date().optional(),
  startTime: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .optional(),
  durationMin: duration.optional(),
  notes: optionalText(500),
  confirm: z.boolean().optional(),
});
export type ViewingChange = z.input<typeof ViewingChange>;

/** US-29 (FR-VIEW-006/015): who attends instead (an Admin); an Admin may also change who is assigned (FR-AUTH-011). */
export const ViewingHandover = z.strictObject({
  /** Required from an Admin; an Agent only asks (CR-006: Agents don't see users), with an optional note. */
  attendingUserId: z.uuid().optional(),
  assignedUserId: z.uuid().optional(),
  note: optionalText(500),
  confirm: z.boolean().optional(),
});

/** US-38: approving; for an Agent's handover request, who attends instead (US-29). */
export const ViewingApprove = z.strictObject({
  attendingUserId: z.uuid().optional(),
  /** The Admin saw that this person already attends another viewing then (ATTENDING_OVERLAP). */
  confirm: z.boolean().optional(),
});
export type ViewingHandover = z.input<typeof ViewingHandover>;

/** US-30 (FR-VIEW-005): what a viewing came to, once it has started. */
export const VIEWING_OUTCOMES = [
  "completed_interested",
  "completed_not_interested",
  "no_show",
  "cancelled",
  "converted",
] as const;
export const ViewingOutcome = z.strictObject({ status: z.enum(VIEWING_OUTCOMES) });

/** FR-VIEW-010: the same prospect, another unit, starting when this viewing ends. */
export const ViewingDuplicate = z.strictObject({ unitId: z.uuid(), confirm: z.boolean().optional() });
export type ViewingDuplicate = z.input<typeof ViewingDuplicate>;
