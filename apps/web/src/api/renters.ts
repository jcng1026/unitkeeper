import { useQuery } from "@tanstack/react-query";
import type { IdType, RenterInput, RenterUpdate } from "@unitkeeper/shared";
import { api } from "./client.ts";

/** A renter in a list: the ID number only ever masked (FR-RNT-004); null when none was recorded (CR-007). */
export interface RenterSummary {
  id: string;
  fullName: string;
  idType: IdType | null;
  idMasked: string | null;
  phone: string;
}

export interface Renter extends RenterSummary {
  email: string | null;
  nationality: string | null;
  emergencyName: string | null;
  emergencyPhone: string | null;
  employer: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

/** FR-RNT-003: who the new details match, sent with the 409 POSSIBLE_DUPLICATE. */
export interface DuplicateMatch {
  id: string;
  fullName: string;
  idType: IdType | null;
  idMasked: string | null;
  phone: string;
  matchedOn: ("phone" | "idNumber")[];
}

export const rentersKey = ["renters"] as const;

export function useRenters(q: string) {
  const query = q.trim();
  return useQuery({
    queryKey: [...rentersKey, "list", query],
    queryFn: async () =>
      (
        await api<{ renters: RenterSummary[] }>(
          "GET",
          `/renters${query ? `?q=${encodeURIComponent(query)}` : ""}`,
        )
      ).renters,
    // Keep the previous list on screen while the next one loads, instead of flashing "Loading…".
    placeholderData: (previous) => previous,
  });
}

export function useRenter(id: string) {
  return useQuery({
    queryKey: [...rentersKey, id],
    queryFn: async () => (await api<{ renter: Renter }>("GET", `/renters/${id}`)).renter,
    enabled: id !== "",
  });
}

/** US-11: every call is Admin-only on the server (CR-006); an Agent gets 404. */
export const rentersApi = {
  /** CR-008: soft delete. */
  remove: (id: string) => api<void>("DELETE", `/renters/${id}`),
  create: (input: RenterInput) => api<{ renter: Renter }>("POST", "/renters", input),
  update: (id: string, input: RenterUpdate) => api<{ renter: Renter }>("PATCH", `/renters/${id}`, input),
  /** FR-RNT-004: the full ID number; the server records every call. */
  revealId: (id: string) => api<{ idNumber: string }>("POST", `/renters/${id}/reveal-id`),
};
