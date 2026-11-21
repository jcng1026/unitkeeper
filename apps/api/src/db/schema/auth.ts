import { customType, index, inet, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { users } from "./users.ts";

// Mirrors docs/03-design/schema.sql (invitations, sessions, recovery_codes, password_resets, trusted_devices). Tokens are never stored: only their SHA-256.

const bytea = customType<{ data: Buffer }>({ dataType: () => "bytea" });
const tsz = (name: string) => timestamp(name, { withTimezone: true });

export const invitations = pgTable("invitations", {
  id: uuid("id").primaryKey(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id),
  tokenHash: bytea("token_hash").notNull().unique(),
  // NULL only for the very first Admin, created by the create-admin command (no inviter exists yet).
  invitedBy: uuid("invited_by").references(() => users.id),
  expiresAt: tsz("expires_at").notNull(),
  usedAt: tsz("used_at"),
  createdAt: tsz("created_at").notNull().defaultNow(),
});

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    tokenHash: bytea("token_hash").notNull().unique(),
    csrfToken: text("csrf_token").notNull(),
    userAgent: text("user_agent"),
    ip: inet("ip"),
    createdAt: tsz("created_at").notNull().defaultNow(),
    lastSeenAt: tsz("last_seen_at").notNull().defaultNow(),
    revokedAt: tsz("revoked_at"),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

/** FR-AUTH-004: ten single-use 2FA recovery codes per user, stored only as Argon2id hashes. */
export const recoveryCodes = pgTable(
  "recovery_codes",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    codeHash: text("code_hash").notNull(),
    usedAt: tsz("used_at"),
  },
  (t) => [index("recovery_codes_user_idx").on(t.userId)],
);

/** FR-AUTH-008: emailed single-use password reset links, valid 1 hour. Only the token's SHA-256 is stored. */
export const passwordResets = pgTable("password_resets", {
  id: uuid("id").primaryKey(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id),
  tokenHash: bytea("token_hash").notNull().unique(),
  expiresAt: tsz("expires_at").notNull(),
  usedAt: tsz("used_at"),
  createdAt: tsz("created_at").notNull().defaultNow(),
});

/** FR-AUTH-007: "Trust this device" skips the TOTP step for 30 days. It never grants a session by itself. */
export const trustedDevices = pgTable(
  "trusted_devices",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    tokenHash: bytea("token_hash").notNull().unique(),
    label: text("label"),
    expiresAt: tsz("expires_at").notNull(),
    revokedAt: tsz("revoked_at"),
    createdAt: tsz("created_at").notNull().defaultNow(),
  },
  (t) => [index("trusted_devices_user_idx").on(t.userId)],
);
