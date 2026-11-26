import { type Action, IdParams, ViewingCancel, ViewingCreate, ViewingDecline } from "@unitkeeper/shared";
import type { FastifyInstance, FastifyRequest, preHandlerAsyncHookHandler } from "fastify";
import { z } from "zod";
import { denyAccess } from "../../auth/session.ts";
import type { Viewer } from "../properties/service.ts";
import {
  type ViewingDeps,
  approveViewing,
  cancelViewing,
  createViewing,
  declineViewing,
  getViewing,
  listViewings,
  slots,
} from "./service.ts";

interface RouteDeps extends ViewingDeps {
  requirePermission: (action: Action) => preHandlerAsyncHookHandler;
}

const ListQuery = z.strictObject({
  when: z.enum(["upcoming", "past"]).optional(),
  unitId: z.uuid().optional(),
  mine: z.enum(["true", "false"]).optional(),
});
const SlotsQuery = z.strictObject({ unitId: z.uuid(), date: z.iso.date() });

const viewerOf = (request: FastifyRequest): Viewer => ({
  id: request.auth?.id ?? "",
  role: request.auth?.role ?? "agent",
});

/**
 * US-27/38/28 viewings (api.md §2.7). Admins and Agents book; only Admins decide (CR-006). An Agent reaches only
 * available units and their own viewings: anything else is the same 404 as a missing record, and audited.
 */
export function viewingRoutes(app: FastifyInstance, deps: RouteDeps) {
  const book = { preHandler: deps.requirePermission("viewing:book") };
  const decide = { preHandler: deps.requirePermission("viewing:decide") };

  /** Runs `work`; a 404 for an Agent is recorded as a refused access (FR-ACL-004). */
  async function guarded<T>(
    request: FastifyRequest,
    entity: { type: string; id: string },
    work: () => Promise<T>,
  ) {
    const viewer = viewerOf(request);
    try {
      return await work();
    } catch (err) {
      if (viewer.role !== "admin" && (err as { statusCode?: number }).statusCode === 404) {
        await denyAccess(deps.db, request, viewer.id, entity);
      }
      throw err;
    }
  }

  // FR-VIEW-011: { viewings }; `when=upcoming` (default) or `past`; `mine=true` for an Admin's own.
  app.get("/api/v1/viewings", book, async (request) => {
    const q = ListQuery.parse(request.query);
    return {
      viewings: await listViewings(deps, viewerOf(request), {
        when: q.when,
        unitId: q.unitId,
        mine: q.mine === "true",
      }),
    };
  });

  // FR-VIEW-014: { slots: [{ startsAt, durationMin, state: busy | pending, mine }] }, no names or prospects.
  app.get("/api/v1/viewings/slots", book, async (request) => {
    const q = SlotsQuery.parse(request.query);
    return {
      slots: await guarded(request, { type: "unit", id: q.unitId }, () =>
        slots(deps, viewerOf(request), q.unitId, q.date),
      ),
    };
  });

  // 201 { viewing }; 422 VIEWING_WARNINGS { warnings } until `confirm`; 409 SLOT_BUSY (an Agent, an approved time).
  app.post("/api/v1/viewings", book, async (request, reply) => {
    const input = ViewingCreate.parse(request.body);
    const viewing = await guarded(request, { type: "unit", id: input.unitId }, () =>
      createViewing(deps, viewerOf(request), input, request),
    );
    reply.code(201);
    return { viewing };
  });

  app.get("/api/v1/viewings/:id", book, async (request) => {
    const { id } = IdParams.parse(request.params);
    return {
      viewing: await guarded(request, { type: "viewing", id }, () => getViewing(deps, viewerOf(request), id)),
    };
  });

  // FR-VIEW-012/013: { viewing, declined } (how many overlapping requests were declined with it).
  app.post("/api/v1/viewings/:id/approve", decide, async (request) => {
    const { id } = IdParams.parse(request.params);
    return await approveViewing(deps, viewerOf(request).id, id, request);
  });

  app.post("/api/v1/viewings/:id/decline", decide, async (request) => {
    const { id } = IdParams.parse(request.params);
    const { reason } = ViewingDecline.parse(request.body ?? {});
    return { viewing: await declineViewing(deps, viewerOf(request).id, id, reason ?? null, request) };
  });

  app.post("/api/v1/viewings/:id/cancel", book, async (request) => {
    const { id } = IdParams.parse(request.params);
    const { reason } = ViewingCancel.parse(request.body ?? {});
    return {
      viewing: await guarded(request, { type: "viewing", id }, () =>
        cancelViewing(deps, viewerOf(request), id, reason ?? null, request),
      ),
    };
  });
}
