// Your website's enquiry form (and any other tool that can call a webhook, e.g. Zapier/Pabbly).
import express from "express";
import { ingestLead } from "../pipeline.js";

export const websiteRouter = express.Router();

// Public form: no password in the page, so block bots with a hidden field + a per-IP limit
const hits = new Map();
function tooMany(ip) {
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter((t) => now - t < 10 * 60 * 1000);
  recent.push(now);
  hits.set(ip, recent);
  return recent.length > 5;
}

websiteRouter.post("/", async (req, res) => {
  const b = req.body || {};
  if (b.company_website) return res.json({ ok: true }); // honeypot filled → bot
  if (tooMany(req.ip)) return res.status(429).json({ ok: false, error: "too many requests" });
  if (!b.phone && !b.mobile) return res.status(400).json({ ok: false, error: "phone is required" });
  try {
    await ingestLead({
      name: b.name,
      phone: b.phone || b.mobile,
      email: b.email,
      city: b.city,
      product: b.product,
      message: b.message,
      source: b.source || "Website",
    });
    // Form posts from a browser get a thank-you page; API calls get JSON
    if (req.is("application/x-www-form-urlencoded")) {
      return res.send(
        `<!doctype html><meta name="viewport" content="width=device-width"><p style="font-family:sans-serif;padding:24px">Thank you! We'll message you on WhatsApp shortly.</p>`,
      );
    }
    res.json({ ok: true });
  } catch (err) {
    console.error("[website] could not process lead", err.message);
    res.status(500).json({ ok: false });
  }
});
