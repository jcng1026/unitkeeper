import { type Action, IdParams, RenterInput, RenterUpdate } from "@unitkeeper/shared";
import type { FastifyInstance, FastifyRequest, preHandlerAsyncHookHandler } from "fastify";
import { z } from "zod";
import {
  type RenterDeps,
  createRenter,
  deleteRenter,
  getRenter,
  listRenters,
  revealIdNumber,
  updateRenter,
} from "./service.ts";

interface RouteDeps extends RenterDeps {
  requirePermission: (action: Action) => preHandlerAsyncHookHandler;
}

const ListQuery = z.strictObject({ q: z.string().trim().max(100).optional() });

const actorOf = (request: FastifyRequest) => request.auth?.id ?? "";

/**
 * US-11 Record a renter (FR-RNT-001 to -004). Every route is Admin-only (CR-006): an Agent gets the same 404 as
 * for a record that doesn't exist, and the attempt is audited (FR-ACL-004, through the permission guard).
 */
export function renterRoutes(app: FastifyInstance, deps: RouteDeps) {
  const admin = { preHandler: deps.requirePermission("renter:manage") };

  app.get("/api/v1/renters", admin, async (request) => {
    const { q } = ListQuery.parse(request.query);
    return { renters: await listRenters(deps, q) };
  });

  // FR-RNT-003: a renter with the same phone or ID is a 409 POSSIBLE_DUPLICATE listing them, unless the form
  // says "save anyway" (allowDuplicate).
  app.post("/api/v1/renters", admin, async (request, reply) => {
    const input = RenterInput.parse(request.body);
    reply.code(201);
    return { renter: await createRenter(deps, actorOf(request), input, request) };
  });

  app.get("/api/v1/renters/:id", admin, async (request) => {
    const { id } = IdParams.parse(request.params);
    return { renter: await getRenter(deps, id) };
  });

  app.patch("/api/v1/renters/:id", admin, async (request) => {
    const { id } = IdParams.parse(request.params);
    const input = RenterUpdate.parse(request.body);
    return { renter: await updateRenter(deps, actorOf(request), id, input, request) };
  });

  // FR-RNT-004: the full ID number, audited. POST, not GET: it has an effect (the audit entry) and must not be
  // cached or prefetched.
  app.post("/api/v1/renters/:id/reveal-id", admin, async (request) => {
    const { id } = IdParams.parse(request.params);
    return await revealIdNumber(deps, actorOf(request), id, request);
  });

  // CR-008: soft delete. 409 RENTER_HAS_TENANCIES.
  app.delete(
    "/api/v1/renters/:id",
    { preHandler: deps.requirePermission("record:delete") },
    async (request, reply) => {
      const { id } = IdParams.parse(request.params);
      await deleteRenter(deps, actorOf(request), id, request);
      reply.code(204);
    },
  );
}
