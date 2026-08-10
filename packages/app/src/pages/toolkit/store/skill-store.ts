import { create } from "zustand";

import type { SkillSource } from "@aibuddy/common";

interface SkillStoreState {
  selectedSkill: { name: string; source: SkillSource } | null;
  selectedFile: string | null;
  expandedNodes: Set<string>;
  expandedGroups: { mySkills: boolean; system: boolean };
  viewMode: "preview" | "source";
  /**
   * Upload dialog visibility, hoisted to the store so the sidebar's empty-state
   * CTA can open it (the dialog itself is rendered by `SkillsPage`).
   */
  uploadOpen: boolean;
}

interface SkillStoreActions {
  selectSkill: (name: string, source: SkillSource) => void;
  selectFile: (filePath: string) => void;
  clearSelection: () => void;
  toggleNode: (path: string) => void;
  toggleGroup: (group: "mySkills" | "system") => void;
  setViewMode: (mode: "preview" | "source") => void;
  setUploadOpen: (open: boolean) => void;
}

export const useSkillStore = create<SkillStoreState & SkillStoreActions>()((set) => ({
  selectedSkill: null,
  selectedFile: null,
  expandedNodes: new Set<string>(),
  expandedGroups: { mySkills: true, system: true },
  viewMode: "preview",
  uploadOpen: false,

  selectSkill: (name, source) => set({ selectedSkill: { name, source }, selectedFile: "SKILL.md" }),
  selectFile: (filePath) => set({ selectedFile: filePath || null }),
  clearSelection: () => set({ selectedSkill: null, selectedFile: null }),

  toggleNode: (path) =>
    set((state) => {
      const next = new Set(state.expandedNodes);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return { expandedNodes: next };
    }),

  toggleGroup: (group) =>
    set((state) => ({
      expandedGroups: { ...state.expandedGroups, [group]: !state.expandedGroups[group] },
    })),

  setViewMode: (mode) => set({ viewMode: mode }),
  setUploadOpen: (open) => set({ uploadOpen: open }),
}));
