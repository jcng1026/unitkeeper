CREATE TYPE "public"."photo_set_kind" AS ENUM('move_in', 'move_out');--> statement-breakpoint
CREATE TABLE "photo_sets" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenancy_id" uuid NOT NULL,
	"kind" "photo_set_kind" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "photo_sets_tenancy_kind" UNIQUE("tenancy_id","kind")
);
--> statement-breakpoint
CREATE TABLE "photos" (
	"id" uuid PRIMARY KEY NOT NULL,
	"photo_set_id" uuid,
	"unit_id" uuid,
	"file_id" uuid NOT NULL,
	"caption" text,
	"sort_order" smallint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "photos_one_owner" CHECK (("photos"."photo_set_id" IS NULL) <> ("photos"."unit_id" IS NULL)),
	CONSTRAINT "photos_caption_length" CHECK (char_length("photos"."caption") <= 100)
);
--> statement-breakpoint
ALTER TABLE "photo_sets" ADD CONSTRAINT "photo_sets_tenancy_id_tenancies_id_fk" FOREIGN KEY ("tenancy_id") REFERENCES "public"."tenancies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "photos" ADD CONSTRAINT "photos_photo_set_id_photo_sets_id_fk" FOREIGN KEY ("photo_set_id") REFERENCES "public"."photo_sets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "photos" ADD CONSTRAINT "photos_unit_id_units_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."units"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "photos" ADD CONSTRAINT "photos_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "photos_set" ON "photos" USING btree ("photo_set_id","sort_order");--> statement-breakpoint
CREATE INDEX "photos_unit" ON "photos" USING btree ("unit_id","sort_order");--> statement-breakpoint
CREATE INDEX "photos_file" ON "photos" USING btree ("file_id");