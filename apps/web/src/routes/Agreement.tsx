import { useMutation, useQueryClient } from "@tanstack/react-query";
import { businessDate, formatDate } from "@unitkeeper/shared";
import { Camera, FileText, Upload } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import {
  type AgreementVersion,
  MAX_AGREEMENT_BYTES,
  agreementFileUrl,
  agreementsApi,
  agreementsKey,
  useAgreements,
} from "../api/agreements.ts";
import { FormError } from "../components/AuthShell.tsx";
import { errorMessage } from "../lib/errors.ts";

/** "1.4 MB", "820 KB": a file's size the way people read it. */
const fileSize = (bytes: number) =>
  bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;

/**
 * US-16 (FR-DOC-001 to -003): the tenancy's signed agreement. The newest version first; earlier versions stay
 * listed and can still be opened. Opening goes through the API, which checks the permission and records who
 * opened it. Admin only (CR-004), like the whole tenancy page.
 */
export function Agreement({ tenancyId }: { tenancyId: string }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const versions = useAgreements(tenancyId);
  const [tooBig, setTooBig] = useState(false);
  const upload = useMutation({
    mutationFn: (file: File) => agreementsApi.upload(tenancyId, file),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: agreementsKey(tenancyId) });
    },
  });
  const choose = (file: File | undefined) => {
    if (!file) return;
    // Over the limit: said at once, instead of uploading 20 MB to be refused.
    setTooBig(file.size > MAX_AGREEMENT_BYTES);
    if (file.size <= MAX_AGREEMENT_BYTES) upload.mutate(file);
  };
  const list = versions.data ?? [];
  return (
    <section className="section">
      <div className="sechead">
        <h3>{t("agreement")}</h3>
        <div className="sechead-actions">
          {/* US-17 (CR-001): a paper agreement, photographed page by page into one PDF. */}
          <Link className="text-link sechead-action" to={`/tenancies/${tenancyId}/scan`}>
            <Camera size={14} strokeWidth={1.5} aria-hidden="true" />
            {t("scanAgreement")}
          </Link>
          <label className={`text-link sechead-action file-pick ${upload.isPending ? "busy" : ""}`}>
            <Upload size={14} strokeWidth={1.5} aria-hidden="true" />
            {upload.isPending ? t("uploading") : list.length > 0 ? t("uploadNewVersion") : t("uploadPdf")}
            <input
              type="file"
              accept="application/pdf,.pdf"
              className="sr-only"
              disabled={upload.isPending}
              onChange={(e) => {
                choose(e.target.files?.[0]);
                e.target.value = ""; // the same file can be chosen again after a refusal
              }}
            />
          </label>
        </div>
      </div>
      {tooBig && <FormError>{t("err_PAYLOAD_TOO_LARGE")}</FormError>}
      {upload.error && <FormError>{errorMessage(t, upload.error)}</FormError>}
      <div className="card list">
        {versions.isPending && <p className="row help">{t("loading")}</p>}
        {versions.isError && (
          <div className="row">
            <FormError>{errorMessage(t, versions.error)}</FormError>
          </div>
        )}
        {versions.data?.length === 0 && <p className="row help">{t("noAgreement")}</p>}
        {list.map((v, i) => (
          <VersionRow key={v.id} version={v} latest={i === 0} />
        ))}
      </div>
    </section>
  );
}

function VersionRow({ version: v, latest }: { version: AgreementVersion; latest: boolean }) {
  const { t } = useTranslation();
  return (
    <div className="row">
      <FileText size={20} strokeWidth={1.5} aria-hidden="true" className={latest ? undefined : "t3"} />
      <span className="grow">
        <span className="l1">
          {t("versionN", { n: v.version })}
          {latest && <span className="t3">{` · ${t("current")}`}</span>}
        </span>
        <span className="l2 meta">
          <span>{v.uploadedBy}</span>
          <span>{formatDate(businessDate(new Date(v.createdAt)))}</span>
          <span>{fileSize(v.sizeBytes)}</span>
          {v.source === "scan" && <span>{t("scanned")}</span>}
        </span>
      </span>
      <a
        className="btn secondary small"
        href={agreementFileUrl(v.fileId)}
        download
        aria-label={t("openVersion", { n: v.version })}
      >
        {t("open")}
      </a>
    </div>
  );
}
