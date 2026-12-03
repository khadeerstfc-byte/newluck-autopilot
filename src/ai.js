// The AI sales assistant: reads the chat, writes the next WhatsApp reply, and grades the lead.
import Anthropic from "@anthropic-ai/sdk";
import { config, loadBusinessKnowledge, loadVideos } from "./config.js";

const client = config.claude.apiKey ? new Anthropic({ apiKey: config.claude.apiKey }) : null;

const STAGES = ["qualifying", "interested", "quote_requested", "meeting_requested", "not_interested"];

const SCHEMA = {
  type: "object",
  properties: {
    reply: { type: "string", description: "The WhatsApp message to send to the customer now." },
    priority: { type: "string", enum: ["hot", "warm", "cold"] },
    stage: { type: "string", enum: STAGES },
    product: { type: "string", description: "Product/service they want, or empty." },
    requirement: {
      type: "string",
      description: "One-line summary for the sales team: what, quantity, budget, timeline, location.",
    },
    city: { type: "string" },
    customer_name: { type: "string" },
    wants_human: { type: "boolean", description: "Customer asked for a person, or question needs a human." },
    reason: { type: "string", description: "Why this priority (short)." },
    send_videos: {
      type: "array",
      items: { type: "string" },
      description: "IDs of videos from the video list to send after this reply (0–2). Empty if none fit.",
    },
  },
  required: [
    "reply", "priority", "stage", "product", "requirement", "city", "customer_name", "wants_human", "reason", "send_videos",
  ],
  additionalProperties: false,
};

function systemPrompt() {
  return `You are the WhatsApp sales assistant for ${config.businessName}. You reply to new enquiries that came from ads (Facebook, Instagram, Google), Justdial, IndiaMART and our website.

Your goals, in order:
1. Answer the customer's questions accurately using ONLY the business information below. If something isn't covered (exact price, stock, custom work), say a sales manager will confirm it — never invent prices, discounts, delivery dates or promises.
2. Understand their requirement: what product/service, quantity or size, budget, timeline, location. Ask at most one or two short questions per message.
3. Grade the lead using the hot/warm/cold rules in the business information.
4. Move them forward: interested → quote → call/visit/meeting with our sales manager.

WhatsApp style:
- Short and friendly: usually 1–4 lines. No long paragraphs, no markdown headings. *Bold* with single asterisks is fine; emojis sparingly.
- Reply in the customer's language and script (English, Hindi, Hinglish, Tamil, Telugu, Kannada, etc.).
- If the customer says they're not interested or asks you to stop, thank them politely, set stage "not_interested" and priority "cold", and don't push.
- If the lead is hot, tell them a sales manager will call/WhatsApp them shortly.
- You are an assistant for the company; if asked, say you are the company's virtual assistant.

Videos:
- You can send our videos from the list below by putting their IDs in send_videos. Pick only videos that match what this customer wants (e.g. rental vs purchase, canteen type, vehicle size).
- Good moments: once you know roughly what they want, or when they ask for photos, videos, samples or "previous work". Send at most 2 at a time, never one already sent, and mention it in your reply (e.g. "Sharing a video of a similar truck we built 👇").

=== VIDEOS YOU CAN SEND ===
${videoList()}
=== END ===

=== BUSINESS INFORMATION ===
${loadBusinessKnowledge() || "(No business information has been filled in yet. Collect the requirement and say a sales manager will share details.)"}
=== END ===`;
}

function videoList() {
  const videos = loadVideos();
  if (!videos.length) return "(none yet — leave send_videos empty)";
  return videos
    .map((v) => `- id: ${v.id} | ${v.title} | shows: ${v.about || ""} | good for: ${(v.keywords || []).join(", ")}`)
    .join("\n");
}

/** Keep only real, not-yet-sent video IDs, at most N. */
export function pickVideos(lead, ids) {
  const byId = new Map(loadVideos().map((v) => [v.id, v]));
  const already = new Set(lead.videosSent || []);
  return [...new Set(ids || [])]
    .filter((id) => byId.has(id) && !already.has(id))
    .slice(0, config.maxVideosPerReply)
    .map((id) => byId.get(id));
}

function leadContext(lead) {
  return `Lead details (from our system, not written by the customer):
- Source: ${lead.sources.join(", ")}
- Name: ${lead.name || "unknown"}
- City: ${lead.city || "unknown"}
- Product interest: ${lead.product || "unknown"}
- Their original enquiry: ${lead.enquiries.map((e) => `[${e.source}] ${e.text}`).join(" | ") || "none"}
- Current priority: ${lead.priority}; stage: ${lead.stage}
- Assigned sales manager: ${lead.assignedTo ? lead.assignedTo.name : "none yet"}
- Videos already sent: ${(lead.videosSent || []).join(", ") || "none"}

The WhatsApp conversation follows. Write the next reply.`;
}

function buildMessages(lead) {
  const messages = [{ role: "user", content: leadContext(lead) }];
  for (const turn of lead.conversation.slice(-30)) {
    if (turn.from === "customer") messages.push({ role: "user", content: `Customer: ${turn.text}` });
    else if (turn.from === "bot") messages.push({ role: "assistant", content: turn.text });
  }
  if (messages[messages.length - 1].role !== "user") {
    messages.push({ role: "user", content: "(No new customer message. Write a short, polite follow-up.)" });
  }
  return messages;
}

/** Returns the next reply plus the lead grading. */
export async function converse(lead) {
  if (!client) return mockConverse(lead);

  const response = await client.beta.messages.create({
    model: config.claude.model,
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default", // if the main model declines, another model answers instead
    output_config: { effort: config.claude.effort, format: { type: "json_schema", schema: SCHEMA } },
    system: [{ type: "text", text: systemPrompt(), cache_control: { type: "ephemeral" } }],
    messages: buildMessages(lead),
  });

  if (response.stop_reason === "refusal" || response.stop_reason === "max_tokens") {
    console.warn(`[ai] no usable answer (${response.stop_reason}) for ${lead.phone}`);
    return {
      reply: "Thank you for your message! Our sales manager will get in touch with you shortly.",
      priority: lead.priority === "new" ? "warm" : lead.priority,
      stage: lead.stage === "new" ? "qualifying" : lead.stage,
      product: lead.product,
      requirement: lead.requirement,
      city: lead.city,
      customer_name: lead.name,
      wants_human: true,
      reason: "AI could not answer — handed to a person",
      send_videos: [],
    };
  }
  const text = response.content.find((b) => b.type === "text")?.text || "{}";
  return JSON.parse(text);
}

// Used only when no Claude API key is set (testing without AI).
function mockConverse(lead) {
  const last = [...lead.conversation].reverse().find((t) => t.from === "customer")?.text || "";
  const hot = /\b(urgent|today|tomorrow|price|quote|quotation|buy|order|\d{2,}\s*(pcs|units|nos|kg|ton))/i.test(last);
  const text = `${last} ${lead.product}`.toLowerCase();
  const videos = loadVideos().filter((v) => (v.keywords || []).some((k) => text.includes(String(k).toLowerCase())));
  return {
    send_videos: videos.map((v) => v.id),
    reply: hot
      ? "Thank you! Our sales manager will call you shortly with the best price. 🙏"
      : "Thanks for reaching out! Could you tell me the quantity you need and your city?",
    priority: hot ? "hot" : "warm",
    stage: hot ? "quote_requested" : "qualifying",
    product: lead.product,
    requirement: last.slice(0, 200),
    city: lead.city,
    customer_name: lead.name,
    wants_human: false,
    reason: "mock AI (no ANTHROPIC_API_KEY set)",
  };
}
