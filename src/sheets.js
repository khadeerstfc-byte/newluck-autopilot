// Copies every lead into the Google Sheet (through the Apps Script web app in google-apps-script/).
// Changes are batched every few seconds so a busy chat doesn't flood the sheet.
import { config } from "./config.js";

// Kept here (not imported) so this file has no dependency on the store
const OUTCOME_LABEL = {
  open: "Not updated yet",
  in_progress: "Sales following up",
  won: "Closed - won",
  lost: "Lost",
};

const pending = new Map(); // lead.id → lead
let timer = null;
let lastError = "";
const sent = []; // last rows sent, for tests
export const getSheetLog = () => sent;
export const getSheetError = () => lastError;

const label = (s) => String(s || "").replace(/_/g, " ");

export function toRow(lead) {
  const lastCustomer = [...lead.conversation].reverse().find((t) => t.from === "customer");
  const recent = lead.conversation
    .filter((t) => t.from !== "system")
    .slice(-6)
    .map((t) => `${t.from === "customer" ? "Customer" : "Bot"}: ${t.text}`)
    .join(" | ");
  return {
    id: lead.id,
    createdAt: lead.createdAt,
    updatedAt: lead.updatedAt,
    priority: lead.priority,
    name: lead.name,
    phone: "+" + lead.phone,
    email: lead.email,
    city: lead.city,
    sources: lead.sources.join(", "),
    campaign: [...new Set(lead.enquiries.map((e) => e.campaign).filter(Boolean))].join(", "),
    product: lead.product,
    requirement: lead.requirement || lead.enquiries.map((e) => e.text).filter(Boolean).join(" | "),
    stage: label(lead.stage),
    status: label(lead.status),
    salesManager: lead.assignedTo?.name || "",
    videosSent: (lead.videosSent || []).join(", "),
    lastCustomerMessage: lastCustomer?.text || "",
    recentChat: recent,
    code: lead.code || "",
    salesResult: lead.assignedTo
      ? (OUTCOME_LABEL[lead.outcome] || "") + (lead.salesOverdue ? " (no reply from sales)" : "")
      : "",
    salesUpdates: (lead.salesUpdates || []).map((u) => `${u.by}: ${u.text}`).join(" | "),
  };
}

export function queueSheetSync(lead) {
  if (!config.sheets.url) return;
  pending.set(lead.id, lead);
  if (!timer) timer = setTimeout(flushSheet, config.sheets.delayMs);
}

export async function flushSheet() {
  clearTimeout(timer);
  timer = null;
  if (!pending.size) return;
  const leads = [...pending.values()].map(rowOf);
  pending.clear();
  sent.push(...leads);
  if (sent.length > 200) sent.splice(0, sent.length - 200);

  if (config.dryRun && !config.sheets.liveInDryRun) {
    return console.log(`[sheets:dry-run] would save ${leads.length} lead(s) to Google Sheet`);
  }
  try {
    const r = await fetch(config.sheets.url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret: config.sheets.secret, leads }),
      redirect: "follow",
    });
    const text = await r.text();
    if (!r.ok || text.includes('"ok":false')) throw new Error(`${r.status} ${text.slice(0, 200)}`);
    lastError = "";
  } catch (err) {
    lastError = err.message;
    console.error("[sheets] save failed, will retry:", err.message);
    // put them back and try again in a minute
    for (const row of leads) if (!pending.has(row.id)) pending.set(row.id, { __row: row });
    timer = setTimeout(flushSheet, 60 * 1000);
  }
}

// A queued item is either a live lead or a row kept from a failed attempt
const rowOf = (item) => item.__row || toRow(item);
