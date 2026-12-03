// IndiaMART doesn't push leads, so we fetch new ones every few minutes (Lead Manager CRM API).
import { config } from "../config.js";
import { ingestLead } from "../pipeline.js";
import { getMeta, setMeta } from "../store.js";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// IndiaMART wants IST in the form 03-Dec-202614:05:00
function imTime(date) {
  const ist = new Date(date.getTime() + 5.5 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, "0");
  return `${p(ist.getUTCDate())}-${MONTHS[ist.getUTCMonth()]}-${ist.getUTCFullYear()}${p(ist.getUTCHours())}:${p(ist.getUTCMinutes())}:${p(ist.getUTCSeconds())}`;
}

export async function pollIndiaMart() {
  if (!config.indiamart.crmKey) return;
  const end = new Date();
  const lastEnd = getMeta("indiamartLastEnd");
  // Overlap 10 minutes to be safe; duplicates are skipped by lead ID. Max window 7 days.
  let start = lastEnd ? new Date(new Date(lastEnd).getTime() - 10 * 60 * 1000) : new Date(end.getTime() - 24 * 3600 * 1000);
  const maxBack = new Date(end.getTime() - 6.9 * 24 * 3600 * 1000);
  if (start < maxBack) start = maxBack;

  const url =
    `https://mapi.indiamart.com/wservce/crm/crmListing/v2/?glusr_crm_key=${encodeURIComponent(config.indiamart.crmKey)}` +
    `&start_time=${imTime(start)}&end_time=${imTime(end)}`;

  try {
    const r = await fetch(url);
    const data = await r.json();
    if (data.CODE !== 200) {
      // CODE 429 = polled too often; anything else is logged for checking
      console.warn("[indiamart]", data.CODE, data.MESSAGE || data.STATUS);
      return;
    }
    for (const q of data.RESPONSE || []) {
      const msg = [q.SUBJECT, q.QUERY_MESSAGE].filter(Boolean).join(" — ").replace(/<br\s*\/?>/gi, "\n");
      await ingestLead({
        name: q.SENDER_NAME,
        phone: q.SENDER_MOBILE,
        email: q.SENDER_EMAIL,
        city: [q.SENDER_CITY, q.SENDER_STATE].filter(Boolean).join(", "),
        product: q.QUERY_PRODUCT_NAME,
        message: msg,
        company: q.SENDER_COMPANY,
        source: q.QUERY_TYPE === "B" ? "IndiaMART (Buy Lead)" : q.QUERY_TYPE === "P" ? "IndiaMART (Call)" : "IndiaMART",
        externalId: `indiamart:${q.UNIQUE_QUERY_ID}`,
      });
    }
    setMeta("indiamartLastEnd", end.toISOString());
    if (data.TOTAL_RECORDS) console.log(`[indiamart] ${data.TOTAL_RECORDS} enquiries checked`);
  } catch (err) {
    console.error("[indiamart] poll failed", err.message);
  }
}

export function startIndiaMartPoller() {
  if (!config.indiamart.crmKey) return console.log("[indiamart] no CRM key set — skipped");
  pollIndiaMart();
  setInterval(pollIndiaMart, config.indiamart.pollMinutes * 60 * 1000);
  console.log(`[indiamart] checking every ${config.indiamart.pollMinutes} min`);
}
