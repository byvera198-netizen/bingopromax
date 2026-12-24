const DAY_MS = 86_400_000;
const APP_URL_DEFAULT = "https://bingopromax.pages.dev";

export function daysUntil(expiryIso, referenceDate = new Date()) {
  const expiry = new Date(`${String(expiryIso).slice(0, 10)}T00:00:00.000Z`).getTime();
  const today = Date.UTC(referenceDate.getUTCFullYear(), referenceDate.getUTCMonth(), referenceDate.getUTCDate());
  return Math.round((expiry - today) / DAY_MS);
}

export function reminderForMembership(membership, referenceDate = new Date()) {
  if (!membership.renewal_notifications_enabled) return null;
  if (membership.status === "approved" && membership.expires_at) {
    const days = daysUntil(membership.expires_at, referenceDate);
    if (days === 7) return { key: "before-7-days", subject: "Tu membresía vence en 7 días" };
    if (days === 0) return { key: "expires-today", subject: "Tu membresía vence hoy" };
    if (days < 0 && Math.abs(days) % 7 === 0) return { key: `after-${Math.abs(days)}-days`, subject: "Reactiva tu membresía de Bingo Control Pro" };
    return null;
  }
  const sinceRequest = daysUntil(membership.requested_at, referenceDate) * -1;
  if (sinceRequest > 0 && sinceRequest % 7 === 0) {
    const week = Math.floor(sinceRequest / 7);
    return { key: `inactive-week-${week}`, subject: "Completa o reactiva tu membresía de Bingo Control Pro" };
  }
  return null;
}

function htmlEscape(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
}

async function initialize(db) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS membership_reminder_log (
    membership_id TEXT NOT NULL,
    expiry_at TEXT NOT NULL DEFAULT '',
    reminder_key TEXT NOT NULL,
    sent_at TEXT NOT NULL,
    PRIMARY KEY (membership_id, expiry_at, reminder_key)
  )`).run();
  for (const sql of [
    "ALTER TABLE memberships ADD COLUMN renewal_notifications_enabled INTEGER NOT NULL DEFAULT 1",
    "ALTER TABLE memberships ADD COLUMN renewal_unsubscribe_token TEXT",
  ]) {
    try { await db.prepare(sql).run(); } catch { /* already migrated */ }
  }
}

async function sendReminder(membership, reminder, env, now) {
  const email = String(membership.email || "").trim();
  if (!email || !membership.renewal_unsubscribe_token) return false;
  const appUrl = String(env.APP_URL || APP_URL_DEFAULT).replace(/\/$/, "");
  const unsubscribeUrl = `${appUrl}/api/membership/unsubscribe?token=${encodeURIComponent(membership.renewal_unsubscribe_token)}`;
  const active = membership.status === "approved" && membership.expires_at && daysUntil(membership.expires_at, now) >= 0;
  const plan = membership.plan === "annual" ? "1 año ($80)" : membership.plan === "six-months" ? "6 meses ($50)" : "1 mes ($10)";
  const greeting = htmlEscape(membership.name || "Hola");
  const message = active
    ? `Tu membresía (${plan}) vence el ${new Date(membership.expires_at).toLocaleDateString("es-EC", { timeZone: "UTC" })}. Renueva para mantener el acceso a Bingo Control Pro.`
    : "Tu cuenta no tiene una membresía aprobada y vigente. Puedes completar tu solicitud o reactivarla desde Bingo Control Pro.";
  const html = `<main style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#172019"><h1>Hola, ${greeting}</h1><p>${htmlEscape(message)}</p><p><a href="${appUrl}" style="display:inline-block;padding:12px 18px;border-radius:8px;background:#d7ff3f;color:#111;text-decoration:none;font-weight:bold">Solicitar o renovar membresía</a></p><hr><p style="font-size:12px;color:#667">Recibes este recordatorio porque tu cuenta tiene una membresía vencida o una solicitud sin aprobar. <a href="${unsubscribeUrl}">Dar de baja los avisos</a>. Esta acción conserva tu cuenta.</p></main>`;
  const text = `Hola, ${membership.name || ""}. ${message}\n\nSolicita o renueva: ${appUrl}\n\nPara dejar de recibir avisos: ${unsubscribeUrl}\nLa baja de avisos no elimina tu cuenta.`;
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({
      from: env.RESEND_FROM,
      to: [email],
      subject: reminder.subject,
      html,
      text,
      headers: { "List-Unsubscribe": `<${unsubscribeUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
    }),
  });
  if (!response.ok) throw new Error(`Resend respondió ${response.status}: ${(await response.text()).slice(0, 250)}`);
  return true;
}

export async function runReminderSweep(env, referenceDate = new Date()) {
  if (!env.RESEND_API_KEY || !env.RESEND_FROM) return { sent: 0, skipped: true, reason: "Faltan RESEND_API_KEY o RESEND_FROM." };
  const db = env.DB;
  await initialize(db);
  const rows = await db.prepare(
    `SELECT id, email, name, plan, status, requested_at, expires_at,
            renewal_notifications_enabled, renewal_unsubscribe_token
     FROM memberships
     WHERE status IN ('approved', 'expired', 'pending', 'rejected')
     ORDER BY requested_at ASC LIMIT 500`,
  ).all();
  let sent = 0;
  for (const membership of rows.results ?? []) {
    if (!membership.renewal_unsubscribe_token) {
      const token = crypto.randomUUID();
      await db.prepare("UPDATE memberships SET renewal_unsubscribe_token = ? WHERE id = ? AND renewal_unsubscribe_token IS NULL").bind(token, membership.id).run();
      membership.renewal_unsubscribe_token = token;
    }
    const reminder = reminderForMembership(membership, referenceDate);
    if (!reminder) continue;
    const expiryAt = String(membership.expires_at || "");
    const exists = await db.prepare("SELECT 1 AS found FROM membership_reminder_log WHERE membership_id = ? AND expiry_at = ? AND reminder_key = ? LIMIT 1").bind(membership.id, expiryAt, reminder.key).first();
    if (exists) continue;
    await sendReminder(membership, reminder, env, referenceDate);
    await db.prepare("INSERT OR IGNORE INTO membership_reminder_log (membership_id, expiry_at, reminder_key, sent_at) VALUES (?, ?, ?, ?)").bind(membership.id, expiryAt, reminder.key, referenceDate.toISOString()).run();
    sent += 1;
  }
  return { sent, skipped: false };
}

export default {
  async scheduled(_controller, env) {
    const result = await runReminderSweep(env);
    console.log(JSON.stringify({ job: "membership-reminders", ...result }));
  },
};
