import { create } from "zustand";

import type { SkillSource } from "@zapvol/common";

interface SkillStoreState {
  selectedSkill: { name: string; source: SkillSource } | null;
  selectedFile: string | null;
  expandedNodes: Set<string>;
  expandedGroups: { mySkills: boolean; system: boolean };
  viewMode: "preview" | "source";
}

interface SkillStoreActions {
  selectSkill: (name: string, source: SkillSource) => void;
  selectFile: (filePath: string) => void;
  clearSelection: () => void;
  toggleNode: (path: string) => void;
  toggleGroup: (group: "mySkills" | "system") => void;
  setViewMode: (mode: "preview" | "source") => void;
}

export const useSkillStore = create<SkillStoreState & SkillStoreActions>()((set) => ({
  selectedSkill: null,
  selectedFile: null,
  expandedNodes: new Set<string>(),
  expandedGroups: { mySkills: true, system: true },
  viewMode: "preview",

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
}));
