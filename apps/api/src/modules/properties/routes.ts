import { IdParams, PropertyInput, UNIT_STATUSES, UnitCreate, UnitUpdate } from "@unitkeeper/shared";
import type { FastifyInstance, preHandlerAsyncHookHandler } from "fastify";
import { z } from "zod";
import {
  type PropertyDeps,
  createProperty,
  createUnit,
  getUnit,
  listProperties,
  listUnits,
  updateProperty,
  updateUnit,
} from "./service.ts";

interface RouteDeps extends PropertyDeps {
  requireAdmin: preHandlerAsyncHookHandler;
}

const UnitFilters = z.strictObject({
  propertyId: z.uuid().optional(),
  status: z.enum(UNIT_STATUSES).optional(),
});

/**
 * US-06 Set up properties and units. Admin only for now; US-08 opens the read side to Agents, limited to their
 * assigned units (FR-ACL-002).
 */
export function propertyRoutes(app: FastifyInstance, deps: RouteDeps) {
  const admin = { preHandler: deps.requireAdmin };
  const actor = (request: { auth?: { id: string } }) => request.auth?.id ?? "";

  app.get("/api/v1/properties", admin, async () => ({ properties: await listProperties(deps) }));

  app.post("/api/v1/properties", admin, async (request, reply) => {
    const input = PropertyInput.parse(request.body);
    reply.code(201);
    return { property: await createProperty(deps, actor(request), input, request) };
  });

  app.patch("/api/v1/properties/:id", admin, async (request) => {
    const { id } = IdParams.parse(request.params);
    const input = PropertyInput.parse(request.body);
    return { property: await updateProperty(deps, actor(request), id, input, request) };
  });

  app.get("/api/v1/units", admin, async (request) => {
    const filters = UnitFilters.parse(request.query);
    return { units: await listUnits(deps, filters) };
  });

  app.post("/api/v1/units", admin, async (request, reply) => {
    const input = UnitCreate.parse(request.body);
    reply.code(201);
    return { unit: await createUnit(deps, actor(request), input, request) };
  });

  app.get("/api/v1/units/:id", admin, async (request) => {
    const { id } = IdParams.parse(request.params);
    return { unit: await getUnit(deps, id) };
  });

  app.patch("/api/v1/units/:id", admin, async (request) => {
    const { id } = IdParams.parse(request.params);
    const input = UnitUpdate.parse(request.body);
    return { unit: await updateUnit(deps, actor(request), id, input, request) };
  });
}
