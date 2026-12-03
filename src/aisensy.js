// AiSensy WhatsApp: send approved templates (first message / alerts) and free-text AI replies.
import { config } from "./config.js";
import { normalizePhone } from "./phone.js";

const outbox = []; // last messages, shown in DRY_RUN mode and tests
export const getOutbox = () => outbox;

function record(kind, payload) {
  outbox.push({ kind, at: new Date().toISOString(), ...payload });
  if (outbox.length > 200) outbox.shift();
}

// Template params can't contain new lines or long runs of spaces
const cleanParam = (v) =>
  String(v ?? "-").replace(/[\r\n\t]+/g, " ").replace(/ {4,}/g, "   ").trim().slice(0, 900) || "-";

/** Send an approved template through an AiSensy "API Campaign". Works any time (no 24h limit). */
export async function sendTemplate({ campaignName, phone, userName, params = [] }) {
  const body = {
    apiKey: config.aisensy.apiKey,
    campaignName,
    destination: phone,
    userName: cleanParam(userName || "Customer"),
    templateParams: params.map(cleanParam),
    source: "lead-autopilot",
  };
  record("template", { campaignName, phone, params: body.templateParams });
  if (config.dryRun) return console.log(`[aisensy:dry-run] template "${campaignName}" → ${phone}`, body.templateParams);

  const r = await fetch(config.aisensy.campaignUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`AiSensy template ${campaignName} failed ${r.status}: ${text}`);
  return text;
}

/** Send a normal text reply (allowed within 24h after the customer's last message). */
export async function sendText(phone, text) {
  record("text", { phone, text });
  if (config.dryRun) return console.log(`[aisensy:dry-run] text → ${phone}: ${text}`);
  if (!config.aisensy.projectId || !config.aisensy.projectPwd) {
    throw new Error("AISENSY_PROJECT_ID / AISENSY_PROJECT_API_PWD not set — cannot send AI replies");
  }
  const url = config.aisensy.sessionUrl.replace("{projectId}", config.aisensy.projectId);
  const r = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      "X-AiSensy-Project-API-Pwd": config.aisensy.projectPwd,
    },
    body: JSON.stringify({
      to: phone,
      type: "text",
      recipient_type: "individual",
      text: { body: text.slice(0, 4000) },
    }),
  });
  const out = await r.text();
  if (!r.ok) throw new Error(`AiSensy text failed ${r.status}: ${out}`);
  return out;
}

/** Send a video (MP4, under 16 MB, public link) with a short caption. 24h window applies. */
export async function sendVideo(phone, link, caption = "") {
  record("video", { phone, link, caption });
  if (config.dryRun) return console.log(`[aisensy:dry-run] video → ${phone}: ${link}`);
  if (!config.aisensy.projectId || !config.aisensy.projectPwd) {
    throw new Error("AISENSY_PROJECT_ID / AISENSY_PROJECT_API_PWD not set — cannot send videos");
  }
  const url = config.aisensy.sessionUrl.replace("{projectId}", config.aisensy.projectId);
  const r = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      "X-AiSensy-Project-API-Pwd": config.aisensy.projectPwd,
    },
    body: JSON.stringify({
      to: phone,
      type: "video",
      recipient_type: "individual",
      video: { link, caption: caption.slice(0, 1000) },
    }),
  });
  const out = await r.text();
  if (!r.ok) throw new Error(`AiSensy video failed ${r.status}: ${out}`);
  return out;
}

/**
 * Read an incoming customer message from AiSensy's webhook.
 * Handles AiSensy's own format and the standard WhatsApp Cloud API format.
 * Returns { phone, text, name, adReferral } or null if it isn't a customer text.
 */
export function parseIncoming(body) {
  if (!body || typeof body !== "object") return null;

  // 1) WhatsApp Cloud API format
  const value = body.entry?.[0]?.changes?.[0]?.value;
  const m = value?.messages?.[0];
  if (m) {
    return {
      phone: normalizePhone(m.from),
      name: value.contacts?.[0]?.profile?.name || "",
      text: m.text?.body || m.button?.text || m.interactive?.button_reply?.title || m.interactive?.list_reply?.title || "",
      adReferral: m.referral ? m.referral.headline || m.referral.source_url || "Click-to-WhatsApp ad" : "",
    };
  }

  // 2) AiSensy webhook format (topic "message.sender.user")
  if (body.topic && !String(body.topic).includes("sender.user")) return null; // ignore delivery/read receipts etc.
  const d = body.data?.message || body.data || body;
  const content = d.message_content || d.messageContent || {};
  const phone = normalizePhone(d.phone_number || d.phoneNumber || d.userNumber || d.from || d.mobile);
  const text =
    content.text || content.body || content.caption || d.text || (typeof d.message === "string" ? d.message : "");
  if (!phone) return null;
  return {
    phone,
    name: d.userName || d.sender_name || d.name || "",
    text: text || "",
    adReferral: d.referral?.headline || d.ctwa_referral?.headline || "",
  };
}
