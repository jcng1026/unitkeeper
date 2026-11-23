import { type Action, IdParams, TenancyInput } from "@unitkeeper/shared";
import type { FastifyInstance, preHandlerAsyncHookHandler } from "fastify";
import { z } from "zod";
import { type TenancyDeps, createTenancy, getTenancy, listTenancies } from "./service.ts";

interface RouteDeps extends TenancyDeps {
  requirePermission: (action: Action) => preHandlerAsyncHookHandler;
}

/** A unit's or a renter's tenancies; one of the two is required, so the list is never "everything". */
const ListQuery = z
  .strictObject({ unitId: z.uuid().optional(), renterId: z.uuid().optional() })
  .refine((q) => Boolean(q.unitId || q.renterId), { message: "unitId or renterId" });

/**
 * US-12 Create a tenancy. Admin-only (CR-006): an Agent gets the same 404 as for a record that doesn't exist,
 * and the attempt is audited (FR-ACL-004, through the permission guard).
 */
export function tenancyRoutes(app: FastifyInstance, deps: RouteDeps) {
  const admin = { preHandler: deps.requirePermission("tenancy:manage") };

  app.get("/api/v1/tenancies", admin, async (request) => {
    const filter = ListQuery.parse(request.query);
    return { tenancies: await listTenancies(deps, filter) };
  });

  // FR-TEN-003: 409 TENANCY_OVERLAP or UNIT_UNAVAILABLE; 409 START_IN_PAST until US-13 (existing tenants).
  app.post("/api/v1/tenancies", admin, async (request, reply) => {
    const input = TenancyInput.parse(request.body);
    reply.code(201);
    return { tenancy: await createTenancy(deps, request.auth?.id ?? "", input, request) };
  });

  app.get("/api/v1/tenancies/:id", admin, async (request) => {
    const { id } = IdParams.parse(request.params);
    return { tenancy: await getTenancy(deps, id) };
  });
}
