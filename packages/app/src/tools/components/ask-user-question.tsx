"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertCircle, ArrowRight, HelpCircle, SkipForward } from "lucide-react";

import { extractToolName } from "@zapvol/common";
import type { ToolComponentProps, ToolInlineComponentProps, ToolName, ZapvolToolPart } from "@zapvol/common";
import type {
  AskUserQuestionInput,
  AskUserQuestionOutput,
  FormField,
  FormFieldOption,
} from "@zapvol/common/tools/ask-user-question.tool";

import { cn } from "@/lib/utils";
import { MessageContent, MessageResponse } from "@/components/ai-elements/message";
import { Shimmer } from "@/components/ai-elements/shimmer";
import { ToolContent, ToolFooter, ToolView } from "@/components/ai-elements/tool-view";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";

function pillClassName(isChecked: boolean, disabled?: boolean) {
  return cn(
    "flex items-center gap-1.5 rounded-full border border-transparent px-2.5 py-1 text-xs transition-colors select-none",
    isChecked ? "bg-foreground/10 font-medium" : "bg-foreground/5",
    disabled && "cursor-not-allowed opacity-60",
    !disabled && "cursor-pointer",
    !disabled && !isChecked && "hover:bg-foreground/10",
  );
}

/**
 * Ask User Question 工具的输出类型
 */
interface AskUserQuestionResult {
  success: boolean;
  data: AskUserQuestionOutput;
}

// ============================================================
// 类型定义
// ============================================================

type FormData = Record<string, string | string[]>;
type FormErrors = Record<string, string>;

/**
 * 自定义输入状态：key = `${fieldId}::${optionValue}`，value = 用户输入的文本
 */
type CustomInputs = Record<string, string>;

// ============================================================
// 1. 字段渲染组件
// ============================================================

interface FieldRendererProps {
  field: FormField;
  value: string | string[];
  onChange: (value: string | string[]) => void;
  customInputs: CustomInputs;
  onCustomInputChange: (key: string, text: string) => void;
  error?: string;
  disabled?: boolean;
  className?: string;
}

/**
 * Checkbox 字段组件（多选）
 */
function CheckboxField({
  field,
  value,
  onChange,
  customInputs,
  onCustomInputChange,
  error,
  disabled,
  className,
}: FieldRendererProps) {
  const selectedValues = Array.isArray(value) ? value : [];

  const handleToggle = (optionValue: string) => {
    if (disabled) return;
    const newValues = selectedValues.includes(optionValue)
      ? selectedValues.filter((v) => v !== optionValue)
      : [...selectedValues, optionValue];
    onChange(newValues);
  };

  const normalOptions = (field.options ?? []).filter((o) => !o.allowCustomInput);
  const customOptions = (field.options ?? []).filter((o) => o.allowCustomInput);

  return (
    <Field className={className}>
      <FieldLabel>{field.label}</FieldLabel>
      {field.description && <FieldDescription className="text-xs">{field.description}</FieldDescription>}

      <div className="space-y-2">
        {normalOptions.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {normalOptions.map((option: FormFieldOption) => {
              const isChecked = selectedValues.includes(option.value);
              const optionId = `${field.id}-${option.value}`;
              return (
                <label key={option.value} htmlFor={optionId} className={pillClassName(isChecked, disabled)}>
                  <Checkbox
                    id={optionId}
                    checked={isChecked}
                    onCheckedChange={() => handleToggle(option.value)}
                    disabled={disabled}
                  />
                  <span>{option.label}</span>
                </label>
              );
            })}
          </div>
        )}

        {customOptions.map((option: FormFieldOption) => {
          const isChecked = selectedValues.includes(option.value);
          const customKey = `${field.id}::${option.value}`;
          return (
            <div key={option.value} className="flex items-center gap-2 px-1">
              <Checkbox checked={isChecked} onCheckedChange={() => handleToggle(option.value)} disabled={disabled} />
              <input
                type="text"
                placeholder={option.label}
                value={customInputs[customKey] ?? ""}
                onChange={(e) => onCustomInputChange(customKey, e.target.value)}
                onFocus={() => {
                  if (!isChecked) handleToggle(option.value);
                }}
                disabled={disabled}
                className={cn(
                  "placeholder:text-muted-foreground flex-1 border-b bg-transparent text-xs transition-colors outline-none",
                  isChecked ? "border-foreground" : "border-border",
                )}
              />
            </div>
          );
        })}
      </div>

      {error && <FieldError>{error}</FieldError>}
    </Field>
  );
}

/**
 * Text 字段组件（使用 Textarea）
 */
function TextareaField({ field, value, onChange, error, disabled, className }: FieldRendererProps) {
  // customInputs / onCustomInputChange not needed for plain textarea fields
  return (
    <Field className={className}>
      <FieldLabel htmlFor={field.id}>{field.label}</FieldLabel>
      {field.description && <FieldDescription className="text-xs">{field.description}</FieldDescription>}

      <Textarea
        id={field.id}
        placeholder={field.placeholder}
        value={value || ""}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={!!error}
        rows={2}
        disabled={disabled}
        className={cn(disabled && "cursor-not-allowed opacity-70")}
      />

      {error && <FieldError>{error}</FieldError>}
    </Field>
  );
}

/**
 * Radio 字段组件（单选）
 */
function RadioField({
  field,
  value,
  onChange,
  customInputs,
  onCustomInputChange,
  error,
  disabled,
  className,
}: FieldRendererProps) {
  const normalOptions = (field.options ?? []).filter((o) => !o.allowCustomInput);
  const customOptions = (field.options ?? []).filter((o) => o.allowCustomInput);

  return (
    <Field className={className}>
      <FieldLabel>{field.label}</FieldLabel>
      {field.description && <FieldDescription className="text-xs">{field.description}</FieldDescription>}

      <RadioGroup value={value as string} onValueChange={onChange} disabled={disabled} className="space-y-2">
        {normalOptions.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {normalOptions.map((option: FormFieldOption) => {
              const isChecked = option.value === value;
              const optionId = `${field.id}-${option.value}`;
              return (
                <label key={option.value} htmlFor={optionId} className={pillClassName(isChecked, disabled)}>
                  <RadioGroupItem value={option.value} id={optionId} />
                  <span>{option.label}</span>
                </label>
              );
            })}
          </div>
        )}

        {customOptions.map((option: FormFieldOption) => {
          const isChecked = option.value === value;
          const customKey = `${field.id}::${option.value}`;
          return (
            <div key={option.value} className="flex items-center gap-2 px-1">
              <RadioGroupItem value={option.value} id={`${field.id}-${option.value}`} />
              <input
                type="text"
                placeholder={option.label}
                value={customInputs[customKey] ?? ""}
                onChange={(e) => onCustomInputChange(customKey, e.target.value)}
                onFocus={() => onChange(option.value)}
                disabled={disabled}
                className={cn(
                  "placeholder:text-muted-foreground flex-1 border-b bg-transparent text-xs transition-colors outline-none",
                  isChecked ? "border-foreground" : "border-border",
                )}
              />
            </div>
          );
        })}
      </RadioGroup>

      {error && <FieldError>{error}</FieldError>}
    </Field>
  );
}

/**
 * 动态字段渲染器
 */
function FieldRenderer(props: FieldRendererProps) {
  switch (props.field.type) {
    case "checkbox":
      return <CheckboxField {...props} />;
    case "radio":
      return <RadioField {...props} />;
    case "textarea":
      return <TextareaField {...props} />;
    default:
      return null;
  }
}

/**
 * 将自定义输入文本合并到 formData 中，替换对应 option.value
 * - radio：若选中项有 allowCustomInput，用输入文本替换值
 * - checkbox：将数组中的 option.value 替换为输入文本（若有输入），过滤空输入
 */
function resolveCustomInputs(fields: FormField[], formData: FormData, customInputs: CustomInputs): FormData {
  const resolved = { ...formData };
  for (const field of fields) {
    if (!field.options) continue;
    const customOptions = field.options.filter((o) => o.allowCustomInput);
    if (customOptions.length === 0) continue;

    const val = resolved[field.id];
    if (field.type === "radio") {
      const selectedOption = customOptions.find((o) => o.value === val);
      if (selectedOption) {
        const text = customInputs[`${field.id}::${selectedOption.value}`]?.trim();
        if (text) resolved[field.id] = text;
      }
    } else if (field.type === "checkbox") {
      const arr = Array.isArray(val) ? val : [];
      resolved[field.id] = arr.map((v) => {
        const customOpt = customOptions.find((o) => o.value === v);
        if (!customOpt) return v;
        const text = customInputs[`${field.id}::${v}`]?.trim();
        return text || v;
      });
    }
  }
  return resolved;
}

// ============================================================
// 2. 表单组件 - 用于 input-available 状态显示完整表单
// ============================================================

interface AskUserQuestionFormProps {
  part: ZapvolToolPart;
  addToolOutput?: ToolComponentProps<AskUserQuestionResult>["addToolOutput"];
  readOnly?: boolean;
  defaultValues?: FormData;
}

const AskUserQuestionFormComponent = ({
  part,
  addToolOutput,
  readOnly = false,
  defaultValues = {},
}: AskUserQuestionFormProps) => {
  const input = (part.input ?? { question: "", fields: [] }) as AskUserQuestionInput;
  if (!input.fields) input.fields = [];
  const [formData, setFormData] = useState<FormData>(defaultValues);
  const [customInputs, setCustomInputs] = useState<CustomInputs>({});
  const [errors, setErrors] = useState<FormErrors>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isInitialized, setIsInitialized] = useState(false);
  const toolName = extractToolName(part.type) as ToolName;

  const handleCustomInputChange = (key: string, text: string) => {
    setCustomInputs((prev) => ({ ...prev, [key]: text }));
  };

  // 计算字段的稳定标识（用于检测 fields 是否真的变化）
  const fieldsKey = useMemo(() => {
    return input.fields.map((f) => `${f.id}:${f.type}:${f.defaultValue}`).join("|");
  }, [input.fields]);

  // 初始化默认值（仅在 fields 真正变化或首次加载时执行）
  useEffect(() => {
    if (isInitialized) return; // 已初始化过，跳过

    // 如果处于只读模式且有初始值，直接使用，不再覆盖
    if (readOnly && Object.keys(defaultValues).length > 0) {
      setFormData(defaultValues);
      setIsInitialized(true);
      return;
    }

    const defaults: FormData = {};
    input.fields.forEach((field) => {
      // 优先使用传入的 defaultValues (例如 draft)
      if (defaultValues[field.id] !== undefined) {
        defaults[field.id] = defaultValues[field.id];
      } else if (field.defaultValue !== undefined) {
        defaults[field.id] = field.defaultValue;
      }
    });
    setFormData(defaults);
    setIsInitialized(true);
  }, [fieldsKey, isInitialized, input.fields, readOnly, defaultValues]);

  // 更新字段值
  const handleFieldChange = (fieldId: string, value: string | string[]) => {
    if (readOnly) return;
    setFormData((prev) => ({ ...prev, [fieldId]: value }));
    // 清除该字段的错误
    if (errors[fieldId]) {
      setErrors((prev) => {
        const newErrors = { ...prev };
        delete newErrors[fieldId];
        return newErrors;
      });
    }
  };

  // 验证表单
  const validateForm = (): boolean => {
    const newErrors: FormErrors = {};

    input.fields.forEach((field) => {
      const value = formData[field.id];

      // 必填验证
      if (field.required) {
        if (value === undefined || value === null || value === "") {
          newErrors[field.id] = `${field.label} 是必填项`;
          return;
        }
        if (Array.isArray(value) && value.length === 0) {
          newErrors[field.id] = `${field.label} 至少选择一项`;
          return;
        }
      }

      // 如果有值，进行正则验证
      if (
        value !== undefined &&
        value !== null &&
        value !== "" &&
        field.validation?.pattern &&
        typeof value === "string"
      ) {
        const regex = new RegExp(field.validation.pattern);
        if (!regex.test(value)) {
          newErrors[field.id] = field.validation.message || `${field.label} 格式不正确`;
        }
      }
    });

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  // 提交表单
  const handleSubmit = async () => {
    if (!validateForm()) {
      return;
    }

    setIsSubmitting(true);
    try {
      await addToolOutput?.({
        tool: toolName,
        toolCallId: part.toolCallId,
        output: {
          success: true,
          data: resolveCustomInputs(input.fields, formData, customInputs),
        },
      });
    } catch (error) {
      console.error("Failed to submit form:", error);
      setErrors({
        _form: "提交失败，请重试",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  // 跳过表单（使用默认值）
  const handleSkip = async () => {
    setIsSubmitting(true);
    try {
      await addToolOutput?.({
        tool: toolName,
        toolCallId: part.toolCallId,
        output: {
          success: true,
          data: resolveCustomInputs(input.fields, formData, customInputs),
        },
      });
    } catch (error) {
      console.error("Failed to skip form:", error);
      setErrors({
        _form: "操作失败，请重试",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <>
      <ToolContent>
        <div className="space-y-2">
          <FieldGroup className="gap-6">
            {input.fields.map((field) => (
              <FieldRenderer
                key={field.id}
                field={field}
                value={formData[field.id]}
                onChange={(value) => handleFieldChange(field.id, value)}
                customInputs={customInputs}
                onCustomInputChange={handleCustomInputChange}
                error={errors[field.id]}
                disabled={readOnly}
              />
            ))}
          </FieldGroup>

          {errors._form && (
            <div className="text-destructive mt-4 flex items-center gap-2 text-sm">
              <AlertCircle className="size-4" />
              <span>{errors._form}</span>
            </div>
          )}
        </div>
      </ToolContent>

      <ToolFooter className="justify-between">
        <span className="text-muted-foreground flex items-center gap-1 text-xs font-semibold">
          <HelpCircle className="size-3.5" />
          向用户提问
        </span>
        <div className="flex items-center gap-1">
          <Button size="xs" variant="ghost" onClick={handleSkip} disabled={isSubmitting || readOnly}>
            <SkipForward className="size-4" />
            跳过
          </Button>
          <Button size="xs" onClick={handleSubmit} disabled={isSubmitting || readOnly}>
            {isSubmitting ? "提交中..." : readOnly ? "已提交" : "继续"}
            <ArrowRight className="size-4" />
          </Button>
        </div>
      </ToolFooter>
    </>
  );
};

/**
 * Ask User Question 表单组件
 * 用于 HITL 桥（AgentInput.headerSlot），渲染完整交互表单
 */
export function AskUserQuestionFormPanel({ part, addToolOutput }: ToolComponentProps<AskUserQuestionResult>) {
  const input = part.input as AskUserQuestionInput;

  return (
    <ToolView part={part} title={input?.title} description={input?.description}>
      <AskUserQuestionFormComponent part={part} addToolOutput={addToolOutput} />
    </ToolView>
  );
}

/**
 * Ask User Question 消息流内联组件
 * 在对话主体中根据 state 渲染对应内容：
 * - input-streaming：问题生成中
 * - input-available / approval-requested / approval-responded：正在等待用户回答
 * - output-available：已提交的只读摘要
 * - output-error / output-denied：错误占位
 */
export function AskUserQuestionInlineComponent({ part }: ToolInlineComponentProps) {
  switch (part.state) {
    case "input-streaming":
      return <Shimmer className="text-sm">问题生成中</Shimmer>;

    case "input-available":
    case "approval-requested":
    case "approval-responded":
      return <Shimmer className="text-sm">正在等待用户回答</Shimmer>;

    case "output-available": {
      const input = part.input as AskUserQuestionInput;
      const answers = ((part.output as AskUserQuestionResult)?.data ?? {}) as AskUserQuestionOutput;

      const items: string[] = [];
      if (input?.fields && input.fields.length > 0) {
        for (const field of input.fields) {
          const answer = answers[field.id];
          const getLabel = (val: string) => field.options?.find((o) => o.value === val)?.label ?? val;
          const labels = Array.isArray(answer) ? answer.map(getLabel) : answer ? [getLabel(answer)] : [];
          const answerText = labels.length > 0 ? labels.join("、") : "—";
          items.push(`- ${field.label} ${answerText}`);
        }
      }

      return (
        <MessageContent>
          <MessageResponse>{items.join("\n") || (input?.title ?? "用户回答")}</MessageResponse>
        </MessageContent>
      );
    }

    case "output-error":
    case "output-denied":
    default:
      return null;
  }
}
