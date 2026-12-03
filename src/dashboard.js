// A simple lead dashboard: /dashboard?key=ADMIN_KEY
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const ORDER = { hot: 0, warm: 1, new: 2, cold: 3 };
const fmt = (iso) =>
  iso ? new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "short", timeStyle: "short" }) : "";

export function renderDashboard(leads, key) {
  const sorted = [...leads].sort(
    (a, b) => (ORDER[a.priority] ?? 9) - (ORDER[b.priority] ?? 9) || b.updatedAt.localeCompare(a.updatedAt),
  );
  const count = (p) => leads.filter((l) => l.priority === p).length;
  const bySource = {};
  for (const l of leads) for (const s of l.sources) bySource[s] = (bySource[s] || 0) + 1;

  const rows = sorted
    .map(
      (l) => `<tr>
  <td><span class="pill ${esc(l.priority)}">${esc(l.priority)}</span></td>
  <td><b>${esc(l.name || "—")}</b><br><a href="https://wa.me/${esc(l.phone)}" target="_blank">+${esc(l.phone)}</a></td>
  <td>${esc(l.sources.join(", "))}</td>
  <td>${esc(l.product)}<br><small>${esc(l.requirement)}</small></td>
  <td>${esc(l.city)}</td>
  <td>${esc(l.stage.replace(/_/g, " "))}<br><small>${esc(l.status.replace(/_/g, " "))}</small></td>
  <td>${esc(l.assignedTo?.name || "")}${l.code ? `<br><small>${esc(l.code)} · ${esc({ open: "not updated", in_progress: "following up", won: "WON", lost: "lost" }[l.outcome] || "")}${l.salesOverdue ? " ⚠" : ""}</small>` : ""}</td>
  <td><small>${fmt(l.updatedAt)}</small></td>
  <td><details><summary>chat (${l.conversation.length})</summary>${l.conversation
    .map((t) => `<p class="${esc(t.from)}"><b>${esc(t.from)}:</b> ${esc(t.text)}</p>`)
    .join("")}</details></td>
</tr>`,
    )
    .join("");

  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Lead Dashboard</title><meta http-equiv="refresh" content="60">
<style>
:root{--bg:#f6f7f9;--card:#fff;--text:#1d2330;--muted:#6b7280;--line:#e5e7eb}
@media (prefers-color-scheme:dark){:root{--bg:#111418;--card:#1a1e24;--text:#e6e8eb;--muted:#9aa3ae;--line:#2a2f37}}
body{margin:0;font:14px/1.45 system-ui,sans-serif;background:var(--bg);color:var(--text);padding:16px}
h1{font-size:20px;margin:0 0 12px}.kpis{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:14px}
.k{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:10px 14px;min-width:90px}.k b{display:block;font-size:22px}
.wrap{overflow-x:auto;background:var(--card);border:1px solid var(--line);border-radius:10px}
table{border-collapse:collapse;width:100%;min-width:900px}td,th{padding:8px 10px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
th{font-size:12px;color:var(--muted);text-transform:uppercase}small{color:var(--muted)}a{color:inherit}
.pill{padding:2px 8px;border-radius:99px;font-size:12px;font-weight:600;text-transform:uppercase}
.hot{background:#fde2e1;color:#b42318}.warm{background:#fef0c7;color:#93370d}.cold{background:#e4e7ec;color:#344054}.new{background:#d1e9ff;color:#175cd3}
details p{margin:4px 0;max-width:420px}p.customer{color:#1570ef}p.system{color:var(--muted);font-style:italic}
</style></head><body>
<h1>Leads</h1>
<div class="kpis"><div class="k"><b>${leads.length}</b>Total</div><div class="k"><b>${count("hot")}</b>Hot</div><div class="k"><b>${count("warm")}</b>Warm</div><div class="k"><b>${count("cold")}</b>Cold</div>
${Object.entries(bySource).map(([s, n]) => `<div class="k"><b>${n}</b>${esc(s)}</div>`).join("")}</div>
<p><a href="/leads.csv?key=${encodeURIComponent(key)}">⬇ Download all leads (Excel/CSV)</a></p>
<div class="wrap"><table><thead><tr><th>Priority</th><th>Customer</th><th>Source</th><th>Need</th><th>City</th><th>Stage</th><th>Sales manager</th><th>Updated</th><th>Chat</th></tr></thead>
<tbody>${rows || '<tr><td colspan="9">No leads yet.</td></tr>'}</tbody></table></div></body></html>`;
}

export function leadsCsv(leads) {
  const cols = ["createdAt", "priority", "name", "phone", "email", "city", "sources", "product", "requirement", "stage", "status", "assignedTo"];
  const cell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = leads.map((l) =>
    cols
      .map((c) => (c === "sources" ? l.sources.join(" + ") : c === "assignedTo" ? l.assignedTo?.name : c === "phone" ? "+" + l.phone : l[c]))
      .map(cell)
      .join(","),
  );
  return "﻿" + [cols.join(","), ...lines].join("\n");
}
