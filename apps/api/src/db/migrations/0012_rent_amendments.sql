CREATE TABLE "rent_amendments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenancy_id" uuid NOT NULL,
	"effective_period_no" smallint NOT NULL,
	"monthly_rent_sen" integer NOT NULL,
	"reason" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rent_amendments_tenancy_period" UNIQUE("tenancy_id","effective_period_no"),
	CONSTRAINT "rent_amendments_period_positive" CHECK ("rent_amendments"."effective_period_no" >= 1),
	CONSTRAINT "rent_amendments_rent_positive" CHECK ("rent_amendments"."monthly_rent_sen" > 0)
);
--> statement-breakpoint
ALTER TABLE "rent_amendments" ADD CONSTRAINT "rent_amendments_tenancy_id_tenancies_id_fk" FOREIGN KEY ("tenancy_id") REFERENCES "public"."tenancies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rent_amendments" ADD CONSTRAINT "rent_amendments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;