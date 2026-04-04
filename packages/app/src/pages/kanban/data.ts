import { assetUrl } from "@/lib/utils";

import type {
  Board,
  Column,
  CreateBoardInput,
  CreateColumnInput,
  CreateKanbanTaskInput,
  Label,
  Member,
  Task,
  UpdateBoardInput,
  UpdateColumnInput,
  UpdateKanbanTaskInput,
} from "./types";

// ── Mock Data ──

const year = new Date().getFullYear();

function randomId() {
  return crypto.randomUUID().slice(0, 8);
}

function toSlug(str: string) {
  return str
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^\w-]+/g, "");
}

const webMembers: Member[] = [
  { uid: "w1", name: "Alice Chen", avatar: assetUrl("images/avatar/avatar-1.jpg") },
  { uid: "w2", name: "Bob Wang", avatar: assetUrl("images/avatar/avatar-4.jpg") },
  { uid: "w3", name: "Charlie Li", avatar: assetUrl("images/avatar/avatar-5.jpg") },
  { uid: "w4", name: "Diana Zhang" },
  { uid: "w5", name: "Eric Liu", avatar: assetUrl("images/avatar/avatar-11.jpg") },
];

const webLabels: Label[] = [
  { id: "wl1", text: "Frontend", color: "primary" },
  { id: "wl2", text: "Backend", color: "secondary" },
  { id: "wl3", text: "Design", color: "success" },
  { id: "wl4", text: "Bug", color: "destructive" },
  { id: "wl5", text: "Feature", color: "warning" },
];

let boards: Board[] = [
  {
    id: "web-1",
    name: "E-Commerce Sprint 24",
    slug: "e-commerce-sprint-24",
    isPrivate: false,
    columns: [
      { id: "wc1", name: "Backlog", slug: "backlog", color: "muted", tasks: ["wt1", "wt2"] },
      { id: "wc2", name: "In Development", slug: "in-development", color: "primary", tasks: ["wt3", "wt4"] },
      { id: "wc3", name: "Code Review", slug: "code-review", color: "warning", tasks: ["wt5"] },
      { id: "wc4", name: "QA Testing", slug: "qa-testing", color: "secondary", tasks: ["wt6"] },
      { id: "wc5", name: "Done", slug: "done", color: "success", tasks: ["wt7", "wt8"] },
    ],
    tasks: [
      {
        id: "wt1",
        title: "Product search optimization",
        slug: "product-search-optimization",
        description: "Improve search relevance using Elasticsearch",
        cover: assetUrl("images/objects/object-3.jpg"),
        status: "backlog",
        color: "muted",
        labels: [webLabels[1]!],
        members: [webMembers[1]!],
        commentsCount: 2,
        attachmentsCount: 0,
        dueDate: new Date(year, 6, 15),
      },
      {
        id: "wt2",
        title: "Wishlist feature",
        slug: "wishlist-feature",
        description: "Allow users to save products to wishlist",
        status: "backlog",
        color: "muted",
        labels: [webLabels[4]!],
        members: [webMembers[2]!],
        commentsCount: 0,
        attachmentsCount: 1,
        dueDate: new Date(year, 7, 1),
      },
      {
        id: "wt3",
        title: "Shopping cart redesign",
        slug: "shopping-cart-redesign",
        description: "Redesign cart page with new UI components",
        cover: assetUrl("images/objects/object-7.jpg"),
        status: "in-development",
        color: "primary",
        labels: [webLabels[0]!, webLabels[2]!],
        members: [webMembers[0]!, webMembers[3]!],
        commentsCount: 5,
        attachmentsCount: 3,
        dueDate: new Date(year, 5, 20),
      },
      {
        id: "wt4",
        title: "Payment gateway integration",
        slug: "payment-gateway-integration",
        description: "Integrate Stripe and PayPal payment methods",
        status: "in-development",
        color: "muted",
        labels: [webLabels[1]!],
        members: [webMembers[1]!],
        commentsCount: 8,
        attachmentsCount: 2,
        dueDate: new Date(year, 5, 25),
      },
      {
        id: "wt5",
        title: "Order tracking page",
        slug: "order-tracking-page",
        description: "Real-time order tracking with map integration",
        cover: assetUrl("images/objects/object-12.jpg"),
        status: "code-review",
        color: "warning",
        labels: [webLabels[0]!],
        members: [webMembers[0]!, webMembers[4]!],
        commentsCount: 3,
        attachmentsCount: 1,
        dueDate: new Date(year, 5, 18),
      },
      {
        id: "wt6",
        title: "Fix checkout flow crash",
        slug: "fix-checkout-flow-crash",
        description: "Users report crash when applying discount codes",
        status: "qa-testing",
        color: "destructive",
        labels: [webLabels[3]!],
        members: [webMembers[2]!],
        commentsCount: 4,
        attachmentsCount: 0,
        dueDate: new Date(year, 5, 12),
      },
      {
        id: "wt7",
        title: "User reviews system",
        slug: "user-reviews-system",
        description: "Product reviews with star ratings",
        cover: assetUrl("images/objects/object-15.jpg"),
        status: "done",
        color: "success",
        labels: [webLabels[4]!],
        members: [webMembers[3]!],
        commentsCount: 6,
        attachmentsCount: 2,
        dueDate: new Date(year, 5, 5),
      },
      {
        id: "wt8",
        title: "Responsive product grid",
        slug: "responsive-product-grid",
        description: "Mobile-first responsive product listing",
        status: "done",
        color: "success",
        labels: [webLabels[0]!, webLabels[2]!],
        members: [webMembers[4]!],
        commentsCount: 1,
        attachmentsCount: 0,
        dueDate: new Date(year, 5, 3),
      },
    ],
  },
  {
    id: "web-2",
    name: "Marketing Campaign",
    slug: "marketing-campaign",
    isPrivate: true,
    columns: [
      { id: "mc1", name: "Ideas", slug: "ideas", color: "muted", tasks: ["mt1"] },
      { id: "mc2", name: "In Progress", slug: "in-progress", color: "primary", tasks: ["mt2"] },
      { id: "mc3", name: "Launched", slug: "launched", color: "success", tasks: ["mt3"] },
    ],
    tasks: [
      {
        id: "mt1",
        title: "Summer sale banner design",
        slug: "summer-sale-banner",
        description: "Design banners for summer promotion",
        cover: assetUrl("images/objects/object-5.jpg"),
        status: "ideas",
        color: "muted",
        labels: [webLabels[2]!],
        members: [webMembers[3]!],
        commentsCount: 0,
        attachmentsCount: 0,
        dueDate: new Date(year, 6, 1),
      },
      {
        id: "mt2",
        title: "Email newsletter template",
        slug: "email-newsletter",
        description: "Create responsive email template",
        status: "in-progress",
        color: "primary",
        labels: [webLabels[0]!],
        members: [webMembers[0]!],
        commentsCount: 2,
        attachmentsCount: 1,
        dueDate: new Date(year, 5, 28),
      },
      {
        id: "mt3",
        title: "Social media campaign",
        slug: "social-media-campaign",
        description: "Q2 social media push",
        status: "launched",
        color: "success",
        labels: [webLabels[4]!],
        members: [webMembers[4]!],
        commentsCount: 5,
        attachmentsCount: 3,
        dueDate: new Date(year, 5, 10),
      },
    ],
  },
];

// ── Helper: deep clone + find ──

function cloneBoards(): Board[] {
  return JSON.parse(JSON.stringify(boards));
}

function findBoard(boardId: string): Board | null {
  return boards.find((b) => b.id === boardId) ?? null;
}

// ── Kanban Service Contract ──

export interface KanbanService {
  listBoards(userId: string): Promise<Board[]>;
  getBoard(boardId: string, userId: string): Promise<Board | null>;
  createBoard(userId: string, input: CreateBoardInput): Promise<Board>;
  updateBoard(boardId: string, userId: string, updates: UpdateBoardInput): Promise<Board>;
  deleteBoard(boardId: string, userId: string): Promise<void>;
  createColumn(boardId: string, userId: string, input: CreateColumnInput): Promise<Board>;
  updateColumn(boardId: string, columnId: string, userId: string, updates: UpdateColumnInput): Promise<Board>;
  deleteColumn(boardId: string, columnId: string, userId: string): Promise<Board>;
  reorderColumns(boardId: string, userId: string, columnIds: string[]): Promise<Board>;
  createTask(boardId: string, columnId: string, userId: string, input: CreateKanbanTaskInput): Promise<Board>;
  updateTask(boardId: string, taskId: string, userId: string, updates: UpdateKanbanTaskInput): Promise<Board>;
  deleteTask(boardId: string, taskId: string, userId: string): Promise<Board>;
  moveTask(boardId: string, taskId: string, userId: string, targetColumnId: string, position: number): Promise<Board>;
  reorderTasks(boardId: string, columnId: string, userId: string, taskIds: string[]): Promise<Board>;
  listMembers(userId: string): Promise<Member[]>;
  listLabels(userId: string): Promise<Label[]>;
}

// ── Mock implementation ──

export const kanbanService: KanbanService = {
  async listBoards() {
    return cloneBoards();
  },

  async getBoard(boardId) {
    const board = findBoard(boardId);
    return board ? JSON.parse(JSON.stringify(board)) : null;
  },

  async createBoard(_userId, input: CreateBoardInput) {
    const newBoard: Board = {
      id: randomId(),
      name: input.name,
      slug: toSlug(input.name),
      isPrivate: input.isPrivate ?? false,
      columns:
        input.columns?.map((col) => ({
          id: randomId(),
          name: col.name,
          slug: toSlug(col.name),
          color: col.color,
          tasks: [],
        })) ?? [],
      tasks: [],
    };
    boards = [...boards, newBoard];
    return JSON.parse(JSON.stringify(newBoard));
  },

  async updateBoard(boardId, _userId, updates: UpdateBoardInput) {
    boards = boards.map((b) => {
      if (b.id !== boardId) return b;
      const updated = { ...b };
      if (updates.name !== undefined) {
        updated.name = updates.name;
        updated.slug = toSlug(updates.name);
      }
      if (updates.isPrivate !== undefined) updated.isPrivate = updates.isPrivate;
      if (updates.columns) {
        updated.columns = updates.columns.map((col) => {
          if (col.id) {
            const existing = b.columns.find((c) => c.id === col.id);
            if (existing) return { ...existing, name: col.name, slug: toSlug(col.name), color: col.color };
          }
          return { id: randomId(), name: col.name, slug: toSlug(col.name), color: col.color, tasks: [] as string[] };
        });
      }
      return updated;
    });
    return JSON.parse(JSON.stringify(findBoard(boardId)!));
  },

  async deleteBoard(boardId) {
    boards = boards.filter((b) => b.id !== boardId);
  },

  async createColumn(boardId, _userId, input: CreateColumnInput) {
    const col: Column = { id: randomId(), name: input.name, slug: toSlug(input.name), color: input.color, tasks: [] };
    boards = boards.map((b) => (b.id === boardId ? { ...b, columns: [...b.columns, col] } : b));
    return JSON.parse(JSON.stringify(findBoard(boardId)!));
  },

  async updateColumn(boardId, columnId, _userId, updates: UpdateColumnInput) {
    boards = boards.map((b) =>
      b.id === boardId
        ? {
            ...b,
            columns: b.columns.map((c) =>
              c.id === columnId
                ? {
                    ...c,
                    ...(updates.name !== undefined ? { name: updates.name, slug: toSlug(updates.name) } : {}),
                    ...(updates.color !== undefined ? { color: updates.color } : {}),
                  }
                : c,
            ),
          }
        : b,
    );
    return JSON.parse(JSON.stringify(findBoard(boardId)!));
  },

  async deleteColumn(boardId, columnId) {
    boards = boards.map((b) => (b.id === boardId ? { ...b, columns: b.columns.filter((c) => c.id !== columnId) } : b));
    return JSON.parse(JSON.stringify(findBoard(boardId)!));
  },

  async reorderColumns(boardId, _userId, columnIds: string[]) {
    boards = boards.map((b) => {
      if (b.id !== boardId) return b;
      const colMap = new Map(b.columns.map((c) => [c.id, c]));
      return { ...b, columns: columnIds.map((id) => colMap.get(id)!).filter(Boolean) };
    });
    return JSON.parse(JSON.stringify(findBoard(boardId)!));
  },

  async createTask(boardId, columnId, _userId, input: CreateKanbanTaskInput) {
    const task: Task = {
      id: randomId(),
      title: input.title,
      slug: toSlug(input.title),
      description: input.description,
      color: input.color ?? "muted",
      labels: [],
      members: [],
      commentsCount: 0,
      attachmentsCount: 0,
    };
    boards = boards.map((b) =>
      b.id === boardId
        ? {
            ...b,
            tasks: [...b.tasks, task],
            columns: b.columns.map((c) => (c.id === columnId ? { ...c, tasks: [...c.tasks, task.id] } : c)),
          }
        : b,
    );
    return JSON.parse(JSON.stringify(findBoard(boardId)!));
  },

  async updateTask(boardId, taskId, _userId, updates: UpdateKanbanTaskInput) {
    boards = boards.map((b) =>
      b.id === boardId
        ? {
            ...b,
            tasks: b.tasks.map((t) =>
              t.id === taskId
                ? {
                    ...t,
                    ...updates,
                    slug: updates.title ? toSlug(updates.title) : t.slug,
                  }
                : t,
            ),
          }
        : b,
    );
    return JSON.parse(JSON.stringify(findBoard(boardId)!));
  },

  async deleteTask(boardId, taskId) {
    boards = boards.map((b) =>
      b.id === boardId
        ? {
            ...b,
            tasks: b.tasks.filter((t) => t.id !== taskId),
            columns: b.columns.map((c) => ({ ...c, tasks: c.tasks.filter((id) => id !== taskId) })),
          }
        : b,
    );
    return JSON.parse(JSON.stringify(findBoard(boardId)!));
  },

  async moveTask(boardId, taskId, _userId, targetColumnId, position) {
    boards = boards.map((b) => {
      if (b.id !== boardId) return b;
      return {
        ...b,
        columns: b.columns.map((c) => {
          const tasks = c.tasks.filter((id) => id !== taskId);
          if (c.id === targetColumnId) {
            tasks.splice(position, 0, taskId);
          }
          return { ...c, tasks };
        }),
      };
    });
    return JSON.parse(JSON.stringify(findBoard(boardId)!));
  },

  async reorderTasks(boardId, columnId, _userId, taskIds: string[]) {
    boards = boards.map((b) =>
      b.id === boardId
        ? {
            ...b,
            columns: b.columns.map((c) => (c.id === columnId ? { ...c, tasks: taskIds } : c)),
          }
        : b,
    );
    return JSON.parse(JSON.stringify(findBoard(boardId)!));
  },

  async listMembers() {
    return [...webMembers];
  },

  async listLabels() {
    return [...webLabels];
  },
};
