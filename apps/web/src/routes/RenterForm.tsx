import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type IdType, RenterInput, RenterUpdate } from "@unitkeeper/shared";
import { ChevronLeft, TriangleAlert } from "lucide-react";
import { type FormEvent, type ReactNode, useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router";
import { ApiError } from "../api/client.ts";
import { type DuplicateMatch, type Renter, rentersApi, rentersKey, useRenter } from "../api/renters.ts";
import { FormError } from "../components/AuthShell.tsx";
import { DeleteRecord } from "../components/Confirmable.tsx";
import { errorMessage, fieldFailed } from "../lib/errors.ts";

/** US-11: add a renter, or edit one (/renters/:id/edit), as a page. Admin only (CR-006). */
export function RenterForm() {
  const { t } = useTranslation();
  const id = useParams().id;
  const renter = useRenter(id ?? "");
  if (id && renter.isPending) return <p className="help">{t("loading")}</p>;
  if (id && (renter.isError || !renter.data)) {
    return (
      <div className="card empty-state">
        <p>{t("notFoundRenter")}</p>
      </div>
    );
  }
  return <RenterFormPage key={id ?? "new"} existing={id ? renter.data : undefined} />;
}

function RenterFormPage({ existing }: { existing?: Renter }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const back = existing ? `/renters/${existing.id}` : "/renters";
  return (
    <>
      <Link to={back} className="text-link back-link">
        <ChevronLeft size={16} strokeWidth={1.5} aria-hidden="true" />
        {existing ? existing.fullName : t("renters")}
      </Link>
      <div className="pagehead">
        <h2>{existing ? t("editRenter") : t("addRenter")}</h2>
      </div>
      <RenterFields
        existing={existing}
        onSaved={(renter) => navigate(`/renters/${renter.id}`, { replace: true })}
        cancel={
          <Link className="btn secondary" to={back}>
            {t("cancel")}
          </Link>
        }
      />
      {existing && (
        <DeleteRecord
          label={t("deleteRenter")}
          help={t("deleteRenterHelp")}
          confirmLabel={t("deleteRenterConfirm", { name: existing.fullName })}
          remove={() => rentersApi.remove(existing.id)}
          onDeleted={async () => {
            navigate("/renters", { replace: true });
            await queryClient.invalidateQueries({ queryKey: rentersKey });
          }}
        />
      )}
    </>
  );
}

/**
 * The renter form itself (FR-RNT-001 to -003): on its page, or in the pop-up of the new-tenancy form (CR-007), where
 * `initialName` is what was searched for, `onSaved` picks the new renter, and `onPickExisting` lets a duplicate
 * warning pick the renter already recorded instead of leaving the page.
 */
export function RenterFields({
  existing,
  initialName = "",
  onSaved,
  onPickExisting,
  cancel,
}: {
  existing?: Renter;
  initialName?: string;
  onSaved: (renter: Renter) => void;
  onPickExisting?: (renter: DuplicateMatch) => void;
  cancel: ReactNode;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [fullName, setFullName] = useState(existing?.fullName ?? initialName);
  const [idType, setIdType] = useState<IdType>(existing?.idType ?? "nric");
  // The full ID number is never sent to the form (FR-RNT-004): when editing, empty means "keep it".
  const [idNumber, setIdNumber] = useState("");
  const [phone, setPhone] = useState(existing?.phone ?? "");
  const [email, setEmail] = useState(existing?.email ?? "");
  const [nationality, setNationality] = useState(existing?.nationality ?? "");
  const [emergencyName, setEmergencyName] = useState(existing?.emergencyName ?? "");
  const [emergencyPhone, setEmergencyPhone] = useState(existing?.emergencyPhone ?? "");
  const [employer, setEmployer] = useState(existing?.employer ?? "");
  const [notes, setNotes] = useState(existing?.notes ?? "");
  const [local, setLocal] = useState<Set<string>>(new Set());

  const body = () => ({
    fullName,
    idType,
    idNumber,
    phone,
    email,
    nationality,
    emergencyName,
    emergencyPhone,
    employer,
    notes,
  });

  const save = useMutation({
    mutationFn: (allowDuplicate: boolean) => {
      const extra = allowDuplicate ? { allowDuplicate: true } : {};
      return existing
        ? rentersApi.update(existing.id, { ...body(), ...extra })
        : rentersApi.create({ ...body(), ...extra });
    },
    onSuccess: async ({ renter }) => {
      await queryClient.invalidateQueries({ queryKey: rentersKey });
      onSaved(renter);
    },
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    // The same rules the server applies (packages/shared), so mistakes show at once, next to their field.
    const check = (existing ? RenterUpdate : RenterInput).safeParse(body());
    const failed = new Set(check.success ? [] : check.error.issues.map((i) => String(i.path[0])));
    // Switching NRIC ↔ passport needs the new number (a renter with no ID yet may stay without one, CR-007).
    if (existing?.idType && idType !== existing.idType && !idNumber.trim()) failed.add("idNumber");
    setLocal(failed);
    if (failed.size === 0) save.mutate(false);
  }

  const duplicates =
    save.error instanceof ApiError && save.error.code === "POSSIBLE_DUPLICATE"
      ? ((save.error.details?.matches ?? []) as DuplicateMatch[])
      : [];
  // The warning sits above the form; on a phone the Save button is far below it, so bring it into view once.
  const showWarning = useCallback((el: HTMLDivElement | null) => {
    el?.scrollIntoView?.({ block: "center", behavior: "smooth" });
  }, []);
  const bad = (path: string) => local.has(path) || fieldFailed(save.error, path);
  const optional = <span className="t3"> · {t("optional")}</span>;
  // Editing with the same ID type: an empty number keeps the stored one.
  const keepsId = Boolean(existing?.idType && idType === existing.idType);

  const text = (
    key: string,
    label: string,
    value: string,
    set: (v: string) => void,
    opts: {
      error?: string;
      optional?: boolean;
      type?: string;
      inputMode?: "tel" | "email";
      mono?: boolean;
    } = {},
  ) => (
    <label className={`field ${bad(key) ? "err" : ""}`}>
      <span>
        {label}
        {opts.optional && optional}
      </span>
      <input
        type={opts.type ?? "text"}
        inputMode={opts.inputMode}
        className={opts.mono ? "mono" : undefined}
        value={value}
        onChange={(e) => set(e.target.value)}
        aria-invalid={bad(key) || undefined}
      />
      {bad(key) && opts.error && <span className="errmsg">{opts.error}</span>}
    </label>
  );

  return (
    <>
      <form noValidate onSubmit={onSubmit} className="card stack form-card narrow">
        {/* Field mistakes show at their field; anything else here. */}
        {save.error &&
          duplicates.length === 0 &&
          !(save.error instanceof ApiError && save.error.code === "VALIDATION_FAILED") && (
            <FormError>{errorMessage(t, save.error)}</FormError>
          )}
        {duplicates.length > 0 && (
          <div className="dup-warning" role="alert" ref={showWarning}>
            <p>
              <TriangleAlert size={16} strokeWidth={1.5} aria-hidden="true" />{" "}
              {t(onPickExisting ? "dupIntroPick" : "dupIntro")}
            </p>
            <ul>
              {duplicates.map((d) => (
                <li key={d.id}>
                  {onPickExisting ? d.fullName : <Link to={`/renters/${d.id}`}>{d.fullName}</Link>}{" "}
                  {d.idMasked && <span className="mono t3">{d.idMasked}</span>} ·{" "}
                  {d.matchedOn.map((m) => t(m === "phone" ? "dupSamePhone" : "dupSameId")).join(", ")}
                  {onPickExisting && (
                    <>
                      {" "}
                      <button type="button" className="btn secondary small" onClick={() => onPickExisting(d)}>
                        {t("useThisRenter")}
                      </button>
                    </>
                  )}
                </li>
              ))}
            </ul>
            <div className="btns">
              <button
                type="button"
                className="btn secondary"
                onClick={() => save.mutate(true)}
                disabled={save.isPending}
              >
                {t("saveAnyway")}
              </button>
            </div>
          </div>
        )}

        {text("fullName", t("fullName"), fullName, setFullName, { error: t("fullNameErr") })}
        <div className="grid2">
          <label className="field">
            {t("idType")}
            <select value={idType} onChange={(e) => setIdType(e.target.value as IdType)}>
              <option value="nric">{t("idType_nric")}</option>
              <option value="passport">{t("idType_passport")}</option>
            </select>
          </label>
          <label className={`field ${bad("idNumber") ? "err" : ""}`}>
            <span>
              {t("idNumber")}
              {/* CR-007: the ID may be added later; once recorded, changing its type needs the new number. */}
              {(!existing?.idType || keepsId) && optional}
            </span>
            <input
              className="mono"
              value={idNumber}
              onChange={(e) => setIdNumber(e.target.value)}
              placeholder={
                keepsId && existing?.idMasked
                  ? existing.idMasked
                  : idType === "nric"
                    ? "900101-14-5678"
                    : "A1234567"
              }
              autoCapitalize="characters"
              aria-invalid={bad("idNumber") || undefined}
            />
            {bad("idNumber") && (
              <span className="errmsg">
                {t(idType === "nric" ? "idNumberErr_nric" : "idNumberErr_passport")}
              </span>
            )}
            {keepsId && !bad("idNumber") && <span className="help">{t("idNumberKeep")}</span>}
          </label>
        </div>
        <div className="grid2">
          {text("phone", t("phone"), phone, setPhone, {
            error: t("phoneErr"),
            type: "tel",
            inputMode: "tel",
          })}
          {text("email", t("email"), email, setEmail, {
            error: t("renterEmailErr"),
            optional: true,
            type: "email",
            inputMode: "email",
          })}
        </div>
        <div className="grid2">
          {text("nationality", t("nationality"), nationality, setNationality, { optional: true })}
          {text("employer", t("employer"), employer, setEmployer, { optional: true })}
        </div>
        <div className="grid2">
          {text("emergencyName", t("emergencyName"), emergencyName, setEmergencyName, { optional: true })}
          {text("emergencyPhone", t("emergencyPhone"), emergencyPhone, setEmergencyPhone, {
            error: t("phoneErr"),
            optional: true,
            type: "tel",
            inputMode: "tel",
          })}
        </div>
        <label className="field">
          <span>
            {t("notes")}
            {optional}
          </span>
          <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </label>
        <div className="btns">
          <button className="btn" type="submit" disabled={save.isPending}>
            {save.isPending && <span className="spin" aria-hidden="true" />}
            {t("save")}
          </button>
          {cancel}
        </div>
      </form>
    </>
  );
}
