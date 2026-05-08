import type { z } from "zod";

import type {
  createScheduleSchema,
  previewCronSchema,
  Schedule,
  ScheduleRun,
  toggleScheduleSchema,
  updateScheduleSchema,
} from "@zapvol/common";

export type CreateScheduleData = z.input<typeof createScheduleSchema>;
export type UpdateScheduleData = z.input<typeof updateScheduleSchema>;
export type ToggleScheduleData = z.input<typeof toggleScheduleSchema>;
export type PreviewCronData = z.input<typeof previewCronSchema>;

export interface ScheduleService {
  list(): Promise<Schedule[]>;
  get(id: string): Promise<Schedule>;
  create(data: CreateScheduleData): Promise<Schedule>;
  update(id: string, data: UpdateScheduleData): Promise<Schedule>;
  toggle(id: string, enabled: boolean): Promise<Schedule>;
  remove(id: string): Promise<void>;
  runNow(id: string): Promise<Schedule>;
  preview(data: PreviewCronData): Promise<{ runs: number[] }>;
  listRuns(id: string, options?: { limit?: number; offset?: number }): Promise<ScheduleRun[]>;
}
