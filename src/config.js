import "dotenv/config";
import fs from "node:fs";
import path from "node:path";

const env = (key, fallback = "") => {
  const v = process.env[key];
  return v === undefined || v === "" ? fallback : v.trim();
};

export const ROOT = process.cwd();

export const config = {
  port: Number(env("PORT", "3000")),
  publicUrl: env("PUBLIC_URL"),
  businessName: env("BUSINESS_NAME", "our company"),
  webhookSecret: env("WEBHOOK_SECRET"),
  adminKey: env("ADMIN_KEY"),
  dryRun: env("DRY_RUN", "false") === "true",
  dataDir: env("DATA_DIR", path.join(ROOT, "data")),

  claude: {
    apiKey: env("ANTHROPIC_API_KEY"),
    model: env("CLAUDE_MODEL", "claude-opus-5-5"),
    effort: env("CLAUDE_EFFORT", "low"),
  },

  aisensy: {
    apiKey: env("AISENSY_API_KEY"),
    campaignUrl: env("AISENSY_CAMPAIGN_URL", "https://backend.aisensy.com/campaign/t1/api/v2"),
    sessionUrl: env(
      "AISENSY_SESSION_URL",
      "https://apis.aisensy.com/project-apis/v1/project/{projectId}/messages",
    ),
    projectId: env("AISENSY_PROJECT_ID"),
    projectPwd: env("AISENSY_PROJECT_API_PWD"),
    campaigns: {
      welcome: env("AISENSY_WELCOME_CAMPAIGN", "lead_welcome"),
      followup: env("AISENSY_FOLLOWUP_CAMPAIGN", "lead_followup"),
      salesAlert: env("AISENSY_SALES_ALERT_CAMPAIGN", "sales_hot_lead_alert"),
      salesCheck: env("AISENSY_SALES_CHECK_CAMPAIGN", "sales_lead_check"),
    },
  },

  // Following up with the sales team on hot leads
  sales: {
    firstCheckHours: Number(env("SALES_FIRST_CHECK_HOURS", "24")),
    repeatCheckHours: Number(env("SALES_REPEAT_CHECK_HOURS", "48")),
    maxChecksWithoutReply: Number(env("SALES_MAX_CHECKS_WITHOUT_REPLY", "2")),
  },

  meta: {
    verifyToken: env("META_VERIFY_TOKEN"),
    appSecret: env("META_APP_SECRET"),
    pageToken: env("META_PAGE_ACCESS_TOKEN"),
    graphVersion: env("META_GRAPH_VERSION", "v21.0"),
  },

  google: { leadKey: env("GOOGLE_ADS_WEBHOOK_KEY") },

  indiamart: {
    crmKey: env("INDIAMART_CRM_KEY"),
    pollMinutes: Math.max(5, Number(env("INDIAMART_POLL_MINUTES", "6"))),
  },

  businessWhatsApp: env("BUSINESS_WHATSAPP_NUMBER", "919945885000"),

  sheets: {
    url: env("GOOGLE_SHEET_WEBHOOK_URL"),
    secret: env("GOOGLE_SHEET_SECRET"),
    delayMs: Number(env("GOOGLE_SHEET_DELAY_MS", "5000")),
    liveInDryRun: env("GOOGLE_SHEET_LIVE_IN_DRY_RUN", "false") === "true",
  },

  maxVideosPerReply: Number(env("MAX_VIDEOS_PER_REPLY", "2")),

  followupAfterHours: Number(env("FOLLOWUP_AFTER_HOURS", "24")),
  aiContinuesAfterHandover: env("AI_CONTINUES_AFTER_HANDOVER", "true") === "true",
};

/** Your products, prices, FAQs and hot-lead rules — read fresh so edits apply without restart. */
export function loadBusinessKnowledge() {
  const file = path.join(ROOT, "config", "business.md");
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
}

/**
 * Videos the AI may send. Each: { id, title, about, keywords[], url | file, caption }.
 * "file" = an .mp4 inside public/videos (served by this server); "url" = any public direct MP4 link.
 */
export function loadVideos() {
  const file = path.join(ROOT, "config", "videos.json");
  if (!fs.existsSync(file)) return [];
  const list = JSON.parse(fs.readFileSync(file, "utf8")).videos || [];
  return list
    .filter((v) => v.active !== false && (v.url || v.file))
    // a "file" video only counts once the .mp4 is really in public/videos
    .filter((v) => v.url || fs.existsSync(path.join(ROOT, "public", "videos", v.file)))
    .map((v) => ({
      ...v,
      link: v.url || `${config.publicUrl.replace(/\/$/, "")}/media/videos/${encodeURIComponent(v.file)}`,
    }));
}

/** Sales managers and which leads each one handles. */
export function loadSalesTeam() {
  // SALES_TEAM env var (JSON, same shape as the file) keeps phone numbers out of the code
  const fromEnv = env("SALES_TEAM");
  if (fromEnv) {
    const team = JSON.parse(fromEnv);
    return (team.managers || team).filter((m) => m.active !== false && m.phone);
  }
  const file = path.join(ROOT, "config", "sales-team.json");
  if (!fs.existsSync(file)) return [];
  const team = JSON.parse(fs.readFileSync(file, "utf8"));
  return (team.managers || []).filter((m) => m.active !== false && m.phone);
}
