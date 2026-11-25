import type { UnitStatus } from "../schemas/properties.ts";

/** FR-ACL-002 (CR-006): the statuses in which a unit is available, and so the only units Agents see. */
export const AVAILABLE_STATUSES = ["vacant", "notice_given"] as const satisfies readonly UnitStatus[];

/**
 * FR-PROP-004: the reasons the app itself records for an automatic status change. Stored as written here (the
 * history is data), and shown in the reader's language by the web app, which looks them up by these keys.
 */
export const AUTOMATIC_REASONS = {
  tenancyStarted: "Tenancy started",
  renterMovedOut: "Renter moved out",
  tenancyDeleted: "Tenancy deleted",
} as const;

/** The key of an automatic reason, or undefined for anything else (an Admin's own words). */
export const automaticReasonKey = (reason: string | null) =>
  (Object.keys(AUTOMATIC_REASONS) as (keyof typeof AUTOMATIC_REASONS)[]).find(
    (key) => AUTOMATIC_REASONS[key] === reason,
  );

/** What a unit's tenancies say its status is: Occupied while one is active, otherwise Vacant (FR-PROP-004). */
export type ImpliedStatus = "vacant" | "occupied";

/**
 * FR-PROP-005 and the state diagram in use-cases.md §3.1: the statuses a person may set by hand from `current`.
 * Reserved and Unavailable only start from Vacant, Notice Given only from Occupied, and each of those three
 * returns to whatever the tenancies imply. Occupied and Vacant themselves are otherwise set automatically
 * (a tenancy starting or closing, FR-PROP-004).
 */
export function manualStatusOptions(current: UnitStatus, implied: ImpliedStatus): UnitStatus[] {
  switch (current) {
    case "vacant":
      // A tenancy has started but tonight's run hasn't marked the unit Occupied yet: nothing to choose.
      return implied === "vacant" ? ["reserved", "unavailable"] : [];
    case "occupied":
      return ["notice_given"];
    case "reserved":
    case "unavailable":
    case "notice_given":
      return [implied];
  }
}
