CREATE TYPE "public"."agreement_source" AS ENUM('upload', 'scan');--> statement-breakpoint
CREATE TYPE "public"."file_kind" AS ENUM('agreement', 'condition_photo', 'unit_photo', 'receipt');--> statement-breakpoint
CREATE TABLE "agreement_versions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenancy_id" uuid NOT NULL,
	"version" smallint NOT NULL,
	"file_id" uuid NOT NULL,
	"source" "agreement_source" NOT NULL,
	"page_count" smallint,
	"uploaded_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agreement_versions_tenancy_version" UNIQUE("tenancy_id","version"),
	CONSTRAINT "agreement_versions_version_positive" CHECK ("agreement_versions"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "files" (
	"id" uuid PRIMARY KEY NOT NULL,
	"kind" "file_kind" NOT NULL,
	"storage_path" text NOT NULL,
	"thumb_path" text,
	"mime" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"sha256" "bytea" NOT NULL,
	"width" integer,
	"height" integer,
	"uploaded_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"purged_at" timestamp with time zone,
	CONSTRAINT "files_storage_path_unique" UNIQUE("storage_path"),
	CONSTRAINT "files_mime" CHECK ("files"."mime" IN ('application/pdf', 'image/jpeg')),
	CONSTRAINT "files_size" CHECK ("files"."size_bytes" > 0 AND "files"."size_bytes" <= 20 * 1024 * 1024)
);
--> statement-breakpoint
ALTER TABLE "agreement_versions" ADD CONSTRAINT "agreement_versions_tenancy_id_tenancies_id_fk" FOREIGN KEY ("tenancy_id") REFERENCES "public"."tenancies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agreement_versions" ADD CONSTRAINT "agreement_versions_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agreement_versions" ADD CONSTRAINT "agreement_versions_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agreement_versions_file" ON "agreement_versions" USING btree ("file_id");