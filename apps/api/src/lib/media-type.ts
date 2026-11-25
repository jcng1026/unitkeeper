import type { FastifyRequest } from "fastify";

/** A request's media type without parameters, lower case: "image/jpeg" for "Image/JPEG; q=1". */
export const mediaType = (request: FastifyRequest) =>
  (request.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase();
