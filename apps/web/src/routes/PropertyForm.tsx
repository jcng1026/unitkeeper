import { useMutation, useQueryClient } from "@tanstack/react-query";
import { MY_STATES } from "@unitkeeper/shared";
import { ChevronLeft } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router";
import { type Property, portfolioApi, portfolioKey, useProperties } from "../api/properties.ts";
import { FormError } from "../components/AuthShell.tsx";
import { DeleteRecord } from "../components/Confirmable.tsx";
import { ApiError } from "../api/client.ts";
import { errorMessage, fieldFailed } from "../lib/errors.ts";

/** FR-PROP-001: add a property (/properties/new) or edit one (/properties/:id/edit). Admin only. */
export function PropertyForm() {
  const { t } = useTranslation();
  const id = useParams().id;
  const properties = useProperties();
  const existing = id ? properties.data?.find((p) => p.id === id) : undefined;

  if (id && properties.isPending) return <p className="help">{t("loading")}</p>;
  if (id && !existing) {
    return (
      <div className="card empty-state">
        <p>{t("notFoundProperty")}</p>
      </div>
    );
  }
  // Keyed by id: switching between properties starts a fresh form instead of keeping the old one's typing.
  return <PropertyFormFields key={id ?? "new"} existing={existing} />;
}

function PropertyFormFields({ existing }: { existing?: Property }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [name, setName] = useState(existing?.name ?? "");
  const [address, setAddress] = useState(existing?.address ?? "");
  const [postcode, setPostcode] = useState(existing?.postcode ?? "");
  const [city, setCity] = useState(existing?.city ?? "");
  const [state, setState] = useState(existing?.state ?? "");
  const [local, setLocal] = useState<{ name?: boolean; address?: boolean; postcode?: boolean }>({});

  const save = useMutation({
    mutationFn: () => {
      const input = {
        name: name.trim(),
        address: address.trim(),
        postcode: postcode.trim() || null,
        city: city.trim() || null,
        state: (state || null) as (typeof MY_STATES)[number] | null,
      };
      return existing ? portfolioApi.updateProperty(existing.id, input) : portfolioApi.createProperty(input);
    },
    onSuccess: async ({ property }) => {
      await queryClient.invalidateQueries({ queryKey: portfolioKey });
      // A brand-new property has no units yet: go straight to adding the first one.
      navigate(existing ? "/properties" : `/units/new?propertyId=${property.id}`, {
        replace: true,
        state: { notice: existing ? t("propertySaved") : t("propAdded", { p: property.name }) },
      });
    },
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const next = {
      name: !name.trim(),
      address: !address.trim(),
      postcode: postcode.trim() !== "" && !/^\d{5}$/.test(postcode.trim()),
    };
    setLocal(next);
    if (!next.name && !next.address && !next.postcode) save.mutate();
  }

  const nameError = local.name
    ? t("propNameErr")
    : save.error instanceof ApiError && save.error.code === "PROPERTY_EXISTS"
      ? errorMessage(t, save.error)
      : save.error && fieldFailed(save.error, "name")
        ? t("propNameErr")
        : undefined;
  return (
    <>
      <Link to="/properties" className="text-link back-link">
        <ChevronLeft size={16} strokeWidth={1.5} aria-hidden="true" />
        {t("properties")}
      </Link>
      <div className="pagehead">
        <h2>{existing ? t("editProperty") : t("addProperty")}</h2>
      </div>
      <form noValidate onSubmit={onSubmit} className="card stack form-card narrow">
        {save.error && !nameError && <FormError>{errorMessage(t, save.error)}</FormError>}
        <label className={`field ${nameError ? "err" : ""}`}>
          {t("propName")}
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Residensi Aman" />
          {nameError && <span className="errmsg">{nameError}</span>}
        </label>
        <label className={`field ${local.address ? "err" : ""}`}>
          {t("address")}
          <input
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder="Jalan Bukit Bintang"
          />
          {local.address && <span className="errmsg">{t("addressErr")}</span>}
        </label>
        <div className="grid2">
          <label className={`field ${local.postcode ? "err" : ""}`}>
            <span>
              {t("postcode")} <span className="t3">· {t("optional")}</span>
            </span>
            <input
              className="mono"
              inputMode="numeric"
              maxLength={5}
              value={postcode}
              onChange={(e) => setPostcode(e.target.value)}
              placeholder="55100"
            />
            {local.postcode && <span className="errmsg">{t("postcodeErr")}</span>}
          </label>
          <label className="field">
            <span>
              {t("city")} <span className="t3">· {t("optional")}</span>
            </span>
            <input value={city} onChange={(e) => setCity(e.target.value)} placeholder="Kuala Lumpur" />
          </label>
        </div>
        <label className="field">
          {t("stateMy")}
          <select value={state} onChange={(e) => setState(e.target.value)}>
            <option value="">—</option>
            {MY_STATES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <div className="btns">
          <button className="btn" type="submit" disabled={save.isPending}>
            {save.isPending && <span className="spin" aria-hidden="true" />}
            {t("save")}
          </button>
          <Link className="btn secondary" to="/properties">
            {t("cancel")}
          </Link>
        </div>
      </form>
      {existing && (
        <DeleteRecord
          label={t("deleteProperty")}
          help={t("deletePropertyHelp")}
          confirmLabel={t("deletePropertyConfirm", { name: existing.name })}
          remove={() => portfolioApi.deleteProperty(existing.id)}
          onDeleted={async () => {
            // Away first, so this page doesn't fetch the deleted property again.
            navigate("/properties", { replace: true, state: { notice: t("deleted") } });
            await queryClient.invalidateQueries({ queryKey: portfolioKey });
          }}
        />
      )}
    </>
  );
}
