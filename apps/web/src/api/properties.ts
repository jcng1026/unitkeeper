import { useQuery } from "@tanstack/react-query";
import type { PropertyInput, UnitCreate, UnitStatus, UnitStatusChange, UnitUpdate } from "@unitkeeper/shared";
import { api } from "./client.ts";

export interface Property {
  id: string;
  name: string;
  address: string;
  postcode: string | null;
  city: string | null;
  state: string | null;
  unitCount?: number;
}

export interface Unit {
  id: string;
  propertyId: string;
  propertyName: string;
  unitNumber: string;
  floor: string | null;
  type: "condo" | "apartment" | "landed" | "shop" | "other" | null;
  bedrooms: number | null;
  bathrooms: number | null;
  builtUpSqft: number | null;
  furnishing: "unfurnished" | "partly" | "fully" | null;
  askingRentSen: number | null;
  notes: string | null;
  status: UnitStatus;
  statusChangedAt: string;
  /** FR-PROP-006: the Agents looking after this unit (several are allowed). */
  agents: { id: string; displayName: string }[];
  /** FR-PROP-005: the statuses that may be set by hand from the current one (single unit only, not lists). */
  statusOptions?: UnitStatus[];
}

/** FR-PROP-005: one status change. `changedBy` is null when the system made it (a tenancy starting or ending). */
export interface StatusChange {
  id: string;
  fromStatus: UnitStatus | null;
  toStatus: UnitStatus;
  reason: string | null;
  changedAt: string;
  changedBy: string | null;
}

export interface UnitFilters {
  propertyId?: string;
  status?: UnitStatus;
  agentId?: string;
  /** FR-PROP-007: only units nobody is assigned to. */
  needsAssignment?: boolean;
}

/** Everything about properties and units lives under ["portfolio"]: one invalidation refreshes it all. */
export const portfolioKey = ["portfolio"] as const;

export function useProperties() {
  return useQuery({
    queryKey: [...portfolioKey, "properties"],
    queryFn: async () => (await api<{ properties: Property[] }>("GET", "/properties")).properties,
  });
}

export function useUnits(filters: UnitFilters = {}) {
  const query = new URLSearchParams(
    Object.entries(filters)
      .filter(([, v]) => Boolean(v))
      .map(([k, v]) => [k, String(v)]),
  ).toString();
  return useQuery({
    queryKey: [...portfolioKey, "units", filters],
    queryFn: async () => (await api<{ units: Unit[] }>("GET", `/units${query ? `?${query}` : ""}`)).units,
  });
}

/** FR-SRCH-001 (units part): what the user may see that matches `text`. Nothing is asked for an empty box. */
export function useSearch(text: string) {
  const q = text.trim();
  return useQuery({
    queryKey: [...portfolioKey, "search", q],
    queryFn: async () => (await api<{ units: Unit[] }>("GET", `/search?q=${encodeURIComponent(q)}`)).units,
    enabled: q.length > 0,
    // Keep the previous results on screen while the next ones load, instead of flashing an empty list.
    placeholderData: (previous) => previous,
  });
}

export function useUnit(id: string) {
  return useQuery({
    queryKey: [...portfolioKey, "unit", id],
    queryFn: async () => (await api<{ unit: Unit }>("GET", `/units/${id}`)).unit,
    // The add-unit form shares this component with editing, and has no id yet.
    enabled: id !== "",
  });
}

/** Under the unit's key, so refreshing the portfolio (after any change) refreshes the history too. */
export function useStatusHistory(id: string) {
  return useQuery({
    queryKey: [...portfolioKey, "unit", id, "history"],
    queryFn: async () =>
      (await api<{ history: StatusChange[] }>("GET", `/units/${id}/status-history`)).history,
  });
}

export const portfolioApi = {
  createProperty: (input: PropertyInput) => api<{ property: Property }>("POST", "/properties", input),
  updateProperty: (id: string, input: PropertyInput) =>
    api<{ property: Property }>("PATCH", `/properties/${id}`, input),
  createUnit: (input: UnitCreate) => api<{ unit: Unit }>("POST", "/units", input),
  updateUnit: (id: string, input: UnitUpdate) => api<{ unit: Unit }>("PATCH", `/units/${id}`, input),
  setStatus: (id: string, input: UnitStatusChange) =>
    api<{ unit: Unit }>("POST", `/units/${id}/status`, input),
  assign: (unitId: string, agentId: string) =>
    api<{ unit: Unit }>("PUT", `/units/${unitId}/assignments/${agentId}`),
  unassign: (unitId: string, agentId: string) =>
    api<{ unit: Unit }>("DELETE", `/units/${unitId}/assignments/${agentId}`),
  assignAll: (propertyId: string, agentId: string) =>
    api<{ unitsAssigned: number }>("POST", `/properties/${propertyId}/assign-all`, { agentId }),
};
