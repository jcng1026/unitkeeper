import { useQuery } from "@tanstack/react-query";
import type {
  RentStatus,
  PropertyInput,
  UnitCreate,
  UnitStatus,
  UnitStatusChange,
  UnitUpdate,
} from "@unitkeeper/shared";
import { api } from "./client.ts";
import type { RenterSummary } from "./renters.ts";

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
  /** The Admin's notes: Agents never get them (CR-006). */
  notes?: string | null;
  status: UnitStatus;
  statusChangedAt: string;
  /** FR-PROP-005: the statuses that may be set by hand from the current one (single unit only; Admins only). */
  statusOptions?: UnitStatus[];
  /** CR-009, Units list, Admins only: who lives here today (null when nobody), and the next rent month due. */
  occupant?: { tenancyId: string; renterName: string | null; moveOutDate: string | null } | null;
  /** US-21: the earliest month still owed, with its status (overdue months first). */
  nextDue?: {
    dueDate: string;
    amountSen: number;
    paidSen: number;
    status: RentStatus;
    daysOverdue: number;
  } | null;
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

/** FR-PROP-009 (CR-006): "at least" for rooms, a range for the asking rent (in sen). */
export interface UnitFilters {
  propertyId?: string;
  status?: UnitStatus;
  minBedrooms?: number;
  minBathrooms?: number;
  minRentSen?: number;
  maxRentSen?: number;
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
      .filter(([, v]) => v !== undefined && v !== "")
      .map(([k, v]) => [k, String(v)]),
  ).toString();
  return useQuery({
    queryKey: [...portfolioKey, "units", filters],
    queryFn: async () => (await api<{ units: Unit[] }>("GET", `/units${query ? `?${query}` : ""}`)).units,
  });
}

/** FR-SRCH-001 (units part): what the user may see that matches `text`. Nothing is asked for an empty box. */
/** US-32: a prospect found by search, with their latest viewing (an Agent's: only their own viewings' prospects). */
export interface ProspectHit {
  viewingId: string;
  name: string;
  phone: string;
  unitNumber: string;
  propertyName: string;
  startsAt: string;
  status: string;
}

export function useSearch(text: string) {
  const q = text.trim();
  return useQuery({
    queryKey: [...portfolioKey, "search", q],
    // Renters come back for Admins only; an Agent's answer has no "renters" at all (CR-006).
    queryFn: async () => {
      const found = await api<{ units: Unit[]; renters?: RenterSummary[]; prospects?: ProspectHit[] }>(
        "GET",
        `/search?q=${encodeURIComponent(q)}`,
      );
      return { units: found.units, renters: found.renters ?? [], prospects: found.prospects ?? [] };
    },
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
  /** CR-008: soft delete. */
  deleteProperty: (id: string) => api<void>("DELETE", `/properties/${id}`),
  deleteUnit: (id: string) => api<void>("DELETE", `/units/${id}`),
};
