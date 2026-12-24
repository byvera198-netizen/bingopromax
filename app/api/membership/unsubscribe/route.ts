import { env } from "cloudflare:workers";

export const dynamic = "force-dynamic";

type D1 = {
  prepare: (query: string) => {
    bind: (...values: unknown[]) => { run: () => Promise<unknown>; first: <T>() => Promise<T | null> };
  };
};

const getDb = () => (env as unknown as { DB: D1 }).DB;
const html = (content: string, status = 200) => new Response(
  `<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Avisos de membresía</title><body style="margin:0;background:#0b0f0f;color:#f4f7f1;font:16px system-ui;display:grid;min-height:100vh;place-items:center"><main style="max-width:480px;padding:32px;border:1px solid #343b37;border-radius:18px;background:#141918"><h1 style="font-size:24px">${content}</h1></main></body></html>`,
  { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } },
);

export async function GET(request: Request) {
  const token = new URL(request.url).searchParams.get("token")?.trim() ?? "";
  if (!token) return html("Enlace de baja inválido.", 400);
  const db = getDb();
  const membership = await db.prepare("SELECT renewal_notifications_enabled FROM memberships WHERE renewal_unsubscribe_token = ? LIMIT 1").bind(token).first<{ renewal_notifications_enabled: number }>();
  if (!membership) return html("Este enlace ya no es válido. Si necesitas ayuda, escribe a byvera198@gmail.com.", 404);
  if (!membership.renewal_notifications_enabled) return html("Los avisos de renovación ya están desactivados.");
  const action = new URL(request.url);
  return html(`¿Quieres dejar de recibir recordatorios de renovación?<form method="post" action="${action.pathname}?token=${encodeURIComponent(token)}"><button style="margin-top:12px;padding:12px 18px;border:0;border-radius:9px;background:#d7ff3f;color:#111;font-weight:700;cursor:pointer">Dar de baja los avisos</button></form><p style="color:#aab4ad;font-size:13px">Tu cuenta y membresía no serán eliminadas.</p>`);
}

export async function POST(request: Request) {
  const url = new URL(request.url);
  let token = url.searchParams.get("token")?.trim() ?? "";
  if (!token) {
    const form = await request.formData().catch(() => null);
    token = String(form?.get("token") ?? "").trim();
  }
  if (!token) return html("Enlace de baja inválido.", 400);
  const db = getDb();
  const result = await db.prepare("UPDATE memberships SET renewal_notifications_enabled = 0 WHERE renewal_unsubscribe_token = ?").bind(token).run();
  const changes = Number((result as { meta?: { changes?: number } }).meta?.changes ?? 0);
  if (!changes) return html("Este enlace ya no es válido o los avisos ya estaban desactivados.");
  return html("Listo: dejamos de enviarte avisos de renovación. Tu cuenta no fue eliminada.");
}
