import type { SkillDetail } from "@aibuddy/common";

import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";
import { SkillContentViewer } from "@/pages/toolkit/components/skill-content-viewer";

export interface SkillMdViewProps {
  detail: SkillDetail;
  viewMode: "preview" | "source";
}

export function SkillMdView({ detail, viewMode }: SkillMdViewProps) {
  return (
    <ScrollAreaShadow className="h-full" enableEndShadow={false} shadowSize={24}>
      <div className="p-6">
        <p className="text-muted-foreground text-sm leading-relaxed">{detail.descriptionZh || detail.description}</p>
        <div className="mt-6">
          <SkillContentViewer content={detail.content} viewMode={viewMode} />
        </div>
      </div>
    </ScrollAreaShadow>
  );
}
