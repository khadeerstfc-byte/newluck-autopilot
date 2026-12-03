// Facebook + Instagram Lead Ads (instant forms). Meta calls this URL for every new lead.
import express from "express";
import crypto from "node:crypto";
import { config } from "../config.js";
import { ingestLead } from "../pipeline.js";

export const metaRouter = express.Router();

// Meta's one-time verification when you add the webhook URL
metaRouter.get("/", (req, res) => {
  if (
    req.query["hub.mode"] === "subscribe" &&
    req.query["hub.verify_token"] === config.meta.verifyToken
  ) {
    return res.status(200).send(req.query["hub.challenge"]);
  }
  res.sendStatus(403);
});

function validSignature(req) {
  if (!config.meta.appSecret) return true; // not configured yet
  const sig = req.get("x-hub-signature-256") || "";
  const expected =
    "sha256=" + crypto.createHmac("sha256", config.meta.appSecret).update(req.rawBody || "").digest("hex");
  return sig.length === expected.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
}

async function fetchLead(leadgenId) {
  const url = `https://graph.facebook.com/${config.meta.graphVersion}/${leadgenId}?fields=created_time,field_data,ad_name,campaign_name,form_id,platform&access_token=${encodeURIComponent(config.meta.pageToken)}`;
  const r = await fetch(url);
  const data = await r.json();
  if (!r.ok) throw new Error(`Graph API ${r.status}: ${JSON.stringify(data.error || data)}`);
  return data;
}

function fieldsToLead(fieldData = []) {
  const f = {};
  for (const { name, values } of fieldData) f[name.toLowerCase()] = (values || []).join(", ");
  const pick = (...keys) => keys.map((k) => f[k]).find(Boolean) || "";
  const known = new Set(["full_name", "first_name", "last_name", "phone_number", "phone", "email", "city"]);
  const extra = Object.entries(f)
    .filter(([k]) => !known.has(k))
    .map(([k, v]) => `${k.replace(/_/g, " ")}: ${v}`)
    .join("; ");
  const productKey = Object.keys(f).find((k) => /product|service|interest|requirement/.test(k));
  return {
    product: productKey ? f[productKey] : "",
    name: pick("full_name") || [f.first_name, f.last_name].filter(Boolean).join(" "),
    phone: pick("phone_number", "phone", "mobile_number", "whatsapp_number"),
    email: pick("email"),
    city: pick("city"),
    message: extra,
  };
}

metaRouter.post("/", async (req, res) => {
  if (!validSignature(req)) return res.sendStatus(401);
  res.sendStatus(200); // answer Meta immediately, work afterwards

  for (const entry of req.body?.entry || []) {
    for (const change of entry.changes || []) {
      if (change.field !== "leadgen") continue;
      const v = change.value || {};
      try {
        // Real leads: fetch details from Graph API. (Test payloads may include field_data directly.)
        const data = v.field_data ? v : await fetchLead(v.leadgen_id);
        const platform = (data.platform || "").toLowerCase();
        const source = platform.includes("ig") || platform.includes("instagram") ? "Instagram Ads" : "Facebook Ads";
        await ingestLead({
          ...fieldsToLead(data.field_data),
          source,
          externalId: `meta:${v.leadgen_id}`,
          campaign: data.campaign_name || "",
        });
      } catch (err) {
        console.error("[meta] could not process lead", v.leadgen_id, err.message);
      }
    }
  }
});
