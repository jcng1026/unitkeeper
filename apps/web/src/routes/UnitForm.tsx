import { useMutation, useQueryClient } from "@tanstack/react-query";
import { FURNISHINGS, UNIT_TYPES, parseRM } from "@unitkeeper/shared";
import { ChevronLeft } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { type Unit, portfolioApi, portfolioKey, useProperties, useUnit } from "../api/properties.ts";
import { FormError } from "../components/AuthShell.tsx";
import { DeleteRecord } from "../components/Confirmable.tsx";
import { ApiError } from "../api/client.ts";
import { errorMessage } from "../lib/errors.ts";

/** FR-PROP-002: add a unit (/units/new?propertyId=) or edit one (/units/:id/edit). Admin only. */
export function UnitForm() {
  const { t } = useTranslation();
  const id = useParams().id;
  const unit = useUnit(id ?? "");
  if (id && unit.isPending) return <p className="help">{t("loading")}</p>;
  // isError too: if the unit is gone, the cached copy is still there but the refetch says 404.
  if (id && (unit.isError || !unit.data)) {
    return (
      <div className="card empty-state">
        <p>{t("notFoundUnit")}</p>
      </div>
    );
  }
  return <UnitFormFields key={id ?? "new"} existing={id ? unit.data : undefined} />;
}

/** Whole number from a text box, or null when empty; NaN marks "typed, but not a whole number". */
const toCount = (text: string) =>
  text.trim() === "" ? null : /^\d+$/.test(text.trim()) ? Number(text) : Number.NaN;

function UnitFormFields({ existing }: { existing?: Unit }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const notice = (useLocation().state as { notice?: string } | null)?.notice;
  const [params] = useSearchParams();
  const properties = useProperties();
  const [propertyId, setPropertyId] = useState(existing?.propertyId ?? params.get("propertyId") ?? "");
  const [unitNumber, setUnitNumber] = useState(existing?.unitNumber ?? "");
  const [floor, setFloor] = useState(existing?.floor ?? "");
  const [type, setType] = useState<string>(existing?.type ?? "");
  const [bedrooms, setBedrooms] = useState(existing?.bedrooms?.toString() ?? "");
  const [bathrooms, setBathrooms] = useState(existing?.bathrooms?.toString() ?? "");
  const [builtUp, setBuiltUp] = useState(existing?.builtUpSqft?.toString() ?? "");
  const [furnishing, setFurnishing] = useState<string>(existing?.furnishing ?? "");
  const [rent, setRent] = useState(
    existing?.askingRentSen != null ? (existing.askingRentSen / 100).toFixed(2) : "",
  );
  const [notes, setNotes] = useState(existing?.notes ?? "");
  const [local, setLocal] = useState<Record<string, boolean>>({});

  const fields = () => ({
    unitNumber: unitNumber.trim(),
    floor: floor.trim() || null,
    type: (type || null) as Unit["type"],
    bedrooms: toCount(bedrooms),
    bathrooms: toCount(bathrooms),
    builtUpSqft: toCount(builtUp),
    furnishing: (furnishing || null) as Unit["furnishing"],
    askingRentSen: rent.trim() === "" ? null : parseRM(rent),
    notes: notes.trim() || null,
  });

  const save = useMutation({
    mutationFn: () =>
      existing
        ? portfolioApi.updateUnit(existing.id, fields())
        : portfolioApi.createUnit({ propertyId, ...fields() }),
    onSuccess: async ({ unit }) => {
      await queryClient.invalidateQueries({ queryKey: portfolioKey });
      navigate(`/units/${unit.id}`, { replace: true });
    },
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const f = fields();
    const next = {
      propertyId: !existing && !propertyId,
      unitNumber: !f.unitNumber,
      bedrooms: Number.isNaN(f.bedrooms),
      bathrooms: Number.isNaN(f.bathrooms),
      builtUpSqft: Number.isNaN(f.builtUpSqft) || f.builtUpSqft === 0,
      askingRentSen: rent.trim() !== "" && f.askingRentSen === null,
    };
    setLocal(next);
    if (!Object.values(next).some(Boolean)) save.mutate();
  }

  const taken = save.error instanceof ApiError && save.error.code === "UNIT_NUMBER_TAKEN";
  const err = (key: string, message: string) =>
    local[key] ? <span className="errmsg">{message}</span> : null;
  const optional = <span className="t3"> · {t("optional")}</span>;
  const back = existing ? `/units/${existing.id}` : "/units";

  return (
    <>
      <Link to={back} className="text-link back-link">
        <ChevronLeft size={16} strokeWidth={1.5} aria-hidden="true" />
        {existing ? existing.unitNumber : t("units")}
      </Link>
      <div className="pagehead">
        <h2>{existing ? t("editUnit") : t("addUnit")}</h2>
      </div>
      {notice && (
        <p className="note" role="status">
          {notice}
        </p>
      )}
      <form noValidate onSubmit={onSubmit} className="card stack form-card narrow">
        {save.error && !taken && <FormError>{errorMessage(t, save.error)}</FormError>}
        {!existing && (
          <label className={`field ${local.propertyId ? "err" : ""}`}>
            {t("property")}
            <select value={propertyId} onChange={(e) => setPropertyId(e.target.value)}>
              <option value="">—</option>
              {properties.data?.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            {err("propertyId", t("propertyErr"))}
          </label>
        )}
        <label className={`field ${local.unitNumber || taken ? "err" : ""}`}>
          {t("unitNo")}
          <input
            className="mono"
            value={unitNumber}
            onChange={(e) => setUnitNumber(e.target.value)}
            placeholder="B-12-3"
            autoCapitalize="characters"
          />
          {err("unitNumber", t("unitNoErr"))}
          {taken && <span className="errmsg">{errorMessage(t, save.error)}</span>}
        </label>
        <div className="grid2">
          <label className="field">
            <span>
              {t("floor")}
              {optional}
            </span>
            <input value={floor} onChange={(e) => setFloor(e.target.value)} />
          </label>
          <label className="field">
            <span>
              {t("unitType")}
              {optional}
            </span>
            <select value={type} onChange={(e) => setType(e.target.value)}>
              <option value="">—</option>
              {UNIT_TYPES.map((v) => (
                <option key={v} value={v}>
                  {t(`type_${v}`)}
                </option>
              ))}
            </select>
          </label>
          <label className={`field ${local.bedrooms ? "err" : ""}`}>
            <span>
              {t("bedrooms")}
              {optional}
            </span>
            <input inputMode="numeric" value={bedrooms} onChange={(e) => setBedrooms(e.target.value)} />
            {err("bedrooms", t("wholeNumberErr"))}
          </label>
          <label className={`field ${local.bathrooms ? "err" : ""}`}>
            <span>
              {t("bathrooms")}
              {optional}
            </span>
            <input inputMode="numeric" value={bathrooms} onChange={(e) => setBathrooms(e.target.value)} />
            {err("bathrooms", t("wholeNumberErr"))}
          </label>
          <label className={`field ${local.builtUpSqft ? "err" : ""}`}>
            <span>
              {t("builtUp")}
              {optional}
            </span>
            <input inputMode="numeric" value={builtUp} onChange={(e) => setBuiltUp(e.target.value)} />
            {err("builtUpSqft", t("wholeNumberErr"))}
          </label>
          <label className="field">
            <span>
              {t("furnishing")}
              {optional}
            </span>
            <select value={furnishing} onChange={(e) => setFurnishing(e.target.value)}>
              <option value="">—</option>
              {FURNISHINGS.map((v) => (
                <option key={v} value={v}>
                  {t(`furn_${v}`)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className={`field ${local.askingRentSen ? "err" : ""}`}>
          <span>
            {t("askingRent")}
            {optional}
          </span>
          <input
            className="mono"
            inputMode="decimal"
            value={rent}
            onChange={(e) => setRent(e.target.value)}
            placeholder="1,800.00"
          />
          {err("askingRentSen", t("amountErr"))}
        </label>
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
          <Link className="btn secondary" to={back}>
            {t("cancel")}
          </Link>
        </div>
      </form>
      {existing && (
        <DeleteRecord
          label={t("deleteUnit")}
          help={t("deleteUnitHelp")}
          confirmLabel={t("deleteUnitConfirm", { name: existing.unitNumber })}
          remove={() => portfolioApi.deleteUnit(existing.id)}
          onDeleted={async () => {
            navigate("/units", { replace: true });
            await queryClient.invalidateQueries({ queryKey: portfolioKey });
          }}
        />
      )}
    </>
  );
}
