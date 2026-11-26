CREATE TYPE "public"."viewing_status" AS ENUM('requested', 'scheduled', 'declined', 'expired', 'cancelled', 'completed_interested', 'completed_not_interested', 'no_show', 'converted');--> statement-breakpoint
CREATE TABLE "prospects" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"phone" text NOT NULL,
	"preferred_move_in" date,
	"budget_sen" integer,
	"occupants" smallint,
	"notes" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "prospects_budget" CHECK ("prospects"."budget_sen" IS NULL OR "prospects"."budget_sen" >= 0),
	CONSTRAINT "prospects_occupants" CHECK ("prospects"."occupants" IS NULL OR "prospects"."occupants" >= 1)
);
--> statement-breakpoint
CREATE TABLE "viewings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"unit_id" uuid NOT NULL,
	"prospect_id" uuid NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"duration_min" smallint DEFAULT 30 NOT NULL,
	"assigned_user_id" uuid NOT NULL,
	"attending_user_id" uuid NOT NULL,
	"status" "viewing_status" DEFAULT 'scheduled' NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"decision_reason" text,
	"replaces_id" uuid,
	"unit_unavailable" boolean DEFAULT false NOT NULL,
	"notes" text,
	"duplicated_from_id" uuid,
	"needs_reassignment" boolean DEFAULT false NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "viewings_duration" CHECK ("viewings"."duration_min" BETWEEN 15 AND 240 AND "viewings"."duration_min" % 15 = 0)
);
--> statement-breakpoint
ALTER TABLE "prospects" ADD CONSTRAINT "prospects_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "viewings" ADD CONSTRAINT "viewings_unit_id_units_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."units"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "viewings" ADD CONSTRAINT "viewings_prospect_id_prospects_id_fk" FOREIGN KEY ("prospect_id") REFERENCES "public"."prospects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "viewings" ADD CONSTRAINT "viewings_assigned_user_id_users_id_fk" FOREIGN KEY ("assigned_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "viewings" ADD CONSTRAINT "viewings_attending_user_id_users_id_fk" FOREIGN KEY ("attending_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "viewings" ADD CONSTRAINT "viewings_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "viewings" ADD CONSTRAINT "viewings_replaces_id_viewings_id_fk" FOREIGN KEY ("replaces_id") REFERENCES "public"."viewings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "viewings" ADD CONSTRAINT "viewings_duplicated_from_id_viewings_id_fk" FOREIGN KEY ("duplicated_from_id") REFERENCES "public"."viewings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "viewings" ADD CONSTRAINT "viewings_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "viewings_unit_time" ON "viewings" USING btree ("unit_id","starts_at");--> statement-breakpoint
CREATE INDEX "viewings_attending_time" ON "viewings" USING btree ("attending_user_id","starts_at");--> statement-breakpoint
CREATE INDEX "viewings_assigned_time" ON "viewings" USING btree ("assigned_user_id","starts_at");--> statement-breakpoint
CREATE INDEX "viewings_open" ON "viewings" USING btree ("starts_at") WHERE "viewings"."status" = 'requested';