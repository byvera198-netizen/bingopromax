import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const root = new URL("../", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");

test("declara persistencia para partidas y membresías sin conservar los PDF fuente", async () => {
  const hosting = JSON.parse(await read(".openai/hosting.json"));
  const schema = await read("db/schema.ts");
  const baseMigration = await read("drizzle/0000_high_warbird.sql");
  const accessMigration = await read("drizzle/0001_zippy_namorita.sql");
  const ownershipMigration = await read("drizzle/0002_per_user_games.sql");
  const filesRoute = await read("app/api/files/route.ts");

  assert.equal(hosting.d1, "DB");
  assert.match(schema, /owner_email/);
  assert.match(ownershipMigration, /owner_email/);
  for (const table of ["games", "cards", "draws", "patterns", "winners", "audit_logs"]) {
    assert.match(schema, new RegExp(`"${table}"`));
    assert.match(baseMigration, new RegExp(`CREATE TABLE \`${table}\``));
  }
  assert.match(await read("app/api/state/route.ts"), /CREATE TABLE IF NOT EXISTS demo_game_draws/);
  for (const table of ["game_patterns", "memberships"]) {
    assert.match(schema, new RegExp(`"${table}"`));
    assert.match(accessMigration, new RegExp(`CREATE TABLE \`${table}\``));
  }
  // PDFs are parsed in the browser and only confirmed cards are persisted;
  // the legacy upload endpoint must not silently retain source documents.
  assert.match(filesRoute, /no conserva archivos fuente/);
  assert.match(filesRoute, /status: 410/);
});

test("incluye los flujos operativos y administrativos principales", async () => {
  const page = await read("app/game-console.tsx");
  const route = await read("app/api/state/route.ts");
  const bingo = await read("lib/bingo.ts");
  const parser = await read("lib/pdf-parser.ts");

  assert.match(page, /parseBingoPdf/);
  assert.match(page, /const saveImportedCards/);
  assert.match(page, /deduplicateBingoCards/);
  assert.match(route, /if \(action === "saveCards"\)/);
  assert.match(page, /Guardar cartones revisados/);
  assert.match(page, /saveManualCard/);
  assert.match(page, /registerBall/);
  assert.match(page, /recordWinners/);
  assert.match(page, /Administra los patrones del juego/);
  assert.match(page, /patternStatuses/);
  assert.match(page, /className="dashboard-layout"/);
  const dashboardStart = page.indexOf('<div className="dashboard-layout">');
  const winnersStart = page.indexOf('<section className="panel winners-panel">');
  assert.ok(dashboardStart >= 0 && winnersStart > dashboardStart);
  assert.match(page.slice(dashboardStart, winnersStart), /className="lower-grid"/);
  assert.match(page.slice(winnersStart - 100, winnersStart), /<\/div>\s*<\/div>\s*$/);
  assert.match(page, /className="live-pattern-disable"/);
  assert.match(page, /winners > 0 &&/);
  assert.match(page, /togglePattern\(pattern, false\)/);
  assert.match(page, /togglePattern/);
  const styles = await read("app/globals.css");
  assert.match(styles, /\.dashboard-layout > \.game-grid[^\n]*grid-column: 1; grid-row: 1/);
  assert.match(styles, /\.dashboard-layout > \.lower-grid[^\n]*grid-column: 1; grid-row: 2/);
  assert.match(styles, /\.dashboard-layout > \.dashboard-side-stack[^\n]*grid-column: 1; grid-row: 3/);
  assert.match(styles, /\.dashboard-side-stack > \.history-panel \{ display: none/);
  assert.match(styles, /\.winner-modal \{ position: relative; display: flex; flex-direction: column; width: min\(760px, calc\(100vw - 32px\)\);[\s\S]*?overflow: hidden/);
  assert.match(styles, /\.winner-details\.single-winner \{ flex: 0 1 auto; overflow: visible; \}/);
  assert.match(styles, /\.winner-details\.multiple-winners \{ flex: 1 1 auto; \}/);
  assert.match(styles, /\.winner-ticket-board \.bingo-grid \{ width: 100%; min-width: 0; grid-template-columns: repeat\(5, minmax\(0, 1fr\)\); \}/);
  assert.match(styles, /@media \(min-width: 641px\) and \(max-width: 1180px\)[\s\S]*?\.dashboard-side-stack > \.history-panel \{ display: block/);
  assert.match(styles, /@media \(max-width: 1180px\)[\s\S]*?\.dashboard-side-stack > \.live-patterns-panel \{ min-height: 260px/);
  assert.match(page, /syncPatterns/);
  assert.match(page, /Sincronizar patrones del paquete/);
  assert.match(page, /Conservar mi arreglo/);
  assert.match(page, /Restaurar predefinidos/);
  assert.match(page, /createNewGame\("keep"\)/);
  assert.match(route, /body\.patternMode === "keep"/);
  assert.match(route, /preservedPatternRows/);
  assert.match(page, /deleteCard/);
  assert.match(page, /deleteVoidedCards/);
  assert.match(page, /removeCardsByIds/);
  assert.match(page, /Seleccionar todos los resultados/);
  assert.match(page, /Eliminar seleccionados/);
  assert.match(route, /"deleteCards"/);
  assert.match(route, /for \(let offset = 0; offset < ownedIds\.length; offset \+= batchSize\)/);
  assert.match(page, /cardLayers/);
  assert.match(page, /Usuarios y membresías/);
  assert.match(page, /exportPdf/);
  assert.match(page, /exportExcel/);
  assert.match(page, /exportCsv/);
  assert.match(route, /approveMembership/);
  assert.match(route, /saveDemoDraw/);
  assert.match(route, /membershipRequired/);
  assert.match(route, /COUNT\(\*\).*demo_game_draws/s);
  assert.match(route, /game_id = \?\) < 10/);
  assert.match(route, /action === "saveDraw" && "membershipRequired" in access/);
  assert.match(page, /Crear cuenta con Google/);
  assert.match(page, /member-access-layout/);
  assert.match(page, /Después de registrarte, entra a la aplicación/);
  assert.match(page, /Llegaste al límite de 10 bolillas de esta jugada/);
  assert.match(page, /Puedes navegar, cargar cartones y editar patrones/);
  assert.match(page, /Nueva jugada demo: puedes registrar hasta 10 bolillas/);
  assert.match(route, /DELETE FROM cards WHERE game_id/);
  assert.match(route, /DELETE FROM draws WHERE game_id/);
  assert.match(route, /DELETE FROM winners WHERE game_id/);
  assert.match(route, /x-device-id/);
  assert.match(route, /adminOnlyActions/);
  assert.match(route, /Solo las cuentas desarrolladoras pueden cambiar los patrones predefinidos/);
  assert.match(route, /const adminOnlyActions = new Set\(\[[\s\S]*"deleteCard"[\s\S]*"deleteCards"[\s\S]*"deleteVoidCards"[\s\S]*\]\)/);
  assert.match(route, /Solo un administrador puede importar paquetes generados por Studio/);
  assert.match(bingo, /isWinningCard/);
  assert.match(bingo, /winningPatternsForCard/);
  assert.match(bingo, /blackout/);
  assert.match(parser, /pdfjs-dist/);
  assert.match(parser, /tesseract\.js/);
  assert.match(parser, /let ocrHeading = "";[\s\S]*?const shouldSuppressSpecialCards/);
  assert.doesNotMatch(parser, /\bcoreHeading\b/);
  assert.match(route, /pageCardOrdinals/);
  assert.match(route, /rowid AS storage_order/);
  assert.doesNotMatch(route, /SELECT COUNT\(\*\) FROM cards AS earlier/);
});

test("no conserva la interfaz temporal del starter", async () => {
  const page = await read("app/game-console.tsx");
  const layout = await read("app/layout.tsx");
  const packageJson = await read("package.json");

  assert.doesNotMatch(page, /SkeletonPreview|codex-preview/);
  assert.doesNotMatch(layout, /Starter Project/);
  assert.doesNotMatch(packageJson, /react-loading-skeleton/);
  assert.match(layout, /Bingo Control Pro/);
});

test("incluye gestión de cuentas inactivas y baja de avisos de renovación", async () => {
  const page = await read("app/game-console.tsx");
  const api = await read("app/api/state/route.ts");
  const unsubscribe = await read("app/api/membership/unsubscribe/route.ts");
  const reminders = await read("workers/membership-reminders/index.mjs");
  const reminderConfig = await read("wrangler.membership-reminders.jsonc");

  assert.match(page, /label: "Membresía"/);
  assert.match(page, /Inactivas/);
  assert.match(page, /renewalNotificationsEnabled/);
  assert.match(api, /renewal_notifications_enabled/);
  assert.match(unsubscribe, /UPDATE memberships SET renewal_notifications_enabled = 0/);
  assert.match(reminders, /before-7-days/);
  assert.match(reminders, /expires-today/);
  assert.match(reminders, /after-\$\{Math\.abs\(days\)\}-days/);
  assert.match(reminderConfig, /"0 14 \* \* \*"/);
});

test("administra usuarios sin exponer cuentas desarrolladoras ni borrar Google/partidas", async () => {
  const page = await read("app/game-console.tsx");
  const route = await read("app/api/state/route.ts");

  for (const action of ["updateMembershipRecord", "suspendMembership", "restoreMembership", "deleteMembershipRecord"]) {
    assert.match(route, new RegExp(`action === "${action}"`));
  }
  assert.match(route, /ADMIN_EMAILS\.has\(email\)/);
  assert.match(route, /suspended_from_status = status, status = 'suspended'/);
  assert.match(route, /DELETE FROM membership_reminder_log WHERE membership_id = \?/);
  assert.match(route, /cuenta Google y partidas conservadas/);
  assert.match(route, /membership\.status === "suspended"/);
  assert.match(page, /Editar usuario/);
  assert.match(page, /Suspender usuario/);
  assert.match(page, /Reactivar usuario/);
  assert.match(page, /Eliminar registro de membresía/);
  assert.match(page, /Cuenta suspendida/);
  assert.match(page, /no se borrará su cuenta de Google ni sus partidas/);
});

test("permite reintentar membresías rechazadas y limita aprobar a solicitudes pendientes", async () => {
  const page = await read("app/game-console.tsx");
  const api = await read("app/api/state/route.ts");

  assert.match(page, /access\.membership\?\.status === "pending"/);
  assert.match(page, /access\.membership\?\.status === "rejected" \? "Solicitud rechazada"/);
  assert.match(page, /membership\.status === "pending" && <button className="primary-button compact"/);
  assert.match(api, /Solo se pueden aprobar solicitudes pendientes/);
  assert.match(api, /membership\.status === "rejected"/);
  assert.match(api, /status = 'pending', requested_at = excluded\.requested_at/);
});
