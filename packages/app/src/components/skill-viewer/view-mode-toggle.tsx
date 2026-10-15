import { Code, Eye } from "lucide-react";

import { SegmentedControl } from "@/components/ui/segmented-control";

export type SkillViewMode = "preview" | "source";

export interface ViewModeToggleProps {
  value: SkillViewMode;
  onChange: (value: SkillViewMode) => void;
}

export function ViewModeToggle({ value, onChange }: ViewModeToggleProps) {
  return (
    <SegmentedControl
      className="rounded-sm"
      size="sm"
      value={value}
      onChange={onChange}
      options={[
        { value: "preview", icon: <Eye className="size-3.5" /> },
        { value: "source", icon: <Code className="size-3.5" /> },
      ]}
    />
  );
}
