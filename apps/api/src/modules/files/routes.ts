import { type Action, IdParams } from "@unitkeeper/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance, preHandlerAsyncHookHandler } from "fastify";
import { z } from "zod";
import { files } from "../../db/schema/index.ts";
import { notFound } from "../../lib/errors.ts";
import { type AgreementDeps, openAgreementFile } from "../agreements/service.ts";
import { openPhotoFile } from "../photos/service.ts";

interface RouteDeps extends AgreementDeps {
  requirePermission: (action: Action) => preHandlerAsyncHookHandler;
}

const FileQuery = z.strictObject({ size: z.enum(["thumb"]).optional() });

/**
 * FR-DOC-003 (security design §4.4): stored files are served only here, after the permission check, never from a
 * public folder. Admin only for now; unit photos for Agents join with US-19. Never sniffed as anything else, and
 * sandboxed in case a browser shows one as a page.
 */
export function fileRoutes(app: FastifyInstance, deps: RouteDeps) {
  const admin = { preHandler: deps.requirePermission("tenancy:manage") };

  app.get("/api/v1/files/:id", admin, async (request, reply) => {
    const { id } = IdParams.parse(request.params);
    const { size } = FileQuery.parse(request.query);
    const [file] = await deps.db.select({ kind: files.kind }).from(files).where(eq(files.id, id));
    reply.header("X-Content-Type-Options", "nosniff").header("Content-Security-Policy", "sandbox");

    if (file?.kind === "agreement") {
      // A download: browsers won't run their PDF viewer in a sandboxed page, and a download never runs in our
      // origin. Every view audited.
      const pdf = await openAgreementFile(deps, request.auth?.id ?? "", id, request);
      return reply
        .header("Content-Type", "application/pdf")
        .header("Content-Disposition", `attachment; filename="${pdf.filename}"`)
        .send(pdf.stream);
    }
    if (file?.kind === "condition_photo") {
      // FR-DOC-011: shown in the page (an <img>); re-encoded JPEG only, so nothing in it can run.
      const photo = await openPhotoFile(deps, id, size === "thumb");
      return reply
        .header("Content-Type", "image/jpeg")
        .header("Content-Disposition", 'inline; filename="photo.jpg"')
        .send(photo.stream);
    }
    throw notFound();
  });
}
