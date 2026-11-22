import {
  type Action,
  IdParams,
  PropertyInput,
  UNIT_STATUSES,
  UnitCreate,
  UnitStatusChange,
  UnitUpdate,
} from "@unitkeeper/shared";
import type { FastifyInstance, FastifyRequest, preHandlerAsyncHookHandler } from "fastify";
import { z } from "zod";
import { denyAccess } from "../../auth/session.ts";
import { assignAgent, assignAllUnits, unassignAgent } from "./assignments.ts";
import { changeUnitStatus, statusHistory } from "./status.ts";
import {
  type PropertyDeps,
  type Viewer,
  createProperty,
  createUnit,
  getUnit,
  listProperties,
  listUnits,
  searchUnits,
  updateProperty,
  updateUnit,
} from "./service.ts";

interface RouteDeps extends PropertyDeps {
  requirePermission: (action: Action) => preHandlerAsyncHookHandler;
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
const SearchQuery = z.strictObject({ q: z.string().trim().min(1).max(100) });

/** The signed-in user (set by the permission guard, which every route here has). */
const viewerOf = (request: FastifyRequest): Viewer => ({
  id: request.auth?.id ?? "",
  role: request.auth?.role ?? "agent",
});

/**
 * Properties and units: US-06 (set up), US-07 (assign), US-08 (Agents see only their units, FR-ACL-001/002/004).
 * Each route names its action from the permission matrix (packages/shared); which units an Agent reaches is
 * decided by `unitScope` in the service, for every query.
 */
export function propertyRoutes(app: FastifyInstance, deps: RouteDeps) {
  const may = (action: Action) => ({ preHandler: deps.requirePermission(action) });

  /**
   * One unit by id, or 404. For an Agent "not assigned" and "doesn't exist" look the same (FR-ACL-004), and the
   * attempt is recorded (US-08: pasting another unit's link).
   */
  async function unitFor(request: FastifyRequest, id: string) {
    const viewer = viewerOf(request);
    try {
      return await getUnit(deps, viewer, id);
    } catch (err) {
      if (viewer.role !== "admin") await denyAccess(deps.db, request, viewer.id, { type: "unit", id });
      throw err;
    }
  }

  app.get("/api/v1/properties", may("unit:view"), async (request) => ({
    properties: await listProperties(deps, viewerOf(request)),
  }));

  app.post("/api/v1/properties", may("property:manage"), async (request, reply) => {
    const input = PropertyInput.parse(request.body);
    reply.code(201);
    return { property: await createProperty(deps, viewerOf(request).id, input, request) };
  });

  app.patch("/api/v1/properties/:id", may("property:manage"), async (request) => {
    const { id } = IdParams.parse(request.params);
    const input = PropertyInput.parse(request.body);
    return { property: await updateProperty(deps, viewerOf(request).id, id, input, request) };
  });

  app.get("/api/v1/units", may("unit:view"), async (request) => {
    const filters = UnitFilters.parse(request.query);
    return { units: await listUnits(deps, viewerOf(request), filters) };
  });

  app.post("/api/v1/units", may("unit:create"), async (request, reply) => {
    const input = UnitCreate.parse(request.body);
    reply.code(201);
    return { unit: await createUnit(deps, viewerOf(request).id, input, request) };
  });

  app.get("/api/v1/units/:id", may("unit:view"), async (request) => {
    const { id } = IdParams.parse(request.params);
    return { unit: await unitFor(request, id) };
  });

  // Permission matrix: an Agent may edit the details of their own units (not create units, not assign).
  app.patch("/api/v1/units/:id", may("unit:edit"), async (request) => {
    const { id } = IdParams.parse(request.params);
    const input = UnitUpdate.parse(request.body);
    await unitFor(request, id);
    return { unit: await updateUnit(deps, viewerOf(request).id, id, input, request) };
  });

  // US-09 (FR-PROP-005): set Reserved, Notice Given or Unavailable by hand, or return from them, with a reason.
  app.post("/api/v1/units/:id/status", may("unit:status"), async (request) => {
    const { id } = IdParams.parse(request.params);
    const input = UnitStatusChange.parse(request.body);
    await unitFor(request, id);
    await changeUnitStatus(deps, viewerOf(request).id, id, input, request);
    return { unit: await unitFor(request, id) };
  });

  app.get("/api/v1/units/:id/status-history", may("unit:view"), async (request) => {
    const { id } = IdParams.parse(request.params);
    await unitFor(request, id);
    return { history: await statusHistory(deps, id) };
  });

  // US-07 Assign agents (FR-PROP-006). PUT and DELETE are safe to repeat: assigning twice is still one assignment.
  app.put("/api/v1/units/:id/assignments/:userId", may("unit:assign"), async (request) => {
    const { id, userId } = UnitAgentParams.parse(request.params);
    await assignAgent(deps, viewerOf(request).id, id, userId, request);
    return { unit: await unitFor(request, id) };
  });

  app.delete("/api/v1/units/:id/assignments/:userId", may("unit:assign"), async (request) => {
    const { id, userId } = UnitAgentParams.parse(request.params);
    await unassignAgent(deps, viewerOf(request).id, id, userId, request);
    return { unit: await unitFor(request, id) };
  });

  app.post("/api/v1/properties/:id/assign-all", may("unit:assign"), async (request) => {
    const { id } = IdParams.parse(request.params);
    const { agentId } = AssignAllBody.parse(request.body);
    return await assignAllUnits(deps, viewerOf(request).id, id, agentId, request);
  });

  // FR-SRCH-001, units part (renters and prospects join with their stories), within the viewer's scope.
  app.get("/api/v1/search", may("search"), async (request) => {
    const { q } = SearchQuery.parse(request.query);
    return { units: await searchUnits(deps, viewerOf(request), q) };
  });
}
