import { sendRentReminders } from "../reminders/run.ts";
import {
  type Action,
  DepositInput,
  IdParams,
  RentAmendmentInput,
  TenancyClose,
  TenancyInput,
  TenancyRenew,
} from "@unitkeeper/shared";
import type { FastifyInstance, FastifyRequest, preHandlerAsyncHookHandler } from "fastify";
import { z } from "zod";
import {
  type TenancyDeps,
  addDeposit,
  amendRent,
  closeTenancy,
  createTenancy,
  deleteTenancy,
  getTenancy,
  listTenancies,
  renewTenancy,
  updateDeposit,
} from "./service.ts";

interface RouteDeps extends TenancyDeps {
  requirePermission: (action: Action) => preHandlerAsyncHookHandler;
  /** FR-NOT-003: notify at once about months already due (see AppOptions.remindNewTenancies). */
  remindNew: boolean;
}

/** A unit's or a renter's tenancies; one of the two is required, so the list is never "everything". */
const ListQuery = z
  .strictObject({ unitId: z.uuid().optional(), renterId: z.uuid().optional() })
  .refine((q) => Boolean(q.unitId || q.renterId), { message: "unitId or renterId" });

/**
 * US-12 Create a tenancy; US-14 close, renew and change the rent; US-15 deposits. Admin-only (CR-006): an Agent gets the same 404 as for a record that doesn't exist,
 * and the attempt is audited (FR-ACL-004, through the permission guard).
 */
/**
 * FR-NOT-003: the in-app reminders a new tenancy is already due. Never in the way of saving it: the tenancy is
 * saved by now, so a failure here is logged, and the 09:00 run sends them anyway.
 */
async function remindNow(request: FastifyRequest, deps: Pick<RouteDeps, "db" | "clock">, tenancyId: string) {
  await sendRentReminders(deps, undefined, { tenancyIds: [tenancyId] }).catch((err: unknown) =>
    request.log.error({ err, tenancyId }, "immediate rent reminder failed"),
  );
}

export function tenancyRoutes(app: FastifyInstance, deps: RouteDeps) {
  const admin = { preHandler: deps.requirePermission("tenancy:manage") };

  app.get("/api/v1/tenancies", admin, async (request) => {
    const filter = ListQuery.parse(request.query);
    return { tenancies: await listTenancies(deps, filter) };
  });

  // FR-TEN-003: 409 TENANCY_OVERLAP or UNIT_UNAVAILABLE. FR-TEN-005: a past start needs paidUpTo (400).
  app.post("/api/v1/tenancies", admin, async (request, reply) => {
    const input = TenancyInput.parse(request.body);
    const tenancy = await createTenancy(deps, request.auth?.id ?? "", input, request);
    // FR-NOT-003: an existing tenant's months already past their early-reminder day show in the app at once;
    // their emails go with the next send (within 15 minutes).
    if (deps.remindNew) await remindNow(request, deps, tenancy.id!);
    reply.code(201);
    return { tenancy };
  });

  app.get("/api/v1/tenancies/:id", admin, async (request) => {
    const { id } = IdParams.parse(request.params);
    return { tenancy: await getTenancy(deps, id) };
  });

  // US-14 (FR-TEN-006): 409 TENANCY_CLOSED (already), TENANCY_RENEWED (ending a renewed one early),
  // TENANCY_OVERLAP (a move-out past the end, into the next tenancy).
  app.post("/api/v1/tenancies/:id/close", admin, async (request) => {
    const { id } = IdParams.parse(request.params);
    const input = TenancyClose.parse(request.body);
    return { tenancy: await closeTenancy(deps, request.auth?.id ?? "", id, input, request) };
  });

  // FR-TEN-008: the new, linked tenancy. 409 TENANCY_CLOSED, ALREADY_RENEWED, and as for a new tenancy.
  app.post("/api/v1/tenancies/:id/renew", admin, async (request, reply) => {
    const { id } = IdParams.parse(request.params);
    const input = TenancyRenew.parse(request.body);
    const tenancy = await renewTenancy(deps, request.auth?.id ?? "", id, input, request);
    if (deps.remindNew) await remindNow(request, deps, tenancy.id!);
    reply.code(201);
    return { tenancy };
  });

  // FR-TEN-009: 409 TENANCY_CLOSED, MONTHS_PAID, AMENDMENT_EXISTS.
  app.post("/api/v1/tenancies/:id/amendments", admin, async (request, reply) => {
    const { id } = IdParams.parse(request.params);
    const input = RentAmendmentInput.parse(request.body);
    reply.code(201);
    return { tenancy: await amendRent(deps, request.auth?.id ?? "", id, input, request) };
  });

  // US-15 (FR-TEN-010): deposit entries, recorded as typed; nothing is totalled.
  app.post("/api/v1/tenancies/:id/deposits", admin, async (request, reply) => {
    const { id } = IdParams.parse(request.params);
    const input = DepositInput.parse(request.body);
    reply.code(201);
    return { deposit: await addDeposit(deps, request.auth?.id ?? "", id, input, request) };
  });

  app.patch("/api/v1/deposits/:id", admin, async (request) => {
    const { id } = IdParams.parse(request.params);
    const input = DepositInput.parse(request.body);
    return { deposit: await updateDeposit(deps, request.auth?.id ?? "", id, input, request) };
  });

  // CR-008: soft delete. 409 TENANCY_HAS_RENEWAL.
  app.delete(
    "/api/v1/tenancies/:id",
    { preHandler: deps.requirePermission("record:delete") },
    async (request, reply) => {
      const { id } = IdParams.parse(request.params);
      await deleteTenancy(deps, request.auth?.id ?? "", id, request);
      reply.code(204);
    },
  );
}
