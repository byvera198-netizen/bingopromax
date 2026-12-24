import { env } from "cloudflare:workers";
import {
  cardContentSignature,
  cardLayoutFor,
  normalizeBingoPattern,
  validateBingoCard,
  type BingoCard,
  type BingoPattern,
  type Game,
  type Membership,
  type Winner,
} from "@/lib/bingo";
import { normalizePatternDefaults, type PatternDefaultsConfig } from "@/lib/pattern-defaults";

export const dynamic = "force-dynamic";

type D1Result<T> = { results?: T[]; success: boolean };
type D1Statement = {
  bind: (...values: unknown[]) => D1Statement;
  first: <T>() => Promise<T | null>;
  all: <T>() => Promise<D1Result<T>>;
  run: () => Promise<unknown>;
};
type D1 = {
  prepare: (query: string) => D1Statement;
  batch: (statements: D1Statement[]) => Promise<unknown>;
};

const getDb = () => (env as unknown as { DB: D1 }).DB;
const now = () => new Date().toISOString();
const ADMIN_EMAIL = "byvera198@gmail.com";
const ADMIN_EMAILS = new Set(["byvera198@gmail.com", "bveraalvear@gmail.com"]);
const SUPABASE_URL = "https://qidfcahfwvdbysaszfhl.supabase.co";
const SUPABASE_PUBLISHABLE_KEY =
  "sb_publishable_YMUMwP2WAwEow03fi-nlJA_gYu0-uTK";

function safeSourceCardIndex(value: unknown) {
  const index = Number(value);
  return Number.isInteger(index) && index > 0 ? index : 0;
}

function safeSourcePage(value: unknown) {
  const page = Number(value);
  return Number.isInteger(page) && page >= 0 && page <= 1_000_000 ? page : 0;
}

function mapMembership(row: Record<string, unknown>): Membership {
  return {
    id: String(row.id),
    email: String(row.email),
    name: String(row.name ?? ""),
    plan: String(row.plan) as Membership["plan"],
    status: String(row.status) as Membership["status"],
    requestedAt: String(row.requested_at),
    approvedAt: row.approved_at ? String(row.approved_at) : null,
    expiresAt: row.expires_at ? String(row.expires_at) : null,
    deviceBound: Boolean(row.device_id),
    receiptNumber: row.receipt_number ? String(row.receipt_number) : "",
    contactChannel: row.contact_channel === "whatsapp" ? "whatsapp" : "email",
    activationCode: row.activation_code ? String(row.activation_code) : null,
    phone: row.phone ? String(row.phone) : "",
    renewalNotificationsEnabled: row.renewal_notifications_enabled === undefined ? true : Boolean(row.renewal_notifications_enabled),
  };
}

async function authorize(db: D1, request: Request) {
  const authorization = request.headers.get("authorization") || "";
  if (!authorization.startsWith("Bearer ")) {
    return { allowed: false, role: "anonymous" as const, email: "", reason: "Inicia sesión para continuar." };
  }
  const userResponse = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: {
      apikey: SUPABASE_PUBLISHABLE_KEY,
      authorization,
    },
    signal: AbortSignal.timeout(8000),
  });
  if (!userResponse.ok) {
    return { allowed: false, role: "anonymous" as const, email: "", reason: "La sesión no es válida o ha expirado." };
  }
  const user = (await userResponse.json()) as {
    email?: string;
    app_metadata?: { provider?: string };
    identities?: Array<{ provider?: string }>;
  };
  const email = (user.email || "").toLowerCase();
  if (!email) return { allowed: false, role: "anonymous" as const, email: "", reason: "La cuenta no tiene un correo válido." };
  if (ADMIN_EMAILS.has(email)) {
    return { allowed: true, role: "admin" as const, email };
  }
  const row = await db
    .prepare("SELECT * FROM memberships WHERE email = ?")
    .bind(email)
    .first<Record<string, unknown>>();
  if (!row) {
    return {
      allowed: true,
      role: "member" as const,
      email,
      reason: "Modo de prueba: puedes usar la aplicación y registrar hasta 10 bolillas por jugada. Solicita una membresía para continuar sin este límite.",
      membershipRequired: true,
      membershipStatus: "none" as const,
      demoDrawsUsed: 0,
      demoDrawLimit: 10,
    };
  }
  const membership = mapMembership(row);
  if (membership.status === "suspended") {
    return {
      allowed: false,
      role: "pending" as const,
      email,
      reason: "Tu cuenta está suspendida. Comunícate con administración para revisar el acceso.",
      membership,
      membershipRequired: true,
      membershipStatus: "suspended" as const,
    };
  }
  if (membership.status !== "approved") {
    const reason = membership.status === "rejected"
      ? "Tu solicitud fue rechazada. Puedes volver a solicitar acceso con un comprobante válido."
      : membership.status === "pending"
        ? "Tu solicitud está pendiente de aprobación."
        : "Tu membresía no está activa. Puedes volver a solicitar acceso con un comprobante válido.";
    return {
      allowed: true,
      role: "member" as const,
      email,
      reason,
      membership,
      membershipRequired: true,
      membershipStatus: membership.status,
      demoDrawsUsed: 0,
      demoDrawLimit: 10,
    };
  }
  if (!membership.expiresAt || new Date(membership.expiresAt).getTime() <= Date.now()) {
    await db.prepare("UPDATE memberships SET status = 'expired' WHERE id = ?").bind(membership.id).run();
    return {
      allowed: true,
      role: "member" as const,
      email,
      reason: "Tu membresía ha vencido. Puedes seguir usando la aplicación y solicitar la reactivación para registrar bolillas sin el límite demo.",
      membership: { ...membership, status: "expired" as const },
      membershipRequired: true,
      membershipStatus: "expired" as const,
      demoDrawsUsed: 0,
      demoDrawLimit: 10,
    };
  }
  const deviceId = request.headers.get("x-device-id") || "";
  const storedDevice = String(row.device_id ?? "");
  if (!deviceId) return { allowed: false, role: "pending" as const, email, reason: "No se pudo identificar este dispositivo.", membership };
  if (!storedDevice) {
    await db.prepare("UPDATE memberships SET device_id = ? WHERE id = ?").bind(deviceId, membership.id).run();
  } else if (storedDevice !== deviceId) {
    return { allowed: false, role: "pending" as const, email, reason: "Esta cuenta ya está vinculada a otro dispositivo.", membership };
  }
  return { allowed: true, role: "member" as const, email, membership: { ...membership, deviceBound: true } };
}

const schemaStatements = [
  `CREATE TABLE IF NOT EXISTS games (
    id TEXT PRIMARY KEY,
    owner_email TEXT NOT NULL DEFAULT '',
    name TEXT NOT NULL,
    date TEXT NOT NULL,
    prize TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'ready',
    notes TEXT NOT NULL DEFAULT '',
    active_pattern_id TEXT NOT NULL DEFAULT 'blackout',
    active_pattern_name TEXT NOT NULL DEFAULT 'Cartón lleno',
    active_pattern_cells TEXT NOT NULL DEFAULT '[]',
    auto_pause INTEGER NOT NULL DEFAULT 1,
    started_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS cards (
    id TEXT PRIMARY KEY,
    game_id TEXT NOT NULL,
    number TEXT NOT NULL,
    serial TEXT NOT NULL DEFAULT '',
    grid_json TEXT NOT NULL,
    card_type TEXT NOT NULL DEFAULT 'classic-5x5',
    layout_json TEXT NOT NULL DEFAULT '{}',
    fingerprint TEXT NOT NULL DEFAULT '',
    printed_number TEXT NOT NULL DEFAULT '',
    source_file TEXT NOT NULL DEFAULT 'Manual',
    source_seller TEXT NOT NULL DEFAULT '',
    source_distributor TEXT NOT NULL DEFAULT '',
    source_page INTEGER NOT NULL DEFAULT 0,
    source_card_index INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'active',
    created_at TEXT NOT NULL,
    UNIQUE(game_id, number)
  )`,
  `CREATE TABLE IF NOT EXISTS draws (
    id TEXT PRIMARY KEY,
    game_id TEXT NOT NULL,
    number INTEGER NOT NULL,
    drawn_at TEXT NOT NULL,
    UNIQUE(game_id, number)
  )`,
  `CREATE TABLE IF NOT EXISTS demo_draws (
    email TEXT NOT NULL,
    number INTEGER NOT NULL,
    drawn_at TEXT NOT NULL,
    PRIMARY KEY(email, number)
  )`,
  `CREATE TABLE IF NOT EXISTS demo_game_draws (
    email TEXT NOT NULL,
    game_id TEXT NOT NULL,
    number INTEGER NOT NULL,
    drawn_at TEXT NOT NULL,
    PRIMARY KEY(email, game_id, number)
  )`,
  `CREATE TABLE IF NOT EXISTS patterns (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    color TEXT NOT NULL DEFAULT '#d7ff3f',
    category TEXT NOT NULL DEFAULT 'Personalizado',
    difficulty TEXT NOT NULL DEFAULT 'Media',
    cells_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS app_settings (
    setting_key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    updated_by TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS game_patterns (
    game_id TEXT NOT NULL,
    pattern_id TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    custom INTEGER NOT NULL DEFAULT 0,
    deleted INTEGER NOT NULL DEFAULT 0,
    targets_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    UNIQUE(game_id, pattern_id)
  )`,
  `CREATE TABLE IF NOT EXISTS memberships (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL DEFAULT '',
    plan TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    device_id TEXT,
    requested_at TEXT NOT NULL,
    approved_at TEXT,
    expires_at TEXT,
    receipt_number TEXT,
    contact_channel TEXT NOT NULL DEFAULT 'email',
    activation_code TEXT,
    phone TEXT NOT NULL DEFAULT '',
    renewal_notifications_enabled INTEGER NOT NULL DEFAULT 1,
    renewal_unsubscribe_token TEXT,
    suspended_from_status TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS membership_reminder_log (
    membership_id TEXT NOT NULL,
    expiry_at TEXT NOT NULL DEFAULT '',
    reminder_key TEXT NOT NULL,
    sent_at TEXT NOT NULL,
    PRIMARY KEY (membership_id, expiry_at, reminder_key)
  )`,
  `CREATE TABLE IF NOT EXISTS winners (
    id TEXT PRIMARY KEY,
    game_id TEXT NOT NULL,
    card_id TEXT NOT NULL,
    card_number TEXT NOT NULL,
    pattern_id TEXT NOT NULL,
    pattern_name TEXT NOT NULL,
    validated_at TEXT NOT NULL,
    UNIQUE(game_id, card_id, pattern_id)
  )`,
  `CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY,
    game_id TEXT,
    action TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '',
    actor TEXT NOT NULL DEFAULT 'Operador local',
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS presence (
    email TEXT PRIMARY KEY,
    name TEXT NOT NULL DEFAULT '',
    game_id TEXT,
    session_id TEXT NOT NULL DEFAULT '',
    visible INTEGER NOT NULL DEFAULT 1,
    last_seen TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS member_messages (
    id TEXT PRIMARY KEY,
    sender_email TEXT NOT NULL,
    recipient_email TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL,
    created_at TEXT NOT NULL,
    read_at TEXT
  )`,
  "CREATE INDEX IF NOT EXISTS cards_game_status_idx ON cards(game_id, status)",
  "CREATE UNIQUE INDEX IF NOT EXISTS cards_game_number_ci_idx ON cards(game_id, number COLLATE NOCASE)",
  "CREATE INDEX IF NOT EXISTS draws_game_idx ON draws(game_id, drawn_at)",
  "CREATE UNIQUE INDEX IF NOT EXISTS draws_game_number_idx ON draws(game_id, number)",
  "CREATE INDEX IF NOT EXISTS winners_game_idx ON winners(game_id, validated_at)",
  "CREATE INDEX IF NOT EXISTS game_patterns_game_idx ON game_patterns(game_id, enabled)",
  "CREATE INDEX IF NOT EXISTS memberships_status_idx ON memberships(status)",
  "CREATE INDEX IF NOT EXISTS presence_last_seen_idx ON presence(last_seen)",
];

let schemaInitialization: Promise<void> | null = null;

async function ensureSchema(db: D1) {
  // D1 schema compatibility checks are needed once per warm Worker isolate,
  // not on every API call. Re-running the DDL batch and legacy migrations for
  // every 4-second live poll added latency to both page actions and gameplay.
  if (!schemaInitialization) {
    schemaInitialization = initializeSchema(db).catch((error: unknown) => {
      schemaInitialization = null;
      throw error;
    });
  }
  await schemaInitialization;
}

async function initializeSchema(db: D1) {
  await db.batch(schemaStatements.map((statement) => db.prepare(statement)));
  for (const statement of [
    "ALTER TABLE games ADD COLUMN owner_email TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE cards ADD COLUMN card_type TEXT NOT NULL DEFAULT 'classic-5x5'",
    "ALTER TABLE cards ADD COLUMN layout_json TEXT NOT NULL DEFAULT '{}'",
    "ALTER TABLE cards ADD COLUMN fingerprint TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE cards ADD COLUMN printed_number TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE cards ADD COLUMN source_card_index INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE cards ADD COLUMN source_seller TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE cards ADD COLUMN source_distributor TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE member_messages ADD COLUMN read_at TEXT",
    "ALTER TABLE game_patterns ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE game_patterns ADD COLUMN targets_json TEXT NOT NULL DEFAULT '[]'",
    "ALTER TABLE memberships ADD COLUMN receipt_number TEXT",
    "ALTER TABLE memberships ADD COLUMN contact_channel TEXT NOT NULL DEFAULT 'email'",
    "ALTER TABLE memberships ADD COLUMN activation_code TEXT",
    "ALTER TABLE memberships ADD COLUMN phone TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE memberships ADD COLUMN renewal_notifications_enabled INTEGER NOT NULL DEFAULT 1",
    "ALTER TABLE memberships ADD COLUMN renewal_unsubscribe_token TEXT",
    "ALTER TABLE memberships ADD COLUMN suspended_from_status TEXT",
  ]) {
    try {
      await db.prepare(statement).run();
    } catch {
      // Existing installations already have these columns after the first request.
    }
  }
  // Do not backfill source_card_index here. A correlated COUNT over all cards
  // made first requests quadratic on existing games and could leave the app
  // stuck on its loading screen. Legacy ordinals are derived from row order in
  // the state response; newly imported cards persist their ordinal directly.
  try { await db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS memberships_receipt_unique_idx ON memberships(receipt_number) WHERE receipt_number IS NOT NULL AND receipt_number <> ''").run(); } catch { /* legacy D1 may not support partial indexes */ }
  try {
    await db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS cards_game_fingerprint_unique_idx ON cards(game_id, fingerprint) WHERE fingerprint <> ''").run();
  } catch {
    // Legacy rows have no fingerprint yet; imports still compare their decoded grids.
  }
  // Create this optimization index only after the compatibility migration.
  // Older D1 databases may have member_messages without read_at.
  try {
    await db
      .prepare(
        "CREATE INDEX IF NOT EXISTS member_messages_recipient_idx ON member_messages(recipient_email, read_at, created_at)",
      )
      .run();
  } catch {
    // Queries remain valid without this non-essential index.
  }
  // Legacy games predate per-user ownership; keep them with the administrator.
  await db.prepare("UPDATE games SET owner_email = ? WHERE owner_email = ''").bind(ADMIN_EMAIL).run();
}

const GLOBAL_PATTERN_DEFAULTS_KEY = "global_pattern_defaults";

async function readGlobalPatternDefaults(db: D1): Promise<PatternDefaultsConfig | null> {
  const row = await db.prepare("SELECT value_json FROM app_settings WHERE setting_key = ? LIMIT 1")
    .bind(GLOBAL_PATTERN_DEFAULTS_KEY)
    .first<{ value_json: string }>();
  if (!row) return null;
  try {
    return normalizePatternDefaults(JSON.parse(String(row.value_json)));
  } catch {
    return null;
  }
}

async function applyGlobalPatternDefaults(db: D1, gameId: string, createdAt = now()) {
  const defaults = await readGlobalPatternDefaults(db);
  if (!defaults) return;
  const statements = defaults.patterns.flatMap((pattern) => {
    const definition = pattern.custom
      ? [db.prepare(
          `INSERT INTO patterns (id, name, description, color, category, difficulty, cells_json, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET name = excluded.name, description = excluded.description,
             color = excluded.color, category = excluded.category,
             difficulty = excluded.difficulty, cells_json = excluded.cells_json`,
        ).bind(
          pattern.id,
          pattern.name,
          pattern.description,
          pattern.color,
          pattern.category,
          pattern.difficulty,
          JSON.stringify(pattern.cells),
          createdAt,
        )]
      : [];
    return [
      ...definition,
      db.prepare(
        `INSERT INTO game_patterns (game_id, pattern_id, enabled, custom, deleted, targets_json, created_at)
         VALUES (?, ?, ?, ?, 0, ?, ?)
         ON CONFLICT(game_id, pattern_id) DO UPDATE SET enabled = excluded.enabled,
           custom = excluded.custom, deleted = 0, targets_json = excluded.targets_json`,
      ).bind(
        gameId,
        pattern.id,
        pattern.enabled ? 1 : 0,
        pattern.custom ? 1 : 0,
        JSON.stringify(pattern.playOn ?? []),
        createdAt,
      ),
    ];
  });
  statements.push(...defaults.deletedPatternIds.map((patternId) => db.prepare(
    `INSERT INTO game_patterns (game_id, pattern_id, enabled, custom, deleted, targets_json, created_at)
     VALUES (?, ?, 0, 0, 1, '[]', ?)
     ON CONFLICT(game_id, pattern_id) DO UPDATE SET enabled = 0, deleted = 1`,
  ).bind(gameId, patternId, createdAt)));
  for (let offset = 0; offset < statements.length; offset += 80) {
    await db.batch(statements.slice(offset, offset + 80));
  }
}

async function audit(db: D1, gameId: string | null, action: string, detail: string, actor: string) {
  await db
    .prepare(
      "INSERT INTO audit_logs (id, game_id, action, detail, actor, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(crypto.randomUUID(), gameId, action, detail, actor, now())
    .run();
}

async function getOrCreateGame(db: D1, ownerEmail: string) {
  let game = await db
    .prepare("SELECT * FROM games WHERE owner_email = ? ORDER BY created_at DESC LIMIT 1")
    .bind(ownerEmail)
    .first<Record<string, unknown>>();
  if (!game) {
    const createdAt = now();
    const id = crypto.randomUUID();
    const date = createdAt.slice(0, 10);
    await db
      .prepare(
        `INSERT INTO games (
          id, owner_email, name, date, prize, status, notes, active_pattern_id, active_pattern_name,
          active_pattern_cells, auto_pause, started_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, '', 'ready', '', 'blackout', 'Cartón lleno', ?, 1, NULL, ?, ?)`,
      )
      .bind(id, ownerEmail, "Noche de Bingo", date, JSON.stringify(Array.from({ length: 25 }, (_, index) => index)), createdAt, createdAt)
      .run();
    game = await db.prepare("SELECT * FROM games WHERE id = ?").bind(id).first<Record<string, unknown>>();
    await applyGlobalPatternDefaults(db, id, createdAt);
  }
  return game!;
}

function mapGame(row: Record<string, unknown>): Game {
  return {
    id: String(row.id),
    name: String(row.name),
    date: String(row.date),
    prize: String(row.prize ?? ""),
    status: String(row.status) as Game["status"],
    notes: String(row.notes ?? ""),
    activePatternId: String(row.active_pattern_id),
    activePatternName: String(row.active_pattern_name),
    activePatternCells: JSON.parse(String(row.active_pattern_cells ?? "[]")),
    autoPause: Boolean(row.auto_pause),
    startedAt: row.started_at ? String(row.started_at) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

async function communityState(db: D1, actor: string, role: string) {
  const cutoff = new Date(Date.now() - 2 * 60 * 1000).toISOString();
  await db.prepare("DELETE FROM presence WHERE last_seen < ?").bind(cutoff).run();
  const [presenceRows, messageRows, sentRows] = await Promise.all([
    db
      .prepare(
        `SELECT email, name, game_id, visible
         FROM presence
         WHERE visible = 1 AND last_seen >= ?
         ORDER BY name COLLATE NOCASE, email COLLATE NOCASE`,
      )
      .bind(cutoff)
      .all<Record<string, unknown>>(),
    db
      .prepare(
        `SELECT id, body, created_at
         FROM member_messages
         WHERE read_at IS NULL AND (recipient_email = '' OR lower(recipient_email) = lower(?))
         ORDER BY created_at DESC`,
      )
      .bind(actor)
      .all<Record<string, unknown>>(),
    role === "admin"
      ? db
          .prepare(
            `SELECT id, recipient_email, body, created_at
             FROM member_messages
             WHERE lower(sender_email) = lower(?)
             ORDER BY created_at DESC LIMIT 50`,
          )
          .bind(actor)
          .all<Record<string, unknown>>()
      : Promise.resolve({ results: [] as Record<string, unknown>[] }),
  ]);
  return {
    online: (presenceRows.results ?? []).map((row) => ({
      email: String(row.email),
      name: String(row.name || row.email),
      playing: Boolean(row.game_id),
    })),
    messages: (messageRows.results ?? []).map((row) => ({
      id: String(row.id),
      body: String(row.body),
      createdAt: String(row.created_at),
    })),
    sent: (sentRows.results ?? []).map((row) => ({
      id: String(row.id),
      recipient: String(row.recipient_email || "Todos los usuarios"),
      body: String(row.body),
      createdAt: String(row.created_at),
    })),
  };
}

export async function GET(request: Request) {
  try {
    const db = getDb();
    const access = await authorize(db, request);
    if (!access.allowed) return Response.json({ access }, { status: 403 });
    // The production D1 database is already fully migrated. Do not run the
    // compatibility DDL batch while opening/polling the game state: Pages may
    // create fresh Worker isolates, repeating migrations and blocking the
    // initial screen. Schema compatibility remains on write/setup actions.
    if (new URL(request.url).searchParams.get("scope") === "community") {
      return Response.json(await communityState(db, access.email, access.role));
    }
    const gameRow = await getOrCreateGame(db, access.email);
    const game = mapGame(gameRow);
    const patternStateCount = await db
      .prepare("SELECT COUNT(*) AS total FROM game_patterns WHERE game_id = ?")
      .bind(game.id)
      .first<{ total: number }>();
    if (Number(patternStateCount?.total ?? 0) === 0) {
      await applyGlobalPatternDefaults(db, game.id, game.createdAt);
    }
    const globalPatternDefaults = await readGlobalPatternDefaults(db);
    const gameCount = await db.prepare("SELECT COUNT(*) AS total FROM games").first<{ total: number }>();
    if (Number(gameCount?.total ?? 0) === 1) {
      await db
        .prepare(
          `INSERT OR IGNORE INTO game_patterns (game_id, pattern_id, enabled, custom, created_at)
           SELECT ?, id, 1, 1, created_at FROM patterns`,
        )
        .bind(game.id)
        .run();
    }
    const membershipRequired = Boolean("membershipRequired" in access && access.membershipRequired);
    const [cardRows, drawRows, winnerRows, patternRows, gamePatternRows, demoDrawRows] = await Promise.all([
      db.prepare("SELECT rowid AS storage_order, * FROM cards WHERE game_id = ? ORDER BY created_at DESC").bind(game.id).all<Record<string, unknown>>(),
      db.prepare("SELECT * FROM draws WHERE game_id = ? ORDER BY drawn_at ASC").bind(game.id).all<Record<string, unknown>>(),
      db.prepare("SELECT * FROM winners WHERE game_id = ? ORDER BY validated_at DESC").bind(game.id).all<Record<string, unknown>>(),
      db.prepare(
        `SELECT p.* FROM patterns p
         INNER JOIN game_patterns gp ON gp.pattern_id = p.id
         WHERE gp.game_id = ? AND gp.custom = 1
         ORDER BY p.created_at DESC`,
      ).bind(game.id).all<Record<string, unknown>>(),
      db.prepare("SELECT pattern_id, enabled, deleted, targets_json FROM game_patterns WHERE game_id = ?").bind(game.id).all<Record<string, unknown>>(),
      membershipRequired
        ? db.prepare("SELECT number, drawn_at FROM demo_game_draws WHERE email = ? AND game_id = ? ORDER BY drawn_at ASC").bind(access.email, game.id).all<{ number: number; drawn_at: string }>()
        : Promise.resolve({ results: [] as Array<{ number: number; drawn_at: string }> }),
    ]);
    const demoUsed = demoDrawRows.results?.length ?? 0;
    const stateAccess = {
      ...access,
      demoDrawsUsed: demoUsed,
      demoDrawLimit: membershipRequired ? 10 : undefined,
      reason: membershipRequired
        ? demoUsed >= 10
          ? "Llegaste a 10 bolillas demo en esta jugada. Puedes seguir cargando cartones y ajustando patrones; solicita una membresía para continuar registrando bolillas."
          : "Puedes usar la aplicación, cargar cartones y editar patrones. La demo permite 10 bolillas por jugada; solicita una membresía para continuar sin este límite."
        : access.reason,
    };

    const membershipRows = access.role === "admin"
      ? await db.prepare("SELECT * FROM memberships ORDER BY requested_at DESC").all<Record<string, unknown>>()
      : { results: [] as Record<string, unknown>[] };
    const pageCardOrdinals = new Map<number, number>();
    const pageCards = (cardRows.results ?? [])
      .filter((row) => Number(row.source_page) > 0 && String(row.source_file ?? ""))
      .slice()
      .sort((left, right) => Number(left.storage_order) - Number(right.storage_order));
    const pageCounts = new Map<string, number>();
    for (const row of pageCards) {
      const key = `${String(row.source_file)}\u0000${Number(row.source_page)}`;
      const ordinal = (pageCounts.get(key) ?? 0) + 1;
      pageCounts.set(key, ordinal);
      pageCardOrdinals.set(Number(row.storage_order), ordinal);
    }
    return Response.json({
      game,
      cards: (cardRows.results ?? []).map((row) => {
        const grid = JSON.parse(String(row.grid_json)) as number[];
        let layout: BingoCard["layout"];
        try {
          layout = JSON.parse(String(row.layout_json ?? "{}"));
        } catch {
          layout = undefined;
        }
        return {
          id: String(row.id),
          gameId: String(row.game_id),
          number: String(row.number),
          printedNumber: String(row.printed_number ?? ""),
          serial: String(row.serial ?? ""),
          grid,
          // Older clients persisted sparse 5×5 additional cards without a
          // layout object. Preserve their detected form from serial/source
          // metadata when rebuilding the state instead of treating them as
          // traditional 5×5 tickets.
          layout: cardLayoutFor({
            grid,
            layout,
            serial: String(row.serial ?? ""),
            sourceFile: String(row.source_file ?? ""),
          }),
          sourceFile: String(row.source_file),
          sourceSeller: String(row.source_seller ?? ""),
          sourceDistributor: String(row.source_distributor ?? ""),
          sourcePage: Number(row.source_page),
          sourceCardIndex: safeSourceCardIndex(row.source_card_index) || pageCardOrdinals.get(Number(row.storage_order)) || 0,
          status: String(row.status) as BingoCard["status"],
          createdAt: String(row.created_at),
        };
      }),
      draws: [...(drawRows.results ?? []), ...(demoDrawRows.results ?? [])]
        .sort((left, right) => String(left.drawn_at).localeCompare(String(right.drawn_at)))
        .map((row, index) => ({
        id: "id" in row ? String(row.id) : `demo-${game.id}-${index}`,
        number: Number(row.number),
        drawnAt: String(row.drawn_at),
      })),
      winners: (winnerRows.results ?? []).map((row) => ({
        id: String(row.id),
        cardId: String(row.card_id),
        cardNumber: String(row.card_number),
        patternId: String(row.pattern_id),
        patternName: String(row.pattern_name),
        validatedAt: String(row.validated_at),
      })),
      customPatterns: (patternRows.results ?? []).map((row) => {
        const cells = JSON.parse(String(row.cells_json));
        return normalizeBingoPattern({
          id: String(row.id),
          name: String(row.name),
          description: String(row.description),
          color: String(row.color),
          category: String(row.category),
          difficulty: String(row.difficulty),
          cells,
          variants: [cells],
          custom: true,
        });
      }),
      disabledPatternIds: (gamePatternRows.results ?? [])
        .filter((row) => !Boolean(row.enabled) && !Boolean(row.deleted))
        .map((row) => String(row.pattern_id)),
      deletedPatternIds: (gamePatternRows.results ?? [])
        .filter((row) => Boolean(row.deleted))
        .map((row) => String(row.pattern_id)),
      patternTargets: Object.fromEntries((gamePatternRows.results ?? []).flatMap((row) => {
        try {
          const targets = JSON.parse(String(row.targets_json ?? "[]"));
          return Array.isArray(targets) ? [[String(row.pattern_id), targets.filter((target) => target === "numbers" || target === "classic-5x5")]] : [];
        } catch { return []; }
      })),
      globalPatternIds: globalPatternDefaults?.patterns.map((pattern) => pattern.id) ?? [],
      files: [],
      access: stateAccess,
      memberships: (membershipRows.results ?? []).map(mapMembership),
    });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "No se pudo recuperar la partida." },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  try {
    const db = getDb();
    await ensureSchema(db);
    const body = (await request.json()) as Record<string, unknown>;
    const action = String(body.action ?? "");
    // The client can briefly hold the id of a game that was replaced in
    // another tab (or by the new-game action). Keep the id mutable so we can
    // transparently rebind that stale request to the user's current game.
    let gameId = body.gameId ? String(body.gameId) : null;

    if (action === "saveDemoDraw") {
      const authorization = request.headers.get("authorization") || "";
      if (!authorization.startsWith("Bearer ")) return Response.json({ error: "Inicia sesión con Google para usar el demo." }, { status: 401 });
      const userResponse = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: SUPABASE_PUBLISHABLE_KEY, authorization } });
      if (!userResponse.ok) return Response.json({ error: "La sesión no es válida o ha expirado." }, { status: 401 });
      const user = (await userResponse.json()) as { email?: string; app_metadata?: { provider?: string }; identities?: Array<{ provider?: string }> };
      const email = (user.email || "").trim().toLowerCase();
      const googleAccount = user.app_metadata?.provider === "google" || user.identities?.some((identity) => identity.provider === "google") === true;
      if (!email || !googleAccount) return Response.json({ error: "El demo está disponible para cuentas registradas con Google." }, { status: 403 });
      const member = await db.prepare("SELECT status, expires_at FROM memberships WHERE email = ?").bind(email).first<{ status: string; expires_at: string | null }>();
      if (member?.status === "approved" && member.expires_at && new Date(member.expires_at).getTime() > Date.now()) {
        return Response.json({ error: "Tu membresía está activa; registra las bolillas desde la jugada." }, { status: 409 });
      }
      const requestedGameId = String(body.gameId ?? "");
      const gameRow = requestedGameId
        ? await db.prepare("SELECT id FROM games WHERE id = ? AND lower(owner_email) = lower(?)").bind(requestedGameId, email).first<{ id: string }>()
        : await getOrCreateGame(db, email);
      if (!gameRow) return Response.json({ error: "No se encontró una jugada activa para esta cuenta." }, { status: 404 });
      const gameIdForDemo = String(gameRow.id);
      const number = Number(body.number);
      if (!Number.isInteger(number) || number < 1 || number > 75) return Response.json({ error: "Bolilla inválida. Usa un número del 1 al 75." }, { status: 400 });
      const drawnAt = now();
      const insertResult = await db.prepare(
        `INSERT INTO demo_game_draws (email, game_id, number, drawn_at)
         SELECT ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM demo_game_draws WHERE email = ? AND game_id = ?) < 10
         ON CONFLICT(email, game_id, number) DO NOTHING`,
      ).bind(email, gameIdForDemo, number, drawnAt, email, gameIdForDemo).run() as { meta?: { changes?: number } };
      if (!Number(insertResult.meta?.changes ?? 0)) {
        const [already, count] = await Promise.all([
          db.prepare("SELECT number FROM demo_game_draws WHERE email = ? AND game_id = ? AND number = ?").bind(email, gameIdForDemo, number).first<{ number: number }>(),
          db.prepare("SELECT COUNT(*) AS total FROM demo_game_draws WHERE email = ? AND game_id = ?").bind(email, gameIdForDemo).first<{ total: number }>(),
        ]);
        if (Number(count?.total ?? 0) >= 10) return Response.json({ error: "Llegaste al límite demo de 10 bolillas de esta jugada. Solicita una membresía para continuar registrando bolillas.", demoExpired: true }, { status: 403 });
        if (already) return Response.json({ error: "Esta bolilla ya fue registrada en tu demo." }, { status: 409 });
        return Response.json({ error: "No se pudo guardar la bolilla demo." }, { status: 500 });
      }
      const count = await db.prepare("SELECT COUNT(*) AS total FROM demo_game_draws WHERE email = ? AND game_id = ?").bind(email, gameIdForDemo).first<{ total: number }>();
      return Response.json({ draw: { id: crypto.randomUUID(), number, drawnAt }, drawsUsed: Number(count?.total ?? 0), remaining: Math.max(0, 10 - Number(count?.total ?? 0)) });
    }

    if (action === "requestMembership") {
      const authorization = request.headers.get("authorization") || "";
      if (!authorization.startsWith("Bearer ")) {
        return Response.json({ error: "Inicia sesión antes de solicitar acceso." }, { status: 401 });
      }
      const userResponse = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
        headers: { apikey: SUPABASE_PUBLISHABLE_KEY, authorization },
      });
      if (!userResponse.ok) {
        return Response.json({ error: "La sesión no es válida o ha expirado." }, { status: 401 });
      }
      const user = (await userResponse.json()) as { email?: string };
      const email = (user.email || "").trim().toLowerCase();
      const name = String(body.name ?? "").trim();
      const plan = body.plan === "annual" || body.plan === "six-months" ? body.plan : "monthly";
      const receiptNumber = String(body.receiptNumber ?? "").trim().replace(/\s+/g, "");
      const receiptFileName = String(body.receiptFileName ?? "").trim();
      const contactChannel = body.contactChannel === "whatsapp" ? "whatsapp" : "email";
      const phone = String(body.phone ?? "").trim();
      const unsubscribeToken = crypto.randomUUID();
      const disposableDomains = new Set(["mailinator.com", "10minutemail.com", "guerrillamail.com", "tempmail.com", "yopmail.com", "sharklasers.com", "getnada.com", "emailondeck.com", "trashmail.com"]);
      if (!email || !email.includes("@")) return Response.json({ error: "Correo inválido." }, { status: 400 });
      if (disposableDomains.has(email.split("@").pop() || "")) return Response.json({ error: "Usa tu correo personal real; no se aceptan correos temporales." }, { status: 400 });
      if (!name) return Response.json({ error: "Escribe tu nombre completo para continuar." }, { status: 400 });
      if (!receiptNumber) return Response.json({ error: "Ingresa el número de comprobante." }, { status: 400 });
      if (!receiptFileName || !/\.(pdf|jpe?g|png)$/i.test(receiptFileName)) {
        return Response.json({ error: "Selecciona el comprobante de depósito o transferencia en PDF, JPG o PNG." }, { status: 400 });
      }
      const duplicateReceipt = await db.prepare("SELECT email FROM memberships WHERE receipt_number = ? AND lower(email) <> lower(?)").bind(receiptNumber, email).first<{ email: string }>();
      if (duplicateReceipt) return Response.json({ error: "Ese comprobante ya fue registrado por otra cuenta." }, { status: 409 });
      await db
        .prepare(
          `INSERT INTO memberships (id, email, name, plan, status, requested_at, receipt_number, contact_channel, phone, renewal_notifications_enabled, renewal_unsubscribe_token)
           VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, ?, 1, ?)
           ON CONFLICT(email) DO UPDATE SET name = excluded.name, plan = excluded.plan,
             status = 'pending', requested_at = excluded.requested_at,
             receipt_number = excluded.receipt_number, contact_channel = excluded.contact_channel,
             phone = excluded.phone,
             activation_code = NULL,
             renewal_unsubscribe_token = COALESCE(memberships.renewal_unsubscribe_token, excluded.renewal_unsubscribe_token)`,
        )
        .bind(crypto.randomUUID(), email, name, plan, now(), receiptNumber, contactChannel, phone, unsubscribeToken)
        .run();
      return Response.json({
        ok: true,
        adminEmail: ADMIN_EMAIL,
        subject: `Solicitud de membresía Bingo Control - ${email}`,
        receiptNumber,
        contactChannel,
      });
    }

    const access = await authorize(db, request);
    if (!access.allowed) return Response.json({ error: access.reason, access }, { status: 403 });
    const actor = access.email;
    if (action === "saveDraw" && "membershipRequired" in access && access.membershipRequired) {
      return Response.json({ error: "Tu demo permite registrar hasta 10 bolillas por jugada. Solicita una membresía para continuar.", membershipRequired: true }, { status: 403 });
    }

    // Pattern changes stay local to the active game for regular members.
    // Only administrators may publish the shared defaults used for new games.
    const adminOnlyActions = new Set([
      "syncPatterns",
      "publishPatternDefaults",
      "deleteCard",
      "deleteCards",
      "deleteVoidCards",
      "updateCardStatusBulk",
      "updateMembershipRecord",
      "suspendMembership",
      "restoreMembership",
      "deleteMembershipRecord",
    ]);
    if (adminOnlyActions.has(action) && access.role !== "admin") {
      const message = action === "publishPatternDefaults"
        ? "Solo las cuentas desarrolladoras pueden cambiar los patrones predefinidos."
        : "Solo las cuentas desarrolladoras pueden realizar esta operación.";
      return Response.json({ error: message }, { status: 403 });
    }

    if (action === "updateMembershipRecord") {
      const membershipId = String(body.membershipId ?? "").trim();
      const membership = await db.prepare("SELECT id, email FROM memberships WHERE id = ?").bind(membershipId).first<{ id: string; email: string }>();
      if (!membership) return Response.json({ error: "No se encontró la cuenta." }, { status: 404 });
      const email = String(membership.email).trim().toLowerCase();
      if (ADMIN_EMAILS.has(email)) return Response.json({ error: "Las cuentas desarrolladoras están protegidas y no se pueden editar desde esta lista." }, { status: 403 });
      const name = String(body.name ?? "").trim();
      const plan = body.plan === "annual" || body.plan === "six-months" ? body.plan : body.plan === "monthly" ? "monthly" : "";
      const receiptNumber = String(body.receiptNumber ?? "").trim().replace(/\s+/g, "");
      const phone = String(body.phone ?? "").trim();
      const contactChannel = body.contactChannel === "whatsapp" ? "whatsapp" : "email";
      const notificationsEnabled = body.renewalNotificationsEnabled === true ? 1 : 0;
      const expiresAtInput = String(body.expiresAt ?? "").trim();
      const expiresAt = expiresAtInput ? new Date(`${expiresAtInput}T23:59:59.999Z`) : null;
      if (!name || !plan) return Response.json({ error: "El nombre y el plan son obligatorios." }, { status: 400 });
      if (expiresAtInput && (!expiresAt || Number.isNaN(expiresAt.getTime()))) return Response.json({ error: "La fecha de vencimiento no es válida." }, { status: 400 });
      if (receiptNumber) {
        const duplicate = await db.prepare("SELECT email FROM memberships WHERE receipt_number = ? AND id <> ?").bind(receiptNumber, membershipId).first<{ email: string }>();
        if (duplicate) return Response.json({ error: "Ese número de comprobante ya pertenece a otra cuenta." }, { status: 409 });
      }
      await db.prepare(
        `UPDATE memberships SET name = ?, plan = ?, receipt_number = ?, phone = ?, contact_channel = ?,
          expires_at = ?, renewal_notifications_enabled = ? WHERE id = ?`,
      ).bind(name, plan, receiptNumber || null, phone, contactChannel, expiresAt?.toISOString() ?? null, notificationsEnabled, membershipId).run();
      await audit(db, null, "UPDATE_MEMBERSHIP", `Datos de cuenta actualizados: ${email}`, actor);
      return Response.json({ ok: true });
    }

    if (action === "suspendMembership") {
      const membershipId = String(body.membershipId ?? "").trim();
      const membership = await db.prepare("SELECT id, email, status FROM memberships WHERE id = ?").bind(membershipId).first<{ id: string; email: string; status: string }>();
      if (!membership) return Response.json({ error: "No se encontró la cuenta." }, { status: 404 });
      const email = String(membership.email).trim().toLowerCase();
      if (ADMIN_EMAILS.has(email)) return Response.json({ error: "Las cuentas desarrolladoras están protegidas y no se pueden suspender." }, { status: 403 });
      if (membership.status === "suspended") return Response.json({ error: "La cuenta ya está suspendida." }, { status: 409 });
      await db.prepare("UPDATE memberships SET suspended_from_status = status, status = 'suspended', device_id = NULL WHERE id = ?").bind(membershipId).run();
      await audit(db, null, "SUSPEND_MEMBERSHIP", `Cuenta suspendida: ${email}`, actor);
      return Response.json({ ok: true });
    }

    if (action === "restoreMembership") {
      const membershipId = String(body.membershipId ?? "").trim();
      const membership = await db.prepare("SELECT id, email, status, suspended_from_status, expires_at FROM memberships WHERE id = ?").bind(membershipId).first<{ id: string; email: string; status: string; suspended_from_status: string | null; expires_at: string | null }>();
      if (!membership) return Response.json({ error: "No se encontró la cuenta." }, { status: 404 });
      const email = String(membership.email).trim().toLowerCase();
      if (ADMIN_EMAILS.has(email)) return Response.json({ error: "Las cuentas desarrolladoras están protegidas." }, { status: 403 });
      if (membership.status !== "suspended") return Response.json({ error: "La cuenta no está suspendida." }, { status: 409 });
      let restoredStatus = membership.suspended_from_status || "pending";
      if (!(new Set(["pending", "approved", "rejected", "expired"])).has(restoredStatus)) restoredStatus = "pending";
      if (restoredStatus === "approved" && (!membership.expires_at || new Date(membership.expires_at).getTime() <= Date.now())) restoredStatus = "expired";
      await db.prepare("UPDATE memberships SET status = ?, suspended_from_status = NULL WHERE id = ?").bind(restoredStatus, membershipId).run();
      await audit(db, null, "RESTORE_MEMBERSHIP", `Cuenta reactivada (${restoredStatus}): ${email}`, actor);
      return Response.json({ ok: true, status: restoredStatus });
    }

    if (action === "deleteMembershipRecord") {
      const membershipId = String(body.membershipId ?? "").trim();
      const membership = await db.prepare("SELECT id, email FROM memberships WHERE id = ?").bind(membershipId).first<{ id: string; email: string }>();
      if (!membership) return Response.json({ error: "No se encontró la cuenta." }, { status: 404 });
      const email = String(membership.email).trim().toLowerCase();
      if (ADMIN_EMAILS.has(email)) return Response.json({ error: "Las cuentas desarrolladoras están protegidas y no se pueden eliminar." }, { status: 403 });
      await db.batch([
        db.prepare("DELETE FROM membership_reminder_log WHERE membership_id = ?").bind(membershipId),
        db.prepare("DELETE FROM memberships WHERE id = ?").bind(membershipId),
      ]);
      await audit(db, null, "DELETE_MEMBERSHIP_RECORD", `Registro de membresía eliminado; cuenta Google y partidas conservadas: ${email}`, actor);
      return Response.json({ ok: true });
    }

    if (action === "publishPatternDefaults") {
      const defaults = normalizePatternDefaults({
        patterns: body.patterns,
        deletedPatternIds: body.deletedPatternIds,
      });
      if (!defaults) return Response.json({ error: "La configuración de patrones predefinidos no es válida." }, { status: 400 });
      const statements = defaults.patterns.filter((pattern) => pattern.custom).map((pattern) => db.prepare(
        `INSERT INTO patterns (id, name, description, color, category, difficulty, cells_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, description = excluded.description,
           color = excluded.color, category = excluded.category,
           difficulty = excluded.difficulty, cells_json = excluded.cells_json`,
      ).bind(
        pattern.id,
        pattern.name,
        pattern.description,
        pattern.color,
        pattern.category,
        pattern.difficulty,
        JSON.stringify(pattern.cells),
        now(),
      ));
      for (let offset = 0; offset < statements.length; offset += 80) {
        await db.batch(statements.slice(offset, offset + 80));
      }
      const updatedAt = now();
      await db.prepare(
        `INSERT INTO app_settings (setting_key, value_json, updated_at, updated_by)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(setting_key) DO UPDATE SET value_json = excluded.value_json,
           updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
      ).bind(GLOBAL_PATTERN_DEFAULTS_KEY, JSON.stringify(defaults), updatedAt, actor).run();
      await audit(db, null, "PUBLISH_PATTERN_DEFAULTS", `${defaults.patterns.length} patrones publicados`, actor);
      return Response.json({ ok: true, count: defaults.patterns.length, updatedAt });
    }

    // The preserved 05:58 interface periodically reports presence and reads
    // the community inbox. These actions must not be blocked by a stale game
    // id from another tab because they do not mutate the bingo game itself.
    if (action === "presence") {
      const currentGame = await getOrCreateGame(db, actor);
      const visible = body.visible === false ? 0 : 1;
      await db
        .prepare(
          `INSERT INTO presence (email, name, game_id, session_id, visible, last_seen)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(email) DO UPDATE SET
             name = excluded.name, game_id = excluded.game_id, session_id = excluded.session_id,
             visible = excluded.visible, last_seen = excluded.last_seen`,
        )
        .bind(
          actor,
          actor,
          visible ? String(currentGame.id) : null,
          String(body.sessionId ?? ""),
          visible,
          now(),
        )
        .run();
      return Response.json({ ok: true });
    }

    if (action === "readMemberMessage") {
      const messageId = String(body.messageId ?? "");
      if (!messageId) return Response.json({ error: "Mensaje no encontrado." }, { status: 400 });
      await db
        .prepare(
          `UPDATE member_messages SET read_at = ?
           WHERE id = ? AND (recipient_email = '' OR lower(recipient_email) = lower(?))`,
        )
        .bind(now(), messageId, actor)
        .run();
      return Response.json({ ok: true });
    }

    if (action === "sendMemberMessage") {
      if (access.role !== "admin") return Response.json({ error: "Solo el administrador puede enviar mensajes." }, { status: 403 });
      const messageId = String(body.messageId || crypto.randomUUID());
      const message = String(body.message ?? "").trim();
      const recipient = String(body.recipient ?? "").trim().toLowerCase();
      if (!message) return Response.json({ error: "Escribe un mensaje antes de enviarlo." }, { status: 400 });
      await db
        .prepare(
          `INSERT OR IGNORE INTO member_messages (id, sender_email, recipient_email, body, created_at)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .bind(messageId, actor, recipient, message.slice(0, 2000), now())
        .run();
      return Response.json({ ok: true, id: messageId });
    }

    if (gameId) {
      const ownedGame = await db
        .prepare("SELECT id FROM games WHERE id = ? AND owner_email = ?")
        .bind(gameId, actor)
        .first<{ id: string }>();
      if (!ownedGame) {
        // A deleted/replaced game id is a stale client reference, not an
        // ownership violation. Only reject when the id still belongs to a
        // different user; otherwise use the actor's latest game.
        const existingGame = await db
          .prepare("SELECT id, owner_email FROM games WHERE id = ?")
          .bind(gameId)
          .first<{ id: string; owner_email: string }>();
        if (existingGame && String(existingGame.owner_email).toLowerCase() !== actor) {
          return Response.json({ error: "Esta partida pertenece a otro usuario." }, { status: 403 });
        }
        const currentGame = await getOrCreateGame(db, actor);
        gameId = String(currentGame.id);
      }
    }

    if (action === "approveMembership") {
      if (access.role !== "admin") return Response.json({ error: "Solo el administrador puede aprobar usuarios." }, { status: 403 });
      const membershipId = String(body.membershipId ?? "");
      const membership = await db.prepare("SELECT * FROM memberships WHERE id = ?").bind(membershipId).first<Record<string, unknown>>();
      if (!membership) return Response.json({ error: "Solicitud no encontrada." }, { status: 404 });
      if (String(membership.status) !== "pending") {
        return Response.json({ error: "Solo se pueden aprobar solicitudes pendientes. Si fue rechazada, el usuario debe enviar una nueva solicitud con un comprobante válido." }, { status: 409 });
      }
      const months = String(membership.plan) === "annual" ? 12 : String(membership.plan) === "six-months" ? 6 : 1;
      const approvedAt = new Date();
      const expiresAt = new Date(approvedAt);
      expiresAt.setMonth(expiresAt.getMonth() + months);
      let activationCode = "";
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const candidate = String(Math.floor(100000 + Math.random() * 900000));
        const used = await db.prepare("SELECT id FROM memberships WHERE activation_code = ? AND id <> ?").bind(candidate, membershipId).first<{ id: string }>();
        if (!used) { activationCode = candidate; break; }
      }
      if (!activationCode) return Response.json({ error: "No se pudo generar un código de activación único." }, { status: 500 });
      await db
        .prepare("UPDATE memberships SET status = 'approved', approved_at = ?, expires_at = ?, device_id = NULL, activation_code = ? WHERE id = ?")
        .bind(approvedAt.toISOString(), expiresAt.toISOString(), activationCode, membershipId)
        .run();
      return Response.json({ ok: true, email: String(membership.email), phone: String(membership.phone ?? ""), expiresAt: expiresAt.toISOString(), activationCode, contactChannel: String(membership.contact_channel ?? "email") });
    }

    if (action === "rejectMembership") {
      if (access.role !== "admin") return Response.json({ error: "Solo el administrador puede rechazar usuarios." }, { status: 403 });
      await db.prepare("UPDATE memberships SET status = 'rejected' WHERE id = ?").bind(String(body.membershipId ?? "")).run();
      return Response.json({ ok: true });
    }

    if (action === "resetMembershipDevice") {
      if (access.role !== "admin") return Response.json({ error: "Solo el administrador puede restablecer dispositivos." }, { status: 403 });
      await db.prepare("UPDATE memberships SET device_id = NULL WHERE id = ?").bind(String(body.membershipId ?? "")).run();
      return Response.json({ ok: true });
    }

    if (action === "saveCards") {
      if (String(body.source ?? "") === "studio-package" && access.role !== "admin") {
        return Response.json({ error: "Solo un administrador puede importar paquetes generados por Studio." }, { status: 403 });
      }
      const cards = (body.cards ?? []) as BingoCard[];
      if (!gameId || !Array.isArray(cards) || !cards.length) {
        return Response.json({ error: "No hay cartones válidos para guardar." }, { status: 400 });
      }
      const existing = await db
        .prepare("SELECT number, grid_json, layout_json, serial, source_file FROM cards WHERE game_id = ?")
        .bind(gameId)
        .all<{ number: string; grid_json: string; layout_json: string; serial: string; source_file: string }>();
      const numbers = new Set((existing.results ?? []).map((row) => row.number.toLowerCase()));
      const signatures = new Set((existing.results ?? []).flatMap((row) => {
        try {
          return [cardContentSignature({
            grid: JSON.parse(row.grid_json) as number[],
            layout: JSON.parse(row.layout_json) as BingoCard["layout"],
            serial: row.serial,
            sourceFile: row.source_file,
          })];
        } catch {
          return [];
        }
      }));
      const rejected = cards.filter(
        (card) =>
          !card.number.trim() ||
          card.reviewStatus === "needs-review" ||
          validateBingoCard(card).length > 0,
      );
      const accepted: BingoCard[] = [];
      let duplicates = 0;
      for (const card of cards) {
        const number = card.number.trim();
        if (!number || rejected.includes(card)) continue;
        if (numbers.has(number.toLowerCase())) {
          duplicates += 1;
          continue;
        }
        const normalized = {
          ...card,
          sourceCardIndex: safeSourceCardIndex(card.sourceCardIndex),
          layout: cardLayoutFor(card),
        };
        const signature = cardContentSignature(normalized);
        if (signatures.has(signature)) {
          duplicates += 1;
          continue;
        }
        numbers.add(number.toLowerCase());
        signatures.add(signature);
        accepted.push({ ...normalized, number, reviewStatus: "ready" });
      }
      if (accepted.length) {
        // D1 batches have a statement limit. Imports commonly contain 120+
        // cards, so split the write into bounded batches instead of failing
        // the whole import after the PDF was successfully parsed.
        const chunkSize = 50;
        for (let offset = 0; offset < accepted.length; offset += chunkSize) {
          const chunk = accepted.slice(offset, offset + chunkSize);
          await db.batch(
            chunk.map((card) =>
              db
                .prepare(
                  `INSERT INTO cards (
                    id, game_id, number, serial, grid_json, card_type, layout_json, fingerprint, printed_number, source_file, source_seller, source_distributor, source_page, source_card_index, status, created_at
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                )
                .bind(
                  card.id,
                  gameId,
                  card.number,
                  card.serial ?? "",
                  JSON.stringify(card.grid),
                  card.layout?.type ?? "custom",
                  JSON.stringify(card.layout),
                  cardContentSignature(card),
                  card.printedNumber?.trim() ?? "",
                  card.sourceFile,
                  card.sourceSeller?.trim() ?? "",
                  card.sourceDistributor?.trim() ?? "",
                  card.sourcePage,
                  card.sourceCardIndex ?? 0,
                  card.status,
                  now(),
                ),
            ),
          );
        }
      }
      await audit(db, gameId, "IMPORT_CARDS", `${accepted.length} guardados; ${duplicates} duplicados; ${rejected.length} pendientes`, actor);
      return Response.json({ accepted: accepted.length, duplicates, rejected: rejected.length });
    }

    if (action === "saveDraw") {
      const number = Number(body.number);
      if (!gameId || !Number.isInteger(number) || number < 1 || number > 90) {
        return Response.json({ error: "Bolilla inválida." }, { status: 400 });
      }

      // A tab can keep a previous game id after the user creates a new game
      // in another tab. Draws must always be recorded in the user's latest
      // game; otherwise a valid number can be rejected because it already
      // exists in that stale game's history.
      const latestGame = await getOrCreateGame(db, actor);
      if (String(latestGame.id) !== gameId) gameId = String(latestGame.id);

      const duplicate = await db
        .prepare("SELECT id FROM draws WHERE game_id = ? AND number = ?")
        .bind(gameId, number)
        .first<{ id: string }>();
      if (duplicate) return Response.json({ error: "Esta bolilla ya fue registrada." }, { status: 409 });
      const drawnAt = now();
      const id = crypto.randomUUID();
      await db.batch([
        db
          .prepare("INSERT INTO draws (id, game_id, number, drawn_at) VALUES (?, ?, ?, ?)")
          .bind(id, gameId, number, drawnAt),
        db
          .prepare(
            "UPDATE games SET status = 'running', started_at = COALESCE(started_at, ?), updated_at = ? WHERE id = ?",
          )
          .bind(drawnAt, drawnAt, gameId),
      ]);
      await audit(db, gameId, "DRAW_NUMBER", String(number), actor);
      return Response.json({ draw: { id, number, drawnAt } });
    }

    if (action === "undoDraw") {
      if (!gameId) return Response.json({ error: "Partida no encontrada." }, { status: 400 });
      if ("membershipRequired" in access && access.membershipRequired) {
        const latestDemo = await db.prepare("SELECT number FROM demo_game_draws WHERE lower(email) = lower(?) AND game_id = ? ORDER BY drawn_at DESC LIMIT 1").bind(actor, gameId).first<{ number: number }>();
        if (latestDemo) {
          await db.prepare("DELETE FROM demo_game_draws WHERE lower(email) = lower(?) AND game_id = ? AND number = ?").bind(actor, gameId, latestDemo.number).run();
          await audit(db, gameId, "UNDO_DEMO_DRAW", String(latestDemo.number), actor);
        }
        return Response.json({ removed: latestDemo?.number ?? null });
      }
      const latest = await db
        .prepare("SELECT id, number FROM draws WHERE game_id = ? ORDER BY drawn_at DESC LIMIT 1")
        .bind(gameId)
        .first<{ id: string; number: number }>();
      if (latest) {
        await db.batch([
          db.prepare("DELETE FROM draws WHERE id = ?").bind(latest.id),
          db.prepare("DELETE FROM winners WHERE game_id = ?").bind(gameId),
        ]);
        await audit(db, gameId, "UNDO_DRAW", String(latest.number), actor);
      }
      return Response.json({ removed: latest?.number ?? null });
    }

    if (action === "resetGame") {
      if (!gameId) return Response.json({ error: "Partida no encontrada." }, { status: 400 });
      const changedAt = now();
      await db.batch([
        db.prepare("DELETE FROM draws WHERE game_id = ?").bind(gameId),
        db.prepare("DELETE FROM demo_game_draws WHERE lower(email) = lower(?) AND game_id = ?").bind(actor, gameId),
        db.prepare("DELETE FROM winners WHERE game_id = ?").bind(gameId),
        db
          .prepare("UPDATE games SET status = 'ready', started_at = NULL, updated_at = ? WHERE id = ?")
          .bind(changedAt, gameId),
      ]);
      await audit(db, gameId, "RESET_GAME", "Historial de bolillas y ganadores reiniciado", actor);
      return Response.json({ ok: true });
    }

    if (action === "setPattern") {
      const pattern = normalizeBingoPattern(body.pattern as BingoPattern);
      if (!gameId || !pattern?.id || !Array.isArray(pattern.cells)) {
        return Response.json({ error: "Patrón inválido." }, { status: 400 });
      }
      const changedAt = now();
      await db
        .prepare(
          `UPDATE games SET active_pattern_id = ?, active_pattern_name = ?,
           active_pattern_cells = ?,
           status = CASE WHEN status = 'paused' THEN 'running' ELSE status END,
           updated_at = ? WHERE id = ?`,
        )
        .bind(pattern.id, pattern.name, JSON.stringify(pattern.cells), changedAt, gameId)
        .run();
      await audit(db, gameId, "SET_PATTERN", pattern.name, actor);
      return Response.json({ ok: true });
    }

    if (action === "syncPatterns") {
      if (!gameId) return Response.json({ error: "Partida no encontrada." }, { status: 400 });
      const rawPatterns = Array.isArray(body.patterns) ? body.patterns : [];
      const normalized = rawPatterns.flatMap((value) => {
        if (!value || typeof value !== "object" || Array.isArray(value)) return [];
        const source = value as Record<string, unknown>;
        const sourceId = String(source.id ?? "").trim();
        const name = String(source.name ?? "").trim();
        const cells = Array.isArray(source.cells)
          ? [...new Set(source.cells.filter((cell): cell is number => typeof cell === "number" && Number.isInteger(cell) && cell >= 0 && cell < 25))]
          : [];
        if (!sourceId || !name || !cells.length) return [];
        const safeId = sourceId.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);
        if (!safeId) return [];
        const pattern = normalizeBingoPattern({
          id: `studio-${safeId}`,
          name: name.slice(0, 120),
          description: String(source.description ?? "Patrón importado desde Bingo ProMax Studio").trim().slice(0, 500),
          color: /^#[0-9a-f]{6}$/i.test(String(source.color ?? "")) ? String(source.color) : "#d7ff3f",
          // Preserve Studio's group so additional-only forms stay isolated
          // from classic 5×5 tickets after synchronization.
          category: String(source.group ?? "Studio").trim().slice(0, 80) || "Studio",
          difficulty: cells.length > 12 ? "Alta" : cells.length > 7 ? "Media" : "Fácil",
          cells,
          variants: [cells],
          custom: true,
        });
        return [{ ...pattern, active: source.active === true }];
      });

      const uniquePatterns = Array.from(new Map(normalized.map((pattern) => [pattern.id, pattern])).values());
      if (!uniquePatterns.length) return Response.json({ synced: 0, activePatternId: null });
      const statements = uniquePatterns.flatMap((pattern) => [
        db.prepare(
          `INSERT INTO patterns (id, name, description, color, category, difficulty, cells_json, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             name = excluded.name, description = excluded.description, color = excluded.color,
             category = excluded.category, difficulty = excluded.difficulty, cells_json = excluded.cells_json`,
        ).bind(
          pattern.id,
          pattern.name,
          pattern.description,
          pattern.color,
          pattern.category,
          pattern.difficulty,
          JSON.stringify(pattern.cells),
          now(),
        ),
        db.prepare(
          `INSERT INTO game_patterns (game_id, pattern_id, enabled, custom, deleted, created_at)
           VALUES (?, ?, ?, 1, 0, ?)
           ON CONFLICT(game_id, pattern_id) DO UPDATE SET
             enabled = excluded.enabled, custom = 1, deleted = 0`,
        ).bind(gameId, pattern.id, pattern.active ? 1 : 0, now()),
      ]);
      await db.batch(statements);

      const requestedActiveId = String(body.activePatternId ?? "").trim();
      const safeActiveId = requestedActiveId.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);
      const activeSource = uniquePatterns.find((pattern) => pattern.id === `studio-${safeActiveId}`);
      if (activeSource) {
        await db
          .prepare(
            `UPDATE games SET active_pattern_id = ?, active_pattern_name = ?, active_pattern_cells = ?, updated_at = ? WHERE id = ?`,
          )
          .bind(activeSource.id, activeSource.name, JSON.stringify(activeSource.cells), now(), gameId)
          .run();
      }
      await audit(db, gameId, "SYNC_PATTERNS", `${uniquePatterns.length} patrones importados desde Studio`, actor);
      return Response.json({ synced: uniquePatterns.length, activePatternId: activeSource?.id ?? null });
    }

    if (action === "savePattern") {
      const pattern = normalizeBingoPattern(body.pattern as BingoPattern);
      if (!gameId || !pattern?.id || !pattern.name || !Array.isArray(pattern.cells) || !pattern.cells.length) {
        return Response.json({ error: "Completa el nombre y selecciona casillas." }, { status: 400 });
      }
      await db.batch([
        db.prepare(
          `INSERT INTO patterns (
            id, name, description, color, category, difficulty, cells_json, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          pattern.id,
          pattern.name,
          pattern.description,
          pattern.color,
          pattern.category,
          pattern.difficulty,
          JSON.stringify(pattern.cells),
          now(),
        ),
        db.prepare(
          `INSERT INTO game_patterns (game_id, pattern_id, enabled, custom, deleted, created_at)
           VALUES (?, ?, 1, 1, 0, ?)`,
        ).bind(gameId, pattern.id, now()),
      ]);
      await audit(db, gameId, "CREATE_PATTERN", pattern.name, actor);
      return Response.json({ ok: true });
    }

    if (action === "updatePattern") {
      const pattern = normalizeBingoPattern(body.pattern as BingoPattern);
      if (!gameId || !pattern?.id || !pattern.name || !Array.isArray(pattern.cells) || !pattern.cells.length) {
        return Response.json({ error: "Completa el nombre y selecciona casillas." }, { status: 400 });
      }
      const linked = await db
        .prepare("SELECT custom, deleted FROM game_patterns WHERE game_id = ? AND pattern_id = ? LIMIT 1")
        .bind(gameId, pattern.id)
        .first<{ custom: number; deleted: number }>();
      if (!linked || Number(linked.custom) !== 1 || Number(linked.deleted) === 1) {
        return Response.json({ error: "Solo puedes editar patrones personalizados de esta partida." }, { status: 403 });
      }
      const globalDefaults = await readGlobalPatternDefaults(db);
      if (globalDefaults?.patterns.some((entry) => entry.id === pattern.id)) {
        return Response.json({ error: "Este patrón es compartido; edítalo como copia personal para no cambiar los predefinidos." }, { status: 403 });
      }
      await db
        .prepare(
          `UPDATE patterns SET name = ?, description = ?, color = ?, category = ?, difficulty = ?, cells_json = ?
           WHERE id = ?`,
        )
        .bind(
          pattern.name,
          pattern.description,
          pattern.color,
          pattern.category,
          pattern.difficulty,
          JSON.stringify(pattern.cells),
          pattern.id,
        )
        .run();
      await audit(db, gameId, "UPDATE_PATTERN", pattern.name, actor);
      return Response.json({ ok: true });
    }

    if (action === "replacePattern") {
      const pattern = normalizeBingoPattern(body.pattern as BingoPattern);
      const replacesPatternId = String(body.replacesPatternId ?? "").trim();
      if (!gameId || !replacesPatternId || !pattern?.id || !pattern.name || !Array.isArray(pattern.cells) || !pattern.cells.length) {
        return Response.json({ error: "Completa el nombre y selecciona casillas." }, { status: 400 });
      }
      if (pattern.id === replacesPatternId) {
        return Response.json({ error: "El patrón editado necesita un identificador nuevo." }, { status: 400 });
      }
      const changedAt = now();
      // Editing an official figure creates a per-game custom replacement.
      // The catalogue and every other game keep using the original figure.
      await db.batch([
        db.prepare(
          `INSERT INTO patterns (
            id, name, description, color, category, difficulty, cells_json, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          pattern.id,
          pattern.name,
          pattern.description,
          pattern.color,
          pattern.category,
          pattern.difficulty,
          JSON.stringify(pattern.cells),
          changedAt,
        ),
        db.prepare(
          `INSERT INTO game_patterns (game_id, pattern_id, enabled, custom, deleted, created_at)
           VALUES (?, ?, 1, 1, 0, ?)`
        ).bind(gameId, pattern.id, changedAt),
        db.prepare(
          `INSERT INTO game_patterns (game_id, pattern_id, enabled, custom, deleted, created_at)
           VALUES (?, ?, 0, 0, 1, ?)
           ON CONFLICT(game_id, pattern_id) DO UPDATE SET enabled = 0, deleted = 1`
        ).bind(gameId, replacesPatternId, changedAt),
        db.prepare(
          `UPDATE games
           SET active_pattern_id = ?, active_pattern_name = ?, active_pattern_cells = ?, updated_at = ?
           WHERE id = ? AND active_pattern_id = ?`
        ).bind(
          pattern.id,
          pattern.name,
          JSON.stringify(pattern.cells),
          changedAt,
          gameId,
          replacesPatternId,
        ),
      ]);
      await audit(db, gameId, "REPLACE_PATTERN", `${replacesPatternId} → ${pattern.name}`, actor);
      return Response.json({ ok: true });
    }

    if (action === "togglePattern") {
      if (!gameId) return Response.json({ error: "Partida no encontrada." }, { status: 400 });
      const patternId = String(body.patternId ?? "");
      const enabled = body.enabled !== false;
      await db
        .prepare(
          `INSERT INTO game_patterns (game_id, pattern_id, enabled, custom, deleted, created_at)
           VALUES (?, ?, ?, 0, 0, ?)
           ON CONFLICT(game_id, pattern_id) DO UPDATE SET enabled = excluded.enabled, deleted = 0`,
        )
        .bind(gameId, patternId, enabled ? 1 : 0, now())
        .run();
      await audit(db, gameId, enabled ? "ENABLE_PATTERN" : "DISABLE_PATTERN", patternId, actor);
      return Response.json({ ok: true });
    }

    if (action === "setPatternTargets") {
      if (!gameId) return Response.json({ error: "Partida no encontrada." }, { status: 400 });
      const patternId = String(body.patternId ?? "");
      const targets = [...new Set(Array.isArray(body.targets) ? body.targets.filter((target): target is string => target === "numbers" || target === "classic-5x5") : [])];
      if (!patternId) return Response.json({ error: "Patrón no encontrado." }, { status: 400 });
      await db.prepare(
        `INSERT INTO game_patterns (game_id, pattern_id, enabled, custom, deleted, targets_json, created_at)
         VALUES (?, ?, 1, 0, 0, ?, ?)
         ON CONFLICT(game_id, pattern_id) DO UPDATE SET targets_json = excluded.targets_json`,
      ).bind(gameId, patternId, JSON.stringify(targets), now()).run();
      await audit(db, gameId, "SET_PATTERN_TARGETS", `${patternId}: ${targets.join(",")}`, actor);
      return Response.json({ ok: true, targets });
    }

    if (action === "deletePattern") {
      if (!gameId) return Response.json({ error: "Partida no encontrada." }, { status: 400 });
      const patternId = String(body.patternId ?? "");
      if (!patternId) return Response.json({ error: "Patrón no encontrado." }, { status: 400 });
      await db
        .prepare(
          `INSERT INTO game_patterns (game_id, pattern_id, enabled, custom, deleted, created_at)
           VALUES (?, ?, 0, 0, 1, ?)
           ON CONFLICT(game_id, pattern_id) DO UPDATE SET enabled = 0, deleted = 1`,
        )
        .bind(gameId, patternId, now())
        .run();
      await audit(db, gameId, "DELETE_PATTERN", patternId, actor);
      return Response.json({ ok: true });
    }

    if (action === "deletePatterns") {
      if (!gameId) return Response.json({ error: "Partida no encontrada." }, { status: 400 });
      const patternIds = [...new Set(Array.isArray(body.patternIds) ? body.patternIds.map(String).filter(Boolean) : [])];
      if (!patternIds.length) return Response.json({ deleted: 0 });
      // Los patrones oficiales también pueden retirarse de la partida actual.
      // Se conserva el catálogo global y la operación queda limitada al juego
      // indicado; así la selección masiva funciona aunque no existiera aún
      // una fila de game_patterns para un patrón oficial.
      await db.batch(patternIds.map((patternId) =>
        db.prepare(
          `INSERT INTO game_patterns (game_id, pattern_id, enabled, custom, deleted, created_at)
           VALUES (?, ?, 0, 0, 1, ?)
           ON CONFLICT(game_id, pattern_id) DO UPDATE SET enabled = 0, deleted = 1`,
        ).bind(gameId, patternId, now()),
      ));
      await audit(db, gameId, "DELETE_PATTERNS", patternIds.join(","), actor);
      return Response.json({ deleted: patternIds.length });
    }

    if (action === "deleteCard") {
      if (!gameId) return Response.json({ error: "Partida no encontrada." }, { status: 400 });
      const cardId = String(body.cardId ?? "");
      await db.batch([
        db.prepare("DELETE FROM winners WHERE game_id = ? AND card_id = ?").bind(gameId, cardId),
        db.prepare("DELETE FROM cards WHERE game_id = ? AND id = ?").bind(gameId, cardId),
      ]);
      await audit(db, gameId, "DELETE_CARD", cardId, actor);
      return Response.json({ ok: true });
    }

    if (action === "deleteCards") {
      if (!gameId) return Response.json({ error: "Partida no encontrada." }, { status: 400 });
      const cardIds = [...new Set(Array.isArray(body.cardIds) ? body.cardIds.map(String).filter(Boolean) : [])];
      if (!cardIds.length) return Response.json({ deleted: 0 });
      // Keep each statement below SQLite/D1's bound-parameter ceiling when an
      // administrator selects hundreds of cards at once.
      const batchSize = 80;
      const ownedIdSet = new Set<string>();
      for (let offset = 0; offset < cardIds.length; offset += batchSize) {
        const batchIds = cardIds.slice(offset, offset + batchSize);
        const placeholders = batchIds.map(() => "?").join(", ");
        const cardRows = await db
          .prepare(`SELECT id FROM cards WHERE game_id = ? AND id IN (${placeholders})`)
          .bind(gameId, ...batchIds)
          .all<{ id: string }>();
        for (const row of cardRows.results ?? []) ownedIdSet.add(String(row.id));
      }
      const ownedIds = [...ownedIdSet];
      if (!ownedIds.length) return Response.json({ deleted: 0 });
      const deleteStatements = [];
      for (let offset = 0; offset < ownedIds.length; offset += batchSize) {
        const batchIds = ownedIds.slice(offset, offset + batchSize);
        const placeholders = batchIds.map(() => "?").join(", ");
        deleteStatements.push(
          db.prepare(`DELETE FROM winners WHERE game_id = ? AND card_id IN (${placeholders})`).bind(gameId, ...batchIds),
          db.prepare(`DELETE FROM cards WHERE game_id = ? AND id IN (${placeholders})`).bind(gameId, ...batchIds),
        );
      }
      await db.batch(deleteStatements);
      await audit(db, gameId, "DELETE_CARDS", String(ownedIds.length), actor);
      return Response.json({ ok: true, deleted: ownedIds.length });
    }

    if (action === "deleteVoidCards") {
      if (!gameId) return Response.json({ error: "Partida no encontrada." }, { status: 400 });
      const voided = await db
        .prepare("SELECT id FROM cards WHERE game_id = ? AND status = 'void'")
        .bind(gameId)
        .all<{ id: string }>();
      const ids = (voided.results ?? []).map((row) => row.id);
      if (ids.length) {
        await db.batch(
          ids.flatMap((cardId) => [
            db.prepare("DELETE FROM winners WHERE game_id = ? AND card_id = ?").bind(gameId, cardId),
            db.prepare("DELETE FROM cards WHERE game_id = ? AND id = ?").bind(gameId, cardId),
          ]),
        );
      }
      await audit(db, gameId, "DELETE_VOID_CARDS", String(ids.length), actor);
      return Response.json({ deleted: ids.length });
    }

    if (action === "updateCard") {
      const card = body.card as BingoCard;
      if (!gameId || !card?.id || !card.number?.trim()) {
        return Response.json({ error: "Completa el número del cartón antes de guardarlo." }, { status: 400 });
      }
      const normalized: BingoCard = {
        ...card,
        number: card.number.trim(),
        sourceFile: String(card.sourceFile ?? "Ingreso manual").trim() || "Ingreso manual",
        printedNumber: card.printedNumber?.trim() ?? "",
        serial: card.serial?.trim() ?? "",
        sourceCardIndex: safeSourceCardIndex(card.sourceCardIndex),
        sourcePage: safeSourcePage(card.sourcePage),
        layout: { ...cardLayoutFor(card), manualOverride: true },
        reviewStatus: "ready",
      };
      const errors = validateBingoCard(normalized);
      if (errors.length) return Response.json({ error: errors[0] }, { status: 400 });
      const ownedCard = await db.prepare("SELECT id FROM cards WHERE game_id = ? AND id = ?")
        .bind(gameId, normalized.id)
        .first<{ id: string }>();
      if (!ownedCard) return Response.json({ error: "No se encontró ese cartón en la partida actual." }, { status: 404 });
      const duplicate = await db
        .prepare("SELECT id FROM cards WHERE game_id = ? AND lower(number) = lower(?) AND id <> ?")
        .bind(gameId, normalized.number, normalized.id)
        .first<{ id: string }>();
      if (duplicate) return Response.json({ error: "Ya existe un cartón con esa numeración." }, { status: 409 });
      const fingerprint = cardContentSignature(normalized);
      const existingCards = await db.prepare(
        "SELECT id, fingerprint, grid_json, layout_json, serial, source_file FROM cards WHERE game_id = ? AND id <> ?",
      ).bind(gameId, normalized.id).all<Record<string, unknown>>();
      const duplicateContent = (existingCards.results ?? []).some((row) => {
        if (String(row.fingerprint ?? "")) return row.fingerprint === fingerprint;
        try {
          return cardContentSignature({
            grid: JSON.parse(String(row.grid_json)) as number[],
            layout: JSON.parse(String(row.layout_json)) as BingoCard["layout"],
            serial: String(row.serial ?? ""),
            sourceFile: String(row.source_file ?? ""),
          }) === fingerprint;
        } catch {
          return false;
        }
      });
      if (duplicateContent) return Response.json({ error: "Este cartón ya está cargado en la partida." }, { status: 409 });
      await db.batch([
        db
          .prepare(
            `UPDATE cards SET number = ?, printed_number = ?, serial = ?, grid_json = ?, card_type = ?, layout_json = ?, fingerprint = ?, source_file = ?, source_page = ?, source_card_index = ?, status = ?
             WHERE game_id = ? AND id = ?`,
          )
          .bind(
            normalized.number,
            normalized.printedNumber ?? "",
            normalized.serial ?? "",
            JSON.stringify(normalized.grid),
            normalized.layout!.type,
            JSON.stringify(normalized.layout!),
            cardContentSignature(normalized),
            normalized.sourceFile,
            normalized.sourcePage,
            safeSourceCardIndex(normalized.sourceCardIndex),
            normalized.status,
            gameId,
            normalized.id,
          ),
        db.prepare("DELETE FROM winners WHERE game_id = ? AND card_id = ?").bind(gameId, normalized.id),
      ]);
      const persistedCard = await db.prepare(
        "SELECT number, printed_number, grid_json, layout_json, source_file, source_page FROM cards WHERE game_id = ? AND id = ?",
      ).bind(gameId, normalized.id).first<{ number: string; printed_number: string; grid_json: string; layout_json: string; source_file: string; source_page: number }>();
      if (!persistedCard || persistedCard.number !== normalized.number || String(persistedCard.printed_number ?? "") !== normalized.printedNumber || String(persistedCard.source_file ?? "") !== normalized.sourceFile || Number(persistedCard.source_page) !== normalized.sourcePage) {
        return Response.json({ error: "No se pudo confirmar el cambio del cartón; intenta guardarlo nuevamente." }, { status: 500 });
      }
      try {
        const persistedGrid = JSON.parse(persistedCard.grid_json) as number[];
        const persistedLayout = JSON.parse(persistedCard.layout_json) as BingoCard["layout"];
        if (
          persistedGrid.length !== normalized.grid.length ||
          persistedGrid.some((value, index) => value !== normalized.grid[index]) ||
          !persistedLayout?.manualOverride ||
          persistedLayout.name !== normalized.layout?.name
        ) {
          return Response.json({ error: "La corrección no quedó guardada completa; vuelve a intentarlo." }, { status: 500 });
        }
      } catch {
        return Response.json({ error: "No se pudo verificar la corrección guardada; vuelve a intentarlo." }, { status: 500 });
      }
      await audit(db, gameId, "UPDATE_CARD", normalized.number, actor);
      return Response.json({ card: normalized });
    }

    if (action === "updateCardStatus") {
      const cardId = String(body.cardId ?? "");
      const status = body.status === "void" || body.status === "inactive" ? body.status : "active";
      await db.prepare("UPDATE cards SET status = ? WHERE game_id = ? AND id = ?").bind(status, gameId, cardId).run();
      await audit(db, gameId, "CARD_STATUS", `${cardId}: ${status}`, actor);
      return Response.json({ ok: true });
    }

    if (action === "updateCardStatusBulk") {
      if (!gameId) return Response.json({ error: "Partida no encontrada." }, { status: 400 });
      const cardIds = [...new Set(Array.isArray(body.cardIds) ? body.cardIds.map(String).filter(Boolean) : [])];
      if (!cardIds.length) return Response.json({ updated: 0 });
      const status = body.status === "void" || body.status === "inactive" ? body.status : "active";
      // Keep below D1's bound-parameter ceiling for large selections.
      const batchSize = 80;
      let updated = 0;
      for (let offset = 0; offset < cardIds.length; offset += batchSize) {
        const batchIds = cardIds.slice(offset, offset + batchSize);
        const placeholders = batchIds.map(() => "?").join(", ");
        const result = await db
          .prepare(`UPDATE cards SET status = ? WHERE game_id = ? AND id IN (${placeholders})`)
          .bind(status, gameId, ...batchIds)
          .run() as { meta?: { changes?: number } };
        updated += Number(result?.meta?.changes ?? 0);
      }
      await audit(db, gameId, "CARD_STATUS_BULK", `${updated}: ${status}`, actor);
      return Response.json({ ok: true, updated });
    }

    if (action === "recordWinners") {
      const winners = (body.winners ?? []) as Winner[];
      if (!gameId || !winners.length) return Response.json({ ok: true });
      const existing = await db
        .prepare("SELECT card_id, pattern_id FROM winners WHERE game_id = ?")
        .bind(gameId)
        .all<{ card_id: string; pattern_id: string }>();
      const keys = new Set((existing.results ?? []).map((row) => `${row.card_id}:${row.pattern_id}`));
      const newWinners = winners.filter((winner) => !keys.has(`${winner.cardId}:${winner.patternId}`));
      const statements = newWinners.map((winner) =>
        db
          .prepare(
            `INSERT INTO winners (
              id, game_id, card_id, card_number, pattern_id, pattern_name, validated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            winner.id,
            gameId,
            winner.cardId,
            winner.cardNumber,
            winner.patternId,
            winner.patternName,
            winner.validatedAt,
          ),
      );
      if (body.autoPause) {
        statements.push(
          db.prepare("UPDATE games SET status = 'paused', updated_at = ? WHERE id = ?").bind(now(), gameId),
        );
      }
      if (statements.length) await db.batch(statements);
      if (newWinners.length) {
        await audit(db, gameId, "WINNERS", newWinners.map((winner) => winner.cardNumber).join(", "), actor);
      }
      return Response.json({ inserted: newWinners.length });
    }

    if (action === "updateGame") {
      if (!gameId) return Response.json({ error: "Partida no encontrada." }, { status: 400 });
      const fields = body.fields as Partial<Game>;
      await db
        .prepare(
          `UPDATE games SET name = ?, date = ?, prize = ?, notes = ?, auto_pause = ?,
           status = ?, updated_at = ? WHERE id = ?`,
        )
        .bind(
          fields.name ?? "Noche de Bingo",
          fields.date ?? now().slice(0, 10),
          fields.prize ?? "",
          fields.notes ?? "",
          fields.autoPause === false ? 0 : 1,
          fields.status ?? "ready",
          now(),
          gameId,
        )
        .run();
      await audit(db, gameId, "UPDATE_GAME", String(fields.name ?? ""), actor);
      return Response.json({ ok: true });
    }

    if (action === "createGame") {
      const id = crypto.randomUUID();
      const createdAt = now();
      const name = String(body.name || "Nueva partida");
      const date = String(body.date || createdAt.slice(0, 10));
      const prize = String(body.prize || "");
      const patternMode = body.patternMode === "keep" ? "keep" : "defaults";
      // A new game is a clean workspace. Remove all data owned by the
      // previous game before creating the replacement so old cards cannot
      // reappear after the next synchronization or consume D1 storage.
      const oldGames = await db
        .prepare("SELECT id FROM games WHERE owner_email = ? ORDER BY created_at DESC")
        .bind(actor)
        .all<{ id: string }>();
      const previousGameId = oldGames.results?.[0]?.id;
      const preservedPatternRows = patternMode === "keep" && previousGameId
        ? await db.prepare(
            `SELECT gp.pattern_id, gp.enabled, gp.custom, gp.deleted, gp.targets_json,
                    p.name, p.description, p.color, p.category, p.difficulty, p.cells_json,
                    p.created_at AS pattern_created_at
             FROM game_patterns gp
             LEFT JOIN patterns p ON p.id = gp.pattern_id
             WHERE gp.game_id = ?`,
          ).bind(previousGameId).all<Record<string, unknown>>()
        : { results: [] as Record<string, unknown>[] };
      // D1 limits the number of statements in a single batch.  A user may
      // have accumulated many old games, so clean each game in a small batch
      // and only insert the replacement after every old record is gone.
      for (const oldGame of oldGames.results ?? []) {
        await db.batch([
          db.prepare("DELETE FROM winners WHERE game_id = ?").bind(oldGame.id),
          db.prepare("DELETE FROM draws WHERE game_id = ?").bind(oldGame.id),
          db.prepare("DELETE FROM demo_game_draws WHERE game_id = ?").bind(oldGame.id),
          db.prepare("DELETE FROM cards WHERE game_id = ?").bind(oldGame.id),
          db.prepare("DELETE FROM game_patterns WHERE game_id = ?").bind(oldGame.id),
          db.prepare("DELETE FROM audit_logs WHERE game_id = ?").bind(oldGame.id),
          db.prepare("DELETE FROM games WHERE id = ?").bind(oldGame.id),
        ]);
      }
      await db
        .prepare(
          `INSERT INTO games (
            id, owner_email, name, date, prize, status, notes, active_pattern_id, active_pattern_name,
            active_pattern_cells, auto_pause, started_at, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, 'ready', '', 'blackout', 'Cartón lleno', ?, 1, NULL, ?, ?)`,
        )
        .bind(id, actor, name, date, prize, JSON.stringify(Array.from({ length: 25 }, (_, index) => index)), createdAt, createdAt)
        .run();
      if (patternMode === "keep") {
        const copyPatternStatements = (preservedPatternRows.results ?? []).flatMap((row) => {
          const patternId = String(row.pattern_id);
          const isCustom = Boolean(row.custom);
          const statements = [];
          if (isCustom && row.name) {
            statements.push(db.prepare(
              `INSERT OR REPLACE INTO patterns (id, name, description, color, category, difficulty, cells_json, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            ).bind(
              patternId,
              String(row.name),
              String(row.description ?? ""),
              String(row.color ?? "#d7ff3f"),
              String(row.category ?? "Personalizado"),
              String(row.difficulty ?? "Media"),
              String(row.cells_json ?? "[]"),
              String(row.pattern_created_at ?? createdAt),
            ));
          }
          statements.push(db.prepare(
            `INSERT INTO game_patterns (game_id, pattern_id, enabled, custom, deleted, targets_json, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
          ).bind(
            id,
            patternId,
            Boolean(row.enabled) ? 1 : 0,
            isCustom ? 1 : 0,
            Boolean(row.deleted) ? 1 : 0,
            String(row.targets_json ?? "[]"),
            createdAt,
          ));
          return statements;
        });
        for (let offset = 0; offset < copyPatternStatements.length; offset += 80) {
          await db.batch(copyPatternStatements.slice(offset, offset + 80));
        }
      } else {
        // The user chose to reset personal changes to the latest shared
        // defaults published by the developers.
        await applyGlobalPatternDefaults(db, id, createdAt);
      }
      await db.prepare("DELETE FROM patterns WHERE id NOT IN (SELECT pattern_id FROM game_patterns)").run();
      await audit(db, id, "CREATE_GAME", name, actor);
      return Response.json({ id });
    }

    return Response.json({ error: "Acción no reconocida." }, { status: 400 });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "No se pudo guardar el cambio." },
      { status: 500 },
    );
  }
}
