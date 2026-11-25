import type { PaymentInput } from "@unitkeeper/shared";
import { api } from "./client.ts";
import type { Payment, RentPeriod } from "./tenancies.ts";

/** A rent month as a payment change returns it: its state, without the payment list. */
export type RentMonth = Omit<RentPeriod, "payments">;

/** US-20 (FR-RENT-003 to -006, FR-DOC-014). Admin only (CR-006). */
export const paymentsApi = {
  /**
   * `key` is made once per submit (api.md §1): sending it again after a lost answer gets the first payment back.
   * 422 OVERPAYMENT { remainingSen } until `confirmOverpayment` is set.
   */
  record: (monthId: string, input: PaymentInput, key: string) =>
    api<{ payment: Payment; rentPeriod: RentMonth }>("POST", `/rent-periods/${monthId}/payments`, input, {
      "idempotency-key": key,
    }),
  void: (paymentId: string, reason: string) =>
    api<{ payment: Payment; rentPeriod: RentMonth }>("POST", `/payments/${paymentId}/void`, { reason }),
  /** The receipt photo itself (JPEG or PNG, prepared like any photo). */
  receipt: (paymentId: string, photo: Blob) =>
    api<{ payment: Payment }>("POST", `/payments/${paymentId}/receipt`, photo),
};
