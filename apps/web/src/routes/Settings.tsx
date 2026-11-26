import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Settings as SettingsSchema, type Settings } from "@unitkeeper/shared";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { settingsApi, settingsKey, useSettings } from "../api/settings.ts";
import { FormError } from "../components/AuthShell.tsx";
import { errorMessage } from "../lib/errors.ts";

/**
 * US-34 (FR-SET-001/002): when the daily reminders and digest go out, and how early the rent and renewal
 * reminders come. Admins only. A change applies from the next daily run and is recorded in the audit log.
 */
export function SettingsPage() {
  const { t } = useTranslation();
  const settings = useSettings();
  if (settings.isPending) return <p className="help">{t("loading")}</p>;
  if (settings.isError) return <FormError>{errorMessage(t, settings.error)}</FormError>;
  // Filled once from what is saved; after a save the boxes already hold the new values.
  return <SettingsForm saved={settings.data} />;
}

type Field = Exclude<keyof Settings, "runTime">;
/** Each number field with its allowed range (packages/shared Settings), for the hint and the error. */
const NUMBERS: { key: Field; label: string; min: number; max: number; unit: "days" | "years" }[] = [
  { key: "rentLeadDays", label: "settingsLead", min: 1, max: 28, unit: "days" },
  { key: "renewalLeadDays", label: "settingsRenew", min: 14, max: 180, unit: "days" },
  { key: "retentionYears", label: "settingsRetain", min: 1, max: 20, unit: "years" },
];

function SettingsForm({ saved }: { saved: Settings }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [runTime, setRunTime] = useState(saved.runTime);
  const [numbers, setNumbers] = useState<Record<Field, string>>({
    rentLeadDays: String(saved.rentLeadDays),
    renewalLeadDays: String(saved.renewalLeadDays),
    retentionYears: String(saved.retentionYears),
  });
  const [invalid, setInvalid] = useState<Set<string>>(new Set());
  const [done, setDone] = useState(false);

  const save = useMutation({
    mutationFn: settingsApi.save,
    onSuccess: (next) => {
      queryClient.setQueryData(settingsKey, next);
      setDone(true);
    },
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    setDone(false);
    const toNumber = (text: string) => (/^\d+$/.test(text.trim()) ? Number(text) : Number.NaN);
    const candidate = {
      runTime,
      rentLeadDays: toNumber(numbers.rentLeadDays),
      renewalLeadDays: toNumber(numbers.renewalLeadDays),
      retentionYears: toNumber(numbers.retentionYears),
    };
    const parsed = SettingsSchema.safeParse(candidate);
    const bad = new Set(parsed.success ? [] : parsed.error.issues.map((i) => String(i.path[0])));
    setInvalid(bad);
    if (parsed.success) save.mutate(parsed.data);
  }

  return (
    <>
      <div className="pagehead">
        <h2 className="title-in-bar">{t("settings")}</h2>
      </div>
      <form noValidate onSubmit={onSubmit} className="card stack form-card narrow">
        {save.error && <FormError>{errorMessage(t, save.error)}</FormError>}
        <label className={`field ${invalid.has("runTime") ? "err" : ""}`}>
          {t("settingsRun")}
          <input
            className="mono"
            type="time"
            value={runTime}
            onChange={(e) => {
              setRunTime(e.target.value);
              setDone(false);
            }}
            aria-describedby="run-time-help"
          />
          <span className="help" id="run-time-help">
            {t("settingsRunHelp")}
          </span>
          {invalid.has("runTime") && <span className="errmsg">{t("settingsRunErr")}</span>}
        </label>
        {NUMBERS.map((f) => (
          <label key={f.key} className={`field ${invalid.has(f.key) ? "err" : ""}`}>
            {t(f.label)}
            <input
              className="mono"
              inputMode="numeric"
              value={numbers[f.key]}
              onChange={(e) => {
                setNumbers({ ...numbers, [f.key]: e.target.value });
                setDone(false);
              }}
            />
            {invalid.has(f.key) && (
              <span className="errmsg">
                {t(f.unit === "days" ? "settingsDaysErr" : "settingsYearsErr", { min: f.min, max: f.max })}
              </span>
            )}
          </label>
        ))}
        {done && (
          <p className="note" role="status">
            {t("settingsSaved")}
          </p>
        )}
        <div className="btns">
          <button className="btn" type="submit" disabled={save.isPending}>
            {save.isPending && <span className="spin" aria-hidden="true" />}
            {t("save")}
          </button>
        </div>
      </form>
    </>
  );
}
