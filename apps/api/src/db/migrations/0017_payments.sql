CREATE TYPE "public"."payment_method" AS ENUM('cash', 'bank_transfer', 'duitnow_qr', 'cheque', 'other');--> statement-breakpoint
CREATE TABLE "payments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"rent_period_id" uuid NOT NULL,
	"amount_sen" integer NOT NULL,
	"paid_on" date NOT NULL,
	"method" "payment_method" NOT NULL,
	"method_note" text,
	"reference" text,
	"receipt_file_id" uuid,
	"idempotency_key" text,
	"recorded_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"voided_at" timestamp with time zone,
	"voided_by" uuid,
	"void_reason" text,
	CONSTRAINT "payments_idempotency_key" UNIQUE("idempotency_key"),
	CONSTRAINT "payments_amount_positive" CHECK ("payments"."amount_sen" > 0),
	CONSTRAINT "payments_other_has_note" CHECK ("payments"."method" <> 'other' OR "payments"."method_note" IS NOT NULL),
	CONSTRAINT "payments_void_has_reason" CHECK (("payments"."voided_at" IS NULL) = ("payments"."void_reason" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_rent_period_id_rent_periods_id_fk" FOREIGN KEY ("rent_period_id") REFERENCES "public"."rent_periods"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_receipt_file_id_files_id_fk" FOREIGN KEY ("receipt_file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_voided_by_users_id_fk" FOREIGN KEY ("voided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payments_period" ON "payments" USING btree ("rent_period_id") WHERE "payments"."voided_at" IS NULL;