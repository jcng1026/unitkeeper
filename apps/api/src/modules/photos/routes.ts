import { type Action, IdParams } from "@unitkeeper/shared";
import type { FastifyInstance, preHandlerAsyncHookHandler } from "fastify";
import { z } from "zod";
import { mediaType } from "../../lib/media-type.ts";
import {
  MAX_PHOTO_BYTES,
  type PhotoDeps,
  addPhoto,
  captionPhoto,
  listPhotoSets,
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
 * US-18 Condition photos (FR-DOC-011/012). Admin only (CR-004, CR-006): an Agent gets the same 404 as for a
 * tenancy that doesn't exist, and the attempt is audited. Each photo is its own request, the image itself as
 * the body (`image/jpeg` or `image/png`, up to 20 MB): one at a time from the phone, each with its own result.
 */
export function photoRoutes(app: FastifyInstance, deps: RouteDeps) {
  const admin = { preHandler: deps.requirePermission("tenancy:manage") };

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
      const type = mediaType(request);
      if (!Buffer.isBuffer(request.body) || (type !== "image/jpeg" && type !== "image/png")) {
        reply.code(415);
        return { error: { code: "UNSUPPORTED_MEDIA_TYPE", message: "errors.files.notImage" } };
      }
      reply.code(201);
      return { photo: await addPhoto(deps, request.auth?.id ?? "", id, kind, request.body, request) };
    },
  );

  app.patch("/api/v1/photos/:id", admin, async (request) => {
    const { id } = IdParams.parse(request.params);
    const { caption } = CaptionBody.parse(request.body);
    return { photo: await captionPhoto(deps, request.auth?.id ?? "", id, caption, request) };
  });

  app.delete("/api/v1/photos/:id", admin, async (request, reply) => {
    const { id } = IdParams.parse(request.params);
    await removePhoto(deps, request.auth?.id ?? "", id, request);
    return reply.code(204).send();
  });
}
