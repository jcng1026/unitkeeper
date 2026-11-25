import { useQuery } from "@tanstack/react-query";
import type {
  DepositInput,
  DepositType,
  PaymentMethod,
  RentAmendmentInput,
  RentMonthState,
  TenancyClose,
  TenancyInput,
  TenancyRenew,
  TenancyStatus,
} from "@unitkeeper/shared";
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

export interface RentPeriod extends RentMonthState {
  id: string;
  periodNo: number;
  dueDate: string;
  amountSen: number;
  /** FR-TEN-005: paid before UnitKeeper (an existing tenant); no payment records. */
  isMigrated: boolean;
  cancelledAt: string | null;
  /** US-20: every payment for the month, oldest first, voided ones included (marked). */
  payments: Payment[];
}

/** US-20 (FR-RENT-003/006): a payment as the API shows it. */
export interface Payment {
  id: string;
  amountSen: number;
  paidOn: string;
  method: PaymentMethod;
  methodNote: string | null;
  reference: string | null;
  receiptFileId: string | null;
  recordedBy: string;
  createdAt: string;
  voidedAt: string | null;
  voidedBy: string | null;
  voidReason: string | null;
}

export interface Tenancy extends TenancySummary {
  occupantsNote: string | null;
  notes: string | null;
  /** FR-TEN-005: due date of the last month paid before UnitKeeper, if any. */
  paidUpTo: string | null;
  /** FR-TEN-008: the tenancy this one renews, and the one that renews it. */
  renewedFromId: string | null;
  renewedById: string | null;
  /** FR-TEN-009: rent changes, by the month they start from. */
  amendments: RentAmendment[];
  /** FR-TEN-010: deposit entries, in the order they were added. Never totalled. */
  deposits: Deposit[];
  createdAt: string;
  periods: RentPeriod[];
}

export interface RentAmendment {
  id: string;
  effectivePeriodNo: number;
  monthlyRentSen: number;
  reason: string | null;
  createdAt: string;
  createdBy: string;
}

export interface Deposit {
  id: string;
  tenancyId: string;
  type: DepositType;
  amountReceivedSen: number;
  receivedOn: string | null;
  note: string | null;
  refundedAmountSen: number | null;
  refundedOn: string | null;
  refundNote: string | null;
  createdAt: string;
  updatedAt: string;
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

/** US-12, US-14, US-15: Admin-only on the server (CR-006). */
export const tenanciesApi = {
  create: (input: TenancyInput) => api<{ tenancy: Tenancy }>("POST", "/tenancies", input),
  /** US-14 */
  close: (id: string, input: TenancyClose) =>
    api<{ tenancy: Tenancy }>("POST", `/tenancies/${id}/close`, input),
  renew: (id: string, input: TenancyRenew) =>
    api<{ tenancy: Tenancy }>("POST", `/tenancies/${id}/renew`, input),
  amend: (id: string, input: RentAmendmentInput) =>
    api<{ tenancy: Tenancy }>("POST", `/tenancies/${id}/amendments`, input),
  /** CR-008: soft delete. */
  remove: (id: string) => api<void>("DELETE", `/tenancies/${id}`),
  /** US-15 */
  addDeposit: (tenancyId: string, input: DepositInput) =>
    api<{ deposit: Deposit }>("POST", `/tenancies/${tenancyId}/deposits`, input),
  updateDeposit: (id: string, input: DepositInput) =>
    api<{ deposit: Deposit }>("PATCH", `/deposits/${id}`, input),
};
