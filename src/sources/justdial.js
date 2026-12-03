// Justdial "Lead Push API": Justdial sends each lead to this URL (GET or POST).
import express from "express";
import { ingestLead } from "../pipeline.js";

export const justdialRouter = express.Router();

async function handle(req, res) {
  const p = { ...req.query, ...(typeof req.body === "object" ? req.body : {}) };
  delete p.key;
  res.status(200).send("RECEIVED"); // Justdial expects this word back

  const name = [p.prefix, p.name].filter(Boolean).join(" ").trim();
  const details = [
    p.category && `Category: ${p.category}`,
    p.area && `Area: ${p.area}`,
    p.leadtype && `Lead type: ${p.leadtype}`,
    p.company && `Company: ${p.company}`,
  ]
    .filter(Boolean)
    .join("; ");

  try {
    await ingestLead({
      name,
      phone: p.mobile || p.phone,
      email: p.email,
      city: p.city,
      product: p.category,
      message: details,
      source: "Justdial",
      externalId: p.leadid ? `justdial:${p.leadid}` : "",
    });
  } catch (err) {
    console.error("[justdial] could not process lead", err.message);
  }
}

justdialRouter.get("/", handle);
justdialRouter.post("/", handle);
