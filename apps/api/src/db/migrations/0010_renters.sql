CREATE TYPE "public"."id_type" AS ENUM('nric', 'passport');--> statement-breakpoint
CREATE TABLE "renters" (
	"id" uuid PRIMARY KEY NOT NULL,
	"full_name" text,
	"id_type" "id_type",
	"id_number" text,
	"id_last4" text,
	"phone" text,
	"email" "citext",
	"nationality" text,
	"emergency_name" text,
	"emergency_phone" text,
	"employer" text,
	"notes" text,
	"anon_code" text,
	"archived_at" timestamp with time zone,
	"purged_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "renters_anon_code_unique" UNIQUE("anon_code"),
	CONSTRAINT "renters_required_until_purged" CHECK ("renters"."purged_at" IS NOT NULL OR ("renters"."full_name" IS NOT NULL AND "renters"."id_number" IS NOT NULL AND "renters"."phone" IS NOT NULL)),
	CONSTRAINT "renters_nric_12_digits" CHECK ("renters"."id_type" <> 'nric' OR "renters"."id_number" ~ '^[0-9]{12}$'),
	CONSTRAINT "renters_passport_format" CHECK ("renters"."id_type" <> 'passport' OR "renters"."id_number" ~ '^[A-Za-z0-9]{5,20}$')
);
--> statement-breakpoint
CREATE INDEX "renters_name_trgm" ON "renters" USING gin ("full_name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "renters_phone" ON "renters" USING btree ("phone");--> statement-breakpoint
CREATE INDEX "renters_last4" ON "renters" USING btree ("id_last4");