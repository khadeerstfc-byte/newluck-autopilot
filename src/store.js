// Simple file database (data/leads.json). Fine for thousands of leads.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { config } from "./config.js";
import { queueSheetSync } from "./sheets.js";

const FILE = path.join(config.dataDir, "leads.json");
let db = { leads: [], meta: {} };

export function loadStore() {
  fs.mkdirSync(config.dataDir, { recursive: true });
  if (fs.existsSync(FILE)) {
    db = JSON.parse(fs.readFileSync(FILE, "utf8"));
    db.leads ||= [];
    db.meta ||= {};
  }
  console.log(`[store] ${db.leads.length} leads loaded from ${FILE}`);
}

let saveTimer = null;
export function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 200);
}
export function flush() {
  clearTimeout(saveTimer);
  fs.mkdirSync(config.dataDir, { recursive: true });
  const tmp = FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, FILE);
}

export const allLeads = () => db.leads;
export const findByPhone = (phone) => db.leads.find((l) => l.phone === phone);
export const findByExternalId = (id) => db.leads.find((l) => l.externalIds?.includes(id));

export function createLead(fields) {
  const now = new Date().toISOString();
  const lead = {
    id: crypto.randomUUID(),
    phone: "",
    name: "",
    email: "",
    city: "",
    product: "",
    requirement: "",
    sources: [],
    enquiries: [],
    externalIds: [],
    videosSent: [],
    priority: "new", // new | hot | warm | cold
    score: 0,
    stage: "new", // new | qualifying | interested | quote_requested | meeting_requested | not_interested
    status: "new", // new | contacted | engaged | handed_over | closed
    conversation: [],
    assignedTo: null,
    assignedAt: null,
    followupsSent: 0,
    lastCustomerMsgAt: null,
    lastBotMsgAt: null,
    createdAt: now,
    updatedAt: now,
    ...fields,
  };
  db.leads.push(lead);
  save();
  return lead;
}

export function touch(lead) {
  lead.updatedAt = new Date().toISOString();
  save();
  queueSheetSync(lead); // keep the Google Sheet up to date
}

export const getMeta = (key, fallback) => db.meta[key] ?? fallback;
export function setMeta(key, value) {
  db.meta[key] = value;
  save();
}
