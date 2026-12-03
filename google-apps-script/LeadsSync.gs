/**
 * Lead Autopilot → Google Sheet
 * Paste this into the "NEWLUCK Leads - All Sources" sheet: Extensions → Apps Script.
 * Then Deploy → New deployment → Web app (Execute as: Me, Who has access: Anyone).
 * Copy the web app URL into GOOGLE_SHEET_WEBHOOK_URL on the server.
 *
 * SECRET must be the same text as GOOGLE_SHEET_SECRET on the server.
 */
const SECRET = 'PASTE-THE-SAME-SECRET-AS-THE-SERVER';
const TAB = 'Leads';

// Column order in the Leads tab (row 1 headers)
const COLUMNS = [
  'id', 'createdAt', 'updatedAt', 'priority', 'name', 'phone', 'email', 'city',
  'sources', 'campaign', 'product', 'requirement', 'stage', 'status',
  'salesManager', 'videosSent', 'lastCustomerMessage', 'recentChat',
  'code', 'salesResult', 'salesUpdates',
];

function doPost(e) {
  let body;
  try {
    body = JSON.parse(e.postData.contents);
  } catch (err) {
    return reply({ ok: false, error: 'bad json' });
  }
  if (body.secret !== SECRET) return reply({ ok: false, error: 'wrong secret' });

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sheet = SpreadsheetApp.getActive().getSheetByName(TAB);
    const leads = body.leads || (body.lead ? [body.lead] : []);
    leads.forEach(function (lead) { upsert(sheet, lead); });
    return reply({ ok: true, saved: leads.length });
  } finally {
    lock.releaseLock();
  }
}

function upsert(sheet, lead) {
  const row = COLUMNS.map(function (key) {
    const v = lead[key];
    if (v === undefined || v === null) return '';
    if (key === 'createdAt' || key === 'updatedAt') return v ? new Date(v) : '';
    if (key === 'phone') return "'" + v; // keep as text, not a number
    return String(v).slice(0, 5000);
  });

  const found = sheet.getRange('A:A').createTextFinder(String(lead.id)).matchEntireCell(true).findNext();
  if (found) {
    sheet.getRange(found.getRow(), 1, 1, row.length).setValues([row]);
  } else {
    sheet.appendRow(row);
  }
}

function reply(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// Run this once from the editor (select testSetup → Run) to check it works.
function testSetup() {
  upsert(SpreadsheetApp.getActive().getSheetByName(TAB), {
    id: 'TEST-ROW', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    priority: 'warm', name: 'Test customer (delete me)', phone: '+910000000000', sources: 'Website',
    product: 'Food truck', stage: 'qualifying', status: 'contacted',
  });
}
