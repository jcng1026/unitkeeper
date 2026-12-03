import {
  type Action,
  IdParams,
  ViewingApprove,
  ViewingCancel,
  ViewingChange,
  ViewingCreate,
  ViewingDecline,
  ViewingDuplicate,
  ViewingHandover,
  ViewingOutcome,
} from "@unitkeeper/shared";
import type { FastifyInstance, FastifyRequest, preHandlerAsyncHookHandler } from "fastify";
import { z } from "zod";
import { denyAccess } from "../../auth/session.ts";
import type { Viewer } from "../properties/service.ts";
import {
  type ViewingDeps,
  approveViewing,
  cancelViewing,
  changeViewing,
  createViewing,
  declineViewing,
  duplicateViewing,
  getViewing,
  handOver,
  listViewings,
  pendingChange,
  people,
  recordOutcome,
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

  // US-29: who a viewing can be handed to (active users: name and role only).
  // Admins only: Agents never see the list of users (FR-ACL-002, CR-006); an Agent's handover is chosen by an Admin.
  app.get("/api/v1/viewings/people", decide, async () => ({ people: await people(deps.db) }));

  // { viewing, pendingChangeId }: a move or handover request waiting for it, if any (FR-VIEW-015).
  app.get("/api/v1/viewings/:id", book, async (request) => {
    const { id } = IdParams.parse(request.params);
    const viewing = await guarded(request, { type: "viewing", id }, () =>
      getViewing(deps, viewerOf(request), id),
    );
    return { viewing, pendingChangeId: await pendingChange(deps.db, id) };
  });

  // FR-VIEW-001/015: { viewing }: the changed viewing (Admin), or the new request that would replace it (Agent).
  app.patch("/api/v1/viewings/:id", book, async (request) => {
    const { id } = IdParams.parse(request.params);
    const input = ViewingChange.parse(request.body);
    return {
      viewing: await guarded(request, { type: "viewing", id }, () =>
        changeViewing(deps, viewerOf(request), id, input, request),
      ),
    };
  });

  // US-29 (FR-VIEW-006/015): as for PATCH: done (Admin) or asked for (the assigned Agent).
  app.post("/api/v1/viewings/:id/handover", book, async (request) => {
    const { id } = IdParams.parse(request.params);
    const input = ViewingHandover.parse(request.body);
    return {
      viewing: await guarded(request, { type: "viewing", id }, () =>
        handOver(deps, viewerOf(request), id, input, request),
      ),
    };
  });

  // US-30 (FR-VIEW-005): { status } once it has started, by the attending person or an Admin.
  app.post("/api/v1/viewings/:id/outcome", book, async (request) => {
    const { id } = IdParams.parse(request.params);
    const { status } = ViewingOutcome.parse(request.body);
    return {
      viewing: await guarded(request, { type: "viewing", id }, () =>
        recordOutcome(deps, viewerOf(request), id, status, request),
      ),
    };
  });

  // FR-VIEW-010: 201 { viewing }: the same prospect at another unit, starting when this one ends.
  app.post("/api/v1/viewings/:id/duplicate", book, async (request, reply) => {
    const { id } = IdParams.parse(request.params);
    const input = ViewingDuplicate.parse(request.body);
    const viewing = await guarded(request, { type: "viewing", id }, () =>
      duplicateViewing(deps, viewerOf(request), id, input, request),
    );
    reply.code(201);
    return { viewing };
  });

  // FR-VIEW-012/013: { viewing, declined } (how many overlapping requests were declined with it).
  app.post("/api/v1/viewings/:id/approve", decide, async (request) => {
    const { id } = IdParams.parse(request.params);
    const input = ViewingApprove.parse(request.body ?? {});
    return await approveViewing(deps, viewerOf(request).id, id, input, request);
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
