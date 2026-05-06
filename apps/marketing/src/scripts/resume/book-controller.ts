/**
 * Resume book controller — page-level (desktop) / face-level (mobile)
 * flip state machine.
 *
 * Two branches:
 *
 *   Desktop (>720px) — book shows a two-page spread. Navigation unit
 *   is a ResumePage (= one spread). Six slots (static×2 + leaf front/
 *   back ×2) cooperate to flip one half of the spread at a time,
 *   revealing the next spread underneath.
 *
 *   Mobile (≤720px)  — book shows a single face. Navigation unit is
 *   a ResumeFace (= one half of a spread). Only leafRight + staticRight
 *   are animated; leafLeft + staticLeft are display:none via CSS.
 *   Same <template data-panel="{side}-{pageId}"> cache as desktop,
 *   just indexed differently.
 *
 * Branch swapping on resize:
 *   The controller listens to matchMedia('(max-width: 720px)') and
 *   swaps branches when the viewport crosses 720px. Real users don't
 *   resize past that boundary mid-session, but the bug is real and
 *   the fix costs little. The swap:
 *     1. Records current position via handle.getCurrent()
 *     2. Calls handle.cleanup() to abort in-flight animations and
 *        tear down the old branch's event listeners (AbortController)
 *     3. Maps position across granularities (page ↔ face)
 *     4. Re-inits the other branch at the mapped position
 *   Slots are cleared in cleanup so the new branch starts from a
 *   known-empty state instead of inheriting the old branch's
 *   populated-but-CSS-hidden slots.
 *
 * Timeline binding (shared):
 *   The timeline has one dot per chapter (ResumeChapter), independent
 *   of how the book slices spreads / faces. Clicking a dot lands on
 *   the chapter's first face (= its left face on mobile, its first
 *   spread on desktop). Progress bar advances chapter-by-chapter on
 *   both platforms — intra-chapter navigation doesn't move the bar.
 */

import type { ResumeFace, ResumePage } from "../../lib/resume-data";
import { toResumeFaces } from "../../lib/resume-data";

interface Refs {
  book: HTMLElement;
  staticLeft: HTMLElement;
  staticRight: HTMLElement;
  leafLeft: HTMLElement;
  leafRight: HTMLElement;
  leafLeftFront: HTMLElement;
  leafLeftBack: HTMLElement;
  leafRightFront: HTMLElement;
  leafRightBack: HTMLElement;
  progress: HTMLElement | null;
  nodes: NodeListOf<HTMLElement>;
  cornerPrev: HTMLButtonElement | null;
  cornerNext: HTMLButtonElement | null;
}

/**
 * Position snapshot returned by an active controller. Used to map the
 * reader's place in the book across a desktop ↔ mobile swap.
 *   desktop.page     — index into ResumePage[]     (range: 0 .. pages-1)
 *   mobile.face      — index into ResumeFace[]     (range: 0 .. 2*pages-1)
 *
 * Mapping at swap time:
 *   desktop (page N) → mobile face 2N   (left face of spread N)
 *   mobile  (face F) → desktop page ⌊F/2⌋  (containing spread)
 */
type Position = { mode: "desktop"; page: number } | { mode: "mobile"; face: number };

interface ControllerHandle {
  cleanup: () => void;
  getCurrent: () => Position;
}

const MOBILE_QUERY = "(max-width: 720px)";

function readPages(): ResumePage[] {
  const dataEl = document.getElementById("pages-data");
  if (!dataEl) return [];
  try {
    return JSON.parse(dataEl.textContent || "[]") as ResumePage[];
  } catch {
    return [];
  }
}

function collectRefs(): Refs | null {
  const byId = (id: string) => document.getElementById(id);
  const book = byId("book");
  const staticLeft = byId("static-left");
  const staticRight = byId("static-right");
  const leafLeft = byId("leaf-left");
  const leafRight = byId("leaf-right");
  const leafLeftFront = byId("leaf-left-front");
  const leafLeftBack = byId("leaf-left-back");
  const leafRightFront = byId("leaf-right-front");
  const leafRightBack = byId("leaf-right-back");

  if (
    !book ||
    !staticLeft ||
    !staticRight ||
    !leafLeft ||
    !leafRight ||
    !leafLeftFront ||
    !leafLeftBack ||
    !leafRightFront ||
    !leafRightBack
  ) {
    return null;
  }

  return {
    book,
    staticLeft,
    staticRight,
    leafLeft,
    leafRight,
    leafLeftFront,
    leafLeftBack,
    leafRightFront,
    leafRightBack,
    progress: byId("timeline-progress"),
    nodes: document.querySelectorAll<HTMLElement>(".timeline-node"),
    cornerPrev: byId("corner-prev") as HTMLButtonElement | null,
    cornerNext: byId("corner-next") as HTMLButtonElement | null,
  };
}

function clonePanel(side: "left" | "right", pageId: string): DocumentFragment {
  const tpl = document.querySelector<HTMLTemplateElement>(`template[data-panel="${side}-${pageId}"]`);
  if (!tpl) return document.createDocumentFragment();
  return tpl.content.cloneNode(true) as DocumentFragment;
}

function setSlot(slot: HTMLElement, content: DocumentFragment | null) {
  if (content) slot.replaceChildren(content);
  else slot.replaceChildren();
}

/**
 * Clear every slot managed by the controller. Called on cleanup so
 * the next branch starts from a known-empty state — necessary when
 * swapping from desktop (which populates all 6 slots) to mobile
 * (which only uses leafRightFront) or vice versa.
 */
function clearAllSlots(refs: Refs) {
  setSlot(refs.leafLeftFront, null);
  setSlot(refs.leafLeftBack, null);
  setSlot(refs.leafRightFront, null);
  setSlot(refs.leafRightBack, null);
  setSlot(refs.staticLeft, null);
  setSlot(refs.staticRight, null);
}

/**
 * Shared keyboard handler — both branches forward arrow keys to their
 * own flipTo. Skip when focus is inside editable elements so typing
 * in a form control doesn't page through the book.
 *
 * Registers via the passed AbortSignal so cleanup on branch-swap
 * removes the listener without tracking handles manually.
 */
function bindKeyboardNav(flip: (delta: number) => void, signal: AbortSignal) {
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      const t = e.target;
      if (t instanceof HTMLElement) {
        const tag = t.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || t.isContentEditable) {
          return;
        }
      }
      flip(e.key === "ArrowLeft" ? -1 : +1);
    },
    { signal },
  );
}

export function initResumeBook() {
  const pages = readPages();
  if (!pages.length) return;
  const refs = collectRefs();
  if (!refs) return;

  const mql = window.matchMedia(MOBILE_QUERY);
  let handle: ControllerHandle = mql.matches ? initMobileBook(pages, refs, 0) : initDesktopBook(pages, refs, 0);

  mql.addEventListener("change", (e) => {
    // Position mapping across branches — both "resume where you were"
    // sensibly:
    //   D → M (e.matches === true, prev was desktop)
    //     page N → face 2N (left face of spread N — natural re-entry)
    //   M → D (e.matches === false, prev was mobile)
    //     face F → page ⌊F/2⌋ (containing spread — desktop view
    //     shows both halves, so no content is "lost" even if user
    //     was on the right face)
    const prev = handle.getCurrent();
    handle.cleanup();

    if (e.matches) {
      const faceIndex = prev.mode === "desktop" ? 2 * prev.page : prev.face;
      handle = initMobileBook(pages, refs, faceIndex);
    } else {
      const pageIndex = prev.mode === "mobile" ? Math.floor(prev.face / 2) : prev.page;
      handle = initDesktopBook(pages, refs, pageIndex);
    }
  });
}

/* ── Desktop: two-page spread flip ─────────────────────────────── */

function initDesktopBook(pages: ResumePage[], refs: Refs, startAt: number): ControllerHandle {
  const ac = new AbortController();
  const { signal } = ac;
  const total = pages.length;
  const clampedStart = Math.max(0, Math.min(startAt, total - 1));

  /**
   * Chapter order comes from the DOM timeline nodes — that's the
   * authoritative list of "things the progress bar tracks". Pages
   * whose chapterId isn't in this list (the cover sentinel) produce
   * indexOf === -1, which the progress-bar math clamps to 0.
   */
  const chapterIds: string[] = Array.from(refs.nodes)
    .map((n) => n.getAttribute("data-chapter-id") ?? "")
    .filter(Boolean);
  const chapterCount = chapterIds.length;

  let current = clampedStart;
  let flipping = false;

  const leftOf = (page: ResumePage | null) => (page ? clonePanel("left", page.pageId) : null);
  const rightOf = (page: ResumePage | null) => (page ? clonePanel("right", page.pageId) : null);

  /**
   * Populate every slot for a resting page index `c`:
   *   static-left   = Left_{c-1}  (exposed as left-leaf rotates away)
   *   static-right  = Right_{c+1} (exposed as right-leaf rotates away)
   *   leaf-*-front  = Left/Right_{c} (current spread at rest)
   *   leaf-*-back   = the page visible AFTER a flip
   *                   leaf-left-back  = Right_{c-1} (end of backward flip)
   *                   leaf-right-back = Left_{c+1}  (end of forward flip)
   */
  function renderResting(index: number) {
    const page = pages[index];
    const prev = index > 0 ? pages[index - 1] : null;
    const next = index < total - 1 ? pages[index + 1] : null;

    setSlot(refs.leafLeftFront, leftOf(page));
    setSlot(refs.leafRightFront, rightOf(page));
    setSlot(refs.staticLeft, leftOf(prev));
    setSlot(refs.staticRight, rightOf(next));
    setSlot(refs.leafLeftBack, rightOf(prev));
    setSlot(refs.leafRightBack, leftOf(next));
  }

  function updateTimeline(pageIndex: number) {
    const currentChapterId = pages[pageIndex].chapterId;
    refs.nodes.forEach((n) => {
      const chapterId = n.getAttribute("data-chapter-id");
      const selected = chapterId === currentChapterId;
      n.setAttribute("aria-selected", selected ? "true" : "false");
      const accent = n.getAttribute("data-accent");
      if (accent) n.style.setProperty("--accent", accent);
    });

    if (refs.progress && chapterCount > 1) {
      // Progress advances chapter-by-chapter so the rail doesn't
      // visually race ahead during intra-chapter flips (e.g. between
      // careerintl's 架构期 and AI 期). At the first page of chapter
      // N, the bar sits at chapterIndex/(chapterCount-1). On the
      // cover (chapterId sentinel that matches no dot) it clamps to
      // 0 — the book hasn't started yet.
      const chapterIdx = chapterIds.indexOf(currentChapterId);
      const fraction = chapterIdx < 0 ? 0 : chapterIdx / (chapterCount - 1);
      refs.progress.style.transform = `scaleX(${fraction})`;
      const accent = pages[pageIndex].accent;
      refs.progress.style.background = `linear-gradient(90deg, ${accent} 0%, ${accent} 100%)`;
    }
  }

  function updateCornerState(pageIndex: number) {
    if (refs.cornerPrev) refs.cornerPrev.disabled = pageIndex === 0 || flipping;
    if (refs.cornerNext) refs.cornerNext.disabled = pageIndex === total - 1 || flipping;
  }

  function flipTo(targetIndex: number) {
    if (flipping) return;
    if (targetIndex === current) return;
    if (targetIndex < 0 || targetIndex >= total) return;

    flipping = true;
    const forward = targetIndex > current;
    const target = pages[targetIndex];

    // Pre-flip — populate what the rotating leaf will reveal.
    //   Forward: target's left goes on leaf-right-back (visible once
    //     the leaf rotates past 90°); target's right goes on
    //     static-right (exposed as the leaf lifts off the right cell).
    //   Backward: symmetric on the left side.
    if (forward) {
      setSlot(refs.leafRightBack, leftOf(target));
      setSlot(refs.staticRight, rightOf(target));
    } else {
      setSlot(refs.leafLeftBack, rightOf(target));
      setSlot(refs.staticLeft, leftOf(target));
    }

    updateTimeline(targetIndex);
    updateCornerState(targetIndex);

    const dirClass = forward ? "is-flipping-forward" : "is-flipping-backward";
    const animatingLeaf = forward ? refs.leafRight : refs.leafLeft;

    // Force a synchronous layout pass so the newly populated content
    // is measured before the rotation begins.
    void (forward ? refs.leafRightBack : refs.leafLeftBack).offsetHeight;
    void (forward ? refs.staticRight : refs.staticLeft).offsetHeight;

    requestAnimationFrame(() => {
      refs.book.classList.add(dirClass);
    });

    const onEnd = (e: AnimationEvent) => {
      if (e.target !== animatingLeaf) return;

      setSlot(refs.leafLeftFront, leftOf(target));
      setSlot(refs.leafRightFront, rightOf(target));

      refs.book.classList.remove(dirClass);

      requestAnimationFrame(() => {
        const prev = targetIndex > 0 ? pages[targetIndex - 1] : null;
        const next = targetIndex < total - 1 ? pages[targetIndex + 1] : null;
        setSlot(refs.staticLeft, leftOf(prev));
        setSlot(refs.staticRight, rightOf(next));
        setSlot(refs.leafLeftBack, rightOf(prev));
        setSlot(refs.leafRightBack, leftOf(next));
        current = targetIndex;
        flipping = false;
        updateCornerState(current);
      });
    };
    // { once } self-removes on normal completion (one listener per
    // flip). { signal } is the backstop — on branch-swap mid-animation
    // cleanup aborts the signal, tearing down the handler even though
    // the animationend event never fires.
    animatingLeaf.addEventListener("animationend", onEnd, {
      once: true,
      signal,
    });
  }

  function flipToChapter(chapterId: string) {
    const idx = pages.findIndex((p) => p.chapterId === chapterId);
    if (idx < 0) return;
    flipTo(idx);
  }

  renderResting(current);
  updateTimeline(current);
  updateCornerState(current);

  refs.nodes.forEach((node) => {
    node.addEventListener(
      "click",
      () => {
        const chapterId = node.getAttribute("data-chapter-id");
        if (chapterId) flipToChapter(chapterId);
      },
      { signal },
    );
  });

  refs.cornerPrev?.addEventListener("click", () => flipTo(current - 1), {
    signal,
  });
  refs.cornerNext?.addEventListener("click", () => flipTo(current + 1), {
    signal,
  });

  bindKeyboardNav((delta) => flipTo(current + delta), signal);

  return {
    cleanup() {
      ac.abort();
      refs.book.classList.remove("is-flipping-forward", "is-flipping-backward");
      clearAllSlots(refs);
    },
    getCurrent() {
      return { mode: "desktop", page: current };
    },
  };
}

/* ── Mobile: single-face flip ──────────────────────────────────── */

function initMobileBook(pages: ResumePage[], refs: Refs, startAt: number): ControllerHandle {
  const ac = new AbortController();
  const { signal } = ac;
  const faces = toResumeFaces(pages);
  const total = faces.length;
  if (!total) {
    return { cleanup: () => ac.abort(), getCurrent: () => ({ mode: "mobile", face: 0 }) };
  }
  const clampedStart = Math.max(0, Math.min(startAt, total - 1));

  const chapterIds: string[] = Array.from(refs.nodes)
    .map((n) => n.getAttribute("data-chapter-id") ?? "")
    .filter(Boolean);
  const chapterCount = chapterIds.length;

  let current = clampedStart;
  let flipping = false;

  const contentOf = (face: ResumeFace) => clonePanel(face.side, face.pageId);

  /**
   * At rest on face i: only leafRightFront is populated — it holds
   * the current face. Everything else stays empty; CSS hides the
   * left-side slots so they don't paint. Keeping the desktop DOM
   * structure (both pairs of leaves + statics) lets us share the
   * ResumeBook.astro markup without cloning it per-platform.
   */
  function renderResting(i: number) {
    setSlot(refs.leafRightFront, contentOf(faces[i]));
    setSlot(refs.leafRightBack, null);
    setSlot(refs.staticRight, null);
    setSlot(refs.leafLeftFront, null);
    setSlot(refs.leafLeftBack, null);
    setSlot(refs.staticLeft, null);
  }

  function updateTimeline(i: number) {
    const chapterId = faces[i].chapterId;
    refs.nodes.forEach((n) => {
      const id = n.getAttribute("data-chapter-id");
      n.setAttribute("aria-selected", id === chapterId ? "true" : "false");
      const accent = n.getAttribute("data-accent");
      if (accent) n.style.setProperty("--accent", accent);
    });

    if (refs.progress && chapterCount > 1) {
      const chapterIdx = chapterIds.indexOf(chapterId);
      const fraction = chapterIdx < 0 ? 0 : chapterIdx / (chapterCount - 1);
      refs.progress.style.transform = `scaleX(${fraction})`;
      const accent = faces[i].accent;
      refs.progress.style.background = `linear-gradient(90deg, ${accent} 0%, ${accent} 100%)`;
    }
  }

  function updateCornerState(i: number) {
    if (refs.cornerPrev) refs.cornerPrev.disabled = i === 0 || flipping;
    if (refs.cornerNext) refs.cornerNext.disabled = i === total - 1 || flipping;
  }

  /**
   * Single-leaf flip:
   *
   *   Pre-flip:
   *     leafRightBack  ← target face (visible once rotation passes 90°)
   *     staticRight    ← target face (visible the instant the flip
   *                      class is removed; covers the seam when the
   *                      leaf snaps back to rotateY(0) with a swapped
   *                      front)
   *
   *   Animate:
   *     Forward (rotateY 0 → −180): is-flipping-forward class binds
   *     flip-right-forward keyframe on leafRight (shared with desktop).
   *     Backward (rotateY 0 → +180): is-flipping-backward class binds
   *     flip-peel-right (mobile-only keyframe defined in flip.css).
   *
   *   Post-flip:
   *     Swap leafRightFront ← target face, remove the flip class. The
   *     leaf snaps back to rotateY(0) but its front now shows the
   *     target — so the reset is invisible.
   */
  function flipTo(targetIndex: number) {
    if (flipping) return;
    if (targetIndex === current) return;
    if (targetIndex < 0 || targetIndex >= total) return;

    flipping = true;
    const forward = targetIndex > current;
    const target = faces[targetIndex];

    setSlot(refs.leafRightBack, contentOf(target));
    setSlot(refs.staticRight, contentOf(target));

    updateTimeline(targetIndex);
    updateCornerState(targetIndex);

    const dirClass = forward ? "is-flipping-forward" : "is-flipping-backward";

    void refs.leafRightBack.offsetHeight;
    void refs.staticRight.offsetHeight;

    requestAnimationFrame(() => {
      refs.book.classList.add(dirClass);
    });

    const onEnd = (e: AnimationEvent) => {
      if (e.target !== refs.leafRight) return;

      setSlot(refs.leafRightFront, contentOf(target));
      refs.book.classList.remove(dirClass);

      requestAnimationFrame(() => {
        setSlot(refs.leafRightBack, null);
        setSlot(refs.staticRight, null);
        current = targetIndex;
        flipping = false;
        updateCornerState(current);
      });
    };
    refs.leafRight.addEventListener("animationend", onEnd, {
      once: true,
      signal,
    });
  }

  function flipToChapter(chapterId: string) {
    // Land on the chapter's left face — its opening identity plate.
    const idx = faces.findIndex((f) => f.chapterId === chapterId && f.side === "left");
    if (idx < 0) return;
    flipTo(idx);
  }

  renderResting(current);
  updateTimeline(current);
  updateCornerState(current);

  refs.nodes.forEach((node) => {
    node.addEventListener(
      "click",
      () => {
        const chapterId = node.getAttribute("data-chapter-id");
        if (chapterId) flipToChapter(chapterId);
      },
      { signal },
    );
  });

  refs.cornerPrev?.addEventListener("click", () => flipTo(current - 1), {
    signal,
  });
  refs.cornerNext?.addEventListener("click", () => flipTo(current + 1), {
    signal,
  });

  bindKeyboardNav((delta) => flipTo(current + delta), signal);

  return {
    cleanup() {
      ac.abort();
      refs.book.classList.remove("is-flipping-forward", "is-flipping-backward");
      clearAllSlots(refs);
    },
    getCurrent() {
      return { mode: "mobile", face: current };
    },
  };
}
