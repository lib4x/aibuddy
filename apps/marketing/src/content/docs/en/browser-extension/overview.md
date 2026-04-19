---
title: Browser Use Agent (BUA)
description:
  Why Zapvol ships a Chrome extension as a first-class BUA surface, what it unlocks, and how it differs from cloud
  headless-browser alternatives
lang: en
order: 1
---

## The Problem

An agent that reaches out to the web can cover public content (search, scrape, structured APIs) but hits a wall on
anything that requires authentication. Gmail, Notion, internal portals, banking dashboards, tenant-specific SaaS — these
all live behind cookies, OAuth sessions, and MFA flows that the agent does not possess.

The conventional workaround is a **cloud headless browser** — Browserbase, Steel, a managed Playwright cluster. These
are great for public web automation. They are useless when the task is _"read my calendar"_ or _"export my invoices from
this portal"_: the user's session exists in the user's own browser, and cloud workers don't have it.

## The Answer — Browser Use Agent (BUA)

Zapvol pairs a **Chrome MV3 extension** with the agent so the agent can **act inside the user's already-logged-in
browser**. The extension proxies high-level actions from the agent into real Chrome DevTools Protocol (CDP) commands on
a tab the user has explicitly approved. This is the same capability pattern as Anthropic's computer-use tool, scoped to
a single logged-in browser tab instead of an entire remote desktop.

![BUA concept](/docs/images/browser-extension-bua-concept.svg)

## Why a dedicated extension

| Alternative                                | Why it doesn't fit this use case                                        |
| ------------------------------------------ | ----------------------------------------------------------------------- |
| Cloud headless Playwright (Browserbase, …) | Runs in a clean profile — no access to the user's cookies / MFA state   |
| Native messaging host                      | Requires a separately installed binary + plist registration             |
| Bookmarklet / page-injected script         | Fake events fail `event.isTrusted` checks — see below                   |
| Electron webview inside the app            | Does not reuse the user's default Chrome profile; parallel login needed |

### Why CDP, not page-injected scripts

Modern auth-gated sites (Gmail, Google Accounts, most enterprise SaaS) gate sensitive input handlers on
`event.isTrusted === true`. Any event synthesized from page JavaScript — `element.click()`, a constructed `MouseEvent`,
a bookmarklet — arrives with `isTrusted = false` and is silently ignored.

Only two event sources produce trusted events: the user's real hardware, and `chrome.debugger`'s
`Input.dispatchMouseEvent` / `Input.dispatchKeyEvent` CDP commands. The second path is available only to an installed
Chrome extension with the `debugger` permission. That single constraint rules out every alternative above and is the
reason BUA has to ship as an extension, not a library the agent calls into.

## Three Security Invariants

Remote-controlling a logged-in browser is a large authority. The design is load-bearing on three invariants, enforced in
the extension (not the backend) because the extension is the only code that sees the live tab.

1. **Per-domain allowlist** — the agent can only act on domains the user has explicitly approved through the extension's
   in-popup prompt. Unauthorized requests are rejected with `error.code = "scope_violation"`; the backend never reaches
   those domains.
2. **Time-scoped sessions** — every grant carries a TTL (default 15 min). After expiry, any in-flight action returns
   `session_expired` and a new user prompt is required. This bounds the blast radius of a stolen pairing token or an
   agent that goes off-script.
3. **User-initiated kill** — the popup exposes the active session (domain, tab, countdown, action count) and a one-click
   **Stop now** that detaches the debugger and revokes the session immediately.

On top of these, Chrome itself renders its native "Zapvol Browser Bridge is debugging this browser" yellow bar whenever
the extension is attached. This bar is not suppressible by any extension code — treating it as a feature rather than a
bug is the correct frame: the user sees, continuously, every moment the agent has remote control.

## The Tool Surface

The main agent does **not** see the `browser` tool directly. Instead, BUA is packaged as a **built-in subagent**: the
main agent delegates via the standard `task` tool with `subagent_type: "browser"`, and the browser subagent runs the
multi-step loop (extract → reason → click → …) in an isolated context, returning a single summary.

The `browser` tool itself — one tool with an 11-action discriminated union (navigate, click, type, screenshot, extract,
and seven more) — lives inside the subagent's private toolkit. Naming mirrors
[Browser Use](https://github.com/browser-use/browser-use) so the LLM's prior familiarity transfers. Multi-step flows
are composed by calling the tool repeatedly, keeping retry and cancellation semantics simple.

**Why the wrapper**: BUA's useful unit is a loop, not a single call. A typical "extract 3 candidates" task takes 17
browser actions. If the main agent ran that loop directly, every step would re-send the main dialogue context — cost
grows with main-conversation length. The subagent gives BUA its own context so the main thread stays clean: one
delegation in, one summary out.

The full action list, parameters, return shapes, and error codes live in [Protocol](./protocol); the subagent wrapper
and context isolation are covered in [Browser Tool](../architecture/browser-tool).

## What the user sees

Three surfaces, all intentionally prominent:

- **Chrome's yellow debug bar** — system-level, non-suppressible, shown the entire time the extension is attached.
- **The extension popup** — every active session (domain, tab, expiry countdown, action count), a per-session **Stop
  now** kill switch, the connection state to the Zapvol backend, and a **Show / Hide** toggle for the BUA window.
- **The BUA window** — when the agent opens its own tabs, they land in a dedicated minimized Chrome window so the user's
  main browser keeps its focus. The user can surface it any time with one click from the popup.

The user's contract with the agent is legible at a glance: _which site, which tab, how long, how many actions so far,
how to cut it off_. See [Session Model](./session-model) for multi-session semantics and the BUA window's invariants.
