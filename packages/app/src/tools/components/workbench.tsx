"use client";

import { Building2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { CompanyDetail, Signal, SignalType, ToolComponentProps } from "@aibuddy/common";

import { getToolStatus } from "@/lib/utils";
import { buildVerbWithTarget } from "@/components/ai-elements/tool-compact-row";
import { ToolErrorEmpty } from "@/components/ai-elements/tool-view";
import { CollapsibleToolLine } from "@/tools/components/collapsible-tool-line";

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

// ── workbench_get_company (read 360 — an inspectable narrative line, not a dead row) ──

const SIGNAL_DOT: Record<SignalType, string> = {
  fin: "bg-primary",
  hire: "bg-cyan-600",
  exec: "bg-warning",
  biz: "bg-violet-600",
  bid: "bg-slate-500",
  risk: "bg-destructive",
  brand: "bg-emerald-600",
};
const DOSSIER_SECTIONS = ["insight", "pitch", "org", "hiring", "reputation"] as const;

export const WorkbenchCompanyReadComponent = ({ part }: ToolComponentProps<CompanyDetail>) => {
  const { t } = useTranslation("common");
  const { isPending } = getToolStatus(part);
  const detail = part.output as CompanyDetail | undefined;
  const company = detail?.company;

  const verb = t("tools.workbench.readCompany", { defaultValue: "读取公司360" });
  const primary =
    isPending && !company
      ? t("tools.workbench.reading", { defaultValue: "读取中…" })
      : buildVerbWithTarget(verb, company?.name);
  const secondary = detail
    ? t("tools.workbench.signalCount", {
        count: detail.signals.length,
        defaultValue: `${detail.signals.length} 条信号`,
      })
    : undefined;

  const body =
    part.state === "output-error" ? (
      <ToolErrorEmpty part={part} title={t("tools.workbench.readFailed", { defaultValue: "读取失败" })} />
    ) : company ? (
      <div className="pt-0.5">
        <div className="text-muted-foreground text-xs">
          {[
            company.industry,
            company.stage,
            company.district ? `${company.city}·${company.district}` : company.city,
            company.headcount != null ? t("tools.workbench.headcount", { n: company.headcount }) : null,
            company.investors.join("/") || null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </div>
        {detail && detail.signals.length > 0 ? (
          <>
            <div className="text-muted-foreground text-2xs mt-3 mb-1.5 font-bold tracking-wide uppercase">
              {t("tools.workbench.signals", { defaultValue: "在库信号" })}
            </div>
            <div className="flex flex-col gap-1.5">
              {detail.signals.slice(0, 8).map((s: Signal) => (
                <div key={s.id} className="flex items-center gap-2 text-xs">
                  <span className={`size-1.5 shrink-0 rounded-full ${SIGNAL_DOT[s.type] ?? "bg-muted-foreground"}`} />
                  <span className="text-foreground min-w-0 flex-1 truncate">{s.title}</span>
                  <span className="text-muted-foreground/70 text-2xs shrink-0">{s.provenance.source}</span>
                </div>
              ))}
            </div>
          </>
        ) : null}
        {detail?.dossier?.sectionStatus ? (
          <>
            <div className="text-muted-foreground text-2xs mt-3 mb-1.5 font-bold tracking-wide uppercase">
              {t("tools.workbench.dossier", { defaultValue: "Dossier 状态" })}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {DOSSIER_SECTIONS.map((sec) => {
                const st = detail.dossier?.sectionStatus?.[sec];
                const done = st === "confirmed";
                return (
                  <span
                    key={sec}
                    className={
                      done
                        ? "text-success bg-success/10 text-2xs rounded-full px-2 py-0.5 font-medium"
                        : "text-muted-foreground bg-muted text-2xs rounded-full px-2 py-0.5"
                    }
                  >
                    {sec} {done ? "✓" : "·"}
                  </span>
                );
              })}
            </div>
          </>
        ) : null}
      </div>
    ) : undefined;

  return (
    <CollapsibleToolLine
      part={part}
      icon={<Building2 className="size-3.5" />}
      primary={primary}
      secondary={secondary}
      scrollBody={false}
    >
      {body}
    </CollapsibleToolLine>
  );
};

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
                      {[c.industry, c.city, c.status, c.domain, c.unifiedSocialCreditCode].filter(Boolean).join(" · ")}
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
