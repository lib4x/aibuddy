"use client";

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { AgentAvatar } from "@/components/agent-avatar";
import { Shimmer } from "@/components/ai-elements/shimmer";
import { StepMeter } from "@/components/step-meter";

import { HeartbeatDot, MemberStatusIcon, type MemberDisplayStatus } from "./team-panel";

/**
 * Wave-DAG dispatch map for team_create — the coordinator's plan rendered as a
 * dependency graph: each member is a two-line card (T-index + subtask title / agent
 * identity), laid out in topological layers, connected by orthogonal org-chart edges.
 *
 * Layout is a self-contained top-to-bottom Sugiyama pass — layer = 1 + max(upstream
 * layer) — so no external graph-layout dependency. Rows are placed against the MEASURED
 * container width and cards shrink to fill it exactly, so the graph is fully responsive
 * and never overflows (no horizontal scroll) — a wide layer just gets smaller cards.
 *
 * Grammar (channel design rule): neutral chrome, one theme-primary emphasis on the
 * running node (ink in the mono theme, the accent hue in colored themes). Hue is reserved
 * for failure (destructive). Live edges are drawn solid + a filled node marker; not-yet-
 * unlocked edges are faint + a hollow marker — a plan, not yet a flow. A right gutter
 * carries the per-layer gate caption ("Parallel · no deps" / "T4 waits on T2").
 */

export interface DagNode {
  id: string;
  name: string;
  agentType: string;
  /** Subtask title (headline of the card); falls back to the member name when absent. */
  title?: string;
  dependsOn?: string[];
  status: MemberDisplayStatus;
  /**
   * Cumulative model step count for this member (live, from the store's `stepCount`,
   * refreshed over WS `team:state-update`). Drives the card's bottom-right step meter —
   * one cell per step. Undefined for the pre-live declared plan → meter hidden.
   */
  stepCount?: number;
  /**
   * 0-based indices of steps that errored (a step whose parts include an `output-error`
   * tool part), derived from the member's live stream parts. Those cells render red.
   */
  errorStepIdx?: number[];
}

// Abstract px. The graph renders 1:1 (no viewBox scaling) so text stays crisp; the
// overflow-x-auto shell handles graphs wider than the container.
const NODE_H = 58;
const H_GAP = 20; // horizontal gap between cards in the same layer
const ROW_GAP = 44; // vertical gap between layers — room for the caption + elbow + marker
const PAD = 6;
const CAPTION_H = 15; // gate-caption line height (sits ABOVE each layer's row)
const CAP_GAP = 5; // gap between a caption and the row it heads
const MAX_W = 320; // card ceiling (don't let a 1-card row stretch edge to edge)
const EDGE_R = 10; // corner radius on the orthogonal elbow connectors
const FALLBACK_W = 640; // first-paint width before the container is measured

interface PlacedNode extends DagNode {
  x: number; // top-left
  y: number;
  w: number;
  tIndex: number; // 1-based declaration order → the "T{n}" badge
}

interface Edge {
  key: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** Faint until the downstream member is live — a not-yet-unlocked edge is a plan, not a flow. */
  faint: boolean;
}

interface Marker {
  key: string;
  cx: number;
  cy: number;
  filled: boolean; // filled diamond = flow reached; hollow circle = still queued
}

interface Caption {
  key: string;
  cx: number; // center point — the caption renders as a chip centered here
  cy: number;
  text: string;
}

interface Layout {
  nodes: PlacedNode[];
  edges: Edge[];
  markers: Marker[];
  captions: Caption[];
  width: number;
  height: number;
}

const isLive = (s: MemberDisplayStatus) => s === "working" || s === "done" || s === "failed";

// layer = 1 + max(dependency layers); layer 0 = no deps. Cycle-safe (re-entry floors at
// 0), tolerant of dangling dep names (filtered out).
function computeLayout(nodes: DagNode[], availW: number, t: TFunction): Layout {
  const byName = new Map(nodes.map((n) => [n.name, n]));
  const tIndexById = new Map(nodes.map((n, i) => [n.id, i + 1]));
  const layerCache = new Map<string, number>();
  const visiting = new Set<string>();
  const layerOf = (n: DagNode): number => {
    const cached = layerCache.get(n.id);
    if (cached != null) return cached;
    const deps = (n.dependsOn ?? []).map((nm) => byName.get(nm)).filter((d): d is DagNode => Boolean(d));
    if (deps.length === 0 || visiting.has(n.id)) {
      layerCache.set(n.id, 0);
      return 0;
    }
    visiting.add(n.id);
    const l = 1 + Math.max(...deps.map(layerOf));
    visiting.delete(n.id);
    layerCache.set(n.id, l);
    return l;
  };

  const buckets = new Map<number, DagNode[]>();
  for (const n of nodes) {
    const l = layerOf(n);
    const b = buckets.get(l);
    if (b) b.push(n);
    else buckets.set(l, [n]);
  }
  const layers = [...buckets.keys()].sort((a, b) => a - b).map((l) => buckets.get(l)!);

  const maxCount = Math.max(1, ...layers.map((row) => row.length));

  // Fill the container EXACTLY: divide the measured width among the widest layer's
  // cards. Cards shrink to fit so the graph always fits its container — no horizontal
  // scroll, fully responsive down to narrow panels. `floor` keeps contentW ≤ budget so
  // rounding never nudges a card past the edge. MAX_W still caps a sparse row from
  // stretching edge-to-edge; there is no lower floor (a very wide layer just gets
  // proportionally smaller cards). Before first measure, fall back to a sane width.
  const effectiveW = availW > 0 ? availW : FALLBACK_W;
  const budget = effectiveW - PAD * 2;
  const slotW = Math.max(1, Math.floor(Math.min(MAX_W, (budget - (maxCount - 1) * H_GAP) / maxCount)));
  const contentW = maxCount * slotW + (maxCount - 1) * H_GAP;
  const width = PAD * 2 + contentW;

  // Each layer = a caption line + its row. Layer 0's caption gets top headroom; later
  // layers' captions live in the gap above their row (hugging the previous row).
  const base = PAD + CAPTION_H + CAP_GAP;
  const rowY = (li: number) => base + li * (NODE_H + ROW_GAP);
  const height = rowY(layers.length - 1) + NODE_H + PAD;

  const placed = new Map<string, PlacedNode>();
  layers.forEach((row, li) => {
    const rowW = row.length * slotW + (row.length - 1) * H_GAP;
    const startX = PAD + (contentW - rowW) / 2;
    const y = rowY(li);
    row.forEach((n, i) => {
      placed.set(n.id, {
        ...n,
        x: startX + i * (slotW + H_GAP),
        y,
        w: slotW,
        tIndex: tIndexById.get(n.id) ?? i + 1,
      });
    });
  });

  // Edges: parent bottom-center → child top-center.
  const edges: Edge[] = [];
  const markerByChild = new Map<string, Marker>();
  for (const n of nodes) {
    const child = placed.get(n.id);
    if (!child) continue;
    for (const depName of n.dependsOn ?? []) {
      const dep = byName.get(depName);
      const parent = dep && placed.get(dep.id);
      if (!parent) continue;
      edges.push({
        key: `${dep!.id}->${n.id}`,
        x1: parent.x + parent.w / 2,
        y1: parent.y + NODE_H,
        x2: child.x + child.w / 2,
        y2: child.y,
        faint: !isLive(n.status),
      });
      if (!markerByChild.has(n.id)) {
        markerByChild.set(n.id, {
          key: `m-${n.id}`,
          cx: child.x + child.w / 2,
          cy: child.y,
          filled: isLive(n.status),
        });
      }
    }
  }

  // Gate caption — for dependent layers it rides the MIDDLE of the connector gap as a
  // centered chip (its background masks the line behind it, so it reads as a label sitting
  // on the edge: "T4 等 T2" / "T5 等 T1 · T3 · T4"). Layer 0 has no incoming edge → its
  // "并行 · 无依赖" sits centered in the top headroom.
  const captions: Caption[] = [];
  const cx = PAD + contentW / 2;
  layers.forEach((row, li) => {
    let text: string;
    if (li === 0) {
      text = row.length > 1 ? t("gateParallelNoDep") : t("waveStart");
    } else {
      const parts = row
        .map((n) => {
          const parents = (n.dependsOn ?? [])
            .map((nm) => byName.get(nm))
            .filter((d): d is DagNode => Boolean(d))
            .map((d) => `T${tIndexById.get(d.id)}`);
          if (parents.length === 0) return null;
          return t("gateWaits", { child: `T${tIndexById.get(n.id)}`, parents: parents.join(" · ") });
        })
        .filter((s): s is string => Boolean(s));
      if (parts.length === 0) return;
      text = parts.join("，");
    }
    const cy = li === 0 ? PAD + CAPTION_H / 2 : rowY(li - 1) + NODE_H + ROW_GAP / 2;
    captions.push({ key: `cap-${li}`, cx, cy, text });
  });

  return { nodes: [...placed.values()], edges, markers: [...markerByChild.values()], captions, width, height };
}

// Orthogonal elbow: straight drop, rounded corner, horizontal run, rounded corner,
// straight drop. Reads like an org chart. A child directly below its parent collapses
// to a single vertical segment.
function edgePath(e: Edge): string {
  if (Math.abs(e.x1 - e.x2) < 0.5) return `M ${e.x1},${e.y1} L ${e.x2},${e.y2}`;
  const midY = (e.y1 + e.y2) / 2;
  const dir = e.x2 > e.x1 ? 1 : -1;
  return (
    `M ${e.x1},${e.y1} V ${midY - EDGE_R} ` +
    `Q ${e.x1},${midY} ${e.x1 + dir * EDGE_R},${midY} ` +
    `H ${e.x2 - dir * EDGE_R} ` +
    `Q ${e.x2},${midY} ${e.x2},${midY + EDGE_R} V ${e.y2}`
  );
}

// Node chrome — card surface + soft lift. Neutral nodes (done / queued) follow the
// global `data-card-skin` setting via `surface-elevated` (bordered → 1px border,
// shadow → ring+drop). The STATUS nodes deliberately do NOT: working/failed keep an
// always-on colored border (primary / destructive) because that hue IS the "which node
// is running / which failed" signal — and in the shadow skin `surface-elevated` zeroes
// border-width, which would erase it. So they use an explicit `border` utility (1px in
// both skins) and carry their own elevation. Hue stays reserved for those two states.
function nodeChrome(status: MemberDisplayStatus): string {
  switch (status) {
    case "working":
      return "border border-primary/40 bg-primary/5 shadow-sm";
    case "done":
      return "surface-elevated bg-card opacity-70";
    case "failed":
      return "border border-destructive/40 bg-destructive/5 shadow-sm";
    default:
      return "surface-elevated bg-card";
  }
}

// Status label color — monochrome by grammar, primary for the live one, destructive for
// failure (matches MemberStatusIcon's hue budget).
function statusTextClass(status: MemberDisplayStatus): string {
  switch (status) {
    case "working":
      return "text-primary";
    case "failed":
      return "text-destructive";
    case "done":
      return "text-muted-foreground";
    default:
      return "text-muted-foreground/70";
  }
}

function statusLabel(status: MemberDisplayStatus, t: TFunction): string {
  switch (status) {
    case "working":
    case "done":
    case "failed":
    case "spawning":
      return t(`memberStatus.${status}`);
    default:
      // idle / blocked read as "queued, awaiting upstream" in the plan map
      return t("gateAwaiting");
  }
}

export interface TeamDagProps {
  nodes: DagNode[];
  avatarBySlug: Map<string, string>;
  canDrill: boolean;
  onSelect: (id: string) => void;
}

export function TeamDag({ nodes, avatarBySlug, canDrill, onSelect }: TeamDagProps) {
  const { t } = useTranslation("team");
  const shellRef = useRef<HTMLDivElement>(null);
  const [availW, setAvailW] = useState(0);

  // Measure the container so cards fill the row responsively (and re-fill on resize).
  useLayoutEffect(() => {
    const el = shellRef.current;
    if (!el) return;
    setAvailW(el.clientWidth);
    const ro = new ResizeObserver((entries) => setAvailW(entries[0]?.contentRect.width ?? 0));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const layout = useMemo(() => computeLayout(nodes, availW, t), [nodes, availW, t]);

  return (
    // Recessed "well" — a sunken canvas the graph sits in. Member cards are `bg-card`,
    // which EQUALS the message background in light themes, so on bare background they read
    // flat; against a well (one step under card in light, two in dark — see `--well`) the
    // same cards lift as raised tiles, and light/dark finally behave symmetrically. The
    // well wraps the measured scroll container, so shellRef still measures its own content
    // box (now inset by the padding) and the responsive layout math is untouched.
    <div className="bg-well rounded-lg p-1.5 shadow-[inset_0_1px_2px_rgb(0_0_0/0.04)]">
      <div ref={shellRef} className="w-full overflow-x-auto">
        {/* mx-auto centers the graph when it's narrower than the column (e.g. a few cards
            capped at MAX_W in a wide panel); when it's wider, auto margins collapse to 0 so
            it still scrolls cleanly from the left edge. */}
        <div className="relative mx-auto" style={{ width: layout.width, height: layout.height }}>
          {/* Edges + markers under the cards — 1:1 SVG so strokes stay hairline-crisp. */}
          <svg
            className="pointer-events-none absolute inset-0 overflow-visible"
            width={layout.width}
            height={layout.height}
          >
            {layout.edges.map((e) => (
              <path
                key={e.key}
                d={edgePath(e)}
                fill="none"
                strokeWidth={1.5}
                className={cn("fill-none", e.faint ? "stroke-border/50" : "stroke-foreground/45")}
              />
            ))}
            {layout.markers.map((m) =>
              m.filled ? (
                <path
                  key={m.key}
                  d={`M ${m.cx},${m.cy - 4} L ${m.cx + 4},${m.cy} L ${m.cx},${m.cy + 4} L ${m.cx - 4},${m.cy} Z`}
                  className="fill-foreground"
                />
              ) : (
                <circle key={m.key} cx={m.cx} cy={m.cy} r={3.5} strokeWidth={1.5} className="fill-well stroke-border" />
              ),
            )}
          </svg>

          {/* Per-layer gate captions (right gutter). */}
          {layout.captions.map((c) => (
            <div
              key={c.key}
              style={{ left: c.cx, top: c.cy }}
              className="text-muted-foreground text-2xs bg-well pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded px-1.5 py-0.5 leading-none whitespace-nowrap"
            >
              {c.text}
            </div>
          ))}

          {/* Member cards. */}
          {layout.nodes.map((n) => {
            const Tag = canDrill ? "button" : "div";
            const heading = n.title ?? n.name;
            const sub = n.title ? n.name : n.agentType;
            return (
              <Tag
                key={n.id}
                type={canDrill ? "button" : undefined}
                onClick={canDrill ? () => onSelect(n.id) : undefined}
                style={{ left: n.x, top: n.y, width: n.w, height: NODE_H }}
                className={cn(
                  // No `border` utility here — border-vs-shadow is decided per status by
                  // nodeChrome (neutral → surface-elevated follows the skin; working/failed
                  // supply their own colored border). A hardcoded `border` would override
                  // surface-elevated's skin-driven border-width and defeat the toggle.
                  //
                  // Media-object row (matches the panel's MemberCard): avatar LEFT anchoring
                  // the card, title + identity stacked in the MIDDLE, status over step-meter
                  // on the RIGHT — so the avatar reads as "whose card this is" instead of
                  // floating on the secondary line.
                  "absolute flex items-center gap-2.5 rounded-lg px-3.5 text-left transition",
                  nodeChrome(n.status),
                  canDrill && "hover:border-foreground/30 cursor-pointer hover:shadow",
                )}
              >
                {/* LEFT — agent identity avatar, vertically centered across both text lines. */}
                <AgentAvatar
                  size="sm"
                  shape="square"
                  name={n.name}
                  avatar={avatarBySlug.get(n.agentType) ?? null}
                  className="shrink-0"
                />

                {/* MIDDLE — subtask title headlines line 1; the T-index badge joins the
                    agent-identity line below as secondary metadata (index, not headline). */}
                <div className="min-w-0 flex-1">
                  <div className="text-foreground truncate text-sm font-semibold">{heading}</div>
                  <div className="mt-0.5 flex min-w-0 items-center gap-1.5">
                    <span className="text-muted-foreground text-2xs shrink-0 font-mono">T{n.tIndex}</span>
                    <span className="text-muted-foreground min-w-0 flex-1 truncate text-xs">{sub}</span>
                  </div>
                </div>

                {/* RIGHT — status label over the live step meter. */}
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <span className={cn("text-2xs flex items-center gap-1", statusTextClass(n.status))}>
                    {n.status === "working" ? (
                      <HeartbeatDot className="size-3" />
                    ) : (
                      <MemberStatusIcon status={n.status} />
                    )}
                    {statusLabel(n.status, t)}
                  </span>
                  {(n.stepCount ?? 0) > 0 && (
                    <StepMeter steps={n.stepCount!} errorIdx={n.errorStepIdx ?? []} active={n.status === "working"} />
                  )}
                </div>
              </Tag>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ── Streaming placeholder ────────────────────────────────────────────
// team_create's input streams in as partial JSON — member names and dependsOn arrive one
// field at a time, so the real DAG can't be laid out yet. Hold a skeleton (one root → two
// children, faint pulsing) roughly the footprint of a small real graph so the card doesn't
// jump when the nodes resolve.

// `bg-card` (not `bg-muted`) so the skeleton tiles pop on the well exactly like the real
// nodes will — `muted` equals the well fill in light, which would erase them.
const SKELETON_CARD = "border-border/60 bg-card absolute animate-pulse rounded-lg border";

export function TeamDagPlaceholder() {
  const { t } = useTranslation("team");
  const CARD_W = 220;
  const W = 2 * CARD_W + H_GAP + PAD * 2;
  const H = 2 * NODE_H + ROW_GAP + PAD * 2;
  const rootX = (W - CARD_W) / 2;
  const rootCx = W / 2;
  const rootBottom = PAD + NODE_H;
  const childTop = PAD + NODE_H + ROW_GAP;
  const childY = childTop;
  const child1Cx = PAD + CARD_W / 2;
  const child2Cx = W - PAD - CARD_W / 2;
  const midY = (rootBottom + childTop) / 2;

  return (
    <div className="py-0.5">
      <div className="bg-well rounded-lg p-1.5 shadow-[inset_0_1px_2px_rgb(0_0_0/0.04)]">
        <div className="relative mx-auto" style={{ width: W, height: H }}>
          <svg className="pointer-events-none absolute inset-0 overflow-visible" width={W} height={H}>
            {[child1Cx, child2Cx].map((cx, i) => {
              const dir = cx > rootCx ? 1 : -1;
              return (
                <path
                  key={i}
                  d={
                    `M ${rootCx},${rootBottom} V ${midY - EDGE_R} ` +
                    `Q ${rootCx},${midY} ${rootCx + dir * EDGE_R},${midY} ` +
                    `H ${cx - dir * EDGE_R} Q ${cx},${midY} ${cx},${midY + EDGE_R} V ${childTop}`
                  }
                  fill="none"
                  strokeWidth={1.5}
                  className="stroke-border/40"
                />
              );
            })}
          </svg>
          <span className={SKELETON_CARD} style={{ left: rootX, top: PAD, width: CARD_W, height: NODE_H }} />
          <span className={SKELETON_CARD} style={{ left: PAD, top: childY, width: CARD_W, height: NODE_H }} />
          <span
            className={SKELETON_CARD}
            style={{ left: W - PAD - CARD_W, top: childY, width: CARD_W, height: NODE_H }}
          />
        </div>
      </div>
      <Shimmer className="text-muted-foreground mt-1 text-xs">{t("coordinatorPlanning")}</Shimmer>
    </div>
  );
}
