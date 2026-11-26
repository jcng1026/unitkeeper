import type { UnitStatus } from "@unitkeeper/shared";
import { useQuery } from "@tanstack/react-query";
import { api } from "./client.ts";
import type { Viewing } from "./viewings.ts";

/** US-33 (FR-DASH-002): one rent month still owed, due within the rent lead time or already overdue. */
export interface HomeRent {
  tenancyId: string;
  unitNumber: string;
  propertyName: string;
  renterName: string | null;
  amountSen: number;
  dueDate: string;
  daysOverdue: number;
}

/** FR-TEN-007: a tenancy past its end date with no move-out and no renewal. */
export interface HomeEnded {
  tenancyId: string;
  unitNumber: string;
  propertyName: string;
  renterName: string | null;
  endDate: string;
}

export type HomeData =
  | {
      role: "admin";
      today: string;
      /** US-38: requests waiting for a decision, soonest first; then today's approved viewings. */
      viewingRequests: Viewing[];
      viewingsToday: Viewing[];
      /** FR-AUTH-011: approved viewings whose Agent was deactivated, to hand to someone else. */
      viewingsToReassign: Viewing[];
      rent: { total: number; items: HomeRent[] };
      ended: { total: number; items: HomeEnded[] };
      units: Record<UnitStatus, number>;
      deliveryProblems: number;
    }
  | {
      role: "agent";
      today: string;
      /** FR-DASH-001: their own requests and approved viewings to come, soonest first. */
      viewings: Viewing[];
      available: { vacant: number; noticeGiven: number };
    };

export const homeKey = ["home"] as const;

/** What needs the user today (GET /home); what comes back depends on their role. */
export function useHome() {
  return useQuery({ queryKey: homeKey, queryFn: () => api<HomeData>("GET", "/home") });
}
