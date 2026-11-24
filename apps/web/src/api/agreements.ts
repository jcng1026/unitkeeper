import { useQuery } from "@tanstack/react-query";
import { api } from "./client.ts";

/** US-16 (FR-DOC-001): one version of a tenancy's agreement. Admin only (CR-004). */
export interface AgreementVersion {
  id: string;
  version: number;
  fileId: string;
  source: "upload" | "scan";
  pageCount: number | null;
  sizeBytes: number;
  uploadedBy: string;
  createdAt: string;
}

/** FR-DOC-001: agreements are PDFs of at most 20 MB (checked again by the server, by content). */
export const MAX_AGREEMENT_BYTES = 20 * 1024 * 1024;

export const agreementsKey = (tenancyId: string) => ["agreements", tenancyId] as const;

export function useAgreements(tenancyId: string) {
  return useQuery({
    queryKey: agreementsKey(tenancyId),
    queryFn: async () =>
      (await api<{ agreements: AgreementVersion[] }>("GET", `/tenancies/${tenancyId}/agreements`)).agreements,
  });
}

/** Where the browser opens a version: served only after the API's permission check, and audited (FR-DOC-003). */
export const agreementFileUrl = (fileId: string) => `/api/v1/files/${fileId}`;

export const agreementsApi = {
  /** The PDF itself is the request body (`application/pdf`). `source: "scan"` comes from the scanner (US-17). */
  upload: (tenancyId: string, file: Blob, source: "upload" | "scan" = "upload", pageCount?: number) =>
    api<{ agreement: AgreementVersion }>(
      "POST",
      `/tenancies/${tenancyId}/agreements?source=${source}${pageCount ? `&pageCount=${pageCount}` : ""}`,
      file.type === "application/pdf" ? file : new Blob([file], { type: "application/pdf" }),
    ),
};
