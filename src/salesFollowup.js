// Follows up with the sales team on every hot lead until it is closed or lost.
//
// After a hot lead is handed over, the sales manager gets a WhatsApp check-in:
//   "Lead NL1234 (Ravi): 1 = Closed / advance received, 2 = Still following up, 3 = Lost"
// They reply on WhatsApp (e.g. "NL1234 1" or just "1"); we record it and ask again later if still open.
import { config, loadSalesTeam } from "./config.js";
import { normalizePhone } from "./phone.js";
import { allLeads, touch, getMeta, setMeta } from "./store.js";
import { sendTemplate, sendText } from "./aisensy.js";

const HOUR = 3600 * 1000;
const now = () => new Date().toISOString();
const fmtDate = (iso) =>
  new Date(iso).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short" });

export const OUTCOME_LABEL = {
  open: "Not updated yet",
  in_progress: "Sales following up",
  won: "Closed - won",
  lost: "Lost",
};

export function isSalesManager(phone) {
  return loadSalesTeam().some((m) => normalizePhone(m.phone) === phone);
}

/** Short code the sales team can quote, e.g. NL4821 */
export function assignCode(lead) {
  if (lead.code) return lead.code;
  const used = new Set(allLeads().map((l) => l.code).filter(Boolean));
  let code;
  do code = "NL" + String(Math.floor(1000 + Math.random() * 9000));
  while (used.has(code));
  lead.code = code;
  return code;
}

/** Called right after a lead is handed to a sales manager. */
export function startSalesTracking(lead) {
  lead.outcome = "open";
  lead.salesChecks = 0;
  lead.salesUpdates = [];
  lead.nextSalesCheckAt = new Date(Date.now() + config.sales.firstCheckHours * HOUR).toISOString();
}

function openLeadsOf(managerPhone) {
  return allLeads().filter(
    (l) => l.assignedTo && normalizePhone(l.assignedTo.phone) === managerPhone && !["won", "lost"].includes(l.outcome),
  );
}

/** Ask each sales manager about their hot leads that are due for a check. */
export async function runSalesChecks() {
  const due = allLeads().filter(
    (l) =>
      l.assignedTo &&
      !["won", "lost"].includes(l.outcome) &&
      l.nextSalesCheckAt &&
      new Date(l.nextSalesCheckAt).getTime() <= Date.now(),
  );
  for (const lead of due) {
    const managerPhone = normalizePhone(lead.assignedTo.phone);
    try {
      await sendTemplate({
        campaignName: config.aisensy.campaigns.salesCheck,
        phone: managerPhone,
        userName: lead.assignedTo.name,
        params: [
          lead.assignedTo.name,
          lead.code,
          `${lead.name || "Customer"} (+${lead.phone})`,
          `${lead.product || lead.requirement || "food truck enquiry"} | given on ${fmtDate(lead.assignedAt)}`,
        ],
      });
      lead.salesChecks = (lead.salesChecks || 0) + 1;
      lead.lastSalesCheckAt = now();
      lead.nextSalesCheckAt = new Date(Date.now() + config.sales.repeatCheckHours * HOUR).toISOString();
      if (lead.salesChecks > config.sales.maxChecksWithoutReply && lead.outcome === "open") lead.salesOverdue = true;
      // remember which lead we asked this manager about last, for a bare "1/2/3" reply
      const asked = getMeta("lastAskedLead", {});
      asked[managerPhone] = lead.id;
      setMeta("lastAskedLead", asked);
      lead.conversation.push({ from: "system", text: `Asked ${lead.assignedTo.name} for an update (${lead.code})`, at: now() });
      touch(lead);
    } catch (err) {
      console.error("[sales-check] failed", lead.code, err.message);
    }
  }
}

function parseOutcome(text) {
  const t = text.toLowerCase();
  if (/(^|\s)1(\s|$|\.)|closed|close ho|won|booked|booking done|advance (received|paid|taken|came)|confirmed|order (done|confirmed)|sold/.test(t)) return "won";
  if (/(^|\s)3(\s|$|\.)|lost|not interested|cancel|no response|dropped|rejected|went elsewhere|bought elsewhere/.test(t)) return "lost";
  if (/(^|\s)2(\s|$|\.)|following|follow up|talking|pending|in progress|call(ed)? again|visit|negotiat|thinking|will (confirm|decide)/.test(t)) return "in_progress";
  return null;
}

/** A message from a sales manager's number (not a customer). */
export async function handleManagerMessage(managerPhone, text) {
  const open = openLeadsOf(managerPhone);
  const codeMatch = text.match(/\bNL\s?-?(\d{4})\b/i);
  let lead = null;
  if (codeMatch) lead = allLeads().find((l) => l.code === "NL" + codeMatch[1]);
  if (!lead) {
    const lastId = getMeta("lastAskedLead", {})[managerPhone];
    lead = open.find((l) => l.id === lastId) || (open.length === 1 ? open[0] : null);
  }

  const reply = (msg) => sendText(managerPhone, msg).catch((e) => console.error("[sales] reply failed", e.message));

  if (!lead) {
    if (!open.length) return reply("Thanks! You have no open hot leads right now.");
    return reply(
      "Which lead is this about? Please start with the lead code:\n" +
        open.map((l) => `${l.code}: ${l.name || "Customer"} (+${l.phone})`).join("\n") +
        "\n\nExample: NL1234 1\n1 = Closed / advance received\n2 = Still following up\n3 = Lost",
    );
  }

  const outcome = parseOutcome(text.replace(/\bNL\s?-?\d{4}\b/i, " "));
  lead.salesUpdates ||= [];
  lead.salesUpdates.push({ at: now(), by: lead.assignedTo?.name || managerPhone, text });
  lead.conversation.push({ from: "system", text: `Sales update from ${lead.assignedTo?.name}: ${text}`, at: now() });

  if (!outcome) {
    touch(lead);
    return reply(
      `Noted for ${lead.code} (${lead.name || "customer"}). What's the status?\n1 = Closed / advance received\n2 = Still following up\n3 = Lost`,
    );
  }

  lead.outcome = outcome;
  lead.salesOverdue = false;
  lead.outcomeAt = now();
  if (outcome === "won" || outcome === "lost") {
    lead.status = "closed";
    lead.nextSalesCheckAt = null;
  } else {
    lead.nextSalesCheckAt = new Date(Date.now() + config.sales.repeatCheckHours * HOUR).toISOString();
  }
  touch(lead);

  const msg = {
    won: `🎉 Great work! ${lead.code} (${lead.name || "customer"}) marked as CLOSED - WON.`,
    lost: `Noted: ${lead.code} (${lead.name || "customer"}) marked as LOST. Thanks for the update.`,
    in_progress: `Noted: ${lead.code} (${lead.name || "customer"}) still in follow-up. I'll check with you again in ${Math.round(config.sales.repeatCheckHours / 24)} day(s).`,
  }[outcome];
  return reply(msg);
}
