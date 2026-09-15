import { create } from "zustand";

/**
 * A one-shot composer seed keyed by conversation. "Summoning" an expert / team
 * creates a channel then stashes the text to drop into THAT channel's composer;
 * the channel's MessageInput consumes it once, matched by id. Keying by
 * conversationId makes it immune to navigation + async-load timing (unlike a
 * global draft field, which races with mount order).
 */
interface PendingCompose {
  conversationId: string;
  /** Prompt text to drop in (no `@` — the mention is carried separately). */
  text: string;
  /** Optional leading @mention chip (summoned expert): id=slug, label=name, avatar. */
  mention?: { id: string; label: string; avatar?: string | null };
}

interface PendingComposeStore {
  pending: PendingCompose | null;
  setPendingCompose: (pending: PendingCompose) => void;
  clearPendingCompose: () => void;
}

export const usePendingComposeStore = create<PendingComposeStore>((set) => ({
  pending: null,
  setPendingCompose: (pending) => set({ pending }),
  clearPendingCompose: () => set({ pending: null }),
}));
