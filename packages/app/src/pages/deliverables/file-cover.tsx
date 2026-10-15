import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { useDeliverablesClient } from "@/context/service-context";
import { useDeliverableContent } from "@/hooks/queries/use-deliverables";

import { FILE_TYPE_CONFIG } from "./data";
import type { StorageFile } from "./data";

/** Shared, lazy cover for source and gallery cards. Text is never executed as HTML. */
export function FileCover({ file }: { file: StorageFile }) {
  const { t } = useTranslation("deliverables");
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  const textFile = file.fileType === "code" || ["md", "markdown", "txt", "csv", "tsv"].includes(ext);
  // Covers should not eagerly download large source/data files just for a few lines.
  const { data } = useDeliverableContent(visible && textFile && file.size <= 256 * 1024 ? file.id : null);
  const config = FILE_TYPE_CONFIG[file.fileType];

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "160px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={ref}
      className="bg-muted/50 relative flex size-full items-center justify-center overflow-hidden p-4"
      aria-hidden="true"
    >
      {file.fileType === "image" && visible ? (
        <CoverImage key={file.id} file={file} />
      ) : data?.content ? (
        <div className="bg-background text-foreground/80 flex h-full max-h-40 w-full max-w-64 flex-col overflow-hidden rounded-sm p-3">
          <div className="text-primary mb-2 flex items-center gap-1.5 text-xs font-medium">
            <config.icon className="size-3.5 shrink-0" />
            <span className="truncate">{file.name}</span>
          </div>
          <pre
            className={cn(
              "line-clamp-6 overflow-hidden text-xs leading-relaxed break-words whitespace-pre-wrap",
              file.fileType === "document" && "font-sans",
            )}
          >
            {data.content.slice(0, 800)}
          </pre>
        </div>
      ) : (
        <div className="flex min-w-0 flex-col items-center gap-2.5 text-center">
          <div className="bg-background/80 flex size-12 items-center justify-center rounded-md">
            <config.icon className={cn("size-6", config.className)} />
          </div>
          <span className="text-muted-foreground text-xs font-medium">{t(`fileType.${file.fileType}`)}</span>
          {ext !== file.name && <span className="text-muted-foreground/80 text-xs uppercase">{ext}</span>}
        </div>
      )}
    </div>
  );
}

function CoverImage({ file }: { file: StorageFile }) {
  const client = useDeliverablesClient();
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const Icon = FILE_TYPE_CONFIG.image.icon;

  useEffect(() => {
    let disposed = false;
    let objectUrl: string | null = null;
    client
      .rawObjectUrl(file.id)
      .then((value) => {
        if (disposed) URL.revokeObjectURL(value);
        else {
          objectUrl = value;
          setUrl(value);
        }
      })
      .catch(() => {
        if (!disposed) setFailed(true);
      });
    return () => {
      disposed = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [client, file.id]);

  return url && !failed ? (
    <img src={url} alt="" onError={() => setFailed(true)} className="size-full object-contain" />
  ) : (
    <Icon className="text-muted-foreground size-8" />
  );
}
