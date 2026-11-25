import { type Action, IdParams, PaymentInput, PaymentVoid } from "@unitkeeper/shared";
import type { FastifyInstance, preHandlerAsyncHookHandler } from "fastify";
import { z } from "zod";
import { mediaType } from "../../lib/media-type.ts";
import { MAX_PHOTO_BYTES } from "../photos/service.ts";
import { type PaymentDeps, addReceipt, recordPayment, voidPayment } from "./service.ts";

interface RouteDeps extends PaymentDeps {
  requirePermission: (action: Action) => preHandlerAsyncHookHandler;
}

/** api.md §1: an optional key the phone makes once per submit, so a retried request never records twice. */
const IdempotencyKey = z.string().trim().min(8).max(100).optional();

/**
 * US-20 Record a payment (FR-RENT-003 to -006, FR-DOC-014). Admin only (CR-006): an Agent gets the same 404 as for
 * a month that doesn't exist, and the attempt is audited. The month's new status comes back with every change.
 */
export function paymentRoutes(app: FastifyInstance, deps: RouteDeps) {
  const admin = { preHandler: deps.requirePermission("payment:manage") };

  // 201 { payment, rentPeriod }; 400 a future date or a bad field; 422 OVERPAYMENT { remainingSen } unless
  // confirmOverpayment; 409 PERIOD_CANCELLED, PERIOD_PAID_BEFORE, IDEMPOTENCY_KEY_REUSED.
  app.post("/api/v1/rent-periods/:id/payments", admin, async (request, reply) => {
    const { id } = IdParams.parse(request.params);
    const input = PaymentInput.parse(request.body);
    const key = IdempotencyKey.parse(request.headers["idempotency-key"]);
    reply.code(201);
    return await recordPayment(deps, request.auth?.id ?? "", id, input, key, request);
  });

  // FR-RENT-006: { reason } → { payment, rentPeriod }; 409 ALREADY_VOIDED.
  app.post("/api/v1/payments/:id/void", admin, async (request) => {
    const { id } = IdParams.parse(request.params);
    const { reason } = PaymentVoid.parse(request.body);
    return await voidPayment(deps, request.auth?.id ?? "", id, reason, request);
  });

  // FR-DOC-014: the receipt photo itself as the body (image/jpeg or image/png; HEIC converted in the browser).
  app.post(
    "/api/v1/payments/:id/receipt",
    { ...admin, bodyLimit: MAX_PHOTO_BYTES },
    async (request, reply) => {
      const { id } = IdParams.parse(request.params);
      const type = mediaType(request);
      if (!Buffer.isBuffer(request.body) || (type !== "image/jpeg" && type !== "image/png")) {
        reply.code(415);
        return { error: { code: "UNSUPPORTED_MEDIA_TYPE", message: "errors.files.notImage" } };
      }
      return await addReceipt(deps, request.auth?.id ?? "", id, request.body, request);
    },
  );
}
