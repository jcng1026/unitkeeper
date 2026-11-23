import { useQuery } from "@tanstack/react-query";
import type { TenancyInput, TenancyStatus } from "@unitkeeper/shared";
import { api } from "./client.ts";

/** A tenancy in a list (unit page, renter page). The renter's ID only ever masked (FR-RNT-004). */
export interface TenancySummary {
  id: string;
  unitId: string;
  unitNumber: string;
  propertyName: string;
  renterId: string;
  renterName: string;
  renterIdMasked: string | null;
  startDate: string;
  endDate: string;
  durationMonths: number;
  monthlyRentSen: number;
  moveOutDate: string | null;
  status: TenancyStatus;
}

export interface RentPeriod {
  id: string;
  periodNo: number;
  dueDate: string;
  amountSen: number;
  /** FR-TEN-005: paid before UnitKeeper (an existing tenant); no payment records. */
  isMigrated: boolean;
  cancelledAt: string | null;
}

export interface Tenancy extends TenancySummary {
  occupantsNote: string | null;
  notes: string | null;
  /** FR-TEN-005: due date of the last month paid before UnitKeeper, if any. */
  paidUpTo: string | null;
  createdAt: string;
  periods: RentPeriod[];
}

export const tenanciesKey = ["tenancies"] as const;

/** A unit's or a renter's tenancies, newest first. `enabled` false skips it (Admin-only: an Agent gets 404). */
export function useTenancies(filter: { unitId?: string; renterId?: string }, enabled = true) {
  const query = new URLSearchParams(
    Object.entries(filter).filter(([, v]) => Boolean(v)) as [string, string][],
  );
  return useQuery({
    queryKey: [...tenanciesKey, "list", filter],
    queryFn: async () => (await api<{ tenancies: TenancySummary[] }>("GET", `/tenancies?${query}`)).tenancies,
    enabled,
  });
}

export function useTenancy(id: string) {
  return useQuery({
    queryKey: [...tenanciesKey, id],
    queryFn: async () => (await api<{ tenancy: Tenancy }>("GET", `/tenancies/${id}`)).tenancy,
    // The unit page asks only once it knows there is a current tenancy.
    enabled: id !== "",
  });
}

/** US-12: Admin-only on the server (CR-006). */
export const tenanciesApi = {
  create: (input: TenancyInput) => api<{ tenancy: Tenancy }>("POST", "/tenancies", input),
};
