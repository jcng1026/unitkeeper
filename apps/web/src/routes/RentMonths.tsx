import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  PAYMENT_METHODS,
  type PaymentMethod,
  type RentMonthState,
  businessDate,
  formatDate,
  formatRM,
  parseRM,
  rentMonthState,
} from "@unitkeeper/shared";
import type { TFunction } from "i18next";
import { ChevronDown, ChevronRight, Plus, Receipt } from "lucide-react";
import { type FormEvent, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError } from "../api/client.ts";
import { paymentsApi } from "../api/payments.ts";
import { photoUrl } from "../api/photos.ts";
import { portfolioKey } from "../api/properties.ts";
import { type Payment, type RentPeriod, tenanciesKey } from "../api/tenancies.ts";
import { FormError } from "../components/AuthShell.tsx";
import { errorMessage, fieldFailed } from "../lib/errors.ts";
import { PhotoPrepError, preparePhoto } from "../lib/photos.ts";

/** US-21 (FR-RENT-005/007): a month's status in words: "Overdue, 3 days", "Partly paid", "Paid". */
export function rentStatusText(t: TFunction, m: Pick<RentMonthState, "status" | "daysOverdue">) {
  const status = t(`rent_${m.status}`);
  return m.status === "overdue" ? `${status} · ${t("dayCount", { count: m.daysOverdue })}` : status;
}

export function RentStatus({ month }: { month: Pick<RentMonthState, "status" | "daysOverdue"> }) {
  const { t } = useTranslation();
  return <span className={`rent-status st-${month.status}`}>{rentStatusText(t, month)}</span>;
}

/**
 * A key made once per payment form (api.md §1): a submit sent again after a lost answer gets the same payment
 * back instead of a second one. getRandomValues also works over plain HTTP, unlike randomUUID.
 */
const newKey = () =>
  `pay-${Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("")}`;

/** After any payment change: the tenancy (its months) and the Units list (its "next due") are fetched again. */
function useRefresh() {
  const queryClient = useQueryClient();
  return async () => {
    await queryClient.invalidateQueries({ queryKey: tenanciesKey });
    await queryClient.invalidateQueries({ queryKey: portfolioKey });
  };
}

/**
 * US-20/21: one rent month in the schedule: its due date, status and amount. Tap to open its payments, record
 * one, void one entered in error, or add a receipt photo. Admin only, like the tenancy page (CR-006).
 */
export function RentMonthRow({
  month,
  open,
  onToggle,
}: {
  month: RentPeriod;
  open: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  const showPaid = month.paidSen > 0 && (month.status === "partial" || month.status === "overdue");
  return (
    <div className={`rent-month ${month.cancelledAt ? "cancelled" : ""}`}>
      <button type="button" className="row link" aria-expanded={open} onClick={onToggle}>
        {open ? (
          <ChevronDown size={16} strokeWidth={1.5} aria-hidden="true" />
        ) : (
          <ChevronRight size={16} strokeWidth={1.5} aria-hidden="true" />
        )}
        <span className="grow">
          <span className="l1">{formatDate(month.dueDate)}</span>
          <span className="l2 meta">
            <span>{t("periodN", { n: month.periodNo })}</span>
            {month.isMigrated ? (
              <span>{t("paidBefore")}</span>
            ) : month.cancelledAt ? (
              <span>{t("periodCancelled")}</span>
            ) : (
              <RentStatus month={month} />
            )}
            {showPaid && (
              <span>
                {t("paidOfAmount", { paid: formatRM(month.paidSen), amount: formatRM(month.amountSen) })}
              </span>
            )}
          </span>
        </span>
        <span className="end mono">{formatRM(month.amountSen)}</span>
      </button>
      {open && <RentMonthPanel month={month} />}
    </div>
  );
}

function RentMonthPanel({ month }: { month: RentPeriod }) {
  const { t } = useTranslation();
  const [recording, setRecording] = useState(false);
  // Nothing owed (paid, cancelled, paid before UnitKeeper): no Record payment; an overpayment goes on an owed month.
  const canRecord = !month.cancelledAt && !month.isMigrated && month.status !== "paid";
  return (
    <div className="rent-panel">
      {month.isMigrated && <p className="help">{t("paidBeforeNote")}</p>}
      {month.payments.length === 0 && !month.isMigrated && <p className="help">{t("noPaymentsYet")}</p>}
      {month.payments.length > 0 && (
        <ul className="payments">
          {month.payments.map((p) => (
            <PaymentRow key={p.id} payment={p} />
          ))}
        </ul>
      )}
      {canRecord &&
        (recording ? (
          <PaymentForm month={month} done={() => setRecording(false)} />
        ) : (
          <button type="button" className="btn small" onClick={() => setRecording(true)}>
            <Plus size={14} strokeWidth={1.5} aria-hidden="true" />
            {t("recordPayment")}
          </button>
        ))}
    </div>
  );
}

function PaymentRow({ payment: p }: { payment: Payment }) {
  const { t } = useTranslation();
  const refresh = useRefresh();
  const [voiding, setVoiding] = useState(false);
  const [reason, setReason] = useState("");
  const [receiptError, setReceiptError] = useState<string | null>(null);
  const voidIt = useMutation({
    mutationFn: () => paymentsApi.void(p.id, reason.trim()),
    onSuccess: refresh,
  });
  const receipt = useMutation({
    mutationFn: async (file: File) => paymentsApi.receipt(p.id, await preparePhoto(file)),
    onSuccess: refresh,
    onError: (err) =>
      setReceiptError(err instanceof PhotoPrepError ? t(`err_${err.code}`) : errorMessage(t, err)),
  });
  const method = p.method === "other" && p.methodNote ? p.methodNote : t(`method_${p.method}`);
  return (
    <li className={p.voidedAt ? "voided" : ""}>
      <div className="payment-line">
        <span className="grow">
          <span className="l1">
            {formatDate(p.paidOn)} · {method}
          </span>
          <span className="l2 meta">
            {p.reference && <span className="mono">{p.reference}</span>}
            <span>{t("recordedBy", { name: p.recordedBy })}</span>
          </span>
        </span>
        <span className="end mono">{formatRM(p.amountSen)}</span>
      </div>
      {p.voidedAt && (
        <p className="help">{t("voidedBy", { name: p.voidedBy ?? "", reason: p.voidReason ?? "" })}</p>
      )}
      {!p.voidedAt && (
        <div className="btns payment-actions">
          {p.receiptFileId ? (
            <a
              className="text-link"
              href={photoUrl(p.receiptFileId)}
              target="_blank"
              rel="noopener noreferrer"
            >
              <Receipt size={14} strokeWidth={1.5} aria-hidden="true" />
              {t("receipt")}
            </a>
          ) : (
            <label className={`text-link ${receipt.isPending ? "busy" : ""}`}>
              <Receipt size={14} strokeWidth={1.5} aria-hidden="true" />
              {receipt.isPending ? t("uploading") : t("addReceipt")}
              <input
                type="file"
                accept="image/jpeg,image/png,image/heic,image/heif,.heic,.heif"
                className="sr-only"
                disabled={receipt.isPending}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  setReceiptError(null);
                  if (file) receipt.mutate(file);
                }}
              />
            </label>
          )}
          <button
            type="button"
            className="text-link"
            aria-expanded={voiding}
            onClick={() => setVoiding((v) => !v)}
          >
            {t("voidPayment")}
          </button>
        </div>
      )}
      {receiptError && <FormError>{receiptError}</FormError>}
      {voiding && !p.voidedAt && (
        <form
          className="confirm-box"
          onSubmit={(e) => {
            e.preventDefault();
            if (reason.trim()) voidIt.mutate();
          }}
        >
          <p className="warn-text">{t("voidHelp")}</p>
          <label className="field">
            {t("voidReason")}
            <input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} />
          </label>
          {voidIt.error && <FormError>{errorMessage(t, voidIt.error)}</FormError>}
          <div className="btns">
            <button type="submit" className="btn danger" disabled={!reason.trim() || voidIt.isPending}>
              {t("voidConfirm")}
            </button>
            <button type="button" className="btn secondary" onClick={() => setVoiding(false)}>
              {t("cancel")}
            </button>
          </div>
        </form>
      )}
    </li>
  );
}

/**
 * FR-RENT-003/004: record a payment. The amount starts at what is still owed; the date at today (never later).
 * "After this: Paid" previews the result with the same rule the API uses (TC-RENT-005.11). More than is owed is
 * allowed once confirmed. A receipt photo, if chosen, goes up right after the payment is saved.
 */
function PaymentForm({ month, done }: { month: RentPeriod; done: () => void }) {
  const { t } = useTranslation();
  const refresh = useRefresh();
  const today = businessDate(new Date());
  const [amount, setAmount] = useState(month.remainingSen > 0 ? (month.remainingSen / 100).toFixed(2) : "");
  const [paidOn, setPaidOn] = useState(today);
  const [method, setMethod] = useState<PaymentMethod | "">("");
  const [methodNote, setMethodNote] = useState("");
  const [reference, setReference] = useState("");
  const [receipt, setReceipt] = useState<File | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const key = useRef(newKey());
  const amountSen = parseRM(amount);
  const after =
    amountSen === null ? null : rentMonthState({ ...month, paidSen: month.paidSen + amountSen }, today);

  const save = useMutation({
    mutationFn: async (confirmOverpayment: boolean) => {
      const { payment } = await paymentsApi.record(
        month.id,
        {
          amountSen: amountSen ?? Number.NaN,
          paidOn,
          method: method as PaymentMethod,
          methodNote: method === "other" ? methodNote : null,
          reference,
          ...(confirmOverpayment ? { confirmOverpayment: true } : {}),
        },
        key.current,
      );
      if (receipt) await paymentsApi.receipt(payment.id, await preparePhoto(receipt));
    },
    onSuccess: async () => {
      await refresh();
      done();
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === "OVERPAYMENT")
        setOver(Number(err.details?.remainingSen ?? 0));
    },
  });
  const bad = (path: string) => fieldFailed(save.error, path);
  const future = paidOn > today;
  const valid =
    amountSen !== null &&
    amountSen > 0 &&
    !!paidOn &&
    !future &&
    !!method &&
    (method !== "other" || !!methodNote.trim());
  const shownError =
    save.error && !(save.error instanceof ApiError && save.error.code === "OVERPAYMENT") ? save.error : null;

  return (
    <form
      className="card pad stack payment-form"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        setOver(null);
        if (valid) save.mutate(false);
      }}
    >
      <h4>{t("recordPaymentFor", { date: formatDate(month.dueDate) })}</h4>
      {shownError && <FormError>{errorMessage(t, shownError)}</FormError>}
      <div className="grid2">
        <label className={`field ${amount && amountSen === null ? "err" : ""}`}>
          {t("amountPaid")}
          <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </label>
        <label className={`field ${future || bad("paidOn") ? "err" : ""}`}>
          {t("datePaid")}
          <input type="date" value={paidOn} max={today} onChange={(e) => setPaidOn(e.target.value)} />
          {(future || bad("paidOn")) && <span className="errmsg">{t("paidOnFuture")}</span>}
        </label>
      </div>
      <label className="field">
        {t("paymentMethod")}
        <select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod | "")}>
          <option value="">{t("chooseStatus")}</option>
          {PAYMENT_METHODS.map((m) => (
            <option key={m} value={m}>
              {t(`method_${m}`)}
            </option>
          ))}
        </select>
      </label>
      {method === "other" && (
        <label className={`field ${bad("methodNote") ? "err" : ""}`}>
          {t("methodNote")}
          <input value={methodNote} maxLength={200} onChange={(e) => setMethodNote(e.target.value)} />
        </label>
      )}
      <label className="field">
        <span>
          {t("reference")}
          <span className="t3"> · {t("optional")}</span>
        </span>
        <input value={reference} maxLength={100} onChange={(e) => setReference(e.target.value)} />
      </label>
      <label className="field">
        <span>
          {t("receiptPhoto")}
          <span className="t3"> · {t("optional")}</span>
        </span>
        <input
          type="file"
          accept="image/jpeg,image/png,image/heic,image/heif,.heic,.heif"
          onChange={(e) => setReceipt(e.target.files?.[0] ?? null)}
        />
      </label>
      {after && valid && (
        <p className="help" role="status">
          {t("willBe", { status: rentStatusText(t, after) })}
        </p>
      )}
      {over !== null && (
        <div className="confirm-box">
          <p className="warn-text">{t("overpaymentWarn", { remaining: formatRM(over) })}</p>
          <div className="btns">
            <button type="button" className="btn" disabled={save.isPending} onClick={() => save.mutate(true)}>
              {t("recordAnyway")}
            </button>
            <button type="button" className="btn secondary" onClick={() => setOver(null)}>
              {t("cancel")}
            </button>
          </div>
        </div>
      )}
      <div className="btns">
        <button type="submit" className="btn" disabled={!valid || save.isPending}>
          {save.isPending && <span className="spin" aria-hidden="true" />}
          {t("savePayment")}
        </button>
        <button type="button" className="btn secondary" onClick={done}>
          {t("cancel")}
        </button>
      </div>
    </form>
  );
}
