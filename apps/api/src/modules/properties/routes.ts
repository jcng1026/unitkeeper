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
import { assignAgent, assignAllUnits, unassignAgent } from "./assignments.ts";

interface RouteDeps extends PropertyDeps {
  requireAdmin: preHandlerAsyncHookHandler;
}

const UnitFilters = z.strictObject({
  propertyId: z.uuid().optional(),
  status: z.enum(UNIT_STATUSES).optional(),
  agentId: z.uuid().optional(),
  // Query strings are text: only the exact word "true" switches the filter on.
  needsAssignment: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
});

const UnitAgentParams = z.strictObject({ id: z.uuid(), userId: z.uuid() });
const AssignAllBody = z.strictObject({ agentId: z.uuid() });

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

  // US-07 Assign agents (FR-PROP-006). PUT and DELETE are safe to repeat: assigning twice is still one assignment.
  app.put("/api/v1/units/:id/assignments/:userId", admin, async (request) => {
    const { id, userId } = UnitAgentParams.parse(request.params);
    await assignAgent(deps, actor(request), id, userId, request);
    return { unit: await getUnit(deps, id) };
  });

  app.delete("/api/v1/units/:id/assignments/:userId", admin, async (request) => {
    const { id, userId } = UnitAgentParams.parse(request.params);
    await unassignAgent(deps, actor(request), id, userId, request);
    return { unit: await getUnit(deps, id) };
  });

  app.post("/api/v1/properties/:id/assign-all", admin, async (request) => {
    const { id } = IdParams.parse(request.params);
    const { agentId } = AssignAllBody.parse(request.body);
    return await assignAllUnits(deps, actor(request), id, agentId, request);
  });
}
