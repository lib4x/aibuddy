/**
 * Page-obstacle classifier — decides whether the current page is something the
 * agent cannot make progress on (login wall, CAPTCHA, access denied, rate limit).
 *
 * Pure function, no DOM / CDP / chrome.* deps — the caller assembles the inputs
 * and the verdict is returned. This keeps the layer testable and lets the
 * extract pipeline mix in any new signal sources later (e.g. OCR'd screenshots,
 * frame stack analysis) without touching this file's API.
 *
 * Five stacked layers, cheapest first; first layer to fire short-circuits:
 *
 *   L1 CAPTCHA          frame presence OR URL pattern OR markdown keyword
 *   L2 Access denied    title pattern OR markdown phrases (403, rate limit, blocked)
 *   L3 Password input   AX-tree textbox whose accessible name implies password
 *   L4 Login signals    aggregate: sign-in / sign-up / forgot-pwd / OAuth / URL / title
 *                       ≥2 distinct signals → high; 1 + short page → low
 *   L5 (None)           explicit "no obstacle" return
 *
 * Why AX-tree over `document.querySelector('input[type=password]')`: modern
 * design systems wrap inputs in custom components (Material, Headless UI, Radix)
 * where the password field is a `role="textbox"` with an aria-label. The query
 * misses those entirely; the AX tree sees them.
 *
 * Why ≥2 distinct signal types (not raw count): a page with three "sign in"
 * buttons is still one signal type. We're proxying for "is this UI doing one
 * job, and that job is auth?" — diversity matters more than count.
 *
 * False-positive bias is deliberate. Agents treat `confidence: "high"` as
 * terminal; spurious terminals make tasks abort on legitimate pages with a
 * footer "Login" link. Tighten thresholds before loosening.
 */

import type { BrowserAxElement, BrowserObstacle } from "@aibuddy/common";

export interface ObstacleInputs {
  /** Document URL at extract time. Lowercased internally. */
  url: string;
  /** document.title at extract time. Lowercased internally. */
  title: string;
  /** Cleaned markdown rendering (nav/footer/overlays already stripped by extract script). */
  markdown: string;
  /** AX-tree interactive elements (the same list the agent sees as `elements`). */
  elements: readonly BrowserAxElement[];
  /** Page-side signal: a known CAPTCHA iframe is present (Cloudflare, hCaptcha, reCAPTCHA, Turnstile). */
  captchaFrame: boolean;
}

// ─────────────────────────────────────────────────────────────────────
// Patterns. Kept exported so a future test layer can validate them
// directly without round-tripping through detectObstacle.
// ─────────────────────────────────────────────────────────────────────

const PASSWORD_NAME = /\b(password|passcode|pwd)\b/i;
const SIGN_IN_NAME = /\b(sign[\s-]?in|log[\s-]?in|login|signin)\b/i;
const SIGN_UP_NAME = /\b(sign[\s-]?up|signup|register|create (an )?account|join now)\b/i;
const FORGOT_PWD_NAME = /\b(forgot|reset).{0,10}(password|pwd)\b/i;
const OAUTH_NAME =
  /\b(continue|sign in|log in|connect) with (google|apple|facebook|github|microsoft|twitter|x|linkedin|sso)\b/i;

const URL_AUTH = /\/(login|signin|sign-in|log-in|auth|verify|authwall|challenge|sso|oauth)(\/|$|\?)/i;
const URL_CAPTCHA = /(captcha|cf[-_]?chl|hcaptcha|recaptcha|turnstile|challenges\.cloudflare)/i;
const URL_DENIED = /\/(403|forbidden|access[-_]denied|blocked|rate[-_]?limit)(\/|$|\?)/i;

const TITLE_AUTH = /\b(log\s?in|sign\s?in|login|signin|verify|authentication|two[-\s]?factor)\b/i;
const TITLE_DENIED = /\b(access denied|forbidden|not authori[sz]ed|403|429|rate limit|too many requests|blocked)\b/i;

const MARKDOWN_DENIED =
  /\b(403 forbidden|access denied|you (don't|do not) have permission|rate.?limit(ed)?|too many requests|you (have been|are) blocked|temporarily unavailable due to (high traffic|abuse))\b/i;
const MARKDOWN_CAPTCHA =
  /\b(i'?m not a robot|verify (that )?you (are|are not|'?re) (human|a robot)|complete the (security )?check|prove you'?re human|press and hold)\b/i;

// Length below which a single auth signal escalates to a low-confidence verdict.
// Calibration: a real login page is mostly form chrome with little prose; a
// content page with a "log in" link in the navbar has thousands of chars of body text.
const SHORT_PAGE_MARKDOWN = 400;

// Cap markdown scan to the leading slice — full-page scans are wasted work
// (the obstacle markers, when present, are above the fold).
const MARKDOWN_SCAN_CHARS = 4_000;

export function detectObstacle(input: ObstacleInputs): BrowserObstacle | undefined {
  const url = input.url.toLowerCase();
  const title = input.title.toLowerCase();
  const markdownHead = input.markdown.slice(0, MARKDOWN_SCAN_CHARS);

  // ─── L1 CAPTCHA ───────────────────────────────────────────────────
  if (input.captchaFrame) {
    return high("captcha", "captcha iframe detected");
  }
  if (URL_CAPTCHA.test(url)) {
    return high("captcha", "captcha challenge URL");
  }
  if (MARKDOWN_CAPTCHA.test(markdownHead)) {
    return high("captcha", "captcha prompt in page text");
  }

  // ─── L2 Access denied ─────────────────────────────────────────────
  if (TITLE_DENIED.test(title) || URL_DENIED.test(url)) {
    return high("access_denied", "denied/forbidden page title or URL");
  }
  if (MARKDOWN_DENIED.test(markdownHead)) {
    return high("access_denied", "denied/rate-limit phrase in page text");
  }

  // ─── L3 + L4 Auth wall (combined, scored together) ────────────────
  const passwordTextbox = input.elements.some(
    (e) => (e.role === "textbox" || e.role === "searchbox") && PASSWORD_NAME.test(e.name ?? ""),
  );
  const signInButton = input.elements.some(
    (e) => (e.role === "button" || e.role === "link") && SIGN_IN_NAME.test(e.name ?? ""),
  );
  const signUpLink = input.elements.some(
    (e) => (e.role === "button" || e.role === "link") && SIGN_UP_NAME.test(e.name ?? ""),
  );
  const forgotPwd = input.elements.some(
    (e) => (e.role === "button" || e.role === "link") && FORGOT_PWD_NAME.test(e.name ?? ""),
  );
  const oauthBtn = input.elements.some(
    (e) => (e.role === "button" || e.role === "link") && OAUTH_NAME.test(e.name ?? ""),
  );
  const urlAuth = URL_AUTH.test(url);
  const titleAuth = TITLE_AUTH.test(title);

  // Short-circuit: a password input AND any URL/title auth indicator is the
  // strongest non-CAPTCHA signal we have. Skip the aggregation and report
  // with the most informative message.
  if (passwordTextbox && (urlAuth || titleAuth)) {
    return high("auth_wall", "password input on auth URL/title");
  }

  // Aggregate distinct signal types. Diversity (multiple kinds of auth UI on
  // the same page) is a stronger indicator than repetition. Each boolean here
  // represents one signal *type*, not a count of matches.
  const signalCount = [passwordTextbox, signInButton, signUpLink, forgotPwd, oauthBtn, urlAuth, titleAuth].filter(
    Boolean,
  ).length;

  if (signalCount >= 2) {
    return high("auth_wall", `multiple auth indicators (${signalCount})`);
  }
  if (signalCount === 1 && input.markdown.length < SHORT_PAGE_MARKDOWN) {
    return low("auth_wall", "weak auth indicator on otherwise empty page");
  }

  return undefined;
}

function high(type: BrowserObstacle["type"], message: string): BrowserObstacle {
  return { type, confidence: "high", message };
}

function low(type: BrowserObstacle["type"], message: string): BrowserObstacle {
  return { type, confidence: "low", message };
}
