/**
 * Ask User Question 工具 - 通用定义
 */

import { z } from "zod";

import { TOOL_NAME_ASK_USER_QUESTION } from "../ai/constants";
import type { BaseToolConfig } from "../types/tool";

export const formFieldOptionSchema = z.object({
  value: z.string().describe("Option value"),
  label: z.string().describe("Option display text"),
  allowCustomInput: z.boolean().optional().describe("If true, reveals inline text input when selected."),
});

export const formFieldValidationSchema = z.object({
  pattern: z.string().optional().describe("Regex pattern for text validation"),
  message: z.string().optional().describe("Validation error message"),
});

export const formFieldSchema = z.object({
  id: z.string().describe("Unique field identifier"),
  type: z.enum(["radio", "checkbox", "textarea"]).describe("Field type"),
  label: z.string().describe("Field label"),
  placeholder: z.string().optional().describe("Input placeholder text"),
  description: z.string().optional().describe("Field description"),
  required: z.boolean().optional().default(false).describe("Whether the field is required"),
  options: z.array(formFieldOptionSchema).max(4).optional().describe("Options for radio/checkbox"),
  defaultValue: z
    .union([z.string(), z.array(z.string())])
    .optional()
    .describe("Recommended default value"),
  validation: formFieldValidationSchema.optional().describe("Validation rules"),
});

export const askUserQuestionInputSchema = z.object({
  title: z.string().describe("Form title"),
  description: z.string().optional().describe("Form description"),
  fields: z.array(formFieldSchema).min(1).max(3).describe("List of form fields"),
});

export type FormFieldOption = z.infer<typeof formFieldOptionSchema>;
export type FormFieldValidation = z.infer<typeof formFieldValidationSchema>;
export type FormField = z.infer<typeof formFieldSchema>;
export type AskUserQuestionInput = z.infer<typeof askUserQuestionInputSchema>;
export type AskUserQuestionOutput = Record<string, string | string[]>;

export const askUserQuestionBaseConfig: BaseToolConfig<typeof askUserQuestionInputSchema> = {
  name: TOOL_NAME_ASK_USER_QUESTION,
  inputSchema: askUserQuestionInputSchema,
};
