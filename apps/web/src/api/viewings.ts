import { useQuery } from "@tanstack/react-query";
import type { ViewingCreate, ViewingStatus } from "@unitkeeper/shared";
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

export function useViewing(id: string) {
  return useQuery({
    queryKey: [...viewingsKey, id],
    queryFn: async () => (await api<{ viewing: Viewing }>("GET", `/viewings/${id}`)).viewing,
    enabled: !!id,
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
  create: (input: ViewingCreate) => api<{ viewing: Viewing }>("POST", "/viewings", input),
  approve: (id: string) => api<{ viewing: Viewing; declined: number }>("POST", `/viewings/${id}/approve`),
  decline: (id: string, reason: string) =>
    api<{ viewing: Viewing }>("POST", `/viewings/${id}/decline`, { reason }),
  cancel: (id: string, reason: string) =>
    api<{ viewing: Viewing }>("POST", `/viewings/${id}/cancel`, { reason }),
};
