import { z } from "zod";

// ── Color system ──

export const KANBAN_COLORS = ["primary", "secondary", "success", "warning", "destructive", "muted"] as const;

export type KanbanColor = (typeof KANBAN_COLORS)[number];

// ── Zod schemas ──

export const memberSchema = z.object({
  uid: z.string(),
  name: z.string(),
  avatar: z.string().optional(),
});

export const labelSchema = z.object({
  id: z.string(),
  text: z.string(),
  color: z.enum(KANBAN_COLORS),
});

export const kanbanTaskSchema = z.object({
  id: z.string(),
  title: z.string(),
  slug: z.string(),
  description: z.string().optional(),
  cover: z.string().optional(),
  status: z.string().optional(),
  color: z.enum(KANBAN_COLORS).default("muted"),
  labels: z.array(labelSchema).default([]),
  members: z.array(memberSchema).default([]),
  attachmentsCount: z.number().default(0),
  commentsCount: z.number().default(0),
  dueDate: z.date().optional(),
});

export const columnSchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  color: z.enum(KANBAN_COLORS),
  icon: z.string().optional(),
  tasks: z.array(z.string()).default([]),
});

export const boardSchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  isPrivate: z.boolean().default(false),
  columns: z.array(columnSchema).default([]),
  tasks: z.array(kanbanTaskSchema).default([]),
});

// ── Types ──

export type Member = z.infer<typeof memberSchema>;
export type Label = z.infer<typeof labelSchema>;
export type Task = z.infer<typeof kanbanTaskSchema>;
export type Column = z.infer<typeof columnSchema>;
export type Board = z.infer<typeof boardSchema>;

// ── Contract Input types ──

export interface CreateBoardInput {
  name: string;
  isPrivate?: boolean;
  columns?: Array<{ name: string; color: KanbanColor }>;
}

export interface UpdateBoardInput {
  name?: string;
  isPrivate?: boolean;
  columns?: Array<{ id?: string; name: string; color: KanbanColor }>;
}

export interface CreateColumnInput {
  name: string;
  color: KanbanColor;
}

export interface UpdateColumnInput {
  name?: string;
  color?: KanbanColor;
}

export interface CreateKanbanTaskInput {
  title: string;
  description?: string;
  color?: KanbanColor;
}

export interface UpdateKanbanTaskInput {
  title?: string;
  description?: string;
  color?: KanbanColor;
  labels?: Label[];
  members?: Member[];
  dueDate?: Date;
}

// ── UI-only: Tailwind class mappings ──

export const colorClasses: Record<
  KanbanColor,
  { bg: string; text: string; softBg: string; dot: string; ring: string; border: string }
> = {
  primary: {
    bg: "bg-primary",
    text: "text-primary",
    softBg: "bg-primary/10",
    dot: "bg-primary",
    ring: "ring-primary",
    border: "border-l-primary",
  },
  secondary: {
    bg: "bg-secondary",
    text: "text-secondary-foreground",
    softBg: "bg-secondary/50",
    dot: "bg-secondary-foreground",
    ring: "ring-secondary",
    border: "border-l-secondary",
  },
  success: {
    bg: "bg-success",
    text: "text-success",
    softBg: "bg-success/10",
    dot: "bg-success",
    ring: "ring-success",
    border: "border-l-success",
  },
  warning: {
    bg: "bg-warning",
    text: "text-warning",
    softBg: "bg-warning/10",
    dot: "bg-warning",
    ring: "ring-warning",
    border: "border-l-warning",
  },
  destructive: {
    bg: "bg-destructive",
    text: "text-destructive",
    softBg: "bg-destructive/10",
    dot: "bg-destructive",
    ring: "ring-destructive",
    border: "border-l-destructive",
  },
  muted: {
    bg: "bg-muted",
    text: "text-muted-foreground",
    softBg: "bg-muted/50",
    dot: "bg-muted-foreground",
    ring: "ring-muted",
    border: "border-l-muted",
  },
};

// ── Form schemas (UI-only, for react-hook-form) ──

export const addBoardFormSchema = z.object({
  name: z.string().min(1, "Please enter the name of board"),
  columns: z.array(
    z.object({ name: z.string().min(1, "Please enter the name of column"), color: z.enum(KANBAN_COLORS) }),
  ),
  isPrivate: z.boolean(),
});

export const editBoardFormSchema = z.object({
  name: z.string().min(1, "Please enter the name of board"),
  columns: z.array(
    z.object({
      id: z.string().optional(),
      name: z.string().min(1, "Please enter the name of column"),
      color: z.enum(KANBAN_COLORS),
    }),
  ),
  isPrivate: z.boolean(),
});

export const columnFormSchema = z.object({
  name: z.string().min(1, "Please enter the name of column"),
  color: z.enum(KANBAN_COLORS),
});

export const taskFormSchema = z.object({
  title: z.string().min(1, "Please enter the title of task"),
  labels: z.array(z.object({ id: z.string(), text: z.string(), color: z.enum(KANBAN_COLORS) })),
  members: z.array(z.object({ uid: z.string(), name: z.string(), avatar: z.string().optional() })),
  description: z.string().optional(),
  dueDate: z.date().optional(),
  color: z.enum(KANBAN_COLORS),
});

export const addTaskFormSchema = z.object({
  title: z.string().min(1, "Title is required"),
});

export type AddBoardFormValues = z.infer<typeof addBoardFormSchema>;
export type EditBoardFormValues = z.infer<typeof editBoardFormSchema>;
export type ColumnFormValues = z.infer<typeof columnFormSchema>;
export type TaskFormValues = z.infer<typeof taskFormSchema>;
export type AddTaskFormValues = z.infer<typeof addTaskFormSchema>;
