CREATE TYPE "public"."deposit_type" AS ENUM('security', 'utility', 'booking', 'other');--> statement-breakpoint
CREATE TABLE "deposits" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenancy_id" uuid NOT NULL,
	"type" "deposit_type" NOT NULL,
	"amount_received_sen" integer NOT NULL,
	"received_on" date,
	"note" text,
	"refunded_amount_sen" integer,
	"refunded_on" date,
	"refund_note" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "deposits_received_not_negative" CHECK ("deposits"."amount_received_sen" >= 0),
	CONSTRAINT "deposits_refunded_not_negative" CHECK ("deposits"."refunded_amount_sen" >= 0),
	CONSTRAINT "deposits_refund_has_amount" CHECK ("deposits"."refunded_amount_sen" IS NOT NULL OR ("deposits"."refunded_on" IS NULL AND "deposits"."refund_note" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "deposits" ADD CONSTRAINT "deposits_tenancy_id_tenancies_id_fk" FOREIGN KEY ("tenancy_id") REFERENCES "public"."tenancies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deposits" ADD CONSTRAINT "deposits_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "deposits_tenancy" ON "deposits" USING btree ("tenancy_id");