import { useQuery } from "@tanstack/react-query";
import type { PropertyInput, UnitCreate, UnitStatus, UnitUpdate } from "@unitkeeper/shared";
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
}

export interface UnitFilters {
  propertyId?: string;
  status?: UnitStatus;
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
    Object.entries(filters).filter((e): e is [string, string] => Boolean(e[1])),
  ).toString();
  return useQuery({
    queryKey: [...portfolioKey, "units", filters],
    queryFn: async () => (await api<{ units: Unit[] }>("GET", `/units${query ? `?${query}` : ""}`)).units,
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

export const portfolioApi = {
  createProperty: (input: PropertyInput) => api<{ property: Property }>("POST", "/properties", input),
  updateProperty: (id: string, input: PropertyInput) =>
    api<{ property: Property }>("PATCH", `/properties/${id}`, input),
  createUnit: (input: UnitCreate) => api<{ unit: Unit }>("POST", "/units", input),
  updateUnit: (id: string, input: UnitUpdate) => api<{ unit: Unit }>("PATCH", `/units/${id}`, input),
};
