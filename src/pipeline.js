// The heart of the system: new lead → WhatsApp welcome → AI chat → hot lead to sales team.
import { config } from "./config.js";
import { normalizePhone } from "./phone.js";
import { createLead, findByExternalId, findByPhone, touch, allLeads } from "./store.js";
import { sendTemplate, sendText, sendVideo } from "./aisensy.js";
import { converse, pickVideos } from "./ai.js";
import { initialScore, priorityFromScore } from "./scoring.js";
import { pickManager } from "./router.js";
import { assignCode, startSalesTracking, isSalesManager, handleManagerMessage } from "./salesFollowup.js";

const now = () => new Date().toISOString();
const firstName = (name) => (name || "").trim().split(/\s+/)[0] || "there";

// Handle one customer at a time so two quick messages don't get two clashing replies
const locks = new Map();
function withLock(key, fn) {
  const prev = locks.get(key) || Promise.resolve();
  const next = prev.then(fn, fn);
  locks.set(key, next.catch(() => {}));
  return next;
}

/** A new enquiry from any source. */
export async function ingestLead(input) {
  const phone = normalizePhone(input.phone);
  if (!phone) {
    console.warn(`[lead] skipped ${input.source} lead without valid phone:`, input.name || "", input.phone || "");
    return null;
  }
  if (input.externalId && findByExternalId(input.externalId)) return null; // already have it

  return withLock(phone, async () => {
    let lead = findByPhone(phone);
    const isNew = !lead;
    if (!lead) lead = createLead({ phone });

    lead.name ||= (input.name || "").trim();
    lead.email ||= input.email || "";
    lead.city ||= input.city || "";
    lead.product ||= input.product || "";
    if (input.company) lead.company ||= input.company;
    if (!lead.sources.includes(input.source)) lead.sources.push(input.source);
    if (input.externalId) lead.externalIds.push(input.externalId);
    const text = [input.product, input.message].filter(Boolean).join(" — ");
    lead.enquiries.push({ source: input.source, text, campaign: input.campaign || "", at: now() });
    lead.conversation.push({ from: "system", text: `New enquiry via ${input.source}: ${text || "(no message)"}`, at: now() });

    if (lead.priority === "new" || !lead.lastCustomerMsgAt) {
      lead.score = initialScore(lead);
      lead.priority = priorityFromScore(lead.score);
    }
    touch(lead);
    console.log(`[lead] ${isNew ? "NEW" : "repeat"} ${lead.priority.toUpperCase()} ${phone} via ${input.source}`);

    // Send the WhatsApp welcome (approved template) unless we're already chatting with them
    const chattedRecently =
      lead.lastBotMsgAt && Date.now() - new Date(lead.lastBotMsgAt).getTime() < 24 * 3600 * 1000;
    if (!chattedRecently && !input.skipWelcome) {
      const product = lead.product || "your requirement";
      try {
        await sendTemplate({
          campaignName: config.aisensy.campaigns.welcome,
          phone,
          userName: lead.name || "Customer",
          params: [firstName(lead.name), product, config.businessName],
        });
        lead.conversation.push({
          from: "bot",
          text: `Hi ${firstName(lead.name)}, thank you for your enquiry about ${product} with ${config.businessName}! (welcome template sent)`,
          at: now(),
        });
        lead.lastBotMsgAt = now();
        if (lead.status === "new") lead.status = "contacted";
        touch(lead);
      } catch (err) {
        console.error("[lead] welcome failed", phone, err.message);
      }
    }

    // A form that already looks hot goes to sales straight away
    if (lead.priority === "hot") await handToSales(lead, "Hot from enquiry form");
    return lead;
  });
}

/** A customer sent us a WhatsApp message. */
export async function handleIncoming({ phone, text, name, adReferral }) {
  if (!phone || phone === config.businessWhatsApp) return; // never reply to our own number
  // Our sales team replying about a hot lead, not a customer
  if (isSalesManager(phone)) return withLock(phone, () => handleManagerMessage(phone, text || ""));
  return withLock(phone, async () => {
    let lead = findByPhone(phone);
    if (!lead) {
      // Came straight to WhatsApp (e.g. click-to-WhatsApp ad or saved number)
      lead = createLead({ phone, name: name || "", sources: [adReferral ? "WhatsApp Ad" : "WhatsApp"] });
      lead.enquiries.push({ source: lead.sources[0], text: adReferral || text, at: now() });
      lead.score = initialScore(lead);
      lead.priority = priorityFromScore(lead.score);
    }
    if (!lead.name && name) lead.name = name;
    lead.conversation.push({ from: "customer", text: text || "(media/attachment)", at: now() });
    lead.lastCustomerMsgAt = now();
    if (["new", "contacted", "closed"].includes(lead.status)) lead.status = "engaged";
    touch(lead);

    if (lead.status === "handed_over" && !config.aiContinuesAfterHandover) return;

    let result;
    try {
      result = await converse(lead);
    } catch (err) {
      console.error("[ai] failed for", phone, err.message);
      return;
    }

    lead.priority = result.priority;
    lead.stage = result.stage;
    if (result.product) lead.product = result.product;
    if (result.requirement) lead.requirement = result.requirement;
    if (result.city) lead.city = result.city;
    if (result.customer_name && !lead.name) lead.name = result.customer_name;
    lead.aiReason = result.reason;
    if (result.stage === "not_interested") lead.status = "closed";

    try {
      await sendText(phone, result.reply);
      lead.conversation.push({ from: "bot", text: result.reply, at: now() });
      lead.lastBotMsgAt = now();
    } catch (err) {
      console.error("[whatsapp] reply failed", phone, err.message);
    }

    // Videos that match the customer's requirement
    for (const video of pickVideos(lead, result.send_videos)) {
      try {
        await sendVideo(phone, video.link, video.caption || video.title);
        lead.videosSent ||= [];
        lead.videosSent.push(video.id);
        lead.conversation.push({ from: "bot", text: `(video sent: ${video.title})`, at: now() });
      } catch (err) {
        console.error("[whatsapp] video failed", phone, video.id, err.message);
      }
    }
    touch(lead);

    if (result.priority === "hot" || result.wants_human) {
      await handToSales(lead, result.wants_human ? "Customer wants to talk to a person" : result.reason);
    }
  });
}

/** Send the hot lead to a sales manager's WhatsApp (once per lead). */
async function handToSales(lead, reason) {
  if (lead.assignedTo) return;
  const manager = pickManager(lead);
  if (!manager) return console.warn("[sales] no sales managers in config/sales-team.json");

  const requirement =
    lead.requirement || lead.enquiries.map((e) => e.text).filter(Boolean).join(" | ") || "See chat";
  const code = assignCode(lead);
  try {
    await sendTemplate({
      campaignName: config.aisensy.campaigns.salesAlert,
      phone: normalizePhone(manager.phone),
      userName: manager.name,
      params: [
        manager.name,
        `${lead.name || "Customer"} (Lead ${code})`,
        "+" + lead.phone,
        lead.sources.join(", "),
        `${requirement}${lead.city ? " | City: " + lead.city : ""} | Why hot: ${reason || "-"}`,
      ],
    });
    lead.assignedTo = { name: manager.name, phone: manager.phone };
    lead.assignedAt = now();
    lead.status = "handed_over";
    startSalesTracking(lead);
    lead.conversation.push({ from: "system", text: `Handed to ${manager.name} (${reason})`, at: now() });
    touch(lead);
    console.log(`[sales] ${lead.phone} → ${manager.name}`);
  } catch (err) {
    console.error("[sales] alert failed", err.message);
  }
}

/** One gentle follow-up for leads that never replied to the welcome message. */
export async function runFollowups() {
  const cutoff = Date.now() - config.followupAfterHours * 3600 * 1000;
  for (const lead of allLeads()) {
    if (lead.status !== "contacted" || lead.followupsSent >= 1 || lead.lastCustomerMsgAt) continue;
    if (!lead.lastBotMsgAt || new Date(lead.lastBotMsgAt).getTime() > cutoff) continue;
    await withLock(lead.phone, async () => {
      try {
        await sendTemplate({
          campaignName: config.aisensy.campaigns.followup,
          phone: lead.phone,
          userName: lead.name || "Customer",
          params: [firstName(lead.name), lead.product || "your requirement"],
        });
        lead.followupsSent += 1;
        lead.lastBotMsgAt = now();
        lead.conversation.push({ from: "bot", text: "(follow-up template sent)", at: now() });
        touch(lead);
      } catch (err) {
        console.error("[followup] failed", lead.phone, err.message);
      }
    });
  }
}
