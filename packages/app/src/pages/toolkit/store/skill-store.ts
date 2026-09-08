import { create } from "zustand";

import type { SkillSource } from "@aibuddy/common";

/**
 * Toolkit skills selection state. File-tree navigation (selected file /
 * expansion / view mode) lives inside the shared detail-dialog shell, so this
 * store only tracks which skill is open + the upload dialog's visibility.
 */
interface SkillStoreState {
  selectedSkill: { name: string; source: SkillSource } | null;
  /**
   * Upload dialog visibility, hoisted to the store so the sidebar's empty-state
   * CTA can open it (the dialog itself is rendered by `SkillsPage`).
   */
  uploadOpen: boolean;
}

interface SkillStoreActions {
  selectSkill: (name: string, source: SkillSource) => void;
  clearSelection: () => void;
  setUploadOpen: (open: boolean) => void;
}

export const useSkillStore = create<SkillStoreState & SkillStoreActions>()((set) => ({
  selectedSkill: null,
  uploadOpen: false,

  selectSkill: (name, source) => set({ selectedSkill: { name, source } }),
  clearSelection: () => set({ selectedSkill: null }),
  setUploadOpen: (open) => set({ uploadOpen: open }),
}));
