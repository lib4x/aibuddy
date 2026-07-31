import type { BoardTemplate } from "../../types/kanban";

/**
 * Sales — Deal Pipeline.
 *
 * One board = one sales team / region / product line; each card is a deal
 * progressing through standard B2B stages. v1 is the "Hello World" of business
 * pipelines: a generic schema that covers what a single AE manages day-to-day
 * (account, contact, value, close estimate, source attribution, last touch).
 *
 * Stage progression follows industry-standard funnel:
 *   lead → qualified → proposal → negotiation → closed_won | closed_lost
 *
 * `deal_value` uses the `number` FieldType with `format: "currency"` — value
 * is stored as USD cents (minor units) so totals can be summed without
 * float drift. Form input accepts dollars; conversion is automatic.
 *
 * Multi-currency, deal weighting / forecast, and competitor tracking are
 * deliberately deferred — added when a real user asks, not pre-built.
 */
export const SALES_DEAL_PIPELINE_TEMPLATE: BoardTemplate = {
  key: "sales.deal_pipeline",
  defaultName: "Deal Pipeline",
  description: "Track B2B deals through standard funnel stages — lead, qualified, proposal, negotiation, close.",
  // `handshake` reads as commercial signing without leaning celebratory (saves
  // `trophy` for the closed_won stage where the meaning is "win achieved").
  icon: "handshake",
  columnFieldKey: "stage",
  fields: [
    {
      key: "stage",
      label: "Stage",
      type: "single_select",
      // Cold→warm spectrum, one distinct hue per stage so the columns read as
      // a progress gradient left→right. Each color is unique — earlier both
      // qualified and proposal used `primary` (near-black under the mono theme)
      // and collided; `info` (blue) + `purple` split them apart.
      options: [
        { value: "lead", label: "Lead", icon: "sparkles", color: "muted" },
        { value: "qualified", label: "Qualified", icon: "user-check", color: "info" },
        { value: "proposal", label: "Proposal", icon: "file-text", color: "purple" },
        { value: "negotiation", label: "Negotiation", icon: "message-square", color: "warning" },
        { value: "closed_won", label: "Closed Won", icon: "trophy", color: "success" },
        { value: "closed_lost", label: "Closed Lost", icon: "x-circle", color: "destructive" },
      ],
    },
    { key: "account", label: "Account", type: "text", maxLen: 120 },
    { key: "contact", label: "Contact", type: "contact", maxLen: 120 },
    {
      key: "deal_value",
      label: "Deal Value",
      type: "number",
      format: "currency",
      min: 0,
    },
    {
      key: "close_date",
      label: "Close Date",
      type: "date",
    },
    {
      key: "source",
      label: "Source",
      type: "single_select",
      options: [
        { value: "inbound", label: "Inbound", icon: "search", color: "primary" },
        { value: "outbound", label: "Outbound", icon: "send", color: "warning" },
        { value: "referral", label: "Referral", icon: "handshake", color: "success" },
        { value: "event", label: "Event", icon: "megaphone", color: "muted" },
      ],
    },
    { key: "last_activity", label: "Last Activity", type: "text", maxLen: 500 },
  ],
};
