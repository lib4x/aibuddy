import { create } from "zustand";

import type { Density, Fresh, RoleKey, SigKey } from "../data";

/**
 * 工作台的 UI 状态 —— 对齐设计稿 state 里与雷达/看板相关的字段。
 * 服务端数据仍走 TanStack Query；这里只放视图态。
 */
/** 认领 / 建单确认弹窗 */
export type ModalState =
  // 后端商机不在 mock OPPS 里，认领弹窗所需的展示字段随 openModal 一并带入
  | { type: "claim"; oppId: string; company?: string; title?: string; score?: number }
  | { type: "order"; jobId: string }
  | null;

/** 人岗匹配抽屉 */
export type MatchState = { jobId: string; talentId: string } | null;

/** 顾问批注编辑（idx = 简历经历序号，"all" = 候选人级） */
export type NoteEditState = { talentId: string; idx: number | "all"; type: string; text: string } | null;

/** 结构化事实核实 */
export type FactEditState = {
  talentId: string;
  idx: number;
  report: string;
  team: string;
  comp: string;
  leave: string;
  note: string;
} | null;

export interface UserNote {
  who: string;
  date: string;
  type: string;
  text: string;
}

interface WorkbenchUIState {
  role: RoleKey;
  density: Density;
  homeMode: "feed" | "board";
  q: string;
  industry: string;
  sigs: SigKey[];
  minScore: number;
  fresh: Fresh | "all";
  claimed: Record<string, string>;
  toast: string;
  modal: ModalState;
  match: MatchState;
  noteEdit: NoteEditState;
  factEdit: FactEditState;
  /** 本地新增的批注，按 "t1:0" / "t1:all" 归档，展示时排在预置批注之前 */
  userNotes: Record<string, UserNote[]>;
  /** 本地核实过的结构化事实，覆盖简历原值 */
  facts: Record<string, Partial<Record<"report" | "team" | "comp" | "leave" | "note", string>>>;

  setRole: (role: RoleKey) => void;
  setDensity: (d: Density) => void;
  setHomeMode: (m: "feed" | "board") => void;
  setQ: (q: string) => void;
  setIndustry: (v: string) => void;
  toggleSig: (k: SigKey) => void;
  setMinScore: (v: number) => void;
  setFresh: (v: Fresh | "all") => void;
  claim: (id: string, by: string) => void;
  resetFilters: () => void;
  fire: (msg: string) => void;

  openModal: (m: NonNullable<ModalState>) => void;
  closeModal: () => void;
  openMatch: (jobId: string, talentId: string) => void;
  closeMatch: () => void;
  openNoteEdit: (talentId: string, idx: number | "all") => void;
  setNoteEdit: (patch: Partial<NonNullable<NoteEditState>>) => void;
  closeNoteEdit: () => void;
  saveNote: () => void;
  openFactEdit: (v: NonNullable<FactEditState>) => void;
  setFactEdit: (patch: Partial<NonNullable<FactEditState>>) => void;
  closeFactEdit: () => void;
  saveFacts: () => void;
}

const TODAY = "今天";
const ME = "我（徐顾问）";

let toastTimer: ReturnType<typeof setTimeout> | undefined;

export const useWorkbenchUIStore = create<WorkbenchUIState>((set) => ({
  role: "bd",
  density: "comfy",
  homeMode: "feed",
  q: "",
  industry: "all",
  sigs: [],
  minScore: 55,
  fresh: "all",
  claimed: {},
  toast: "",
  modal: null,
  match: null,
  noteEdit: null,
  factEdit: null,
  userNotes: {},
  facts: {},

  setRole: (role) => set({ role }),
  setDensity: (density) => set({ density }),
  setHomeMode: (homeMode) => set({ homeMode }),
  setQ: (q) => set({ q }),
  setIndustry: (industry) => set({ industry }),
  toggleSig: (k) =>
    set((s) => ({ sigs: s.sigs.includes(k) ? s.sigs.filter((x) => x !== k) : [...s.sigs, k] })),
  setMinScore: (minScore) => set({ minScore }),
  setFresh: (fresh) => set({ fresh }),
  claim: (id, by) => set((s) => ({ claimed: { ...s.claimed, [id]: by } })),
  resetFilters: () => set({ industry: "all", sigs: [], minScore: 55, fresh: "all", q: "" }),
  fire: (toast) => {
    clearTimeout(toastTimer);
    set({ toast });
    toastTimer = setTimeout(() => set({ toast: "" }), 2400);
  },

  openModal: (modal) => set({ modal }),
  closeModal: () => set({ modal: null }),
  openMatch: (jobId, talentId) => set({ match: { jobId, talentId } }),
  closeMatch: () => set({ match: null }),

  openNoteEdit: (talentId, idx) => set({ noteEdit: { talentId, idx, type: "离职动机", text: "" } }),
  setNoteEdit: (patch) => set((s) => (s.noteEdit ? { noteEdit: { ...s.noteEdit, ...patch } } : {})),
  closeNoteEdit: () => set({ noteEdit: null }),
  saveNote: () =>
    set((s) => {
      const e = s.noteEdit;
      if (!e || !e.text.trim()) return { noteEdit: null };
      const key = e.talentId + ":" + e.idx;
      const next = [{ who: ME, date: TODAY, type: e.type, text: e.text.trim() }, ...(s.userNotes[key] || [])];
      return { userNotes: { ...s.userNotes, [key]: next }, noteEdit: null, toast: "批注已保存" };
    }),

  openFactEdit: (factEdit) => set({ factEdit }),
  setFactEdit: (patch) => set((s) => (s.factEdit ? { factEdit: { ...s.factEdit, ...patch } } : {})),
  closeFactEdit: () => set({ factEdit: null }),
  saveFacts: () =>
    set((s) => {
      const e = s.factEdit;
      if (!e) return {};
      const key = e.talentId + ":" + e.idx;
      return {
        facts: { ...s.facts, [key]: { report: e.report, team: e.team, comp: e.comp, leave: e.leave, note: e.note } },
        factEdit: null,
        toast: "事实已更新，并已同步到该企业的简历反推",
      };
    }),
}));
