import { useRef, useState } from "react";
import { Bold, Code2, Eye, FileCode2, FilePlus2, Heading2, List, Quote, SquarePen } from "lucide-react";
import { useTranslation } from "react-i18next";

import { MessageResponse } from "@aibuddy/app/components/ai-elements/message";
import { Button } from "@aibuddy/app/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@aibuddy/app/components/ui/dialog";
import { Textarea } from "@aibuddy/app/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@aibuddy/app/components/ui/tooltip";

const FORMATS = [
  { key: "heading", icon: Heading2, before: "## ", after: "" },
  { key: "bold", icon: Bold, before: "**", after: "**" },
  { key: "list", icon: List, before: "- ", after: "" },
  { key: "code", icon: Code2, before: "```\n", after: "\n```" },
  { key: "quote", icon: Quote, before: "> ", after: "" },
] as const;

export function StudioInstructions({
  value,
  disabled,
  onChange,
}: {
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const { t } = useTranslation("studio");
  const editor = useRef<HTMLTextAreaElement>(null);
  const [preview, setPreview] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false);

  function format(item: (typeof FORMATS)[number]) {
    const input = editor.current;
    if (!input) return;
    const start = input.selectionStart;
    const end = input.selectionEnd;
    const selection = value.slice(start, end) || t(`instructions.formatPlaceholder.${item.key}`);
    const insertion = `${item.before}${selection}${item.after}`;
    const next = value.slice(0, start) + insertion + value.slice(end);
    if (next.length > 10000) return;
    onChange(next);
    requestAnimationFrame(() => {
      input.focus();
      input.setSelectionRange(start + item.before.length, start + item.before.length + selection.length);
    });
  }

  return (
    <section className="min-w-0 space-y-2" aria-label={t("instructions.title")}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold">{t("instructions.title")}</h2>
          <p className="text-muted-foreground mt-1 text-xs">{t("instructions.subtitle")}</p>
        </div>
        <div className="flex gap-1">
          <Button type="button" size="sm" variant="ghost" disabled={disabled} onClick={() => setTemplatesOpen(true)}>
            <FilePlus2 className="size-3.5" />
            {t("instructions.templates")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant={preview ? "secondary" : "ghost"}
            aria-pressed={preview}
            onClick={() => setPreview(!preview)}
          >
            {preview ? <SquarePen className="size-3.5" /> : <Eye className="size-3.5" />}
            {t(preview ? "instructions.edit" : "instructions.preview")}
          </Button>
        </div>
      </div>
      <div className="border-input focus-within:border-ring focus-within:ring-ring/10 overflow-hidden rounded-md border focus-within:ring-2">
        <div className="bg-muted/30 flex flex-wrap items-center justify-between gap-2 border-b px-3 py-1.5">
          <div className="flex gap-0.5" role="toolbar" aria-label={t("instructions.formatting")}>
            {FORMATS.map((item) => (
              <Tooltip key={item.key}>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    disabled={disabled || preview}
                    aria-label={t(`instructions.format.${item.key}`)}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => format(item)}
                  >
                    <item.icon className="size-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{t(`instructions.format.${item.key}`)}</TooltipContent>
              </Tooltip>
            ))}
          </div>
          <span className="text-muted-foreground text-xs">
            {t(preview ? "instructions.previewLabel" : "instructions.freeform")}
          </span>
        </div>
        {preview ? (
          <div className="min-h-72 min-w-0 overflow-hidden p-3">
            {value ? (
              <MessageResponse mode="static" className="h-auto min-w-0 text-sm leading-6 [overflow-wrap:anywhere]">
                {value}
              </MessageResponse>
            ) : (
              <p className="text-muted-foreground text-sm">{t("instructions.empty")}</p>
            )}
          </div>
        ) : (
          <Textarea
            ref={editor}
            id="studio-instructions"
            aria-label={t("instructions.editorLabel")}
            spellCheck={false}
            value={value}
            maxLength={10000}
            disabled={disabled}
            onChange={(event) => onChange(event.target.value)}
            placeholder={t("instructions.placeholder")}
            className="min-h-72 resize-y rounded-none border-0 bg-transparent p-3 font-mono text-sm leading-6 shadow-none focus-visible:ring-0 dark:bg-transparent"
          />
        )}
        <div className="bg-muted/30 text-muted-foreground flex items-center justify-between gap-3 border-t px-3 py-1.5 text-xs">
          <span className="flex items-center gap-1.5">
            <FileCode2 className="size-3.5" />
            {t("instructions.markdown")}
          </span>
          <span className="tabular-nums">{t("instructions.characters", { count: value.length })}</span>
        </div>
      </div>
      <Dialog open={templatesOpen} onOpenChange={setTemplatesOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("instructions.templateTitle")}</DialogTitle>
            <DialogDescription>{t("instructions.templateHint")}</DialogDescription>
          </DialogHeader>
          <Button
            variant="outline"
            disabled={disabled}
            className="h-auto justify-start gap-3 px-4 py-4 text-left whitespace-normal"
            onClick={() => {
              onChange(t("instructions.reviewTemplate"));
              setPreview(false);
              setTemplatesOpen(false);
            }}
          >
            <FilePlus2 className="text-primary size-5 shrink-0" />
            <span>
              <span className="block">{t("instructions.reviewTitle")}</span>
              <span className="text-muted-foreground mt-1 block text-xs leading-6 font-normal">
                {t("instructions.reviewHint")}
              </span>
            </span>
          </Button>
          <Button
            variant="outline"
            disabled={disabled}
            className="h-auto justify-start gap-3 px-4 py-4 text-left whitespace-normal"
            onClick={() => {
              onChange("");
              setPreview(false);
              setTemplatesOpen(false);
            }}
          >
            <FileCode2 className="text-primary size-5 shrink-0" />
            <span>
              <span className="block">{t("instructions.blankTitle")}</span>
              <span className="text-muted-foreground mt-1 block text-xs leading-6 font-normal">
                {t("instructions.blankHint")}
              </span>
            </span>
          </Button>
          <DialogFooter>
            <Button variant="outline" onClick={() => setTemplatesOpen(false)}>
              {t("toolPicker.cancel")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
