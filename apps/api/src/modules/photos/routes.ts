import { type Action, IdParams, can } from "@unitkeeper/shared";
import type { FastifyInstance, FastifyRequest, preHandlerAsyncHookHandler } from "fastify";
import { z } from "zod";
import { denyAccess } from "../../auth/session.ts";
import { notFound } from "../../lib/errors.ts";
import { mediaType } from "../../lib/media-type.ts";
import { type Viewer, getUnit } from "../properties/service.ts";
import {
  MAX_PHOTO_BYTES,
  type PhotoDeps,
  addPhoto,
  addUnitPhoto,
  captionPhoto,
  listPhotoSets,
  listUnitPhotos,
  photoOwner,
  removePhoto,
} from "./service.ts";

interface RouteDeps extends PhotoDeps {
  requirePermission: (action: Action) => preHandlerAsyncHookHandler;
}

const SetParams = z.strictObject({
  id: z.uuid(),
  kind: z.enum(["move-in", "move-out"]).transform((k) => (k === "move-in" ? "move_in" : "move_out")),
});
const CaptionBody = z.strictObject({ caption: z.string().max(100).nullable() });

/**
 * US-18 Condition photos (FR-DOC-011/012): Admin only (CR-004, CR-006): an Agent gets the same 404 as for a
 * tenancy that doesn't exist, and the attempt is audited. US-19 unit photos (FR-DOC-013): see below. Each photo is its own request, the image itself as
 * the body (`image/jpeg` or `image/png`, up to 20 MB): one at a time from the phone, each with its own result.
 */
export function photoRoutes(app: FastifyInstance, deps: RouteDeps) {
  const admin = { preHandler: deps.requirePermission("tenancy:manage") };
  const viewerOf = (request: FastifyRequest): Viewer => ({
    id: request.auth?.id ?? "",
    role: request.auth?.role ?? "agent",
  });
  /** The body as an image Buffer, or null (415): only JPEG and PNG; HEIC is converted in the browser. */
  const imageBody = (request: FastifyRequest) => {
    const type = mediaType(request);
    return Buffer.isBuffer(request.body) && (type === "image/jpeg" || type === "image/png")
      ? request.body
      : null;
  };
  const notAnImage = { error: { code: "UNSUPPORTED_MEDIA_TYPE", message: "errors.files.notImage" } };

  /**
   * FR-ACL-002/004: the unit, if this viewer may see it (an Agent: available units only, the same rule as the
   * unit page). Otherwise 404, and an Agent's attempt is recorded.
   */
  async function visibleUnit(request: FastifyRequest, id: string) {
    const viewer = viewerOf(request);
    try {
      return await getUnit(deps, viewer, id);
    } catch (err) {
      if (viewer.role !== "admin") await denyAccess(deps.db, request, viewer.id, { type: "unit", id });
      throw err;
    }
  }

  // The raw bytes, kept as a Buffer. Larger bodies are refused while streaming (413).
  app.addContentTypeParser(
    ["image/jpeg", "image/png"],
    { parseAs: "buffer", bodyLimit: MAX_PHOTO_BYTES },
    (_request, body, done) => done(null, body),
  );

  app.get("/api/v1/tenancies/:id/photo-sets", admin, async (request) => {
    const { id } = IdParams.parse(request.params);
    return await listPhotoSets(deps, id);
  });

  // 201 with the photo; 400 FILE_NOT_IMAGE; 409 PHOTO_LIMIT; 413 over 20 MB; 415 another type (e.g. HEIC sent
  // as it is: the browser converts it first, ADR-011).
  app.post(
    "/api/v1/tenancies/:id/photo-sets/:kind/photos",
    { ...admin, bodyLimit: MAX_PHOTO_BYTES },
    async (request, reply) => {
      const { id, kind } = SetParams.parse(request.params);
      const body = imageBody(request);
      if (!body) {
        reply.code(415);
        return notAnImage;
      }
      reply.code(201);
      return { photo: await addPhoto(deps, request.auth?.id ?? "", id, kind, body, request) };
    },
  );

  // US-19 (FR-DOC-013): a unit's general photos. Everyone who may see the unit sees them (Agents: available
  // units, read-only, FR-ACL-002); only Admins add them (unit:edit).
  app.get(
    "/api/v1/units/:id/photos",
    { preHandler: deps.requirePermission("unit:view") },
    async (request) => {
      const { id } = IdParams.parse(request.params);
      await visibleUnit(request, id);
      return await listUnitPhotos(deps, id);
    },
  );

  app.post(
    "/api/v1/units/:id/photos",
    { preHandler: deps.requirePermission("unit:edit"), bodyLimit: MAX_PHOTO_BYTES },
    async (request, reply) => {
      const { id } = IdParams.parse(request.params);
      const body = imageBody(request);
      if (!body) {
        reply.code(415);
        return notAnImage;
      }
      reply.code(201);
      return { photo: await addUnitPhoto(deps, request.auth?.id ?? "", id, body, request) };
    },
  );

  // Captions and removal, for condition and unit photos alike.
  /**
   * The permission matrix decides by whose photo it is: a condition photo needs tenancy:manage, a unit photo
   * unit:edit (the same action that adds it). Otherwise 404, and the attempt is recorded (FR-ACL-004).
   */
  async function mayChange(request: FastifyRequest, id: string) {
    const owner = await photoOwner(deps.db, id);
    const viewer = viewerOf(request);
    if (owner && can(viewer.role, owner === "unit" ? "unit:edit" : "tenancy:manage")) return;
    if (viewer.role !== "admin") await denyAccess(deps.db, request, viewer.id, { type: "photo", id });
    throw notFound();
  }
  // Signed in (unit:view is everyone's); the photo's owner decides the rest.
  const signedIn = { preHandler: deps.requirePermission("unit:view") };

  app.patch("/api/v1/photos/:id", signedIn, async (request) => {
    const { id } = IdParams.parse(request.params);
    await mayChange(request, id);
    const { caption } = CaptionBody.parse(request.body);
    return { photo: await captionPhoto(deps, request.auth?.id ?? "", id, caption, request) };
  });

  app.delete("/api/v1/photos/:id", signedIn, async (request, reply) => {
    const { id } = IdParams.parse(request.params);
    await mayChange(request, id);
    await removePhoto(deps, request.auth?.id ?? "", id, request);
    return reply.code(204).send();
  });
}
