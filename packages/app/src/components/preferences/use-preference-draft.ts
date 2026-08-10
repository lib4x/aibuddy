import { useEffect, useState } from "react";

import { DEFAULT_PREFERENCES, type Preferences } from "@aibuddy/common";

export interface PreferenceDraft {
  /** Current edit value — feed to `PreferencesControls value`. */
  value: Preferences;
  /** True once the user edits away from the saved revision. Gates Save/Cancel. */
  dirty: boolean;
  /** `PreferencesControls onChange` — updates the draft and marks it dirty. */
  onChange: (next: Preferences) => void;
  /** Revert to the last saved revision (or system defaults) and clear dirty. */
  reset: () => void;
  /** Call after a successful save to clear dirty. */
  markSaved: () => void;
}

/**
 * Shared preference-editor state machine, used by both the global-default
 * settings page and the per-conversation chat panel. Seeds from the saved
 * revision (adopting it whenever it changes and the user isn't mid-edit),
 * tracks dirtiness, and exposes change/reset/markSaved. The owning component
 * supplies the query (`saved`) and the save mutation + footer markup.
 */
export function usePreferenceDraft(saved: Preferences | null | undefined): PreferenceDraft {
  const [value, setValue] = useState<Preferences>(DEFAULT_PREFERENCES);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (!dirty) setValue(saved ?? DEFAULT_PREFERENCES);
  }, [saved, dirty]);

  return {
    value,
    dirty,
    onChange: (next) => {
      setValue(next);
      setDirty(true);
    },
    reset: () => {
      setValue(saved ?? DEFAULT_PREFERENCES);
      setDirty(false);
    },
    markSaved: () => setDirty(false),
  };
}
