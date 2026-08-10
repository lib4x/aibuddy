-- 思考档位成为模型属性:admin 为平台模型、用户为 BYOK 模型配置的 `reasoning_effort`
-- (ReasoningEffort 枚举:none / provider-default / minimal / low / medium / high / xhigh)。
-- agent 层经 resolveModel → buildRuntimeConfig 派生 RuntimeConfig.reasoning,取代前端逐轮开关。
-- NOT NULL DEFAULT 'none':既有行回填为“不思考”,上线后 admin 需为会思考的模型逐个设档。

ALTER TABLE "model" ADD COLUMN "reasoning_effort" varchar(20) DEFAULT 'none' NOT NULL;
--> statement-breakpoint
ALTER TABLE "user_model" ADD COLUMN "reasoning_effort" varchar(20) DEFAULT 'none' NOT NULL;
