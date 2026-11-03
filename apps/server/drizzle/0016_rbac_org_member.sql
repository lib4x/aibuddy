CREATE TABLE "rbac_org_member" (
	"org_id" varchar(64) NOT NULL,
	"user_id" text NOT NULL,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	"added_by" text,
	CONSTRAINT "rbac_org_member_org_id_user_id_pk" PRIMARY KEY("org_id","user_id")
);
--> statement-breakpoint
CREATE INDEX "rbac_org_member_org_idx" ON "rbac_org_member" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "rbac_org_member_user_idx" ON "rbac_org_member" USING btree ("user_id");