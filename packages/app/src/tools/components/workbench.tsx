"use client";

import { useTranslation } from "react-i18next";

import type { ToolComponentProps } from "@aibuddy/common";

import { getToolStatus } from "@/lib/utils";

/**
 * Shared expanded-body renderer for the three `workbench_*` ingestion tools
 * (find / upsert company, record signal). Their payloads are small and
 * structurally similar, so one generic panel covers all: it shows the request
 * (input fields) and the result (output). `workbench_find_company`'s candidate
 * list gets a compact card treatment; everything else renders as key/value.
 *
 * Wired as `panelComponent` with `expand: "inline"`, so the T2 activity card
 * expands in place to reveal this detail.
 */

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  if (value === undefined || value === null || value === "") return null;
  return (
    <div className="flex gap-3 py-0.5">
      <span className="text-muted-foreground w-32 shrink-0 text-xs break-words">{label}</span>
      <span className="text-foreground min-w-0 flex-1 text-xs break-words">{value}</span>
    </div>
  );
}

function KeyValues({ data }: { data: Record<string, unknown> }) {
  const rows = Object.entries(data).filter(
    ([, v]) => !(v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0)),
  );
  if (rows.length === 0) return null;
  return (
    <>
      {rows.map(([k, v]) => (
        <Field key={k} label={k} value={typeof v === "object" ? JSON.stringify(v) : String(v)} />
      ))}
    </>
  );
}

interface Candidate {
  id: string;
  name: string;
  unifiedSocialCreditCode?: string | null;
  domain?: string | null;
  city?: string;
  industry?: string;
  status?: string;
}

export function WorkbenchToolDetail({ part }: ToolComponentProps) {
  const { t } = useTranslation("common");
  const { isPending } = getToolStatus(part);
  const input = (part.input ?? {}) as Record<string, unknown>;
  const output = part.output as Record<string, unknown> | undefined;
  const candidates = Array.isArray(output?.candidates) ? (output?.candidates as Candidate[]) : null;

  return (
    <div className="flex flex-col gap-3 px-2 pt-1 pb-1">
      <section>
        <div className="text-muted-foreground text-2xs mb-1 font-medium tracking-wide uppercase">
          {t("tools.workbench.detail.request", { defaultValue: "Request" })}
        </div>
        <KeyValues data={input} />
      </section>

      {isPending ? (
        <div className="text-muted-foreground text-xs">
          {t("tools.workbench.detail.running", { defaultValue: "Running…" })}
        </div>
      ) : output ? (
        <section>
          <div className="text-muted-foreground text-2xs mb-1 font-medium tracking-wide uppercase">
            {t("tools.workbench.detail.result", { defaultValue: "Result" })}
          </div>
          {candidates ? (
            candidates.length === 0 ? (
              <div className="text-muted-foreground text-xs">
                {t("tools.workbench.detail.noCandidates", {
                  defaultValue: "No existing company matched — a new one will be created.",
                })}
              </div>
            ) : (
              <div className="flex flex-col gap-1.5">
                {candidates.map((c) => (
                  <div key={c.id} className="border-border rounded-md border px-2.5 py-1.5">
                    <div className="text-foreground text-xs font-medium">{c.name}</div>
                    <div className="text-muted-foreground text-2xs">
                      {[c.industry, c.city, c.status, c.domain, c.unifiedSocialCreditCode]
                        .filter(Boolean)
                        .join(" · ")}
                    </div>
                  </div>
                ))}
              </div>
            )
          ) : (
            <KeyValues data={output} />
          )}
        </section>
      ) : null}
    </div>
  );
}
