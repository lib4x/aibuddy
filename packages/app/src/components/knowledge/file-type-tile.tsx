import { FILE_GLYPH_CLASS, fileTypeColor, fileTypeIcon } from "@/lib/file-format";
import { cn } from "@/lib/utils";

/**
 * Standalone icon tile for a knowledge document's file type — neutral ground, the
 * type color lands on the glyph only (office-convention colors via lib/file-format).
 * Always `rounded-md` regardless of size (standalone icon tile tier).
 */
export function FileTypeTile({ filename, className }: { filename: string; className?: string }) {
  const Icon = fileTypeIcon(filename);
  return (
    <span className={cn("bg-muted flex size-9 shrink-0 items-center justify-center rounded-md", className)}>
      <Icon className={cn("size-4", FILE_GLYPH_CLASS[fileTypeColor(filename)])} />
    </span>
  );
}
