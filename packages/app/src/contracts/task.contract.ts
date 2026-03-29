import type { CreateTaskData, CreateTaskInput, MessageData, Task, TaskDetail, UpdateTaskInput } from "@zapvol/common";

export interface TaskService {
  list(projectId?: string): Promise<Task[]>;
  get(id: string): Promise<TaskDetail>;
  create(data: CreateTaskInput): Promise<CreateTaskData>;
  update(id: string, data: UpdateTaskInput): Promise<TaskDetail>;
  remove(id: string): Promise<void>;
  getMessages(id: string, options?: { limit?: number; afterSequence?: number }): Promise<MessageData[]>;
  abort(id: string): Promise<void>;
  stream(id: string, content: string): Promise<{ status: string; sequenceNumber: number }>;
}
