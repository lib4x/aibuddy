import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useRouter } from "@/context/router-context";
import { COMPANIES, OPPS } from "@/pages/workbench/data";
import { JOBS } from "@/pages/workbench/jobs-data";
import { matchProfile } from "@/pages/workbench/lib/match-profile";
import { oppVM, scored } from "@/pages/workbench/lib/opportunity-vm";
import { NOTE_TYPES } from "@/pages/workbench/resumes-data";
import { useWorkbenchUIStore } from "@/pages/workbench/store/workbench-store";
import { NOTE_TONE, NOTE_TONE_FALLBACK } from "@/pages/workbench/styles";

/** 遮罩层容器 —— 认领 / 建单 / 批注 / 事实核实共用 */
function Overlay({
  onClose,
  width,
  children,
  align = "center",
}: {
  onClose: () => void;
  width: number;
  children: React.ReactNode;
  align?: "center" | "end";
}) {
  return (
    <div
      onClick={onClose}
      className={cn(
        "fixed inset-0 z-[58] flex bg-black/40",
        align === "center" ? "items-center justify-center" : "items-stretch justify-end",
      )}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{ width }}
        className={cn(
          "bg-card",
          align === "center" ? "max-h-[86vh] rounded-2xl shadow-lg" : "border-border flex h-full flex-col border-l",
        )}
      >
        <ScrollArea className={align === "center" ? "max-h-[86vh]" : "flex-1"}>
          {align === "center" ? <div className="p-6">{children}</div> : children}
        </ScrollArea>
      </div>
    </div>
  );
}

const BTN_GHOST = "bg-card text-foreground border-border h-9 cursor-pointer rounded-md border px-4 text-sm font-medium";
const BTN_PRIMARY =
  "bg-primary text-primary-foreground h-9 cursor-pointer rounded-md border-none px-4 text-sm font-medium";

/** 认领商机 / 建单并分配交付 —— 设计稿的确认弹窗 */
export function ConfirmModal() {
  const { t } = useTranslation("workbench");
  const modal = useWorkbenchUIStore((s) => s.modal);
  const closeModal = useWorkbenchUIStore((s) => s.closeModal);
  const claim = useWorkbenchUIStore((s) => s.claim);
  const fire = useWorkbenchUIStore((s) => s.fire);

  if (!modal) return null;

  const isClaim = modal.type === "claim";
  let rows: [string, string][] = [];
  let title = "";
  let desc = "";
  let cta = "";
  let claimCompany = "";

  if (isClaim) {
    let company = modal.company;
    let signalTitle = modal.title;
    let score = modal.score;
    if (company == null) {
      // 旧 mock 商机：openModal 未携带摘要时从 OPPS 兜底
      const o = OPPS.find((x) => x.id === modal.oppId);
      if (!o) return null;
      const vm = oppVM(scored(o), { density: "comfy" });
      company = vm.company;
      signalTitle = vm.title;
      score = vm.score;
    }
    claimCompany = company ?? "";
    title = t("overlay.claim.title");
    desc = t("overlay.claim.desc");
    cta = t("overlay.claim.cta");
    rows = [
      [t("overlay.field.company"), company ?? ""],
      [t("overlay.field.signal"), signalTitle ?? ""],
      [t("score.label"), String(score ?? "")],
      [t("overlay.field.owner"), t("overlay.field.me")],
    ];
  } else {
    const job = JOBS[modal.jobId];
    title = t("overlay.order.title");
    desc = t("overlay.order.desc");
    cta = t("overlay.order.cta");
    rows = [
      [t("overlay.field.role"), job.title],
      [t("overlay.field.company"), COMPANIES[job.co].name],
      [t("overlay.field.hc"), job.hc + " 人"],
      [t("overlay.field.team"), t("overlay.field.defaultTeam")],
    ];
  }

  const confirm = () => {
    if (isClaim) {
      claim(modal.oppId, "me");
      fire(t("overlay.claim.done", { name: claimCompany }));
    } else {
      fire(t("overlay.order.done", { title: JOBS[modal.jobId].title }));
    }
    closeModal();
  };

  return (
    <Overlay onClose={closeModal} width={460}>
      <div className="mb-1.5 text-lg font-semibold">{title}</div>
      <div className="text-muted-foreground mb-4.5 text-sm leading-relaxed text-pretty">{desc}</div>
      <div className="bg-background border-muted mb-4 flex flex-col gap-2.5 rounded-md border p-3.5">
        {rows.map(([label, value]) => (
          <div key={label} className="flex items-center gap-3">
            <span className="text-muted-foreground w-18 shrink-0 text-xs">{label}</span>
            <span className="text-foreground flex-1 text-sm">{value}</span>
          </div>
        ))}
      </div>
      <div className="text-muted-foreground mb-1.5 text-xs">{t("overlay.followNote")}</div>
      <textarea
        placeholder={t("overlay.claim.notePlaceholder")}
        className="text-foreground border-border h-18 w-full resize-none rounded-md border px-3 py-2.5 text-sm outline-none"
      />
      <div className="mt-4.5 flex justify-end gap-2">
        <button type="button" onClick={closeModal} className={BTN_GHOST}>
          {t("overlay.cancel")}
        </button>
        <button type="button" onClick={confirm} className={BTN_PRIMARY}>
          {cta}
        </button>
      </div>
    </Overlay>
  );
}

/** 添加顾问批注 —— 按时间累积，不覆盖前人 */
export function NoteModal() {
  const { t } = useTranslation("workbench");
  const noteEdit = useWorkbenchUIStore((s) => s.noteEdit);
  const setNoteEdit = useWorkbenchUIStore((s) => s.setNoteEdit);
  const closeNoteEdit = useWorkbenchUIStore((s) => s.closeNoteEdit);
  const saveNote = useWorkbenchUIStore((s) => s.saveNote);

  if (!noteEdit) return null;

  return (
    <Overlay onClose={closeNoteEdit} width={520}>
      <div className="mb-1.5 text-lg font-semibold">{t("overlay.note.title")}</div>
      <div className="text-muted-foreground mb-4.5 text-sm leading-relaxed text-pretty">{t("overlay.note.desc")}</div>

      <div className="text-muted-foreground mb-2 text-xs">{t("overlay.note.type")}</div>
      <div className="mb-4 flex flex-wrap gap-1.5">
        {Object.keys(NOTE_TYPES).map((k) => {
          const active = noteEdit.type === k;
          return (
            <button
              key={k}
              type="button"
              onClick={() => setNoteEdit({ type: k })}
              className={cn(
                "cursor-pointer rounded-full border px-[11px] py-1 text-xs font-medium",
                active
                  ? cn(NOTE_TONE[k] || NOTE_TONE_FALLBACK, "border-current")
                  : "border-border bg-card text-muted-foreground",
              )}
            >
              {k}
            </button>
          );
        })}
      </div>

      <div className="text-muted-foreground mb-1.5 text-xs">{t("overlay.note.content")}</div>
      <textarea
        value={noteEdit.text}
        onChange={(e) => setNoteEdit({ text: e.target.value })}
        placeholder={t("overlay.note.placeholder")}
        className="text-foreground border-border h-24 w-full resize-none rounded-md border px-3 py-2.5 text-sm leading-relaxed outline-none"
      />
      <div className="mt-4.5 flex justify-end gap-2">
        <button type="button" onClick={closeNoteEdit} className={BTN_GHOST}>
          {t("overlay.cancel")}
        </button>
        <button type="button" onClick={saveNote} className={BTN_PRIMARY}>
          {t("overlay.note.save")}
        </button>
      </div>
    </Overlay>
  );
}

/** 更新核实事实 —— 四项结构化事实 + 面试流程，保存后回填企业情报 */
export function FactModal() {
  const { t } = useTranslation("workbench");
  const factEdit = useWorkbenchUIStore((s) => s.factEdit);
  const setFactEdit = useWorkbenchUIStore((s) => s.setFactEdit);
  const closeFactEdit = useWorkbenchUIStore((s) => s.closeFactEdit);
  const saveFacts = useWorkbenchUIStore((s) => s.saveFacts);

  if (!factEdit) return null;

  const fields: [string, "report" | "team" | "comp" | "leave", string][] = [
    [t("talent.fact.report"), "report", t("overlay.fact.reportPh")],
    [t("talent.fact.team"), "team", t("overlay.fact.teamPh")],
    [t("talent.fact.comp"), "comp", t("overlay.fact.compPh")],
    [t("talent.fact.leave"), "leave", t("overlay.fact.leavePh")],
  ];

  return (
    <Overlay onClose={closeFactEdit} width={520}>
      <div className="mb-1.5 text-lg font-semibold">{t("talent.fact.update")}</div>
      <div className="text-muted-foreground mb-4.5 text-sm leading-relaxed text-pretty">{t("overlay.fact.desc")}</div>

      <div className="mb-3.5 flex flex-col gap-3">
        {fields.map(([label, key, ph]) => (
          <div key={key}>
            <div className="text-muted-foreground mb-[5px] text-xs">{label}</div>
            <input
              value={factEdit[key]}
              onChange={(e) => setFactEdit({ [key]: e.target.value } as never)}
              placeholder={ph}
              className="text-foreground border-border h-9 w-full rounded-md border px-3 text-sm outline-none"
            />
          </div>
        ))}
      </div>

      <div className="text-muted-foreground mb-[5px] text-xs">{t("talent.fact.interview")}</div>
      <textarea
        value={factEdit.note}
        onChange={(e) => setFactEdit({ note: e.target.value })}
        placeholder={t("overlay.fact.notePh")}
        className="text-foreground border-border h-19 w-full resize-none rounded-md border px-3 py-2.5 text-sm outline-none"
      />
      <div className="text-muted-foreground mt-1.5 text-xs">{t("overlay.fact.hint")}</div>
      <div className="mt-4.5 flex justify-end gap-2">
        <button type="button" onClick={closeFactEdit} className={BTN_GHOST}>
          {t("overlay.cancel")}
        </button>
        <button type="button" onClick={saveFacts} className={BTN_PRIMARY}>
          {t("overlay.fact.save")}
        </button>
      </div>
    </Overlay>
  );
}

/** 人岗匹配抽屉 —— 右侧 600px，从职位页的候选人卡片打开 */
export function MatchDrawer() {
  const { t } = useTranslation("workbench");
  const match = useWorkbenchUIStore((s) => s.match);
  const closeMatch = useWorkbenchUIStore((s) => s.closeMatch);
  const fire = useWorkbenchUIStore((s) => s.fire);
  const { navigate } = useRouter();

  if (!match) return null;
  const m = matchProfile(match.jobId, match.talentId);

  const verdictTone = (v: string): string =>
    v === "满足"
      ? "text-success bg-success/10"
      : v === "不满足"
        ? "text-destructive bg-destructive/10"
        : "text-muted-foreground bg-muted";

  const payTone =
    m.payVerdict === "在带宽内"
      ? "text-success bg-success/10"
      : m.payVerdict === "超出带宽"
        ? "text-destructive bg-destructive/10"
        : "text-warning bg-warning/10";

  return (
    <Overlay onClose={closeMatch} width={600} align="end">
      <div className="border-border bg-card sticky top-0 z-2 border-b px-6.5 pt-5.5 pb-4.5">
        <div className="flex items-start gap-3.5">
          <span className="bg-muted text-foreground flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-semibold">
            {m.initial}
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-muted-foreground mb-1 text-xs">{t("overlay.match.title")}</div>
            <div className="mb-1 text-lg font-semibold tracking-tight">
              {m.name} × {m.jobTitle}
            </div>
            <div className="text-muted-foreground text-xs">
              {m.current} → {m.jobCompany}
            </div>
          </div>
          <div className="shrink-0 text-right">
            <div className="text-3xl leading-none font-semibold tracking-tight">{m.total}</div>
            <div className="text-muted-foreground text-2xs mt-1">{t("overlay.match.overall")}</div>
          </div>
          <button
            type="button"
            onClick={closeMatch}
            className="text-muted-foreground shrink-0 cursor-pointer border-none bg-transparent p-1"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
      </div>

      <div className="flex flex-col gap-5.5 px-6.5 pt-5 pb-8">
        <section>
          <div className="mb-3 text-sm font-semibold">{t("overlay.match.breakdown")}</div>
          <div className="flex flex-col gap-2.5">
            {m.dims.map((d) => (
              <div key={d.label} className="flex items-center gap-2.5">
                <span className="text-muted-foreground w-16 shrink-0 text-xs">{d.label}</span>
                <span className="bg-muted h-[5px] flex-1 overflow-hidden rounded-full">
                  <span className="bg-foreground block h-full rounded-full" style={{ width: d.value + "%" }} />
                </span>
                <span className="text-muted-foreground w-6 text-right text-xs tabular-nums">{d.value}</span>
              </div>
            ))}
          </div>
        </section>

        <section>
          <div className="mb-1 text-sm font-semibold">{t("overlay.match.reqs")}</div>
          <div className="text-muted-foreground mb-3 text-xs">{t("overlay.match.reqsSub")}</div>
          <div className="flex flex-col gap-2.5">
            {m.reqs.map((r) => (
              <div key={r.req} className="border-muted rounded-md border px-3.5 py-3">
                <div className="mb-1.5 flex items-start gap-2.5">
                  <span className="text-foreground flex-1 text-sm leading-snug text-pretty">{r.req}</span>
                  <span
                    className={cn("text-2xs shrink-0 rounded-full px-2 py-0.5 font-medium", verdictTone(r.verdict))}
                  >
                    {r.verdict}
                  </span>
                </div>
                <div className="text-muted-foreground text-xs leading-relaxed text-pretty">{r.evidence}</div>
              </div>
            ))}
          </div>
        </section>

        <section>
          <div className="mb-3 text-sm font-semibold">{t("overlay.match.reasons")}</div>
          <div className="flex flex-col gap-2">
            {m.reasons.map((x) => (
              <div key={x} className="flex items-start gap-2.5">
                <span className="bg-primary mt-[7px] h-[5px] w-[5px] shrink-0 rounded-full" />
                <span className="text-foreground text-sm leading-[1.65] text-pretty">{x}</span>
              </div>
            ))}
          </div>
        </section>

        <section>
          <div className="mb-3 flex items-center gap-2">
            <span className="text-sm font-semibold">{t("overlay.match.pay")}</span>
            <span className={cn("text-2xs rounded-full px-2 py-0.5 font-medium", payTone)}>{m.payVerdict}</span>
          </div>
          <div className="text-muted-foreground text-xs leading-[1.65] text-pretty">{m.payNote}</div>
        </section>

        {m.gaps.length > 0 && (
          <section>
            <div className="mb-3 text-sm font-semibold">{t("overlay.match.gaps")}</div>
            <div className="flex flex-col gap-2.5">
              {m.gaps.map((g) => (
                <div key={g.gap} className="bg-background border-muted rounded-md border px-3.5 py-3">
                  <div className="text-warning mb-1 text-xs leading-snug font-medium text-pretty">{g.gap}</div>
                  <div className="text-muted-foreground text-xs leading-relaxed text-pretty">{g.plan}</div>
                </div>
              ))}
            </div>
          </section>
        )}

        {m.mgr && (
          <section>
            <div className="mb-2.5 flex items-center gap-2">
              <span className="text-sm font-semibold">{t("overlay.match.mgr")}</span>
              <button
                type="button"
                onClick={() => {
                  closeMatch();
                  navigate(`/workbench/people/${m.mgr!.id}`);
                }}
                className="text-primary bg-primary/10 cursor-pointer rounded-full border-none px-[9px] py-0.5 text-xs"
              >
                {m.mgr.name} · {m.mgr.role}
              </button>
              <div className="flex-1" />
              <span className="text-muted-foreground text-xs">
                {t("overlay.match.prefMatch", { score: m.mgrScore })}
              </span>
            </div>
            <div className="text-muted-foreground mb-3 text-xs leading-[1.65] text-pretty">{m.mgrReason}</div>
            <div className="mb-2 text-xs font-semibold">{t("overlay.match.interviewTips")}</div>
            <div className="flex flex-col gap-1.5">
              {m.tips.map((x) => (
                <div key={x} className="text-foreground text-xs leading-relaxed text-pretty">
                  {x}
                </div>
              ))}
            </div>
          </section>
        )}

        <section>
          <div className="mb-2.5 text-sm font-semibold">{t("overlay.match.pitch")}</div>
          <div className="text-muted-foreground bg-background border-muted rounded-md border px-4 py-3.5 text-sm leading-[1.75] text-pretty">
            {m.pitch}
          </div>
        </section>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => {
              fire(t("overlay.match.recommended", { name: m.name, title: m.jobTitle }));
              closeMatch();
            }}
            className={cn(BTN_PRIMARY, "h-9.5 flex-1")}
          >
            {t("overlay.match.recommend")}
          </button>
          <button
            type="button"
            onClick={() => {
              closeMatch();
              navigate(`/workbench/talents/${m.talentId}`);
            }}
            className={cn(BTN_GHOST, "h-9.5 flex-1")}
          >
            {t("overlay.match.viewProfile")}
          </button>
        </div>
      </div>
    </Overlay>
  );
}

/** 四个覆盖层一起挂载 —— 每个页面在末尾放一个 <WorkbenchOverlays /> 即可 */
export function WorkbenchOverlays() {
  return (
    <>
      <ConfirmModal />
      <MatchDrawer />
      <NoteModal />
      <FactModal />
    </>
  );
}
