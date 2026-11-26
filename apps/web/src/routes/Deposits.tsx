import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  DEPOSIT_TYPES,
  type DepositType,
  businessDate,
  formatDate,
  formatRM,
  parseRM,
} from "@unitkeeper/shared";
import { Plus } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { type Deposit, type Tenancy, tenanciesApi, tenanciesKey } from "../api/tenancies.ts";
import { FormError } from "../components/AuthShell.tsx";
import { errorMessage, fieldFailed } from "../lib/errors.ts";

/** RM text for a form field from sen: 360000 → "3600.00". */
const rmText = (sen: number | null) => (sen === null ? "" : (sen / 100).toFixed(2));

/**
 * US-15 (FR-TEN-010): the tenancy's deposits as separate entries, each with its own note, and at move-out what
 * was refunded. Recorded only: no total, balance or deduction is shown anywhere (BR-09). Admin only (CR-006),
 * like the whole tenancy page. Closed tenancies too: refunds are usually settled after the renter leaves.
 */
export function Deposits({ tenancy }: { tenancy: Tenancy }) {
  const { t } = useTranslation();
  // "new", a deposit's id, or nothing: one form open at a time, and no other button meanwhile, so nothing typed is
  // lost by opening another form.
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <section className="section">
      <div className="sechead">
        <h3>{t("deposits")}</h3>
        {editing === null && (
          <button type="button" className="btn secondary small" onClick={() => setEditing("new")}>
            <Plus size={14} strokeWidth={1.5} aria-hidden="true" />
            {t("addDeposit")}
          </button>
        )}
      </div>
      {editing === "new" && <DepositForm tenancyId={tenancy.id} done={() => setEditing(null)} />}
      <div className="card list">
        {tenancy.deposits.length === 0 && <p className="row help">{t("noDeposits")}</p>}
        {tenancy.deposits.map((d) =>
          editing === d.id ? (
            <div key={d.id} className="row">
              <DepositForm tenancyId={tenancy.id} deposit={d} done={() => setEditing(null)} />
            </div>
          ) : (
            <div key={d.id} className="row">
              <span className="grow">
                <span className="l1">{`${t(`deposit_${d.type}`)} · ${formatRM(d.amountReceivedSen)}`}</span>
                <span className="l2 wrap">
                  {[
                    d.receivedOn && t("receivedOn", { date: formatDate(d.receivedOn) }),
                    d.note && `“${d.note}”`,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                {d.refundedAmountSen !== null && (
                  <span className="l2 wrap">
                    {[
                      d.refundedOn
                        ? t("refundedOn", {
                            amount: formatRM(d.refundedAmountSen),
                            date: formatDate(d.refundedOn),
                          })
                        : t("refunded", { amount: formatRM(d.refundedAmountSen) }),
                      d.refundNote && `“${d.refundNote}”`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                )}
              </span>
              {editing === null && (
                <span className="end">
                  <button
                    type="button"
                    className="btn secondary small"
                    aria-label={t("editDeposit", { type: t(`deposit_${d.type}`) })}
                    onClick={() => setEditing(d.id)}
                  >
                    {t("edit")}
                  </button>
                </span>
              )}
            </div>
          ),
        )}
      </div>
    </section>
  );
}

/** Adds an entry, or edits one: an existing entry also has the refund fields (recorded at move-out). */
function DepositForm({
  tenancyId,
  deposit,
  done,
}: {
  tenancyId: string;
  deposit?: Deposit;
  done: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [type, setType] = useState<DepositType | "">(deposit?.type ?? "");
  const [amount, setAmount] = useState(rmText(deposit?.amountReceivedSen ?? null));
  const [receivedOn, setReceivedOn] = useState(deposit?.receivedOn ?? "");
  const [note, setNote] = useState(deposit?.note ?? "");
  const [refunded, setRefunded] = useState(rmText(deposit?.refundedAmountSen ?? null));
  const [refundedOn, setRefundedOn] = useState(deposit?.refundedOn ?? "");
  const [refundNote, setRefundNote] = useState(deposit?.refundNote ?? "");
  const refundedSen = refunded.trim() === "" ? null : parseRM(refunded);
  // Typed but not an amount: never sent (it would arrive as null and quietly clear the refund).
  const badRefund = refunded.trim() !== "" && refundedSen === null;
  const save = useMutation({
    mutationFn: () => {
      const input = {
        type: type as DepositType,
        amountReceivedSen: parseRM(amount) ?? Number.NaN,
        receivedOn: receivedOn || null,
        note,
        ...(deposit && {
          refundedAmountSen: refunded.trim() === "" ? null : (refundedSen ?? Number.NaN),
          refundedOn: refundedOn || null,
          refundNote,
        }),
      };
      return deposit
        ? tenanciesApi.updateDeposit(deposit.id, input)
        : tenanciesApi.addDeposit(tenancyId, input);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: tenanciesKey });
      done();
    },
  });
  const refundNeedsAmount = fieldFailed(save.error, "refundedAmountSen");
  // FR-TEN-010: recorded once it has happened, so never a date after today (the API refuses it too).
  const today = businessDate(new Date());
  const receivedLate = !!receivedOn && receivedOn > today;
  const refundedLate = !!refundedOn && refundedOn > today;
  return (
    <form
      className="card pad stack action-form grow"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        if (!receivedLate && !refundedLate) save.mutate();
      }}
    >
      {save.error && !refundNeedsAmount && <FormError>{errorMessage(t, save.error)}</FormError>}
      <div className="grid2">
        <label className="field">
          {t("depositType")}
          <select value={type} onChange={(e) => setType(e.target.value as DepositType)}>
            <option value="">{t("chooseStatus")}</option>
            {DEPOSIT_TYPES.map((x) => (
              <option key={x} value={x}>
                {t(`deposit_${x}`)}
              </option>
            ))}
          </select>
        </label>
        <label className={`field ${amount && parseRM(amount) === null ? "err" : ""}`}>
          {t("amountReceived")}
          <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </label>
      </div>
      <label className={`field ${receivedLate ? "err" : ""}`}>
        <span>
          {t("dateReceived")}
          <span className="t3"> · {t("optional")}</span>
        </span>
        <input type="date" value={receivedOn} max={today} onChange={(e) => setReceivedOn(e.target.value)} />
        {receivedLate && <span className="errmsg">{t("paidOnFuture")}</span>}
      </label>
      <label className="field">
        <span>
          {t("note")}
          <span className="t3"> · {t("optional")}</span>
        </span>
        <input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
      </label>
      {deposit && (
        <>
          <p className="help">{t("refundHelp")}</p>
          <div className="grid2">
            <label className={`field ${refundNeedsAmount || badRefund ? "err" : ""}`}>
              {t("amountRefunded")}
              <input inputMode="decimal" value={refunded} onChange={(e) => setRefunded(e.target.value)} />
              {refundNeedsAmount && <span className="errmsg">{t("refundAmountErr")}</span>}
            </label>
            <label className={`field ${refundedLate ? "err" : ""}`}>
              {t("refundDate")}
              <input
                type="date"
                value={refundedOn}
                max={today}
                onChange={(e) => setRefundedOn(e.target.value)}
              />
              {refundedLate && <span className="errmsg">{t("paidOnFuture")}</span>}
            </label>
          </div>
          <label className="field">
            <span>
              {t("refundNote")}
              <span className="t3"> · {t("optional")}</span>
            </span>
            <input value={refundNote} maxLength={500} onChange={(e) => setRefundNote(e.target.value)} />
          </label>
        </>
      )}
      <div className="btns">
        <button
          type="submit"
          className="btn"
          disabled={save.isPending || !type || parseRM(amount) === null || badRefund}
        >
          {t("saveDeposit")}
        </button>
        <button type="button" className="btn secondary" onClick={done}>
          {t("cancel")}
        </button>
      </div>
    </form>
  );
}
