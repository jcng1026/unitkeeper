/**
 * The permission matrix (SRS §3.2) as data: which role may do what. One table, used twice:
 * the API refuses (the real protection, FR-ACL-001) and the web app hides buttons (only tidiness).
 *
 * This answers "may an Agent view units at all?". Which units is a separate rule enforced by the API: an Agent
 * only ever reaches available units (FR-ACL-002, CR-006: Agents bring customers to viewings, nothing else).
 */
import type { Role } from "../schemas/users.ts";

const MATRIX = {
  "users:manage": ["admin"],
  "property:manage": ["admin"],
  "unit:create": ["admin"],
  "unit:view": ["admin", "agent"],
  "unit:edit": ["admin"],
  "unit:status": ["admin"],
  "renter:manage": ["admin"],
  "tenancy:manage": ["admin"],
  /** FR-RENT-003 to -006: record and void payments, Admin only (CR-006). */
  "payment:manage": ["admin"],
  /** SRS §3.2 "Soft-delete any record" (CR-008): properties, units, renters, tenancies. */
  "record:delete": ["admin"],
  search: ["admin", "agent"],
  /** US-27 (FR-VIEW-001/012): book a viewing. An Agent's booking is a request, an Admin's is approved at once. */
  "viewing:book": ["admin", "agent"],
  /** US-38 (FR-VIEW-012/013): approve or decline Agents' requests (CR-006). */
  "viewing:decide": ["admin"],
} as const satisfies Record<string, readonly Role[]>;

export type Action = keyof typeof MATRIX;

export const can = (role: Role, action: Action): boolean =>
  (MATRIX[action] as readonly Role[]).includes(role);
