/**
 * Zynth.ai Lead Finder -> Google Sheet.
 *
 * Paste this into the sheet's Extensions > Apps Script, set TOKEN, then
 * Deploy > New deployment > Web app (Execute as: Me, Who has access: Anyone).
 * Put the web app URL in GOOGLE_SHEET_WEBHOOK_URL and the same TOKEN in GOOGLE_SHEET_TOKEN.
 *
 * Rows go to the "Leads" tab (created on first use). A lead whose "Lead Key" is already in the
 * sheet is skipped, so re-running a search never adds duplicates for Clay to enrich twice.
 */
const TOKEN = "change-me-to-a-long-random-string";
const TAB = "Leads";

function doPost(e) {
  try {
    const body = JSON.parse(e.postData.contents);
    if (!TOKEN || body.token !== TOKEN) return reply({ ok: false, error: "bad token" });

    const lock = LockService.getScriptLock();
    lock.waitLock(30000);
    try {
      const ss = SpreadsheetApp.getActiveSpreadsheet();
      const sheet = ss.getSheetByName(TAB) || ss.insertSheet(TAB);
      const columns = body.columns;

      if (sheet.getLastRow() === 0) {
        sheet.appendRow(columns);
        sheet.setFrozenRows(1);
        sheet.getRange(1, 1, 1, columns.length).setFontWeight("bold");
      }

      const last = sheet.getLastRow();
      const existing = new Set(
        last > 1 ? sheet.getRange(2, 1, last - 1, 1).getValues().map((r) => String(r[0])) : [],
      );

      const fresh = [];
      for (const row of body.rows) {
        const key = String(row[0]);
        if (existing.has(key)) continue;
        existing.add(key);
        fresh.push(row);
      }
      if (fresh.length) sheet.getRange(sheet.getLastRow() + 1, 1, fresh.length, columns.length).setValues(fresh);

      return reply({ ok: true, added: fresh.length, skipped: body.rows.length - fresh.length, sheetUrl: ss.getUrl() });
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    return reply({ ok: false, error: String(err) });
  }
}

function reply(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
