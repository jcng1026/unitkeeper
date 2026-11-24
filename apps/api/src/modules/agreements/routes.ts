import { type Action, IdParams } from "@unitkeeper/shared";
import type { FastifyInstance, preHandlerAsyncHookHandler } from "fastify";
import { z } from "zod";
import { mediaType } from "../../lib/media-type.ts";
import { type AgreementDeps, MAX_FILE_BYTES, listAgreements, uploadAgreement } from "./service.ts";

interface RouteDeps extends AgreementDeps {
  requirePermission: (action: Action) => preHandlerAsyncHookHandler;
}

const UploadQuery = z.strictObject({
  source: z.enum(["upload", "scan"]).default("upload"),
  // The scanner (US-17) knows how many pages it put in; an uploaded PDF isn't opened to count them.
  pageCount: z.coerce.number().int().min(1).max(500).optional(),
});

/**
 * US-16 Upload an agreement PDF (FR-DOC-001/002; files are served by modules/files, FR-DOC-003). Admin only (CR-004, CR-006): an Agent gets the same 404 as
 * for a file that doesn't exist, and the attempt is audited. The PDF is the request body itself
 * (`Content-Type: application/pdf`), up to 20 MB: no multipart parser needed for one file.
 */
export function agreementRoutes(app: FastifyInstance, deps: RouteDeps) {
  const admin = { preHandler: deps.requirePermission("tenancy:manage") };

  // The raw bytes, kept as a Buffer. Larger bodies are refused while streaming (413, api.md §1.1).
  app.addContentTypeParser(
    "application/pdf",
    { parseAs: "buffer", bodyLimit: MAX_FILE_BYTES },
    (_request, body, done) => done(null, body),
  );

  app.get("/api/v1/tenancies/:id/agreements", admin, async (request) => {
    const { id } = IdParams.parse(request.params);
    return { agreements: await listAgreements(deps, id) };
  });

  // FR-DOC-001/002: 201 with the new version; 400 FILE_NOT_PDF; 413 PAYLOAD_TOO_LARGE; 415 for another type.
  app.post(
    "/api/v1/tenancies/:id/agreements",
    { ...admin, bodyLimit: MAX_FILE_BYTES },
    async (request, reply) => {
      const { id } = IdParams.parse(request.params);
      const query = UploadQuery.parse(request.query);
      // Checked here too: the photo routes' image parsers also turn image bodies into Buffers.
      if (!Buffer.isBuffer(request.body) || mediaType(request) !== "application/pdf") {
        reply.code(415);
        return { error: { code: "UNSUPPORTED_MEDIA_TYPE", message: "errors.files.notPdf" } };
      }
      reply.code(201);
      return {
        agreement: await uploadAgreement(
          deps,
          request.auth?.id ?? "",
          id,
          { bytes: request.body, source: query.source, pageCount: query.pageCount },
          request,
        ),
      };
    },
  );
}
