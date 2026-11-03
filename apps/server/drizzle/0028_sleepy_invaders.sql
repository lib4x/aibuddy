CREATE TABLE "proactive_hold" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"conversation_id" uuid NOT NULL,
	"requirement" varchar(16) NOT NULL,
	"reason" text NOT NULL,
	"request_id" uuid NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"released_by" text,
	"released_at" timestamp with time zone,
	"release_reason" text
);
--> statement-breakpoint
CREATE TABLE "proactive_task_ownership" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"conversation_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"registered_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "proactive_hold" ADD CONSTRAINT "proactive_hold_conversation_id_chat_conversation_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."chat_conversation"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proactive_task_ownership" ADD CONSTRAINT "proactive_task_ownership_conversation_id_chat_conversation_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."chat_conversation"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proactive_task_ownership" ADD CONSTRAINT "proactive_task_ownership_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "proactive_hold_conversation_idx" ON "proactive_hold" USING btree ("conversation_id");--> statement-breakpoint
CREATE UNIQUE INDEX "proactive_hold_request_idx" ON "proactive_hold" USING btree ("created_by","request_id");--> statement-breakpoint
CREATE UNIQUE INDEX "proactive_task_ownership_pair_idx" ON "proactive_task_ownership" USING btree ("conversation_id","task_id");