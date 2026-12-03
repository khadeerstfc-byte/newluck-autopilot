import express from "express";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { config, ROOT } from "./config.js";
import { loadStore, allLeads, flush } from "./store.js";
import { parseIncoming, getOutbox } from "./aisensy.js";
import { handleIncoming, runFollowups } from "./pipeline.js";
import { metaRouter } from "./sources/meta.js";
import { googleRouter } from "./sources/googleAds.js";
import { justdialRouter } from "./sources/justdial.js";
import { websiteRouter } from "./sources/website.js";
import { startIndiaMartPoller } from "./sources/indiamart.js";
import { renderDashboard, leadsCsv } from "./dashboard.js";
import { flushSheet, getSheetError } from "./sheets.js";
import { runSalesChecks } from "./salesFollowup.js";

export function createApp() {
  const app = express();
  app.set("trust proxy", 1); // behind Render/Railway's proxy, so req.ip is the visitor
  app.use(express.json({ limit: "2mb", verify: (req, _res, buf) => (req.rawBody = buf) }));
  app.use(express.urlencoded({ extended: true }));

  // Links that need ?key=WEBHOOK_SECRET (Justdial, website, AiSensy)
  const secret = (req, res, next) =>
    !config.webhookSecret || req.query.key === config.webhookSecret ? next() : res.sendStatus(401);
  const admin = (req, res, next) =>
    config.adminKey && req.query.key === config.adminKey ? next() : res.status(401).send("Add ?key=YOUR_ADMIN_KEY");

  app.get("/", (_req, res) => res.send("Lead Autopilot is running ✅"));
  app.get("/health", (_req, res) =>
    res.json({
      ok: true,
      leads: allLeads().length,
      googleSheet: !config.sheets.url ? "not set up" : getSheetError() ? `error: ${getSheetError()}` : "ok",
    }),
  );

  // Lead sources
  app.use("/webhooks/meta", metaRouter); // Meta checks its own signature
  app.use("/webhooks/google-ads", googleRouter); // checks google_key
  app.use("/webhooks/justdial", secret, justdialRouter);
  app.use("/webhooks/website", websiteRouter); // public form, has its own bot protection

  // Incoming WhatsApp messages from AiSensy
  app.post("/webhooks/aisensy", secret, (req, res) => {
    res.sendStatus(200);
    const msg = parseIncoming(req.body);
    if (!msg) return;
    if (!msg.text && !msg.adReferral) {
      console.log("[aisensy] webhook without text — raw:", JSON.stringify(req.body).slice(0, 500));
    }
    handleIncoming(msg).catch((err) => console.error("[aisensy] handling failed", err));
  });

  // Your dashboard
  app.get("/dashboard", admin, (req, res) => res.send(renderDashboard(allLeads(), req.query.key)));
  app.get("/leads.csv", admin, (_req, res) => {
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", "attachment; filename=leads.csv");
    res.send(leadsCsv(allLeads()));
  });
  app.get("/api/leads", admin, (_req, res) => res.json(allLeads()));
  app.get("/api/outbox", admin, (_req, res) => res.json(getOutbox()));

  // Videos for WhatsApp (public/videos/*.mp4 → /media/videos/...)
  app.use("/media", express.static(path.join(ROOT, "public"), { index: false }));

  // Ready-made website form
  app.get("/form", (_req, res) => res.sendFile(path.join(ROOT, "public", "lead-form.html")));

  return app;
}

export function start() {
  loadStore();
  const app = createApp();
  const server = app.listen(config.port, () => {
    console.log(`Lead Autopilot listening on port ${config.port}${config.dryRun ? " (DRY RUN — no real WhatsApp messages)" : ""}`);
    if (!config.claude.apiKey) console.warn("⚠ ANTHROPIC_API_KEY not set — using simple test replies instead of AI");
  });
  startIndiaMartPoller();
  const followupTimer = setInterval(() => {
    runFollowups().catch(console.error);
    runSalesChecks().catch(console.error);
  }, 30 * 60 * 1000);
  const shutdown = async () => {
    flush();
    await flushSheet();
    process.exit(0);
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
  return {
    server,
    stop: async () => {
      clearInterval(followupTimer);
      server.close();
      flush();
      await flushSheet();
    },
  };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) start();
