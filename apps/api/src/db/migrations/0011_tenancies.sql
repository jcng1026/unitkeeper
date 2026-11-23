CREATE TABLE "rent_periods" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenancy_id" uuid NOT NULL,
	"period_no" smallint NOT NULL,
	"due_date" date NOT NULL,
	"amount_sen" integer NOT NULL,
	"is_migrated" boolean DEFAULT false NOT NULL,
	"cancelled_at" timestamp with time zone,
	CONSTRAINT "rent_periods_tenancy_period" UNIQUE("tenancy_id","period_no"),
	CONSTRAINT "rent_periods_period_no_positive" CHECK ("rent_periods"."period_no" >= 1),
	CONSTRAINT "rent_periods_amount_positive" CHECK ("rent_periods"."amount_sen" > 0)
);
--> statement-breakpoint
CREATE TABLE "tenancies" (
	"id" uuid PRIMARY KEY NOT NULL,
	"unit_id" uuid NOT NULL,
	"renter_id" uuid NOT NULL,
	"start_date" date NOT NULL,
	"duration_months" smallint NOT NULL,
	"end_date" date GENERATED ALWAYS AS ((start_date + make_interval(months => duration_months::int) - interval '1 day')::date) STORED,
	"anchor_day" smallint GENERATED ALWAYS AS (EXTRACT(DAY FROM start_date)::smallint) STORED,
	"initial_rent_sen" integer NOT NULL,
	"occupants_note" text,
	"notes" text,
	"paid_up_to" date,
	"renewed_from_id" uuid,
	"move_out_date" date,
	"closed_by" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "tenancies_renewed_from_id_unique" UNIQUE("renewed_from_id"),
	CONSTRAINT "tenancies_duration_1_to_120" CHECK ("tenancies"."duration_months" BETWEEN 1 AND 120),
	CONSTRAINT "tenancies_rent_positive" CHECK ("tenancies"."initial_rent_sen" > 0),
	CONSTRAINT "tenancies_move_out_after_start" CHECK ("tenancies"."move_out_date" IS NULL OR "tenancies"."move_out_date" >= "tenancies"."start_date")
);
--> statement-breakpoint
ALTER TABLE "rent_periods" ADD CONSTRAINT "rent_periods_tenancy_id_tenancies_id_fk" FOREIGN KEY ("tenancy_id") REFERENCES "public"."tenancies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenancies" ADD CONSTRAINT "tenancies_unit_id_units_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."units"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenancies" ADD CONSTRAINT "tenancies_renter_id_renters_id_fk" FOREIGN KEY ("renter_id") REFERENCES "public"."renters"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenancies" ADD CONSTRAINT "tenancies_closed_by_users_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenancies" ADD CONSTRAINT "tenancies_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "rent_periods_due_open" ON "rent_periods" USING btree ("due_date") WHERE "rent_periods"."cancelled_at" IS NULL AND NOT "rent_periods"."is_migrated";--> statement-breakpoint
CREATE INDEX "tenancies_unit" ON "tenancies" USING btree ("unit_id");--> statement-breakpoint
CREATE INDEX "tenancies_renter" ON "tenancies" USING btree ("renter_id");--> statement-breakpoint
-- Written by hand (Drizzle cannot describe these). FR-TEN-008: a renewal points at the tenancy it renews.
ALTER TABLE "tenancies" ADD CONSTRAINT "tenancies_renewed_from_fk" FOREIGN KEY ("renewed_from_id") REFERENCES "public"."tenancies"("id");--> statement-breakpoint
-- FR-TEN-003: no two live tenancies of one unit may overlap, even under concurrent requests. A closed tenancy
-- ends at its move-out date. Needs btree_gist (migration 0000).
ALTER TABLE "tenancies" ADD CONSTRAINT "tenancies_no_overlap" EXCLUDE USING gist (
  "unit_id" WITH =,
  daterange("start_date", COALESCE("move_out_date", "end_date"), '[]') WITH &&
) WHERE ("deleted_at" IS NULL);
