/**
 * Al-Farha Cargo ERP — customer update emails (Google Apps Script web app).
 * The ERP sends { secret, from_name, reply_to, messages: [{ to, subject, html, text }] }; this sends each one from the
 * Google account that owns the script and answers { ok, results: [{ ok, error? }], quota }.
 *
 * Setup (once): see docs/email/SETUP.md
 *   Project Settings → Script properties → add ERP_SECRET = (the same long secret you paste in ERP Integrations)
 *   Deploy → New deployment → Web app → Execute as: Me · Who has access: Anyone → copy the /exec URL into the ERP.
 */
function doPost(e) {
  try {
    var d = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var secret = PropertiesService.getScriptProperties().getProperty('ERP_SECRET');
    if (!secret || d.secret !== secret) return reply({ ok: false, error: 'Wrong or missing secret.' });
    var list = (d.messages || []).slice(0, 50);
    var results = list.map(function (m) {
      try {
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(m.to || ''))) return { ok: false, error: 'Bad email address.' };
        var opt = { htmlBody: String(m.html || ''), name: String(d.from_name || 'Al-Farha Cargo') };
        if (d.reply_to) opt.replyTo = String(d.reply_to);
        MailApp.sendEmail(String(m.to), String(m.subject || 'Shipment update'), String(m.text || ''), opt);
        return { ok: true };
      } catch (err) {
        return { ok: false, error: String(err && err.message || err) };
      }
    });
    return reply({ ok: true, results: results, quota: MailApp.getRemainingDailyQuota() });
  } catch (err) {
    return reply({ ok: false, error: String(err && err.message || err) });
  }
}

function reply(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
