import {
  type Action,
  can,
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
import { listRenters } from "../renters/service.ts";
import { searchProspects } from "../viewings/service.ts";
import { changeUnitStatus, statusHistory } from "./status.ts";
import {
  type PropertyDeps,
  type Viewer,
  createProperty,
  createUnit,
  deleteProperty,
  deleteUnit,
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

/** A whole number from the query string ("3"), within limits; anything else is refused, not guessed at. */
const queryInt = (max: number) => z.coerce.number().int().min(0).max(max).optional();

const UnitFilters = z.strictObject({
  propertyId: z.uuid().optional(),
  status: z.enum(UNIT_STATUSES).optional(),
  minBedrooms: queryInt(50),
  minBathrooms: queryInt(50),
  minRentSen: queryInt(100_000_000),
  maxRentSen: queryInt(100_000_000),
});
const SearchQuery = z.strictObject({ q: z.string().trim().min(1).max(100) });

/** The signed-in user (set by the permission guard, which every route here has). */
const viewerOf = (request: FastifyRequest): Viewer => ({
  id: request.auth?.id ?? "",
  role: request.auth?.role ?? "agent",
});

/**
 * Properties and units: US-06 (set up), US-08 (Agents see only available units, FR-ACL-001/002/004, CR-006),
 * US-09 (status).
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

  // CR-008: soft delete, Admin only. 409 PROPERTY_HAS_UNITS.
  app.delete("/api/v1/properties/:id", may("record:delete"), async (request, reply) => {
    const { id } = IdParams.parse(request.params);
    await deleteProperty(deps, viewerOf(request).id, id, request);
    reply.code(204);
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

  // Permission matrix: only Admins edit units and change status (CR-006).
  app.patch("/api/v1/units/:id", may("unit:edit"), async (request) => {
    const { id } = IdParams.parse(request.params);
    const input = UnitUpdate.parse(request.body);
    await unitFor(request, id);
    return { unit: await updateUnit(deps, viewerOf(request).id, id, input, request) };
  });

  // US-09 (FR-PROP-005): set Reserved, Notice Given or Unavailable by hand, or return from them, with a reason.
  // CR-008: soft delete, Admin only. 409 UNIT_HAS_TENANCIES.
  app.delete("/api/v1/units/:id", may("record:delete"), async (request, reply) => {
    const { id } = IdParams.parse(request.params);
    await deleteUnit(deps, viewerOf(request).id, id, request);
    reply.code(204);
  });

  app.post("/api/v1/units/:id/status", may("unit:status"), async (request) => {
    const { id } = IdParams.parse(request.params);
    const input = UnitStatusChange.parse(request.body);
    await unitFor(request, id);
    await changeUnitStatus(deps, viewerOf(request).id, id, input, request);
    return { unit: await unitFor(request, id) };
  });

  // Admin-only: reasons can mention the renter ("Renter leaving end of May").
  app.get("/api/v1/units/:id/status-history", may("unit:status"), async (request) => {
    const { id } = IdParams.parse(request.params);
    await unitFor(request, id);
    return { history: await statusHistory(deps, id) };
  });

  // FR-SRCH-001: units within the viewer's scope; renters (name, phone, last 4 of the ID) for Admins only, and
  // Agents' answers don't even carry the key (CR-006). Prospects join with viewings.
  app.get("/api/v1/search", may("search"), async (request) => {
    const { q } = SearchQuery.parse(request.query);
    const viewer = viewerOf(request);
    const units = await searchUnits(deps, viewer, q);
    // US-32: prospects too: an Admin's, everyone's; an Agent's, only those of their own viewings (CR-006).
    const prospects = await searchProspects(deps.db, viewer, q);
    if (!can(viewer.role, "renter:manage")) return { units, prospects };
    return { units, renters: await listRenters(deps, q, 20), prospects };
  });
}
