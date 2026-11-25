import { type Action, IdParams, can } from "@unitkeeper/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance, preHandlerAsyncHookHandler } from "fastify";
import { z } from "zod";
import { files } from "../../db/schema/index.ts";
import { denyAccess } from "../../auth/session.ts";
import { notFound } from "../../lib/errors.ts";
import { type AgreementDeps, openAgreementFile } from "../agreements/service.ts";
import { openReceiptFile } from "../payments/service.ts";
import { openPhotoFile, openUnitPhotoFile, unitPhotoAccess } from "../photos/service.ts";

interface RouteDeps extends AgreementDeps {
  requirePermission: (action: Action) => preHandlerAsyncHookHandler;
}

const FileQuery = z.strictObject({ size: z.enum(["thumb"]).optional() });

/**
 * FR-DOC-003 (security design §4.4): stored files are served only here, after the permission check, never from a
 * public folder. Who may open what depends on the file: agreements and condition photos only Admins (CR-004);
 * unit photos anyone who may see the unit (an Agent: available units, FR-ACL-002). Anything else is "not found".
 * A real refusal of a non-Admin (a kind they may never open, a unit they may not see, an id that isn't a file) is
 * recorded (FR-ACL-004); a photo that was simply removed is not. Never sniffed as anything else, and sandboxed in
 * case a browser shows one as a page.
 */
export function fileRoutes(app: FastifyInstance, deps: RouteDeps) {
  app.get(
    "/api/v1/files/:id",
    { preHandler: deps.requirePermission("unit:view") },
    async (request, reply) => {
      const { id } = IdParams.parse(request.params);
      const { size } = FileQuery.parse(request.query);
      const viewer = { id: request.auth?.id ?? "", role: request.auth?.role ?? "agent" } as const;
      const [file] = await deps.db.select({ kind: files.kind }).from(files).where(eq(files.id, id));
      reply.header("X-Content-Type-Options", "nosniff").header("Content-Security-Policy", "sandbox");
      const refuse = async () => {
        if (viewer.role !== "admin") await denyAccess(deps.db, request, viewer.id, { type: "file", id });
        return notFound();
      };

      const adminOnly =
        file?.kind === "agreement" || file?.kind === "condition_photo" || file?.kind === "receipt";
      if (!file || (adminOnly && !can(viewer.role, "tenancy:manage"))) throw await refuse();

      if (file.kind === "agreement") {
        // A download: browsers won't run their PDF viewer in a sandboxed page, and a download never runs in our
        // origin. Every view audited.
        const pdf = await openAgreementFile(deps, viewer.id, id, request);
        return reply
          .header("Content-Type", "application/pdf")
          .header("Content-Disposition", `attachment; filename="${pdf.filename}"`)
          .send(pdf.stream);
      }
      if (file.kind === "condition_photo" || file.kind === "unit_photo" || file.kind === "receipt") {
        const thumb = size === "thumb";
        if (file.kind === "unit_photo") {
          const access = await unitPhotoAccess(deps, viewer, id);
          if (access === "refused") throw await refuse();
          if (access === "gone") throw notFound();
        }
        // FR-DOC-011/013: shown in the page (an <img>); re-encoded JPEG only, so nothing in it can run.
        const photo =
          file.kind === "condition_photo"
            ? await openPhotoFile(deps, id, thumb)
            : file.kind === "receipt"
              ? await openReceiptFile(deps, id, thumb) // FR-DOC-014, Admin only (checked above)
              : await openUnitPhotoFile(deps, viewer, id, thumb);
        return (
          reply
            .header("Content-Type", "image/jpeg")
            .header("Content-Disposition", 'inline; filename="photo.jpg"')
            // A photo's bytes never change for its id: this browser may keep it a day, so a unit's photos aren't
            // downloaded again on every visit (mobile data). Private: never in a shared cache. Agreements stay
            // no-store. A day bounds how long a photo stays on a device after access to it ends.
            .header("Cache-Control", "private, max-age=86400")
            .send(photo.stream)
        );
      }
      // A kind with no reader (none today): refused like an unknown id.
      throw await refuse();
    },
  );
}
