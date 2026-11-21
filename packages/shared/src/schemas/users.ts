import { z } from "zod";

// Request schemas shared by the web forms and the API (architecture §5): one definition, so the form and
// the server can never disagree about what is valid.

export const Role = z.enum(["admin", "agent"]);
export type Role = z.infer<typeof Role>;

export const InvitationCreate = z.object({
  email: z.email().max(254),
  displayName: z.string().trim().min(1).max(100),
  role: Role,
});
export type InvitationCreate = z.infer<typeof InvitationCreate>;

/** FR-AUTH-012: the role is the only thing an Admin changes on someone else's account (the rest is their profile). */
export const UserRoleChange = z.object({ role: Role });
export type UserRoleChange = z.infer<typeof UserRoleChange>;

/** Record ids are UUIDv7; anything else is rejected before it reaches the database. */
export const IdParams = z.object({ id: z.uuid() });
