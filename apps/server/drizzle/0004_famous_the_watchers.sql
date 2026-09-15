CREATE TABLE "agent_team" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" varchar(80) NOT NULL,
	"name" varchar(100) NOT NULL,
	"description" text,
	"avatar" text,
	"category" varchar(30),
	"highlights" jsonb,
	"example_prompts" jsonb,
	"lead_agent_slug" varchar(50),
	"members" jsonb,
	"owner_id" text,
	"is_builtin" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_team_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE INDEX "agent_team_slug_idx" ON "agent_team" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "agent_team_is_active_idx" ON "agent_team" USING btree ("is_active");--> statement-breakpoint
CREATE INDEX "agent_team_owner_id_idx" ON "agent_team" USING btree ("owner_id");