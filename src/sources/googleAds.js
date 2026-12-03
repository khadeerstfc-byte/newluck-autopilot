// Google Ads lead form extensions → webhook.
import express from "express";
import { config } from "../config.js";
import { ingestLead } from "../pipeline.js";

export const googleRouter = express.Router();

googleRouter.post("/", async (req, res) => {
  const body = req.body || {};
  if (config.google.leadKey && body.google_key !== config.google.leadKey) return res.sendStatus(401);
  res.status(200).json({});

  const cols = {};
  for (const c of body.user_column_data || []) {
    cols[(c.column_id || c.column_name || "").toUpperCase()] = c.string_value || "";
  }
  const known = new Set(["FULL_NAME", "FIRST_NAME", "LAST_NAME", "PHONE_NUMBER", "EMAIL", "CITY"]);
  const extra = (body.user_column_data || [])
    .filter((c) => !known.has((c.column_id || "").toUpperCase()))
    .map((c) => `${c.column_name || c.column_id}: ${c.string_value}`)
    .join("; ");

  const productCol = (body.user_column_data || []).find((c) =>
    /product|service|interest/i.test(`${c.column_id || ""} ${c.column_name || ""}`),
  );

  try {
    await ingestLead({
      product: productCol?.string_value || "",
      name: cols.FULL_NAME || [cols.FIRST_NAME, cols.LAST_NAME].filter(Boolean).join(" "),
      phone: cols.PHONE_NUMBER,
      email: cols.EMAIL,
      city: cols.CITY,
      message: extra,
      source: body.is_test ? "Google Ads (test)" : "Google Ads",
      externalId: `google:${body.lead_id}`,
      campaign: String(body.campaign_id || ""),
    });
  } catch (err) {
    console.error("[google] could not process lead", err.message);
  }
});
