import { useQuery } from "@tanstack/react-query";
import type {
  VIEWING_OUTCOMES,
  ViewingChange,
  ViewingCreate,
  ViewingDuplicate,
  ViewingHandover,
  ViewingStatus,
} from "@unitkeeper/shared";
import { api } from "./client.ts";

/** A user on a viewing (US-28): the assigned person (red) is responsible, the attending person (blue) goes. */
export interface ViewingPerson {
  id: string;
  name: string;
  role: "admin" | "agent";
}

/** US-27/38/28: one viewing, as the API shows it to someone allowed to see it (FR-ACL-003). */
export interface Viewing {
  id: string;
  unitId: string;
  unitNumber: string;
  propertyName: string;
  startsAt: string;
  durationMin: number;
  status: ViewingStatus;
  assigned: ViewingPerson;
  attending: ViewingPerson;
  decisionReason: string | null;
  decidedAt: string | null;
  notes: string | null;
  createdBy: string;
  /** FR-VIEW-015: the viewing this request would replace (a new time, or a handover). */
  replacesId: string | null;
  /** FR-VIEW-015: "move" (a new time) or "handover" (an Admin picks who attends when approving). */
  changeKind: "move" | "handover" | null;
  duplicatedFromId: string | null;
  /** FR-VIEW-017: the unit stopped being available after this was booked. */
  unitUnavailable: boolean;
  /** FR-AUTH-011: someone on it was deactivated; an Admin chooses who takes it. */
  needsReassignment: boolean;
  prospect: {
    name: string;
    phone: string;
    preferredMoveIn: string | null;
    budgetSen: number | null;
    occupants: number | null;
    notes: string | null;
  };
}

/** FR-VIEW-014: a taken time of a unit, without names. */
export interface Slot {
  startsAt: string;
  durationMin: number;
  state: "busy" | "pending";
  mine: boolean;
}

/** FR-VIEW-008/009: why a booking asks to be confirmed. */
export type ViewingWarning =
  | { code: "ATTENDING_OVERLAP"; startsAt: string; durationMin: number }
  | { code: "UNIT_OVERLAP"; startsAt: string; durationMin: number }
  | { code: "UNIT_NOT_AVAILABLE"; status: string };

export const viewingsKey = ["viewings"] as const;

export function useViewings(filter: { when?: "upcoming" | "past"; unitId?: string; mine?: boolean } = {}) {
  const query = new URLSearchParams();
  if (filter.when) query.set("when", filter.when);
  if (filter.unitId) query.set("unitId", filter.unitId);
  if (filter.mine) query.set("mine", "true");
  const qs = query.toString();
  return useQuery({
    queryKey: [...viewingsKey, "list", filter],
    queryFn: async () =>
      (await api<{ viewings: Viewing[] }>("GET", `/viewings${qs ? `?${qs}` : ""}`)).viewings,
  });
}

/** A viewing, and the move or handover request waiting for it, if any (FR-VIEW-015). */
export function useViewing(id: string) {
  return useQuery({
    queryKey: [...viewingsKey, id],
    queryFn: () => api<{ viewing: Viewing; pendingChangeId: string | null }>("GET", `/viewings/${id}`),
    enabled: !!id,
  });
}

/** US-29: who a viewing can be handed to. */
export function usePeople(enabled = true) {
  return useQuery({
    queryKey: [...viewingsKey, "people"],
    queryFn: async () => (await api<{ people: ViewingPerson[] }>("GET", "/viewings/people")).people,
    enabled,
  });
}

/** The unit's taken times that day; asked only once both are chosen. */
export function useSlots(unitId: string, date: string) {
  return useQuery({
    queryKey: [...viewingsKey, "slots", unitId, date],
    queryFn: async () =>
      (await api<{ slots: Slot[] }>("GET", `/viewings/slots?unitId=${unitId}&date=${date}`)).slots,
    enabled: !!unitId && !!date,
  });
}

export const viewingsApi = {
  change: (id: string, input: ViewingChange) => api<{ viewing: Viewing }>("PATCH", `/viewings/${id}`, input),
  handover: (id: string, input: ViewingHandover) =>
    api<{ viewing: Viewing }>("POST", `/viewings/${id}/handover`, input),
  outcome: (id: string, status: (typeof VIEWING_OUTCOMES)[number]) =>
    api<{ viewing: Viewing }>("POST", `/viewings/${id}/outcome`, { status }),
  duplicate: (id: string, input: ViewingDuplicate) =>
    api<{ viewing: Viewing }>("POST", `/viewings/${id}/duplicate`, input),
  create: (input: ViewingCreate) => api<{ viewing: Viewing }>("POST", "/viewings", input),
  /** For an Agent's handover request, `attendingUserId` is who attends instead (the Admin's choice). */
  approve: (id: string, handover?: { attendingUserId: string; confirm?: boolean }) =>
    api<{ viewing: Viewing; declined: number }>("POST", `/viewings/${id}/approve`, handover),
  decline: (id: string, reason: string) =>
    api<{ viewing: Viewing }>("POST", `/viewings/${id}/decline`, { reason }),
  cancel: (id: string, reason: string) =>
    api<{ viewing: Viewing }>("POST", `/viewings/${id}/cancel`, { reason }),
};
