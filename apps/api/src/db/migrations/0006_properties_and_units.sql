CREATE TYPE "public"."furnishing" AS ENUM('unfurnished', 'partly', 'fully');--> statement-breakpoint
CREATE TYPE "public"."unit_status" AS ENUM('vacant', 'reserved', 'occupied', 'notice_given', 'unavailable');--> statement-breakpoint
CREATE TYPE "public"."unit_type" AS ENUM('condo', 'apartment', 'landed', 'shop', 'other');--> statement-breakpoint
CREATE TABLE "properties" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"address" text NOT NULL,
	"postcode" text,
	"city" text,
	"state" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "properties_postcode_5_digits" CHECK ("properties"."postcode" ~ '^[0-9]{5}$')
);
--> statement-breakpoint
CREATE TABLE "units" (
	"id" uuid PRIMARY KEY NOT NULL,
	"property_id" uuid NOT NULL,
	"unit_number" text NOT NULL,
	"floor" text,
	"type" "unit_type",
	"bedrooms" smallint,
	"bathrooms" smallint,
	"built_up_sqft" integer,
	"furnishing" "furnishing",
	"asking_rent_sen" integer,
	"notes" text,
	"status" "unit_status" DEFAULT 'vacant' NOT NULL,
	"status_changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "units_bedrooms_non_negative" CHECK ("units"."bedrooms" >= 0),
	CONSTRAINT "units_bathrooms_non_negative" CHECK ("units"."bathrooms" >= 0),
	CONSTRAINT "units_built_up_positive" CHECK ("units"."built_up_sqft" > 0),
	CONSTRAINT "units_asking_rent_non_negative" CHECK ("units"."asking_rent_sen" >= 0)
);
--> statement-breakpoint
ALTER TABLE "units" ADD CONSTRAINT "units_property_id_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "properties_name_unique" ON "properties" USING btree (lower("name")) WHERE "properties"."deleted_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "units_number_per_property" ON "units" USING btree ("property_id",lower("unit_number")) WHERE "units"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "units_property_idx" ON "units" USING btree ("property_id");