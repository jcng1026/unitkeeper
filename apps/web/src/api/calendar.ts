import { useQuery } from "@tanstack/react-query";
import { api } from "./client.ts";
import type { Viewing } from "./viewings.ts";

/** FR-CAL-004: an unpaid rent month on its due date, "due" or (once past it) "overdue". Admins only. */
export interface RentEvent {
  type: "rent_due" | "rent_overdue";
  date: string;
  rentPeriodId: string;
  tenancyId: string;
  unitId: string;
  unitNumber: string;
  propertyName: string;
  amountSen: number;
  daysOverdue: number;
}

/** FR-CAL-004: a tenancy that ends that day, not renewed or closed. Admins only. */
export interface RenewalEvent {
  type: "renewal";
  date: string;
  tenancyId: string;
  unitId: string;
  unitNumber: string;
  propertyName: string;
}

/** FR-CAL-002: someone else's request or approved viewing, for an Agent: a time and a unit, no names. */
export interface SlotEvent {
  startsAt: string;
  durationMin: number;
  state: "busy" | "pending";
  unitId: string;
  unitNumber: string;
  propertyName: string;
}

export interface CalendarData {
  rent?: RentEvent[];
  renewals?: RenewalEvent[];
  viewings: Viewing[];
  slots?: SlotEvent[];
}

export interface CalendarFilters {
  types?: ("rent" | "renewal" | "viewing")[];
  agentId?: string;
  propertyId?: string;
}

/** US-31: the events from `from` to `to` (Malaysia days, both included). */
export function useCalendar(from: string, to: string, filters: CalendarFilters = {}) {
  const q = new URLSearchParams({ from, to });
  if (filters.types) q.set("types", filters.types.join(","));
  if (filters.agentId) q.set("agentId", filters.agentId);
  if (filters.propertyId) q.set("propertyId", filters.propertyId);
  return useQuery({
    queryKey: ["calendar", from, to, filters],
    queryFn: () => api<CalendarData>("GET", `/calendar?${q.toString()}`),
    placeholderData: (previous) => previous,
  });
}
