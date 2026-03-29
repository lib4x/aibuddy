import { cn } from "@/lib/utils";

interface SkillContentViewerProps {
  content: string;
  viewMode: "preview" | "source";
  className?: string;
}

export function SkillContentViewer({ content, viewMode, className }: SkillContentViewerProps) {
  if (viewMode === "source") {
    return <pre className={cn("font-mono text-sm break-words whitespace-pre-wrap", className)}>{content}</pre>;
  }

  // Preview mode — render as simple formatted text
  // Note: If streamdown is available, replace with <Streamdown> component
  return (
    <div
      className={cn(
        "prose prose-sm dark:prose-invert max-w-none",
        "[&>*:first-child]:!mt-0 [&>*:first-child]:!border-t-0 [&>*:first-child]:!border-none [&>*:first-child]:!pt-0 [&>*:last-child]:!mb-0",
        "[&>hr:first-child]:!hidden",
        className,
      )}
      dangerouslySetInnerHTML={{ __html: simpleMarkdown(content) }}
    />
  );
}

/**
 * Minimal markdown-to-HTML for skill previews.
 * Replace with a proper markdown renderer (streamdown/remark) when available.
 */
function simpleMarkdown(md: string): string {
  return md
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/^### (.+)$/gm, "<h3>$1</h3>")
    .replace(/^## (.+)$/gm, "<h2>$1</h2>")
    .replace(/^# (.+)$/gm, "<h1>$1</h1>")
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/`(.+?)`/g, "<code>$1</code>")
    .replace(/^- (.+)$/gm, "<li>$1</li>")
    .replace(/(<li>.*<\/li>)/gs, "<ul>$1</ul>")
    .replace(/\n{2,}/g, "<br/><br/>")
    .replace(/\n/g, "<br/>");
}
