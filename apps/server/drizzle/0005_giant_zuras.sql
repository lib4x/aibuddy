CREATE TABLE "featured_scenario" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" varchar(80) NOT NULL,
	"title" varchar(100) NOT NULL,
	"cover_image" text,
	"items" jsonb,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "featured_scenario_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE INDEX "featured_scenario_active_order_idx" ON "featured_scenario" USING btree ("is_active","sort_order");