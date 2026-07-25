CREATE TABLE "account" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp with time zone,
	"refresh_token_expires_at" timestamp with time zone,
	"scope" text,
	"password" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "jwks" (
	"id" text PRIMARY KEY NOT NULL,
	"public_key" text NOT NULL,
	"private_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "role" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(50) NOT NULL,
	"display_name" varchar(100),
	"description" text,
	"level" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "role_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "session" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"token" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "session_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "user" (
	"id" text PRIMARY KEY NOT NULL,
	"email" varchar(255) NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"name" varchar(255) NOT NULL,
	"image" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"username" varchar(100),
	"is_invited" boolean DEFAULT false NOT NULL,
	"last_login_at" timestamp with time zone,
	CONSTRAINT "user_email_unique" UNIQUE("email"),
	CONSTRAINT "user_username_unique" UNIQUE("username")
);
--> statement-breakpoint
CREATE TABLE "user_role" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"role_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_subscription" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"tier" varchar(20) DEFAULT 'pro' NOT NULL,
	"source" varchar(20) DEFAULT 'default' NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_subscription_user_id_unique" UNIQUE("user_id")
);
--> statement-breakpoint
CREATE TABLE "verification" (
	"id" text PRIMARY KEY NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "task" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"project_id" uuid,
	"title" varchar(255),
	"message_count" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"is_pinned" boolean DEFAULT false NOT NULL,
	"model_slug" varchar(255),
	"model_provider" varchar(64),
	"approval_mode" varchar(16),
	"planning_mode" varchar(16),
	"metadata" jsonb,
	"schedule_id" uuid,
	"awaiting_user_input_at" timestamp with time zone,
	"last_finish_reason" varchar(16),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_message_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "task_budget" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_id" uuid NOT NULL,
	"context_window" integer NOT NULL,
	"instructions_tokens" integer NOT NULL,
	"tools_tokens" integer NOT NULL,
	"w_eff" integer NOT NULL,
	"trigger" integer NOT NULL,
	"stop" integer NOT NULL,
	"model_id" varchar(255),
	"instructions" text,
	"tools" jsonb,
	"measured_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "task_message" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_id" uuid NOT NULL,
	"role" varchar(50) NOT NULL,
	"parts" jsonb NOT NULL,
	"metadata" jsonb,
	"total_usage" jsonb,
	"feedback" varchar(8),
	"sequence_number" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "task_step_info" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_id" uuid NOT NULL,
	"message_id" text,
	"step_index" integer NOT NULL,
	"started_at" timestamp with time zone,
	"duration_ms" integer,
	"model" varchar(100),
	"finish_reason" varchar(32),
	"input_tokens" integer,
	"output_tokens" integer,
	"total_tokens" integer,
	"reasoning_tokens" integer,
	"cache_read_tokens" integer,
	"cache_creation_tokens" integer,
	"predicted_input_tokens" integer,
	"tool_result_tokens_est" integer,
	"compacted_tokens" integer,
	"compaction_saved_tokens" integer,
	"reminder_fired" boolean DEFAULT false NOT NULL,
	"active_tool_count" integer,
	"tool_call_count" integer,
	"tool_names" jsonb,
	"warnings" jsonb,
	"response_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "task_token_usage" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_id" uuid NOT NULL,
	"message_id" text,
	"model" varchar(255),
	"total_tokens" integer,
	"input_tokens" integer,
	"output_tokens" integer,
	"input_token_details" jsonb,
	"output_token_details" jsonb,
	"raw" jsonb,
	"step_index" integer,
	"finish_reason" varchar(64),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "model" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" varchar(100) NOT NULL,
	"name" varchar(200) NOT NULL,
	"description" text,
	"provider" varchar(50) NOT NULL,
	"gateway_model_id" varchar(200),
	"providers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"context_window" integer DEFAULT 128000 NOT NULL,
	"max_output" integer DEFAULT 4096 NOT NULL,
	"input_price" real DEFAULT 0 NOT NULL,
	"output_price" real DEFAULT 0 NOT NULL,
	"threshold" real DEFAULT 0.8 NOT NULL,
	"min_tier" varchar(20) DEFAULT 'pro' NOT NULL,
	"capabilities" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"reasoning_effort" varchar(20) DEFAULT 'none' NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "model_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "tier_config" (
	"tier" varchar(20) PRIMARY KEY NOT NULL,
	"display_name" varchar(50),
	"description" text,
	"default_model_id" uuid,
	"compaction_model_id" uuid,
	"allowed_tools" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"max_steps" integer DEFAULT 30 NOT NULL,
	"monthly_credits" integer DEFAULT 0 NOT NULL,
	"credit_rate" real DEFAULT 1000 NOT NULL,
	"overage_strategy" varchar(20) DEFAULT 'block' NOT NULL,
	"overage_limit" integer DEFAULT 0 NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_api_key" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"provider" varchar(50) NOT NULL,
	"api_key" text NOT NULL,
	"base_url" varchar(500),
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_model" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"provider" varchar(50) NOT NULL,
	"slug" varchar(100) NOT NULL,
	"name" varchar(200) NOT NULL,
	"context_window" integer DEFAULT 128000 NOT NULL,
	"max_output" integer DEFAULT 4096 NOT NULL,
	"input_price" real DEFAULT 0 NOT NULL,
	"output_price" real DEFAULT 0 NOT NULL,
	"reasoning_effort" varchar(20) DEFAULT 'none' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "project" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"name" varchar(255) NOT NULL,
	"description" text,
	"color" varchar(50),
	"icon" varchar(100),
	"is_archived" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "credit_balance" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"credits" integer DEFAULT 0 NOT NULL,
	"period_start" timestamp with time zone DEFAULT now() NOT NULL,
	"period_end" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "credit_balance_user_id_unique" UNIQUE("user_id")
);
--> statement-breakpoint
CREATE TABLE "credit_ledger" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"type" varchar(20) NOT NULL,
	"amount" integer NOT NULL,
	"balance_after" integer NOT NULL,
	"description" text,
	"reference_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chat_conversation" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"type" varchar(20) DEFAULT 'direct' NOT NULL,
	"name" varchar(255),
	"avatar" text,
	"created_by" text,
	"slug" varchar(80),
	"description" text,
	"topic" text,
	"visibility" varchar(20),
	"default_agent_id" uuid,
	"nudge_agent_id" uuid,
	"last_message_content" text,
	"last_message_at" timestamp with time zone,
	"last_message_sender_type" varchar(20),
	"last_message_sender_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chat_member" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"conversation_id" uuid NOT NULL,
	"member_type" varchar(20) DEFAULT 'user' NOT NULL,
	"user_id" text,
	"agent_id" uuid,
	"role" varchar(20) DEFAULT 'member' NOT NULL,
	"is_muted" boolean DEFAULT false NOT NULL,
	"is_pinned" boolean DEFAULT false NOT NULL,
	"is_archived" boolean DEFAULT false NOT NULL,
	"unread_count" integer DEFAULT 0 NOT NULL,
	"last_read_message_id" uuid,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chat_message" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"conversation_id" uuid NOT NULL,
	"sender_type" varchar(20) NOT NULL,
	"sender_id" uuid,
	"parts" jsonb NOT NULL,
	"metadata" jsonb,
	"status" varchar(20) DEFAULT 'completed' NOT NULL,
	"is_deleted" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chat_message_read_receipt" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"message_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"read_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chat_nudge_run" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"conversation_id" uuid NOT NULL,
	"nudge_agent_id" uuid NOT NULL,
	"fired_at" timestamp with time zone DEFAULT now() NOT NULL,
	"verdict" varchar(20) NOT NULL,
	"reason" text NOT NULL,
	"message_id" uuid,
	"consecutive_since_user_or_peer_agent" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agent" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" varchar(50) NOT NULL,
	"name" varchar(100) NOT NULL,
	"description" text,
	"avatar" text,
	"model_id" varchar(100),
	"instructions" text,
	"tools" jsonb,
	"config" jsonb,
	"active_prompt_id" uuid,
	"is_builtin" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "agent_execution" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"message_id" text,
	"agent_type" varchar(50) NOT NULL,
	"model_id" varchar(100) NOT NULL,
	"tool_call_id" text,
	"description" text,
	"instructions" text,
	"steps" integer DEFAULT 0 NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"total_tokens" integer DEFAULT 0 NOT NULL,
	"status" varchar(20) DEFAULT 'completed' NOT NULL,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agent_prompt" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agent_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"content" text NOT NULL,
	"content_zh" text,
	"score" integer,
	"status" varchar(20) DEFAULT 'draft' NOT NULL,
	"note" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mcp_server" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(64) NOT NULL,
	"display_name" varchar(128),
	"description" text,
	"icon" varchar(128),
	"author" varchar(128),
	"transport" jsonb NOT NULL,
	"credentials" text,
	"scope" varchar(16) DEFAULT 'user' NOT NULL,
	"user_id" text,
	"project_id" uuid,
	"min_tier" varchar(20) DEFAULT 'pro' NOT NULL,
	"auth_type" varchar(16) DEFAULT 'none' NOT NULL,
	"auth_schema" jsonb,
	"enabled" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mcp_server_credential" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"mcp_server_id" uuid NOT NULL,
	"credentials" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mcp_server_tool" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"mcp_server_id" uuid NOT NULL,
	"name" varchar(128) NOT NULL,
	"description" text,
	"input_schema" jsonb,
	"category" varchar(32),
	"discovered_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_mcp_tool" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"mcp_server_id" uuid NOT NULL,
	"tool_name" varchar(128) NOT NULL,
	"permission" varchar(32) DEFAULT 'always_allow' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "upload" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"path" varchar(512) NOT NULL,
	"filename" varchar(255) NOT NULL,
	"media_type" varchar(128),
	"size_bytes" integer,
	"url" varchar(1024),
	"storage_type" varchar(32) DEFAULT 'sandbox' NOT NULL,
	"bucket" varchar(128),
	"task_id" uuid,
	"message_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "system_skill_setting" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(64) NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"description" text,
	"description_zh" text,
	"min_tier" varchar(16),
	"uploaded_by" text,
	"uploaded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_skill_setting" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"name" varchar(64) NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"source" varchar(20) DEFAULT 'user' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sandbox" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"name" varchar(255),
	"type" varchar(50) NOT NULL,
	"remote_id" varchar(255),
	"status" varchar(50) DEFAULT 'stopped' NOT NULL,
	"image" varchar(255),
	"resources" jsonb,
	"config" jsonb,
	"metadata" jsonb,
	"is_ephemeral" boolean DEFAULT false NOT NULL,
	"last_started_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "invitation_code" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(32) NOT NULL,
	"type" varchar(50) DEFAULT 'general' NOT NULL,
	"max_uses" integer DEFAULT 1 NOT NULL,
	"current_uses" integer DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"note" text,
	CONSTRAINT "invitation_code_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "invitation_code_usage" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"invitation_code_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"used_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ip_address" varchar(45),
	"user_agent" text
);
--> statement-breakpoint
CREATE TABLE "resource_company" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"task_id" uuid,
	"url" varchar(2048) NOT NULL,
	"title" varchar(512) NOT NULL,
	"name" varchar(255),
	"logo_url" varchar(2048),
	"description" text,
	"founded_year" integer,
	"summary" text,
	"highlights" jsonb,
	"workforce" integer,
	"headquarters" jsonb,
	"financials" jsonb,
	"web_traffic_monthly" integer,
	"source" varchar(64) NOT NULL,
	"source_query" varchar(1024) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "resource_person" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"task_id" uuid,
	"url" varchar(2048) NOT NULL,
	"title" varchar(512) NOT NULL,
	"name" varchar(255),
	"avatar_url" varchar(2048),
	"location" varchar(255),
	"summary" text,
	"highlights" jsonb,
	"work_history" jsonb,
	"source" varchar(64) NOT NULL,
	"source_query" varchar(1024) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "team" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_id" uuid NOT NULL,
	"coordinator_agent_id" uuid,
	"name" varchar(100) NOT NULL,
	"status" varchar(20) DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "team_member" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"team_id" uuid NOT NULL,
	"name" varchar(60) NOT NULL,
	"agent_type" varchar(60) NOT NULL,
	"role" varchar(20) DEFAULT 'worker' NOT NULL,
	"status" varchar(20) DEFAULT 'spawning' NOT NULL,
	"model_id" varchar(100) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"stream_run_id" uuid,
	"heartbeat_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "team_member_message" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"team_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"trigger" varchar(16) NOT NULL,
	"wake_reason" text,
	"finish_reason" varchar(16) NOT NULL,
	"parts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"step_count" integer DEFAULT 0 NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"total_tokens" integer DEFAULT 0 NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	"credit_consumed" boolean DEFAULT false NOT NULL,
	"error_message" text
);
--> statement-breakpoint
CREATE TABLE "team_message" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"team_id" uuid NOT NULL,
	"from_member_id" varchar(100) NOT NULL,
	"to_member_id" varchar(100) NOT NULL,
	"content" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"read_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "team_task" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"team_id" uuid NOT NULL,
	"title" varchar(120) NOT NULL,
	"prompt" text NOT NULL,
	"status" varchar(20) DEFAULT 'pending' NOT NULL,
	"assigned_to" uuid,
	"dependencies" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"result" jsonb,
	"failure_cause" varchar(20),
	"failure_reason" text,
	"failed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"claimed_at" timestamp with time zone,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "schedule" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"project_id" uuid,
	"name" varchar(100) NOT NULL,
	"kind" varchar(32) DEFAULT 'new_task' NOT NULL,
	"agent_id" uuid NOT NULL,
	"prompt" text NOT NULL,
	"model_id" varchar(100),
	"parent_task_id" uuid,
	"runs_remaining" integer,
	"cron_expr" varchar(120) NOT NULL,
	"cron_preset" varchar(16) NOT NULL,
	"cron_preset_data" jsonb,
	"timezone" varchar(64) NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"next_run_at" timestamp with time zone NOT NULL,
	"last_run_at" timestamp with time zone,
	"last_status" varchar(32),
	"last_task_id" uuid,
	"last_error" text,
	"failure_count" integer DEFAULT 0 NOT NULL,
	"failure_threshold" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "schedule_run" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"schedule_id" uuid NOT NULL,
	"ran_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" varchar(32) NOT NULL,
	"task_id" uuid,
	"error_message" text
);
--> statement-breakpoint
CREATE TABLE "kanban_board" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" text NOT NULL,
	"name" varchar(120) NOT NULL,
	"template_key" varchar(64),
	"fields" jsonb NOT NULL,
	"column_field_key" varchar(60) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "kanban_card" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"board_id" uuid NOT NULL,
	"title" varchar(255) NOT NULL,
	"description" text,
	"field_values" jsonb NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "task_compaction_snapshot" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"source_type" text NOT NULL,
	"source_id" uuid NOT NULL,
	"key" text NOT NULL,
	"entry" jsonb NOT NULL,
	"eval" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "task_tool_compaction" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"source_type" text NOT NULL,
	"source_id" uuid NOT NULL,
	"tool_call_id" text NOT NULL,
	"tool_name" text NOT NULL,
	"payload" jsonb NOT NULL,
	"raw_tokens" integer,
	"compacted_tokens" integer,
	"offload_ref" text,
	"method" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "preference" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"source_type" varchar(20) NOT NULL,
	"source_id" text NOT NULL,
	"preferences" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "delivery" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"host_id" text NOT NULL,
	"user_id" text NOT NULL,
	"summary" text NOT NULL,
	"paths" jsonb NOT NULL,
	"delivered_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "delivery_artifact" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"host_id" text NOT NULL,
	"user_id" text NOT NULL,
	"path" text NOT NULL,
	"storage_key" text DEFAULT '' NOT NULL,
	"storage_type" varchar(16) DEFAULT '' NOT NULL,
	"media_type" varchar(255),
	"size" bigint DEFAULT 0 NOT NULL,
	"last_delivery_id" uuid NOT NULL,
	"last_delivered_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session" ADD CONSTRAINT "session_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_role" ADD CONSTRAINT "user_role_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_role" ADD CONSTRAINT "user_role_role_id_role_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."role"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_subscription" ADD CONSTRAINT "user_subscription_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task" ADD CONSTRAINT "task_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task" ADD CONSTRAINT "task_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_budget" ADD CONSTRAINT "task_budget_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_message" ADD CONSTRAINT "task_message_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_step_info" ADD CONSTRAINT "task_step_info_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_token_usage" ADD CONSTRAINT "task_token_usage_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tier_config" ADD CONSTRAINT "tier_config_default_model_id_model_id_fk" FOREIGN KEY ("default_model_id") REFERENCES "public"."model"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tier_config" ADD CONSTRAINT "tier_config_compaction_model_id_model_id_fk" FOREIGN KEY ("compaction_model_id") REFERENCES "public"."model"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_api_key" ADD CONSTRAINT "user_api_key_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_model" ADD CONSTRAINT "user_model_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project" ADD CONSTRAINT "project_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_balance" ADD CONSTRAINT "credit_balance_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_ledger" ADD CONSTRAINT "credit_ledger_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_conversation" ADD CONSTRAINT "chat_conversation_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_member" ADD CONSTRAINT "chat_member_conversation_id_chat_conversation_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."chat_conversation"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_member" ADD CONSTRAINT "chat_member_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_member" ADD CONSTRAINT "chat_member_agent_id_agent_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agent"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_message" ADD CONSTRAINT "chat_message_conversation_id_chat_conversation_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."chat_conversation"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_message_read_receipt" ADD CONSTRAINT "chat_message_read_receipt_message_id_chat_message_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."chat_message"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_message_read_receipt" ADD CONSTRAINT "chat_message_read_receipt_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_execution" ADD CONSTRAINT "agent_execution_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_execution" ADD CONSTRAINT "agent_execution_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_prompt" ADD CONSTRAINT "agent_prompt_agent_id_agent_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agent"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_prompt" ADD CONSTRAINT "agent_prompt_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_server" ADD CONSTRAINT "mcp_server_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_server" ADD CONSTRAINT "mcp_server_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_server_credential" ADD CONSTRAINT "mcp_server_credential_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_server_credential" ADD CONSTRAINT "mcp_server_credential_mcp_server_id_mcp_server_id_fk" FOREIGN KEY ("mcp_server_id") REFERENCES "public"."mcp_server"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_server_tool" ADD CONSTRAINT "mcp_server_tool_mcp_server_id_mcp_server_id_fk" FOREIGN KEY ("mcp_server_id") REFERENCES "public"."mcp_server"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_mcp_tool" ADD CONSTRAINT "user_mcp_tool_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_mcp_tool" ADD CONSTRAINT "user_mcp_tool_mcp_server_id_mcp_server_id_fk" FOREIGN KEY ("mcp_server_id") REFERENCES "public"."mcp_server"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "upload" ADD CONSTRAINT "upload_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "upload" ADD CONSTRAINT "upload_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "upload" ADD CONSTRAINT "upload_message_id_task_message_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."task_message"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_skill_setting" ADD CONSTRAINT "user_skill_setting_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sandbox" ADD CONSTRAINT "sandbox_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitation_code" ADD CONSTRAINT "invitation_code_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitation_code_usage" ADD CONSTRAINT "invitation_code_usage_invitation_code_id_invitation_code_id_fk" FOREIGN KEY ("invitation_code_id") REFERENCES "public"."invitation_code"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitation_code_usage" ADD CONSTRAINT "invitation_code_usage_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_company" ADD CONSTRAINT "resource_company_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_company" ADD CONSTRAINT "resource_company_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_person" ADD CONSTRAINT "resource_person_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_person" ADD CONSTRAINT "resource_person_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_member" ADD CONSTRAINT "team_member_team_id_team_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."team"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_member_message" ADD CONSTRAINT "team_member_message_team_id_team_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."team"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_member_message" ADD CONSTRAINT "team_member_message_member_id_team_member_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."team_member"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_message" ADD CONSTRAINT "team_message_team_id_team_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."team"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_task" ADD CONSTRAINT "team_task_team_id_team_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."team"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_task" ADD CONSTRAINT "team_task_assigned_to_team_member_id_fk" FOREIGN KEY ("assigned_to") REFERENCES "public"."team_member"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule" ADD CONSTRAINT "schedule_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule" ADD CONSTRAINT "schedule_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule" ADD CONSTRAINT "schedule_agent_id_agent_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agent"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule" ADD CONSTRAINT "schedule_last_task_id_task_id_fk" FOREIGN KEY ("last_task_id") REFERENCES "public"."task"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_run" ADD CONSTRAINT "schedule_run_schedule_id_schedule_id_fk" FOREIGN KEY ("schedule_id") REFERENCES "public"."schedule"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_run" ADD CONSTRAINT "schedule_run_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kanban_board" ADD CONSTRAINT "kanban_board_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kanban_card" ADD CONSTRAINT "kanban_card_board_id_kanban_board_id_fk" FOREIGN KEY ("board_id") REFERENCES "public"."kanban_board"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery" ADD CONSTRAINT "delivery_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_artifact" ADD CONSTRAINT "delivery_artifact_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_user_id_idx" ON "account" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "role_name_idx" ON "role" USING btree ("name");--> statement-breakpoint
CREATE INDEX "session_user_id_idx" ON "session" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "session_token_idx" ON "session" USING btree ("token");--> statement-breakpoint
CREATE INDEX "user_email_idx" ON "user" USING btree ("email");--> statement-breakpoint
CREATE INDEX "user_username_idx" ON "user" USING btree ("username");--> statement-breakpoint
CREATE INDEX "user_role_user_id_idx" ON "user_role" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "user_role_unique_idx" ON "user_role" USING btree ("user_id","role_id");--> statement-breakpoint
CREATE INDEX "subscription_user_id_idx" ON "user_subscription" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "subscription_tier_idx" ON "user_subscription" USING btree ("tier");--> statement-breakpoint
CREATE INDEX "task_user_id_idx" ON "task" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "task_project_id_idx" ON "task" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "task_is_active_idx" ON "task" USING btree ("is_active");--> statement-breakpoint
CREATE INDEX "task_updated_at_idx" ON "task" USING btree ("updated_at");--> statement-breakpoint
CREATE INDEX "task_schedule_id_idx" ON "task" USING btree ("schedule_id");--> statement-breakpoint
CREATE INDEX "task_awaiting_user_input_at_idx" ON "task" USING btree ("awaiting_user_input_at");--> statement-breakpoint
CREATE INDEX "task_last_finish_reason_idx" ON "task" USING btree ("last_finish_reason");--> statement-breakpoint
CREATE INDEX "task_budget_task_id_idx" ON "task_budget" USING btree ("task_id","measured_at");--> statement-breakpoint
CREATE INDEX "task_message_task_id_idx" ON "task_message" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "task_message_created_at_idx" ON "task_message" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "task_message_task_sequence_idx" ON "task_message" USING btree ("task_id","sequence_number");--> statement-breakpoint
CREATE INDEX "task_step_info_task_id_idx" ON "task_step_info" USING btree ("task_id","step_index");--> statement-breakpoint
CREATE INDEX "token_usage_task_id_idx" ON "task_token_usage" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "model_slug_idx" ON "model" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "model_provider_idx" ON "model" USING btree ("provider");--> statement-breakpoint
CREATE INDEX "model_enabled_idx" ON "model" USING btree ("enabled");--> statement-breakpoint
CREATE INDEX "model_min_tier_idx" ON "model" USING btree ("min_tier");--> statement-breakpoint
CREATE INDEX "model_sort_order_idx" ON "model" USING btree ("sort_order");--> statement-breakpoint
CREATE INDEX "tier_config_is_default_idx" ON "tier_config" USING btree ("is_default");--> statement-breakpoint
CREATE INDEX "api_key_user_id_idx" ON "user_api_key" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "api_key_provider_idx" ON "user_api_key" USING btree ("provider");--> statement-breakpoint
CREATE UNIQUE INDEX "api_key_user_provider_idx" ON "user_api_key" USING btree ("user_id","provider");--> statement-breakpoint
CREATE INDEX "user_model_user_id_idx" ON "user_model" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "user_model_user_provider_slug_idx" ON "user_model" USING btree ("user_id","provider","slug");--> statement-breakpoint
CREATE INDEX "project_user_id_idx" ON "project" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "project_is_archived_idx" ON "project" USING btree ("is_archived");--> statement-breakpoint
CREATE INDEX "project_updated_at_idx" ON "project" USING btree ("updated_at");--> statement-breakpoint
CREATE INDEX "credit_balance_user_id_idx" ON "credit_balance" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "credit_balance_period_end_idx" ON "credit_balance" USING btree ("period_end");--> statement-breakpoint
CREATE INDEX "credit_ledger_user_id_idx" ON "credit_ledger" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "credit_ledger_type_idx" ON "credit_ledger" USING btree ("type");--> statement-breakpoint
CREATE INDEX "credit_ledger_created_at_idx" ON "credit_ledger" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "credit_ledger_reference_id_uniq" ON "credit_ledger" USING btree ("reference_id");--> statement-breakpoint
CREATE INDEX "chat_conv_type_idx" ON "chat_conversation" USING btree ("type");--> statement-breakpoint
CREATE INDEX "chat_conv_last_message_at_idx" ON "chat_conversation" USING btree ("last_message_at");--> statement-breakpoint
CREATE INDEX "chat_conv_created_by_idx" ON "chat_conversation" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX "chat_conv_slug_idx" ON "chat_conversation" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "chat_member_conv_id_idx" ON "chat_member" USING btree ("conversation_id");--> statement-breakpoint
CREATE INDEX "chat_member_user_id_idx" ON "chat_member" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "chat_member_agent_id_idx" ON "chat_member" USING btree ("agent_id");--> statement-breakpoint
CREATE INDEX "chat_member_type_idx" ON "chat_member" USING btree ("member_type");--> statement-breakpoint
CREATE UNIQUE INDEX "chat_member_conv_user_idx" ON "chat_member" USING btree ("conversation_id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "chat_member_conv_agent_idx" ON "chat_member" USING btree ("conversation_id","agent_id");--> statement-breakpoint
CREATE INDEX "chat_msg_conv_id_idx" ON "chat_message" USING btree ("conversation_id");--> statement-breakpoint
CREATE INDEX "chat_msg_sender_idx" ON "chat_message" USING btree ("sender_type","sender_id");--> statement-breakpoint
CREATE INDEX "chat_msg_conv_created_idx" ON "chat_message" USING btree ("conversation_id","created_at");--> statement-breakpoint
CREATE INDEX "chat_msg_status_idx" ON "chat_message" USING btree ("status");--> statement-breakpoint
CREATE INDEX "read_receipt_message_id_idx" ON "chat_message_read_receipt" USING btree ("message_id");--> statement-breakpoint
CREATE INDEX "read_receipt_user_id_idx" ON "chat_message_read_receipt" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "read_receipt_unique_idx" ON "chat_message_read_receipt" USING btree ("message_id","user_id");--> statement-breakpoint
CREATE INDEX "chat_nudge_run_conv_idx" ON "chat_nudge_run" USING btree ("conversation_id","fired_at");--> statement-breakpoint
CREATE INDEX "chat_nudge_run_fired_at_idx" ON "chat_nudge_run" USING btree ("fired_at");--> statement-breakpoint
CREATE INDEX "agent_slug_idx" ON "agent" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "agent_is_active_idx" ON "agent" USING btree ("is_active");--> statement-breakpoint
CREATE INDEX "agent_is_builtin_idx" ON "agent" USING btree ("is_builtin");--> statement-breakpoint
CREATE INDEX "agent_execution_task_id_idx" ON "agent_execution" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "agent_execution_user_id_idx" ON "agent_execution" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "agent_execution_agent_type_idx" ON "agent_execution" USING btree ("agent_type");--> statement-breakpoint
CREATE INDEX "agent_execution_created_at_idx" ON "agent_execution" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "agent_prompt_agent_version_idx" ON "agent_prompt" USING btree ("agent_id","version");--> statement-breakpoint
CREATE INDEX "agent_prompt_agent_id_idx" ON "agent_prompt" USING btree ("agent_id");--> statement-breakpoint
CREATE INDEX "agent_prompt_status_idx" ON "agent_prompt" USING btree ("status");--> statement-breakpoint
CREATE INDEX "mcp_server_scope_idx" ON "mcp_server" USING btree ("scope");--> statement-breakpoint
CREATE INDEX "mcp_server_user_id_idx" ON "mcp_server" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "mcp_server_enabled_idx" ON "mcp_server" USING btree ("enabled");--> statement-breakpoint
CREATE INDEX "mcp_server_sort_order_idx" ON "mcp_server" USING btree ("sort_order");--> statement-breakpoint
CREATE UNIQUE INDEX "mcp_server_name_scope_user_idx" ON "mcp_server" USING btree ("name","scope","user_id");--> statement-breakpoint
CREATE INDEX "mcp_cred_user_id_idx" ON "mcp_server_credential" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "mcp_cred_server_id_idx" ON "mcp_server_credential" USING btree ("mcp_server_id");--> statement-breakpoint
CREATE UNIQUE INDEX "mcp_cred_user_server_idx" ON "mcp_server_credential" USING btree ("user_id","mcp_server_id");--> statement-breakpoint
CREATE INDEX "mcp_tool_server_id_idx" ON "mcp_server_tool" USING btree ("mcp_server_id");--> statement-breakpoint
CREATE UNIQUE INDEX "mcp_tool_server_name_idx" ON "mcp_server_tool" USING btree ("mcp_server_id","name");--> statement-breakpoint
CREATE INDEX "user_tool_setting_user_idx" ON "user_mcp_tool" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "user_tool_setting_server_idx" ON "user_mcp_tool" USING btree ("mcp_server_id");--> statement-breakpoint
CREATE UNIQUE INDEX "user_tool_setting_user_server_tool_idx" ON "user_mcp_tool" USING btree ("user_id","mcp_server_id","tool_name");--> statement-breakpoint
CREATE INDEX "upload_user_id_idx" ON "upload" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "upload_path_idx" ON "upload" USING btree ("path");--> statement-breakpoint
CREATE INDEX "upload_task_id_idx" ON "upload" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "upload_created_at_idx" ON "upload" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "upload_user_path_idx" ON "upload" USING btree ("user_id","path");--> statement-breakpoint
CREATE UNIQUE INDEX "system_skill_setting_name_idx" ON "system_skill_setting" USING btree ("name");--> statement-breakpoint
CREATE INDEX "user_skill_setting_user_id_idx" ON "user_skill_setting" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "user_skill_setting_source_idx" ON "user_skill_setting" USING btree ("source");--> statement-breakpoint
CREATE UNIQUE INDEX "user_skill_setting_unique_idx" ON "user_skill_setting" USING btree ("user_id","name","source");--> statement-breakpoint
CREATE INDEX "sandbox_user_id_idx" ON "sandbox" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "sandbox_type_idx" ON "sandbox" USING btree ("type");--> statement-breakpoint
CREATE INDEX "sandbox_status_idx" ON "sandbox" USING btree ("status");--> statement-breakpoint
CREATE INDEX "sandbox_remote_id_idx" ON "sandbox" USING btree ("remote_id");--> statement-breakpoint
CREATE INDEX "invitation_code_idx" ON "invitation_code" USING btree ("code");--> statement-breakpoint
CREATE INDEX "invitation_type_idx" ON "invitation_code" USING btree ("type");--> statement-breakpoint
CREATE INDEX "invitation_is_active_idx" ON "invitation_code" USING btree ("is_active");--> statement-breakpoint
CREATE INDEX "invitation_expires_at_idx" ON "invitation_code" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "invitation_usage_code_id_idx" ON "invitation_code_usage" USING btree ("invitation_code_id");--> statement-breakpoint
CREATE INDEX "invitation_usage_user_id_idx" ON "invitation_code_usage" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "invitation_usage_used_at_idx" ON "invitation_code_usage" USING btree ("used_at");--> statement-breakpoint
CREATE UNIQUE INDEX "invitation_usage_unique_idx" ON "invitation_code_usage" USING btree ("user_id","invitation_code_id");--> statement-breakpoint
CREATE UNIQUE INDEX "resource_company_user_url_idx" ON "resource_company" USING btree ("user_id","url");--> statement-breakpoint
CREATE INDEX "resource_company_user_id_idx" ON "resource_company" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "resource_company_name_idx" ON "resource_company" USING btree ("name");--> statement-breakpoint
CREATE INDEX "resource_company_source_idx" ON "resource_company" USING btree ("user_id","source");--> statement-breakpoint
CREATE UNIQUE INDEX "resource_person_user_url_idx" ON "resource_person" USING btree ("user_id","url");--> statement-breakpoint
CREATE INDEX "resource_person_user_id_idx" ON "resource_person" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "resource_person_name_idx" ON "resource_person" USING btree ("name");--> statement-breakpoint
CREATE INDEX "resource_person_source_idx" ON "resource_person" USING btree ("user_id","source");--> statement-breakpoint
CREATE INDEX "team_task_id_idx" ON "team" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "team_status_idx" ON "team" USING btree ("status");--> statement-breakpoint
CREATE INDEX "team_member_team_id_idx" ON "team_member" USING btree ("team_id");--> statement-breakpoint
CREATE INDEX "team_member_heartbeat_idx" ON "team_member" USING btree ("heartbeat_at") WHERE "team_member"."stream_run_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "team_member_message_team_started_idx" ON "team_member_message" USING btree ("team_id","started_at");--> statement-breakpoint
CREATE INDEX "team_member_message_member_started_idx" ON "team_member_message" USING btree ("member_id","started_at");--> statement-breakpoint
CREATE INDEX "team_member_message_credit_pending_idx" ON "team_member_message" USING btree ("credit_consumed");--> statement-breakpoint
CREATE INDEX "team_message_team_unread_idx" ON "team_message" USING btree ("team_id","read_at");--> statement-breakpoint
CREATE INDEX "team_message_to_unread_idx" ON "team_message" USING btree ("to_member_id","read_at");--> statement-breakpoint
CREATE INDEX "team_task_team_id_idx" ON "team_task" USING btree ("team_id");--> statement-breakpoint
CREATE INDEX "team_task_team_status_idx" ON "team_task" USING btree ("team_id","status");--> statement-breakpoint
CREATE INDEX "schedule_user_id_idx" ON "schedule" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "schedule_enabled_next_run_at_idx" ON "schedule" USING btree ("enabled","next_run_at");--> statement-breakpoint
CREATE INDEX "schedule_run_schedule_id_ran_at_idx" ON "schedule_run" USING btree ("schedule_id","ran_at");--> statement-breakpoint
CREATE INDEX "kanban_board_owner_id_idx" ON "kanban_board" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "kanban_card_board_id_idx" ON "kanban_card" USING btree ("board_id");--> statement-breakpoint
CREATE INDEX "kanban_card_board_position_idx" ON "kanban_card" USING btree ("board_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "task_compaction_snapshot_key_idx" ON "task_compaction_snapshot" USING btree ("source_type","source_id","key");--> statement-breakpoint
CREATE UNIQUE INDEX "task_tool_compaction_key_idx" ON "task_tool_compaction" USING btree ("source_type","source_id","tool_call_id");--> statement-breakpoint
CREATE INDEX "preference_source_idx" ON "preference" USING btree ("source_type","source_id","created_at");--> statement-breakpoint
CREATE INDEX "preference_user_idx" ON "preference" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "delivery_user_id_idx" ON "delivery" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "delivery_artifact_host_path_idx" ON "delivery_artifact" USING btree ("host_id","path");--> statement-breakpoint
CREATE INDEX "delivery_artifact_user_delivered_idx" ON "delivery_artifact" USING btree ("user_id","last_delivered_at");