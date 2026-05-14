import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";
import { Skeleton } from "@/components/ui/skeleton";
import { SkillContentViewer } from "@/pages/toolkit/components/skill-content-viewer";

export interface FileContentViewProps {
  filePath: string;
  data: { content: string } | undefined;
  isLoading: boolean;
  viewMode: "preview" | "source";
  emptyLabel: string;
}

export function FileContentView({ filePath, data, isLoading, viewMode, emptyLabel }: FileContentViewProps) {
  const fileName = filePath.split("/").pop() ?? filePath;
  const isMarkdown = fileName.endsWith(".md");

  return (
    <ScrollAreaShadow className="h-full" enableEndShadow={false} shadowSize={24}>
      <div className="p-6">
        {isLoading ? (
          <div className="space-y-2">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-5/6" />
            <Skeleton className="h-4 w-4/6" />
          </div>
        ) : data?.content ? (
          isMarkdown ? (
            <SkillContentViewer content={data.content} viewMode={viewMode} />
          ) : (
            <pre className="text-foreground/80 font-mono text-[13px] leading-relaxed break-words whitespace-pre-wrap">
              {data.content}
            </pre>
          )
        ) : (
          <p className="text-muted-foreground text-sm">{emptyLabel}</p>
        )}
      </div>
    </ScrollAreaShadow>
  );
}
