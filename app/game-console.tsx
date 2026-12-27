"use client";

import { AnimatePresence, motion } from "framer-motion";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Award,
  Ban,
  BookOpen,
  Check,
  ChevronRight,
  CircleGauge,
  Clock3,
  Download,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  Gamepad2,
  Grid3X3,
  History,
  LayoutDashboard,
  LoaderCircle,
  Menu,
  Moon,
  MoreHorizontal,
  Pause,
  PencilLine,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Settings2,
  ShieldCheck,
  Sparkles,
  SquarePen,
  Sun,
  Trash2,
  Trophy,
  UploadCloud,
  UserRound,
  Volume2,
  VolumeX,
  X,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Session, User } from "@supabase/supabase-js";
import {
  BUILTIN_PATTERNS,
  COMPACT_CARD_PATTERN,
  DEFAULT_PATTERN,
  additionalPatternForCard,
  cardValueAtLayoutCell,
  cardContentSignature,
  deduplicateBingoCards,
  cardProgress,
  cardLayoutFor,
  createCardLayout,
  createPatternCardLayout,
  formatDuration,
  isClassicCard,
  isNumberPatternCard,
  normalizeBingoPattern,
  normalizePatternCategory,
  liveTrackingPatternsForCard,
  manualAdditionalPatternCatalog,
  patternsForCard,
  reviewExternalCard,
  selectLiveTrackingCards,
  defaultPatternPlayTargets,
  validateBingoCard,
  winningPatternsForCard,
  type AppState,
  type PatternPlayTarget,
  type AccessState,
  type BingoCard,
  type CardStatus,
  type CardLayout,
  type CardType,
  type BingoPattern,
  type Draw,
  type Game,
  type Membership,
  type Winner,
} from "@/lib/bingo";
import { parseBingoImage, type BingoSourceKind, type PdfParseProgress } from "@/lib/pdf-parser";
import { parseProMaxPackage, type ProMaxImportResult } from "@/lib/promax-package";
import { authorizationHeaders, supabase } from "@/lib/supabase-client";

type View = "dashboard" | "cards" | "patterns" | "verify" | "reports" | "memberships";
type Toast = { id: string; tone: "success" | "warning" | "error"; message: string };
type PatternFilter = "all" | "cartones" | "numeros" | "adicionales" | "sabrositos" | "inhabilitados";
type CardFilter = "all" | "5x5" | "sabrositos" | "numeros" | "adicionales";
type MembershipFilter = "all" | "active" | "inactive";
type MembershipEditDraft = {
  name: string;
  plan: Membership["plan"];
  receiptNumber: string;
  phone: string;
  contactChannel: "email" | "whatsapp";
  expiresAt: string;
  renewalNotificationsEnabled: boolean;
};
type PageSelectionDraft = { id: string; file: File; kind: BingoSourceKind; pageCount: number; selectedPages: number[]; sellerName: string; distributorName: string };
const ACCENT_THEMES = [
  { id: "lime", label: "Lima neón", color: "#d7ff3f" },
  { id: "cyan", label: "Cian eléctrico", color: "#35f2ff" },
  { id: "pink", label: "Magenta láser", color: "#ff4fd8" },
  { id: "violet", label: "Violeta neón", color: "#b46bff" },
  { id: "blue", label: "Azul plasma", color: "#4d91ff" },
  { id: "emerald", label: "Verde radioactivo", color: "#43ff91" },
  { id: "celestial-gold", label: "Dorado celestial · 36 quilates", color: "#ffd34e" },
] as const;
type AccentTheme = typeof ACCENT_THEMES[number]["id"];

const initialGrid: string[] = Array.from({ length: 25 }, (_, index) => (index === 12 ? "0" : ""));
const BINGO = ["B", "I", "N", "G", "O"];
const ADMIN_EMAIL = "byvera198@gmail.com";
const ADMIN_EMAILS = ["byvera198@gmail.com", "bveraalvear@gmail.com"];
const ADMIN_WHATSAPP = "593985280991";
const PROMAX_IMPORT_CHUNK_SIZE = 500;
const RETIRED_BUILTIN_PATTERN_IDS = new Set([
  "linea-horizontal", "linea-vertical", "diagonal-principal", "diagonal-secundaria",
  "dos-diagonales", "cuatro-esquinas", "marco", "diamante", "cruz", "piramide",
  "forma-adicional-1", "forma-adicional-3", "forma-adicional-5", "forma-adicional-9",
  "adicional-forma-3", "adicional-forma-4", "adicional-forma-5", "adicional-forma-7", "adicional-forma-9",
]);

function sortPatternsNaturally(patterns: BingoPattern[]) {
  return [...patterns].sort((left, right) =>
    left.name.localeCompare(right.name, "es", { numeric: true, sensitivity: "base" })
    || left.id.localeCompare(right.id, "es", { numeric: true, sensitivity: "base" }),
  );
}

function temporaryCardsStorageKey(email: string, gameId: string) {
  return `bingopromax:temporary-cards:v1:${email.trim().toLowerCase()}:${gameId}`;
}

function readTemporaryCards(storageKey: string): BingoCard[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "null");
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((value): BingoCard[] => {
      if (!value || typeof value !== "object") return [];
      const card = value as Partial<BingoCard>;
      if (
        typeof card.id !== "string" || !card.id ||
        typeof card.number !== "string" ||
        !Array.isArray(card.grid) || card.grid.length < 5 ||
        !card.grid.every((cell) => Number.isInteger(cell) && cell >= 0 && cell <= 90)
      ) return [];
      return [{
        ...card,
        printedNumber: typeof card.printedNumber === "string" ? card.printedNumber : "",
        serial: card.serial ?? "",
        sourceFile: card.sourceFile ?? "Importación temporal",
        sourcePage: card.sourcePage ?? 0,
        sourceCardIndex: Math.max(0, Math.round(Number(card.sourceCardIndex ?? 0))),
        status: card.status === "void" ? "void" : card.status === "inactive" ? "inactive" : "active",
        layout: cardLayoutFor(card as BingoCard),
      } as BingoCard];
    });
  } catch {
    return [];
  }
}

function cardNumberLabel(card: Pick<BingoCard, "number" | "printedNumber">) {
  const printed = card.printedNumber?.trim();
  if (!printed) return `#${card.number}`;
  return printed.startsWith("#") || /^[A-Za-z]/.test(printed)
    ? printed
    : `#${printed}`;
}

const CARD_TYPE_OPTIONS: Array<{ value: CardType; label: string }> = [
  { value: "classic-5x5", label: "Tradicional 5×5" },
  { value: "linea-5", label: "Línea de 5 números" },
  { value: "loco-10", label: "Llena el loco (10 números)" },
  { value: "loco-11", label: "Llena el loco (11 números)" },
  { value: "yapa-3x3", label: "Yapa 3×3" },
  { value: "sabrosito-5", label: "Sabrosito (5 números)" },
  { value: "eche-leche-7", label: "Eche leche (7 números)" },
  { value: "bom-bom-8", label: "Bom bom bum (8 números)" },
  { value: "keke-keke-6", label: "Keke Keke (6 números)" },
  { value: "avion-9", label: "Avión (9 números)" },
  { value: "flecha-9", label: "Flecha (9 números)" },
  { value: "espada-7", label: "Espada (7 números)" },
  { value: "pesa-7", label: "Pesa (7 números)" },
  { value: "rombo-8", label: "Rombo (8 números)" },
  { value: "bomba-8", label: "Bomba (8 números)" },
  { value: "custom", label: "Estructura personalizada" },
];

type CardEditorSelection = CardType | `pattern:${string}`;
const CARD_EDITOR_PATTERN_OPTIONS = BUILTIN_PATTERNS
  .filter((pattern) => pattern.category === "Juegos adicionales" || pattern.category === "Números")
  .sort((a, b) => a.name.localeCompare(b.name, "es"));
function cardEditorSelection(card: BingoCard): CardEditorSelection {
  const layout = cardLayoutFor(card);
  if (layout.type !== "custom") return layout.type;
  const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("es").replace(/[^a-z0-9]+/g, "");
  const indexes = layout.cells.map((cell) => cell.row * layout.columns + cell.column).sort((a, b) => a - b);
  const match = CARD_EDITOR_PATTERN_OPTIONS.find((pattern) => {
    const patternIndexes = [...pattern.cells].sort((a, b) => a - b);
    return normalize(pattern.name) === normalize(layout.name) ||
      (patternIndexes.length === indexes.length && patternIndexes.every((index, position) => index === indexes[position]));
  });
  return match ? `pattern:${match.id}` : "custom";
}

type CardEditorMode = "import" | "saved";

function resizeCardGrid(grid: number[], size: number, type: CardType) {
  return Array.from({ length: size }, (_, index) => {
    if (type === "classic-5x5" && index === 12) return grid[index] === 0 ? 0 : grid[index] ?? 0;
    return grid[index] && grid[index] > 0 ? grid[index] : 0;
  });
}

function cardFilterFor(card: BingoCard): Exclude<CardFilter, "all"> {
  const layout = cardLayoutFor(card);
  const layoutType = String(layout.type ?? "").toLowerCase();
  if (layoutType.includes("sabrosito")) return "sabrositos";
  const additional = additionalPatternForCard(card);
  if (additional) return "adicionales";
  if (isClassicCard(card)) return "5x5";
  // Number sheets are imported as sparse custom layouts (their grid contains
  // only the occupied cells), so they cannot be identified by grid length.
  // Use the canonical layout name as the classification source and keep the
  // numbered glyphs out of the generic additional-games filter.
  const layoutName = String(layout.name ?? "").trim().toLocaleLowerCase("es");
  if (
    /^n[uú]mero\s+[1-9]\b/.test(layoutName) ||
    (card.grid.length !== 5 && /^forma\s+(?:(?:adicional\s*#?\s*)?[1359]|[+=])(?:\b|$)/.test(layoutName))
  ) {
    return "numeros";
  }
  return "adicionales";
}

function cardEditorCanvas(card: BingoCard) {
  const layout = cardLayoutFor(card);
  if (card.grid.length === 25) return Array.from({ length: 25 }, (_, index) => card.grid[index] ?? 0);
  const canvas = Array.from({ length: 25 }, () => 0);
  layout.cells.forEach((cell, index) => {
    const position = cell.row * 5 + cell.column;
    if (position >= 0 && position < canvas.length) canvas[position] = card.grid[index] ?? 0;
  });
  return canvas;
}

function cardGridForLayout(canvas: number[], layout: CardLayout) {
  if (layout.type === "classic-5x5" || (layout.rows === 5 && layout.columns === 5)) {
    return Array.from({ length: 25 }, (_, index) => canvas[index] ?? 0);
  }
  return layout.cells.map((cell) => canvas[cell.row * 5 + cell.column] ?? 0);
}

function focusFirstCardNumber(gridId: string) {
  window.requestAnimationFrame(() => {
    document.getElementById(gridId)?.querySelector<HTMLInputElement>('input:not(:disabled)')?.focus();
  });
}

function deviceId() {
  const key = "bingo-device-id";
  let id = localStorage.getItem(key);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(key, id);
  }
  return id;
}

async function api<T>(body: Record<string, unknown>): Promise<T> {
  const authorization = await authorizationHeaders();
  const response = await fetch("/api/state", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-device-id": deviceId(),
      ...authorization,
    },
    body: JSON.stringify(body),
  });
  const payload = (await response.json()) as T & { error?: string };
  if (!response.ok) throw new Error(payload.error || "No se pudo completar la operación.");
  return payload;
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

function StatCard({
  label,
  value,
  detail,
  icon: Icon,
  accent = "lime",
}: {
  label: string;
  value: string | number;
  detail: string;
  icon: typeof Activity;
  accent?: "lime" | "mint" | "amber" | "blue";
}) {
  return (
    <article className={`stat-card stat-${accent}`}>
      <div className="stat-top">
        <span className="stat-icon"><Icon size={18} /></span>
        <span className="live-dot"><i /> En vivo</span>
      </div>
      <strong>{value}</strong>
      <span>{label}</span>
      <small>{detail}</small>
    </article>
  );
}

function BingoGrid({
  grid,
  layout,
  called,
  pattern,
  compact = false,
  editable = false,
  selected = [],
  showPending = true,
  onCellClick,
}: {
  grid?: number[];
  layout?: CardLayout;
  called?: Set<number>;
  pattern?: BingoPattern;
  compact?: boolean;
  editable?: boolean;
  selected?: number[];
  showPending?: boolean;
  onCellClick?: (index: number) => void;
}) {
  if (grid?.length === 5 && (!layout || layout.type === "sabrosito-5")) {
    return (
      <div className={`compact-card-grid ${compact ? "compact" : ""} ${showPending ? "" : "hide-pending"}`}>
        <span className="compact-card-title">SABROSITO</span>
        <div className="compact-number-grid">
          {grid.map((value, index) => {
            const marked = Boolean(called?.has(value));
            return (
              <button
                aria-label={`Número ${value}`}
                className={`bingo-cell target ${marked ? "marked" : ""}`}
                disabled
                key={`${index}-${value}`}
                style={compact ? { fontSize: "clamp(16px, 7.2cqw, 25px)", fontWeight: 750, lineHeight: 1 } : undefined}
                type="button"
              >
                {value}
              </button>
            );
          })}
        </div>
      </div>
    );
  }
  if (layout && layout.type !== "classic-5x5") {
    return (
      <div
        className={`variable-card-grid ${layout.cellShape ? `cell-${layout.cellShape}` : ""} ${compact ? "compact" : ""} ${showPending ? "" : "hide-pending"}`}
        style={{ gridTemplateColumns: `repeat(${layout.columns}, minmax(0, 1fr))` }}
      >
        {layout.cells.map((cell, index) => {
          const value = grid ? cardValueAtLayoutCell(grid, layout, index) : 0;
          const marked = Boolean(called?.has(value));
          const target = Boolean(pattern?.cells.includes(index) || selected.includes(index));
          return (
            <button
              aria-label={`Casilla ${index + 1}`}
              className={`bingo-cell ${marked ? "marked" : ""} ${target ? "target" : ""}`}
              disabled={!editable}
              key={index}
              onClick={() => onCellClick?.(index)}
              style={{
                gridColumn: cell.column + 1,
                gridRow: cell.row + 1,
                ...(compact ? { fontSize: "clamp(16px, 7.2cqw, 25px)", fontWeight: 750, lineHeight: 1 } : {}),
              }}
              type="button"
            >
              {editable ? (selected.includes(index) ? <Check size={16} /> : "") : value > 0 ? value : "?"}
            </button>
          );
        })}
      </div>
    );
  }
  return (
    <div className={`bingo-grid ${compact ? "compact" : ""} ${editable ? "editable" : ""} ${showPending ? "" : "hide-pending"}`}>
      {BINGO.map((letter) => <span className="bingo-head" key={letter}>{letter}</span>)}
      {Array.from({ length: 25 }, (_, index) => {
        const value = grid?.[index] ?? index + 1;
        const isFree = grid?.[index] === 0;
        const marked = Boolean(isFree || (grid && called?.has(value)));
        const target = Boolean(pattern?.cells.includes(index) || selected.includes(index));
        return (
          <button
            className={`bingo-cell ${isFree ? "free" : ""} ${marked ? "marked" : ""} ${target ? "target" : ""}`}
            disabled={!editable}
            key={index}
            onClick={() => onCellClick?.(index)}
            style={compact ? { fontSize: isFree ? "clamp(11px, 4.2cqw, 15px)" : "clamp(16px, 7.2cqw, 25px)", fontWeight: 750, lineHeight: 1 } : undefined}
            type="button"
            aria-label={editable ? `Casilla ${index + 1}` : isFree ? "Casilla libre" : `Número ${value}`}
          >
            {editable ? (selected.includes(index) ? <Check size={16} /> : "") : isFree ? "LIBRE" : value}
          </button>
        );
      })}
    </div>
  );
}

function nearestPatternForCard(
  card: BingoCard,
  called: Set<number>,
  patterns: BingoPattern[],
  wins: Winner[] = [],
) {
  const applicablePatterns = patternsForCard(card, patterns);
  const wonPatternIds = new Set(wins.map((winner) => winner.patternId));
  const pendingPatterns = applicablePatterns.filter(
    (pattern) => !wonPatternIds.has(pattern.id),
  );
  const progressOptions = (pendingPatterns.length
    ? pendingPatterns
    : applicablePatterns
  ).map((pattern) => ({
    pattern,
    progress: cardProgress(card, called, pattern),
  }));
  return (
    progressOptions.sort(
      (a, b) => b.progress.progress - a.progress.progress,
    )[0] ?? {
      pattern: applicablePatterns[0] ?? DEFAULT_PATTERN,
      progress: { completed: 0, total: 0, progress: 0 },
    }
  );
}

function CardPreview({
  card,
  called,
  patterns,
  precomputedNearest,
  wins = [],
  selected = false,
  onSelect,
  onToggleStatus,
  onDelete,
  onEdit,
  showCalled = true,
  showPattern = true,
  showPending = true,
}: {
  card: BingoCard;
  called: Set<number>;
  patterns: BingoPattern[];
  precomputedNearest?: ReturnType<typeof nearestPatternForCard>;
  wins?: Winner[];
  selected?: boolean;
  onSelect?: (cardId: string) => void;
  onToggleStatus?: (card: BingoCard) => void;
  onDelete?: (card: BingoCard) => void;
  onEdit?: (card: BingoCard) => void;
  showCalled?: boolean;
  showPattern?: boolean;
  showPending?: boolean;
}) {
  const wonPatternIds = new Set(wins.map((winner) => winner.patternId));
  const nearest = precomputedNearest ?? nearestPatternForCard(card, called, patterns, wins);
  const nearestIsNumberTen = /^(?:n[uú]mero\s*)?10$/i.test(nearest.pattern.name.trim());
  return (
    <article className={`ticket ${card.status === "void" ? "ticket-void" : card.status === "inactive" ? "ticket-inactive" : ""} ${selected ? "ticket-selected" : ""}`}>
      <header>
        <div>
          <small className="ticket-origin" title={card.sourceFile || "Ingreso manual"}>{card.sourceFile || "Ingreso manual"}</small>
          {(card.sourceSeller || card.sourceDistributor) && <small className="ticket-origin-meta">{[card.sourceSeller && `Vendedor: ${card.sourceSeller}`, card.sourceDistributor && `Distribuidor: ${card.sourceDistributor}`].filter(Boolean).join(" · ")}</small>}
          <span>Número del cartón</span>
          <strong className="ticket-number" title={`ID interno: ${card.number}`}>{cardNumberLabel(card)}</strong>
          <small className="ticket-page">{card.sourcePage ? `Pág. ${card.sourcePage}` : "Sin página"}{card.sourceCardIndex ? ` · C${card.sourceCardIndex}` : ""}</small>
        </div>
        <div className="ticket-actions">
          {onSelect && <label className="ticket-select" title={`Seleccionar cartón ${card.number}`}><input aria-label={`Seleccionar cartón ${card.number}`} checked={selected} onChange={() => onSelect(card.id)} type="checkbox" /><span>Seleccionar</span></label>}
          {onEdit && (
            <button className="icon-button small" title="Editar cartón" type="button" onClick={() => onEdit(card)}>
              <PencilLine size={15} />
            </button>
          )}
          {onToggleStatus && <button className="icon-button small" title={card.status === "active" ? "Anular cartón" : "Reactivar cartón"} type="button" onClick={() => onToggleStatus(card)}>
            <MoreHorizontal size={17} />
          </button>}
          {onDelete && (
            <button className="icon-button small danger-button" title="Eliminar cartón" type="button" onClick={() => onDelete(card)}>
              <Trash2 size={15} />
            </button>
          )}
        </div>
      </header>
      {wins.length > 0 && (
        <div className="ticket-wins">
          <Trophy size={12} />
          <span>Ganó {wins.map((winner) => winner.patternName).join(", ")}</span>
          <b>Sigue activo</b>
        </div>
      )}
      <BingoGrid
        grid={card.grid}
        layout={cardLayoutFor(card)}
        called={showCalled ? called : new Set<number>()}
        pattern={showPattern ? nearest.pattern : undefined}
        compact
        showPending={showPending}
      />
      <div className="ticket-next-pattern">
        <span>{wonPatternIds.size ? "Siguiente" : "Más cerca"}</span>
        <b className={nearestIsNumberTen ? "ticket-next-pattern-number-10" : undefined}>{nearest.pattern.name}</b>
      </div>
      <div className="ticket-progress">
        <span><i style={{ width: `${Math.round(nearest.progress.progress * 100)}%` }} /></span>
        <b>{Math.round(nearest.progress.progress * 100)}%</b>
      </div>
      <footer>
        <span>{card.sourceFile}</span>
        <span>{card.sourcePage ? `Pág. ${card.sourcePage}${card.sourceCardIndex ? ` · C${card.sourceCardIndex}` : ""}` : "Manual"}</span>
      </footer>
      {card.status === "void" && <div className="void-stamp">ANULADO</div>}
      {card.status === "inactive" && <div className="inactive-stamp">INHABILITADO</div>}
    </article>
  );
}

function PatternMini({ pattern }: { pattern: BingoPattern }) {
  return (
    <div className="pattern-mini" style={{ "--pattern-color": pattern.color } as React.CSSProperties}>
      {Array.from({ length: 25 }, (_, index) => (
        <i className={pattern.cells.includes(index) ? "on" : ""} key={index} />
      ))}
    </div>
  );
}

function EmptyState({
  icon: Icon,
  title,
  text,
  action,
}: {
  icon: typeof Activity;
  title: string;
  text: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="empty-state">
      <span><Icon size={25} /></span>
      <strong>{title}</strong>
      <p>{text}</p>
      {action}
    </div>
  );
}

function GameDuration({ startedAt }: { startedAt?: string | null }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!startedAt) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [startedAt]);
  const elapsed = startedAt
    ? Math.max(0, Math.floor((now - new Date(startedAt).getTime()) / 1000))
    : 0;
  return <>{formatDuration(elapsed)}</>;
}

function CardPhotoReview({
  called,
  patterns,
  gameName,
}: {
  called: Set<number>;
  patterns: BingoPattern[];
  gameName: string;
}) {
  const [card, setCard] = useState<BingoCard | null>(null);
  const [candidates, setCandidates] = useState<BingoCard[]>([]);
  const [fileName, setFileName] = useState("");
  const [imageUrl, setImageUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => () => {
    if (imageUrl) URL.revokeObjectURL(imageUrl);
  }, [imageUrl]);

  const chooseImage = async (file?: File) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setMessage("Selecciona una imagen JPG o PNG del cartón.");
      return;
    }
    setBusy(true);
    setMessage("");
    setProgress("Preparando y limpiando la captura para lectura local…");
    setCard(null);
    setCandidates([]);
    setFileName(file.name);
    setImageUrl(URL.createObjectURL(file));
    try {
      const result = await parseBingoImage(file, (update) => setProgress(`${update.stage} · ${update.percent}%`));
      if (!result.cards.length) {
        setMessage(result.warnings.join(" ") || "No se encontró un cartón completo. Prueba con una foto más clara y de frente.");
        return;
      }
      setCandidates(result.cards.map((item) => ({ ...item, status: "active" as const })));
      const candidate = result.cards
        .slice()
        .sort((a, b) => b.grid.filter((value) => value > 0).length - a.grid.filter((value) => value > 0).length)[0];
      setCard({ ...candidate, status: "active" });
      setMessage(result.cards.length > 1 ? `Se detectaron ${result.cards.length} tablas; se eligió la de lectura más completa. Verifica que corresponda a la foto.` : "Cartón detectado. Revisa las casillas antes de confirmar el resultado.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "No se pudo leer la captura.");
    } finally {
      setBusy(false);
      setProgress("");
    }
  };

  const layout = card ? cardLayoutFor(card) : null;
  const review = card ? reviewExternalCard(card, called, patterns) : null;
  const confirmRead = () => {
    if (!card) return;
    setCard({ ...card, reviewStatus: "ready", reviewNotes: [] });
  };
  const downloadReport = () => {
    if (!card || !review) return;
    const resultText = review.needsReview
      ? "RESULTADO: REQUIERE REVISIÓN MANUAL. No se declara ganador porque hay números no confirmados o errores de validación."
      : review.winningPatterns.length
        ? `RESULTADO: GANADOR. Patrón(es) completado(s): ${review.winningPatterns.map((item) => item.name).join(", ")}.`
        : "RESULTADO: NO GANADOR. El cartón no completa ningún patrón activo con las bolillas registradas.";
    const closest = review.progress[0];
    const report = [
      "BINGO CONTROL PRO · INFORME DE REVISIÓN DE CARTÓN",
      `Partida: ${gameName}`,
      `Fecha de revisión: ${new Date().toLocaleString("es-EC")}`,
      `Imagen: ${fileName}`,
      `Bolillas sorteadas: ${called.size}`,
      `Números leídos: ${card.grid.filter((value) => value > 0).join(", ")}`,
      resultText,
      closest ? `Patrón más cercano: ${closest.pattern.name} · ${closest.progress.completed}/${closest.progress.total} (${Math.round(closest.progress.progress * 100)}%).` : "No hay patrones activos compatibles con este tipo de cartón.",
      ...review.validationErrors.map((item) => `Validación: ${item}`),
      ...review.reviewNotes.map((item) => `OCR: ${item}`),
      "Este informe compara únicamente las bolillas y patrones guardados en la partida actual.",
    ].join("\n");
    const blobUrl = URL.createObjectURL(new Blob([report], { type: "text/plain;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = blobUrl;
    link.download = `revision-carton-${Date.now()}.txt`;
    link.click();
    URL.revokeObjectURL(blobUrl);
  };

  return (
    <motion.div animate={{ opacity: 1, y: 0 }} className="view-stack" initial={{ opacity: 0, y: 8 }}>
      <div className="section-heading">
        <div><span className="eyebrow">VALIDACIÓN INDEPENDIENTE</span><h2>Revisar cartón de otro jugador</h2><p>Sube una foto; la lectura se realiza en este dispositivo y se compara con las bolillas y los patrones activos de la partida.</p></div>
      </div>
      <section className="panel photo-review-panel">
        <div className="panel-heading"><div><span className="eyebrow"><FileCheck2 size={13} /> CONTROL DE BINGO</span><h3>Captura del cartón</h3></div><span className="secure-badge"><ShieldCheck size={14} /> Solo lectura · no altera la partida</span></div>
        <div className="photo-review-body">
          <label className={`upload-zone photo-review-upload ${busy ? "processing" : ""}`}>
            <span className="upload-icon"><UploadCloud size={24} /></span>
            <span><strong>{busy ? "Analizando la imagen…" : "Sube la captura del cartón"}</strong><p>{busy ? progress : "JPG o PNG · procura que se vean las 25 casillas y que la foto esté de frente."}</p></span>
            <span className="secondary-button compact">{busy ? <LoaderCircle className="spin" size={16} /> : <UploadCloud size={16} />}{busy ? "Procesando" : "Seleccionar imagen"}</span>
            <input accept="image/png,image/jpeg" className="visually-hidden" disabled={busy} onChange={(event) => void chooseImage(event.target.files?.[0])} type="file" />
          </label>
          {message && <div className={`photo-review-message ${card ? "" : "warning"}`}><AlertTriangle size={16} />{message}</div>}
          {card && layout && review && (
            <div className="photo-review-result">
              <div className="photo-review-image"><img alt="Captura cargada para revisión" src={imageUrl} /><small>{fileName}</small></div>
              <div className="photo-review-analysis">
                {candidates.length > 1 && <label className="photo-review-candidate">Cartón detectado<select onChange={(event) => {
                  const selected = candidates.find((item) => item.id === event.target.value);
                  if (selected) setCard({ ...selected, status: "active" });
                }} value={card.id}>{candidates.map((item, index) => <option key={item.id} value={item.id}>Opción {index + 1} · {item.grid.filter((value) => value > 0).length} números legibles</option>)}</select></label>}
                <div className={`photo-review-verdict ${review.needsReview ? "pending" : review.winningPatterns.length ? "winner" : "not-winner"}`}>
                  <span className="eyebrow">RESULTADO DE LA REVISIÓN</span>
                  <strong>{review.needsReview ? "REQUIERE REVISIÓN" : review.winningPatterns.length ? "CARTÓN GANADOR" : "NO ES GANADOR"}</strong>
                  <p>{review.needsReview ? "No declaramos un resultado hasta confirmar números dudosos o corregir errores." : review.winningPatterns.length ? `Completa ${review.winningPatterns.map((pattern) => pattern.name).join(", ")}.` : "Con las bolillas actuales no se completa ningún patrón activo aplicable."}</p>
                </div>
                <div className="photo-review-numbers">
                  <div><strong>Números reconocidos</strong><small>Puedes corregir una lectura antes de confirmar.</small></div>
                  <div className={`photo-review-number-grid ${layout.type !== "classic-5x5" ? "sparse" : ""}`} style={layout.type !== "classic-5x5" ? { gridTemplateColumns: `repeat(${layout.columns}, minmax(0, 1fr))` } : undefined}>
                    {layout.cells.map((cell, index) => {
                      const value = card.grid[index] ?? 0;
                      const isFree = layout.type === "classic-5x5" && index === 12 && value === 0;
                      return <input aria-label={`Número de casilla ${index + 1}`} disabled={isFree} key={`${cell.row}-${cell.column}-${index}`} max="75" min="1" onChange={(event) => {
                        const parsed = Number(event.target.value);
                        setCard((current) => current ? { ...current, grid: current.grid.map((item, cellIndex) => cellIndex === index ? (event.target.value ? parsed : -1) : item) } : current);
                      }} placeholder={isFree ? "LIBRE" : "?"} style={layout.type !== "classic-5x5" ? { gridColumn: cell.column + 1, gridRow: cell.row + 1 } : undefined} type="number" value={value > 0 ? value : ""} />;
                    })}
                  </div>
                  {(review.validationErrors.length > 0 || review.reviewNotes.length > 0) && <div className="photo-review-notes">{[...review.validationErrors, ...review.reviewNotes].map((note) => <small key={note}><AlertTriangle size={12} />{note}</small>)}</div>}
                  {(review.reviewNotes.length > 0 || card.reviewStatus === "needs-review") && <button className="secondary-button" onClick={confirmRead} type="button"><Check size={15} /> Confirmé visualmente los números</button>}
                </div>
                <div className="photo-review-summary">
                  <span><strong>{called.size}</strong> bolillas sorteadas</span>
                  <span><strong>{patterns.length}</strong> patrones activos</span>
                  {review.progress[0] && <span><strong>{review.progress[0].progress.completed}/{review.progress[0].progress.total}</strong> · más cercano: {review.progress[0].pattern.name}</span>}
                </div>
                <button className="primary-button" disabled={busy} onClick={downloadReport} type="button"><Download size={16} /> Descargar informe de revisión</button>
              </div>
            </div>
          )}
        </div>
      </section>
    </motion.div>
  );
}

export default function GameConsole() {
  const [state, setState] = useState<AppState | null>(null);
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authMode, setAuthMode] = useState<"login" | "register" | "recover" | "update">("login");
  const [authName, setAuthName] = useState("");
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authMessage, setAuthMessage] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [demoMode, setDemoMode] = useState(false);
  const [access, setAccess] = useState<AccessState | null>(null);
  const [view, setView] = useState<View>("dashboard");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [ballInput, setBallInput] = useState("");
  const [ballBoardOpen, setBallBoardOpen] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [patternOpen, setPatternOpen] = useState(false);
  const [gameOpen, setGameOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [newGamePromptOpen, setNewGamePromptOpen] = useState(false);
  const [creatingNewGame, setCreatingNewGame] = useState(false);
  const [winnerModal, setWinnerModal] = useState<Winner[]>([]);
  const [search, setSearch] = useState("");
  const [cardFilter, setCardFilter] = useState<CardFilter>("all");
  const [selectedCardIds, setSelectedCardIds] = useState<string[]>([]);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [theme, setTheme] = useState<"dark" | "light">(() =>
    typeof window !== "undefined" && localStorage.getItem("bingo-theme") === "light" ? "light" : "dark",
  );
  const [accentTheme, setAccentTheme] = useState<AccentTheme>(() => {
    if (typeof window === "undefined") return "lime";
    const saved = localStorage.getItem("bingo-accent-theme");
    return ACCENT_THEMES.some((option) => option.id === saved) ? saved as AccentTheme : "lime";
  });
  const [sound, setSound] = useState(() =>
    typeof window === "undefined" || localStorage.getItem("bingo-sound") !== "off",
  );
  const [processingFiles, setProcessingFiles] = useState(false);
  const [preparingPageSelection, setPreparingPageSelection] = useState(false);
  const [pageSelectionOpen, setPageSelectionOpen] = useState(false);
  const [pageSelectionDrafts, setPageSelectionDrafts] = useState<PageSelectionDraft[]>([]);
  const [pdfProgress, setPdfProgress] = useState<(PdfParseProgress & { file: string }) | null>(null);
  const [importWarnings, setImportWarnings] = useState<string[]>([]);
  const [importDrafts, setImportDrafts] = useState<BingoCard[]>([]);
  const [importPages, setImportPages] = useState(0);
  const [importReviewOpen, setImportReviewOpen] = useState(false);
  const [proMaxImport, setProMaxImport] = useState<ProMaxImportResult | null>(null);
  const [proMaxImportBusy, setProMaxImportBusy] = useState(false);
  const [proMaxImportProgress, setProMaxImportProgress] = useState<{ completed: number; total: number } | null>(null);
  const [syncProMaxPatterns, setSyncProMaxPatterns] = useState(true);
  const [cardEditorMode, setCardEditorMode] = useState<CardEditorMode>("saved");
  const [cardDraft, setCardDraft] = useState<BingoCard | null>(null);
  const [editingCardShape, setEditingCardShape] = useState(false);
  const [manualNumber, setManualNumber] = useState("");
  const [manualSerial, setManualSerial] = useState("");
  const [manualSourceFile, setManualSourceFile] = useState("");
  const [manualSourcePage, setManualSourcePage] = useState("");
  const [manualGrid, setManualGrid] = useState(initialGrid);
  const [manualCardKind, setManualCardKind] = useState<"classic" | "additional" | "numbers">("classic");
  const [manualAdditionalPatternId, setManualAdditionalPatternId] = useState("");
  const [manualNumberPatternId, setManualNumberPatternId] = useState("");
  const [manualFreeName, setManualFreeName] = useState("");
  const [manualFreeCells, setManualFreeCells] = useState<number[]>([]);
  const [manualDesigning, setManualDesigning] = useState(false);
  const [patternName, setPatternName] = useState("");
  const [patternDescription, setPatternDescription] = useState("");
  const [patternCells, setPatternCells] = useState<number[]>([10, 11, 12, 13, 14]);
  const [patternColor, setPatternColor] = useState("#d7ff3f");
  const [editingPattern, setEditingPattern] = useState<BingoPattern | null>(null);
  const [selectedPatternIds, setSelectedPatternIds] = useState<string[]>([]);
  const [patternFilter, setPatternFilter] = useState<PatternFilter>("all");
  const [patternLimit, setPatternLimit] = useState(60);
  const [publishingPatternDefaults, setPublishingPatternDefaults] = useState(false);
  const [gameDraft, setGameDraft] = useState({ name: "", date: "", prize: "", notes: "" });
  const [membershipName, setMembershipName] = useState("");
  const [membershipPlan, setMembershipPlan] = useState<Membership["plan"]>("monthly");
  const [membershipReceipt, setMembershipReceipt] = useState("");
  const [membershipProofFile, setMembershipProofFile] = useState<File | null>(null);
  const [membershipComposerOpened, setMembershipComposerOpened] = useState(false);
  const [membershipProofSent, setMembershipProofSent] = useState(false);
  const [membershipRetry, setMembershipRetry] = useState(false);
  const [membershipRequestError, setMembershipRequestError] = useState("");
  const [membershipRequestBusy, setMembershipRequestBusy] = useState(false);
  const [membershipPhone, setMembershipPhone] = useState("");
  const [membershipChannel, setMembershipChannel] = useState<"email" | "whatsapp">("whatsapp");
  const [membershipFilter, setMembershipFilter] = useState<MembershipFilter>("all");
  const [editingMembership, setEditingMembership] = useState<Membership | null>(null);
  const [membershipEditDraft, setMembershipEditDraft] = useState<MembershipEditDraft>({ name: "", plan: "monthly", receiptNumber: "", phone: "", contactChannel: "email", expiresAt: "", renewalNotificationsEnabled: true });
  const [membershipEditBusy, setMembershipEditBusy] = useState(false);
  const [cardLayers, setCardLayers] = useState({ called: true, pattern: true, pending: true });
  const [temporaryCardsRevision, setTemporaryCardsRevision] = useState(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const proMaxFileInputRef = useRef<HTMLInputElement>(null);
  const temporaryCardsRef = useRef(new Map<string, BingoCard>());
  const temporaryGameIdRef = useRef<string | null>(null);
  const temporaryOwnerEmailRef = useRef<string | null>(null);
  const temporaryStorageKeyRef = useRef<string | null>(null);
  const refreshInFlightRef = useRef(false);
  const lastServerSnapshotRef = useRef<string | null>(null);
  const sessionRef = useRef<Session | null>(null);

  const notify = useCallback((message: string, tone: Toast["tone"] = "success") => {
    const id = crypto.randomUUID();
    setToasts((current) => [...current, { id, message, tone }]);
    window.setTimeout(() => setToasts((current) => current.filter((toast) => toast.id !== id)), 4200);
  }, []);
  const markTemporaryCardsChanged = useCallback(() => {
    setTemporaryCardsRevision((revision) => revision + 1);
  }, []);

  const refresh = useCallback(async (silent = false) => {
    if (refreshInFlightRef.current) return;
    refreshInFlightRef.current = true;
    if (!silent) {
      setLoading(true);
      setError("");
    }
    try {
      // Reuse the session captured by Supabase's bootstrap/auth event. Calling
      // getSession again here can wait behind a browser-wide auth lock held by
      // another tab, leaving the app on the splash screen indefinitely.
      const session = sessionRef.current;
      const headers: Record<string, string> = { "x-device-id": deviceId() };
      if (session) headers.Authorization = `Bearer ${session.access_token}`;
      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 15000);
      let response: Response;
      try {
        response = await fetch("/api/state", {
          cache: "no-store",
          headers,
          signal: controller.signal,
        });
      } finally {
        window.clearTimeout(timeoutId);
      }
      const payload = (await response.json()) as AppState & { error?: string; access?: AccessState };
      if (response.status === 403 && payload.access) {
        lastServerSnapshotRef.current = null;
        setAccess(payload.access);
        setDemoMode(false);
        setState(null);
        return;
      }
      if (!response.ok) throw new Error(payload.error || "No se pudo abrir la partida.");
      const serverSnapshot = JSON.stringify(payload);
      if (lastServerSnapshotRef.current === serverSnapshot) return;
      const ownerEmail = (payload.access?.email ?? "").trim().toLowerCase();
      const storageKey = temporaryCardsStorageKey(ownerEmail, payload.game.id);
      const identityChanged =
        temporaryGameIdRef.current !== payload.game.id ||
        temporaryOwnerEmailRef.current !== ownerEmail;
      if (identityChanged) {
        if (
          temporaryStorageKeyRef.current &&
          temporaryOwnerEmailRef.current === ownerEmail &&
          temporaryGameIdRef.current !== payload.game.id
        ) {
          localStorage.removeItem(temporaryStorageKeyRef.current);
        }
        temporaryCardsRef.current.clear();
        temporaryGameIdRef.current = payload.game.id;
        temporaryOwnerEmailRef.current = ownerEmail;
        temporaryStorageKeyRef.current = storageKey;
        if (payload.game.status !== "finished") {
          for (const card of readTemporaryCards(storageKey)) temporaryCardsRef.current.set(card.id, card);
        } else {
          localStorage.removeItem(storageKey);
        }
      } else if (payload.game.status === "finished") {
        temporaryCardsRef.current.clear();
        localStorage.removeItem(storageKey);
      }
      const savedCardIds = new Set(payload.cards.map((card) => card.id));
      const temporaryCards = deduplicateBingoCards(
        [...temporaryCardsRef.current.values()].filter((card) => !savedCardIds.has(card.id)),
        payload.cards,
      ).cards;
      temporaryCardsRef.current = new Map(temporaryCards.map((card) => [card.id, card]));
      setState({ ...payload, cards: [...payload.cards, ...temporaryCards] });
      setAccess(payload.access);
      setDemoMode(Boolean(payload.access.membershipRequired));
      lastServerSnapshotRef.current = serverSnapshot;
      if (!silent) {
        setGameDraft({
          name: payload.game.name,
          date: payload.game.date,
          prize: payload.game.prize,
          notes: payload.game.notes,
        });
      }
    } catch (caught) {
      if (!silent) {
        setError(
          caught instanceof DOMException && caught.name === "AbortError"
            ? "El servidor tardó demasiado en responder. Revisa tu conexión y vuelve a intentar."
            : caught instanceof Error ? caught.message : "No se pudo abrir la partida.",
        );
      }
    } finally {
      refreshInFlightRef.current = false;
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const scrollPageWithArrowKeys = (event: KeyboardEvent) => {
      if ((event.key !== "ArrowUp" && event.key !== "ArrowDown") || event.altKey || event.ctrlKey || event.metaKey) return;
      const target = event.target;
      if (target instanceof HTMLElement && (
        target.isContentEditable ||
        target.closest('[contenteditable="true"], input, textarea, select, [role="textbox"]')
      )) return;

      event.preventDefault();
      window.scrollBy({ top: event.key === "ArrowDown" ? 90 : -90, behavior: "smooth" });
    };

    window.addEventListener("keydown", scrollPageWithArrowKeys);
    return () => window.removeEventListener("keydown", scrollPageWithArrowKeys);
  }, []);

  const temporaryStateGameId = state?.game.id;
  const temporaryStateGameStatus = state?.game.status;
  const temporaryStateOwnerEmail = state?.access?.email;

  useEffect(() => {
    if (!temporaryStateGameId) return;
    const storageKey = temporaryCardsStorageKey(temporaryStateOwnerEmail ?? "", temporaryStateGameId);
    const temporaryIds = new Set(temporaryCardsRef.current.keys());
    if (temporaryStateGameStatus === "finished") {
      localStorage.removeItem(storageKey);
      temporaryCardsRef.current.clear();
      if (temporaryIds.size) setState((current) => current
        ? { ...current, cards: current.cards.filter((card) => !temporaryIds.has(card.id)) }
        : current);
      return;
    }
    try {
      const temporaryCards = [...temporaryCardsRef.current.values()];
      if (temporaryCards.length) localStorage.setItem(storageKey, JSON.stringify(temporaryCards));
      else localStorage.removeItem(storageKey);
    } catch {
      // Local cache is best-effort; the PDFs themselves are never stored.
    }
  }, [temporaryCardsRevision, temporaryStateGameId, temporaryStateGameStatus, temporaryStateOwnerEmail]);

  const submitAuth = async () => {
    if (!authEmail.trim() && authMode !== "update") {
      setAuthMessage("Escribe un correo válido.");
      return;
    }
    if ((authMode === "login" || authMode === "register" || authMode === "update") && authPassword.length < 8) {
      setAuthMessage("La contraseña debe tener al menos 8 caracteres.");
      return;
    }
    setAuthBusy(true);
    setAuthMessage("");
    try {
      if (authMode === "login") {
        const { error: authError } = await supabase.auth.signInWithPassword({
          email: authEmail.trim(),
          password: authPassword,
        });
        if (authError) throw authError;
      } else if (authMode === "register") {
        if (!authName.trim()) throw new Error("Escribe tu nombre completo.");
        const domain = authEmail.trim().toLowerCase().split("@").pop() || "";
        if (["mailinator.com", "10minutemail.com", "guerrillamail.com", "tempmail.com", "yopmail.com", "sharklasers.com", "getnada.com", "emailondeck.com", "trashmail.com"].includes(domain)) throw new Error("Usa tu correo personal real; no se aceptan correos temporales.");
        const { error: authError } = await supabase.auth.signUp({
          email: authEmail.trim(),
          password: authPassword,
          options: {
            emailRedirectTo: window.location.origin,
            data: { name: authName.trim() },
          },
        });
        if (authError) throw authError;
        setAuthMessage("Revisa tu correo para confirmar la cuenta. Después podrás solicitar la aprobación del administrador.");
      } else if (authMode === "recover") {
        const { error: authError } = await supabase.auth.resetPasswordForEmail(
          authEmail.trim(),
          { redirectTo: `${window.location.origin}/?mode=reset` },
        );
        if (authError) throw authError;
        setAuthMessage("Enviamos las instrucciones de recuperación a tu correo.");
      } else {
        const { error: authError } = await supabase.auth.updateUser({
          password: authPassword,
        });
        if (authError) throw authError;
        setAuthMode("login");
        setAuthMessage("Contraseña guardada correctamente.");
      }
    } catch (caught) {
      setAuthMessage(caught instanceof Error ? caught.message : "No se pudo completar el acceso.");
    } finally {
      setAuthBusy(false);
    }
  };

  const signInWithGoogle = async () => {
    setAuthBusy(true);
    setAuthMessage("");
    const { error: authError } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: window.location.origin },
    });
    if (authError) {
      setAuthMessage(authError.message || "No se pudo iniciar sesión con Google.");
      setAuthBusy(false);
    }
  };

  const sendDeveloperLink = async () => {
    const email = authEmail.trim().toLowerCase();
    if (!ADMIN_EMAILS.includes(email)) {
      setAuthMessage("El enlace de desarrollador está disponible para las cuentas autorizadas.");
      return;
    }
    setAuthBusy(true);
    setAuthMessage("");
    const { error: authError } = await supabase.auth.signInWithOtp({ email, options: { emailRedirectTo: window.location.origin } });
    setAuthBusy(false);
    setAuthMessage(authError ? authError.message : "Enlace enviado. Revisa ese mismo correo y ábrelo para entrar como desarrollador.");
  };

  const openMembershipComposer = () => {
    setMembershipRequestError("");
    if (!access?.email) {
      setMembershipRequestError("Inicia sesión con la cuenta que solicita la membresía.");
      return;
    }
    if (!membershipName.trim()) {
      setMembershipRequestError("Escribe tu nombre completo para continuar.");
      return;
    }
    if (!membershipReceipt.trim()) {
      setMembershipRequestError("Ingresa el número del comprobante de depósito o transferencia.");
      return;
    }
    if (!membershipProofFile) {
      setMembershipRequestError("Adjunta el comprobante legible de depósito o transferencia (PDF, JPG o PNG).");
      return;
    }
    const validProofType = ["application/pdf", "image/jpeg", "image/png"].includes(membershipProofFile.type)
      || /\.(pdf|jpe?g|png)$/i.test(membershipProofFile.name);
    if (!validProofType) {
      setMembershipRequestError("El comprobante debe ser un archivo PDF, JPG o PNG.");
      return;
    }
    if (membershipProofFile.size > 15 * 1024 * 1024) {
      setMembershipRequestError("El comprobante no puede superar los 15 MB.");
      return;
    }
    const planLabel = membershipPlan === "annual" ? "1 año ($80)" : membershipPlan === "six-months" ? "6 meses ($50)" : "1 mes ($10)";
    const message = `Solicito activar mi cuenta de Bingo Control.\n\nNombre: ${membershipName.trim()}\nCorreo de la cuenta registrada: ${access.email}\nPlan: ${planLabel}\nNúmero de comprobante: ${membershipReceipt.trim()}\nArchivo de comprobante seleccionado: ${membershipProofFile.name}\nWhatsApp: ${membershipPhone.trim() || "No indicado"}\n\nAdjunto el comprobante legible de depósito o transferencia para que pueda ser verificado.`;
    const destination = membershipChannel === "whatsapp"
      ? `https://wa.me/${ADMIN_WHATSAPP}?text=${encodeURIComponent(message)}`
      : `mailto:${ADMIN_EMAIL}?subject=${encodeURIComponent(`Solicitud de membresía Bingo Control - ${access.email}`)}&body=${encodeURIComponent(message)}`;
    // Opening the composer only prepares the message: WhatsApp/email cannot
    // attach the local file or tell us whether the user actually sent it.
    // Keep the membership request unsubmitted until the user confirms below.
    window.open(destination, "_blank", "noopener,noreferrer");
    setMembershipComposerOpened(true);
    setMembershipProofSent(false);
  };

  const requestMembership = async () => {
    setMembershipRequestError("");
    if (membershipRequestBusy) return;
    if (!membershipComposerOpened || !membershipProofSent) {
      setMembershipRequestError("Envía primero el comprobante por WhatsApp o correo y confirma el envío para registrar tu solicitud.");
      return;
    }
    if (!access?.email || !membershipName.trim() || !membershipReceipt.trim() || !membershipProofFile) {
      setMembershipRequestError("Completa tus datos y vuelve a seleccionar el comprobante que enviaste.");
      return;
    }
    setMembershipRequestBusy(true);
    try {
      await api({
        action: "requestMembership",
        email: access.email,
        name: membershipName.trim(),
        plan: membershipPlan,
        receiptNumber: membershipReceipt.trim(),
        receiptFileName: membershipProofFile.name,
        contactChannel: membershipChannel,
        phone: membershipPhone.trim(),
      });
      const updatedAccess: AccessState = {
        ...access,
        role: "member",
        membershipRequired: true,
        membershipStatus: "pending",
        reason: "Comprobante enviado. Tu solicitud está en revisión del administrador.",
        membership: access.membership ? {
          ...access.membership,
          status: "pending",
          name: membershipName.trim(),
          plan: membershipPlan,
          receiptNumber: membershipReceipt.trim(),
          contactChannel: membershipChannel,
          phone: membershipPhone.trim(),
        } : access.membership,
      };
      setAccess(updatedAccess);
      setState((current) => current ? { ...current, access: updatedAccess } : current);
      setMembershipProofFile(null);
      setMembershipComposerOpened(false);
      setMembershipProofSent(false);
      setMembershipRetry(false);
    } catch (caught) {
      setMembershipRequestError(caught instanceof Error ? caught.message : "No se pudo registrar la solicitud. Inténtalo nuevamente.");
    } finally {
      setMembershipRequestBusy(false);
    }
  };

  const manageMembership = async (membership: Membership, action: "approveMembership" | "rejectMembership" | "resetMembershipDevice" | "suspendMembership" | "restoreMembership") => {
    try {
      const result = await api<{ email?: string; phone?: string; expiresAt?: string; activationCode?: string; contactChannel?: string }>({ action, membershipId: membership.id });
      await refresh(true);
      if (action === "approveMembership" && result.email) {
        const planLabel = membership.plan === "annual" ? "1 año ($80)" : membership.plan === "six-months" ? "6 meses ($50)" : "1 mes ($10)";
        const activationMessage = `Tu cuenta fue aprobada.\nPlan: ${planLabel}\nVigencia hasta: ${new Date(result.expiresAt || "").toLocaleDateString("es-EC")}\nCódigo de activación: ${result.activationCode || "Se activa al iniciar sesión"}\n\nIngresa a Bingo Control Pro con este mismo correo. El primer dispositivo quedará vinculado a tu cuenta.`;
        if (result.contactChannel === "whatsapp") window.open(`https://wa.me/${String(result.phone || "").replace(/\D/g, "") || ADMIN_WHATSAPP}?text=${encodeURIComponent(activationMessage)}`, "_blank", "noopener,noreferrer");
        else window.open(`mailto:${result.email}?subject=${encodeURIComponent("Cuenta activada - Bingo Control Pro")}&body=${encodeURIComponent(activationMessage)}`, "_self");
      }
      notify(action === "approveMembership" ? "Usuario aprobado; correo de activación preparado." : action === "rejectMembership" ? "Solicitud rechazada." : action === "resetMembershipDevice" ? "Dispositivo restablecido." : action === "suspendMembership" ? "Cuenta suspendida; el acceso quedó bloqueado." : "Cuenta reactivada; se restauró su estado anterior.");
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : "No se pudo actualizar el usuario.", "error");
    }
  };

  const openMembershipEditor = (membership: Membership) => {
    setEditingMembership(membership);
    setMembershipEditDraft({
      name: membership.name,
      plan: membership.plan,
      receiptNumber: membership.receiptNumber ?? "",
      phone: membership.phone ?? "",
      contactChannel: membership.contactChannel ?? "email",
      expiresAt: membership.expiresAt ? membership.expiresAt.slice(0, 10) : "",
      renewalNotificationsEnabled: membership.renewalNotificationsEnabled !== false,
    });
  };

  const saveMembershipEdit = async () => {
    if (!editingMembership || membershipEditBusy) return;
    setMembershipEditBusy(true);
    try {
      await api({ action: "updateMembershipRecord", membershipId: editingMembership.id, ...membershipEditDraft });
      await refresh(true);
      setEditingMembership(null);
      notify("Datos del usuario actualizados.");
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : "No se pudo actualizar el usuario.", "error");
    } finally {
      setMembershipEditBusy(false);
    }
  };

  const deleteMembershipRecord = async (membership: Membership) => {
    const confirmed = window.confirm(`Eliminar el registro de membresía de ${membership.email}? Se quitarán sus datos de acceso y avisos, pero no se borrará su cuenta de Google ni sus partidas. Al iniciar sesión podrá volver al modo demo.`);
    if (!confirmed) return;
    try {
      await api({ action: "deleteMembershipRecord", membershipId: membership.id });
      await refresh(true);
      notify("Registro de membresía eliminado; la cuenta Google y las partidas se conservaron.");
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : "No se pudo eliminar el registro.", "error");
    }
  };

  useEffect(() => {
    const bootstrapAuth = async () => {
      let session: Session | null = null;
      try {
        const result = await Promise.race([
          supabase.auth.getSession(),
          new Promise<never>((_, reject) => window.setTimeout(() => reject(new Error("timeout")), 8000)),
        ]);
        session = result.data.session;
      } catch {
        // A stale browser lock must not leave the application on the
        // verification screen forever; show the normal sign-in screen.
      }
      sessionRef.current = session;
      setAuthUser(session?.user ?? null);
      setAuthReady(true);
      const profileName = String(
        session?.user.user_metadata?.full_name ?? session?.user.user_metadata?.name ?? "",
      ).trim();
      if (profileName) setMembershipName((current) => current || profileName);
      const recovery =
        window.location.hash.includes("type=invite") ||
        window.location.hash.includes("type=recovery") ||
        new URLSearchParams(window.location.search).get("mode") === "reset";
      if (recovery) setAuthMode("update");
      if (session) void refresh();
    };
    void bootstrapAuth();
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      sessionRef.current = session;
      setAuthUser(session?.user ?? null);
      const profileName = String(
        session?.user.user_metadata?.full_name ?? session?.user.user_metadata?.name ?? "",
      ).trim();
      if (profileName) setMembershipName((current) => current || profileName);
      if (event === "PASSWORD_RECOVERY") setAuthMode("update");
      if (session) void refresh();
      else {
        lastServerSnapshotRef.current = null;
        setState(null);
        setAccess(null);
      }
    });
    return () => subscription.unsubscribe();
  }, [refresh]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("bingo-theme", theme);
    document.documentElement.dataset.accentTheme = accentTheme;
    localStorage.setItem("bingo-accent-theme", accentTheme);
  }, [theme, accentTheme]);

  useEffect(() => {
    localStorage.setItem("bingo-sound", sound ? "on" : "off");
  }, [sound]);

  useEffect(() => {
    const sync = window.setInterval(() => {
      if (authUser && document.visibilityState === "visible" && !processingFiles) void refresh(true);
    }, 4000);
    return () => window.clearInterval(sync);
  }, [authUser, processingFiles, refresh]);

  const game = state?.game;
  const called = useMemo(() => new Set(state?.draws.map((draw) => draw.number) ?? []), [state?.draws]);
  const availablePatterns = useMemo(
    () => {
      const unique = new Map<string, BingoPattern>();
      for (const sourcePattern of [...BUILTIN_PATTERNS, ...(state?.customPatterns ?? []), COMPACT_CARD_PATTERN]) {
        const normalized = normalizeBingoPattern(sourcePattern);
        const pattern = { ...normalized, playOn: state?.patternTargets?.[normalized.id] ?? defaultPatternPlayTargets(normalized) };
        if (
          RETIRED_BUILTIN_PATTERN_IDS.has(pattern.id) ||
          pattern.name.startsWith("Forma adicional #") ||
          (state?.deletedPatternIds ?? []).includes(pattern.id) ||
          unique.has(pattern.id)
        ) continue;
        unique.set(pattern.id, pattern);
      }
      return sortPatternsNaturally([...unique.values()]);
    },
    [state?.customPatterns, state?.deletedPatternIds, state?.patternTargets],
  );
  const manualAdditionalOptions = useMemo(
    () => {
      // Manual entry is a catalog/editor workflow, not a game activation
      // workflow: always offer every built-in additional form and every
      // custom additional form, even when it is disabled or hidden from the
      // current game's active-pattern list.
      return sortPatternsNaturally(manualAdditionalPatternCatalog(state?.customPatterns ?? []).map((pattern) => ({
        ...pattern,
        playOn: state?.patternTargets?.[pattern.id] ?? defaultPatternPlayTargets(pattern),
      })));
    },
    [state?.customPatterns, state?.patternTargets],
  );
  const manualNumberOptions = useMemo(
    () => sortPatternsNaturally(availablePatterns.filter((pattern) => {
      const category = normalizePatternCategory(pattern).toLocaleLowerCase("es");
      return (category === "números" || category === "numeros") && (pattern.playOn ?? defaultPatternPlayTargets(pattern)).includes("numbers");
    })),
    [availablePatterns],
  );
  const selectedManualAdditionalPattern = manualAdditionalOptions.find((pattern) => pattern.id === manualAdditionalPatternId);
  const selectedManualNumberPattern = manualNumberOptions.find((pattern) => pattern.id === manualNumberPatternId);
  const manualAdditionalCells = new Set(manualAdditionalPatternId === "free" ? manualFreeCells : selectedManualAdditionalPattern?.cells ?? []);
  const manualNumberCells = new Set(selectedManualNumberPattern?.cells ?? []);
  const manualEntryCells = manualCardKind === "additional" ? manualAdditionalCells : manualCardKind === "numbers" ? manualNumberCells : null;
  const patternBucket = useCallback((pattern: BingoPattern): Exclude<PatternFilter, "all" | "inhabilitados"> => {
    const category = normalizePatternCategory(pattern).toLocaleLowerCase("es");
    if (pattern.id === COMPACT_CARD_PATTERN.id || category === "sabrositos") return "sabrositos";
    if (category === "números" || category === "numeros") return pattern.playOn?.includes("numbers") ? "numeros" : "cartones";
    if (category === "juegos adicionales") return "adicionales";
    return "cartones";
  }, []);
  const patternMatchesFilter = useCallback((pattern: BingoPattern, filter: Exclude<PatternFilter, "all" | "inhabilitados">) => {
    const category = normalizePatternCategory(pattern).toLocaleLowerCase("es");
    if (category === "números" || category === "numeros") {
      return filter === "numeros"
        ? Boolean(pattern.playOn?.includes("numbers"))
        : filter === "cartones"
          ? Boolean(pattern.playOn?.includes("classic-5x5"))
          : false;
    }
    return patternBucket(pattern) === filter;
  }, [patternBucket]);
  const allPatterns = useMemo(
    () => sortPatternsNaturally(availablePatterns.filter(
      (pattern) => !state?.disabledPatternIds.includes(pattern.id),
    )),
    [availablePatterns, state?.disabledPatternIds],
  );
  const inactivePatterns = useMemo(
    () => sortPatternsNaturally(availablePatterns.filter(
      (pattern) => state?.disabledPatternIds.includes(pattern.id),
    )),
    [availablePatterns, state?.disabledPatternIds],
  );
  const filteredPatterns = useMemo(() => {
    if (patternFilter === "inhabilitados") return inactivePatterns;
    if (patternFilter === "all") return allPatterns;
    return allPatterns.filter((pattern) => patternMatchesFilter(pattern, patternFilter));
  }, [allPatterns, inactivePatterns, patternFilter, patternMatchesFilter]);
  const gamePatterns = allPatterns;
  const visiblePatterns = useMemo(() => filteredPatterns.slice(0, patternLimit), [filteredPatterns, patternLimit]);
  const winnersByCard = useMemo(() => {
    const byCard = new Map<string, Winner[]>();
    for (const winner of state?.winners ?? []) {
      const wins = byCard.get(winner.cardId) ?? [];
      wins.push(winner);
      byCard.set(winner.cardId, wins);
    }
    return byCard;
  }, [state?.winners]);
  const patternStatuses = useMemo(
    () => {
      if (view !== "dashboard") return [];
      const stats = new Map(gamePatterns.map((pattern) => [pattern.id, {
        pattern,
        cards: 0,
        nearest: 0,
        winners: 0,
      }]));
      for (const winner of state?.winners ?? []) {
        const item = stats.get(winner.patternId);
        if (item) item.winners += 1;
      }
      for (const card of state?.cards ?? []) {
        if (card.status !== "active") continue;
        // Resolve card type/target compatibility once per card. Calling
        // patternsForCard separately for every pattern repeated expensive
        // OCR-layout classification dozens of times per card.
        for (const pattern of patternsForCard(card, gamePatterns)) {
          const item = stats.get(pattern.id);
          if (!item) continue;
          item.cards += 1;
          item.nearest = Math.max(item.nearest, cardProgress(card, called, pattern).progress);
        }
      }
      return gamePatterns.flatMap((pattern) => {
        const item = stats.get(pattern.id);
        return item ? [item] : [];
      });
    },
    [called, gamePatterns, state?.cards, state?.winners, view],
  );
  const dashboardCards = useMemo(() => {
    if (!state || view !== "dashboard") return [];
    const rankedCards = state.cards
      .filter((card) => card.status === "active")
      .flatMap((card, index) => {
        // The live panel also shows special tickets whose optional pattern is
        // disabled, using their own completion shape as a tracking fallback.
        // Winner validation continues to use patternsForCard independently.
        const trackingPatterns = liveTrackingPatternsForCard(card, allPatterns);
        if (!trackingPatterns.length) return [];
        const wins = winnersByCard.get(card.id) ?? [];
        const nearest = nearestPatternForCard(card, called, trackingPatterns, wins);
        return [{ card, index, wins, nearest, progress: nearest.progress.progress }];
      })
      .sort((a, b) => Number(b.wins.length > 0) - Number(a.wins.length > 0) || b.progress - a.progress || a.index - b.index);
    return selectLiveTrackingCards(rankedCards);
  }, [allPatterns, called, state?.cards, view, winnersByCard]);
  const lastDraw = state?.draws[state.draws.length - 1];

  const playTone = useCallback(
    (winner = false) => {
      if (!sound) return;
      const AudioContextClass = window.AudioContext;
      const context = new AudioContextClass();
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = winner ? "triangle" : "sine";
      oscillator.frequency.setValueAtTime(winner ? 660 : 440, context.currentTime);
      if (winner) oscillator.frequency.exponentialRampToValueAtTime(990, context.currentTime + 0.35);
      gain.gain.setValueAtTime(0.12, context.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + (winner ? 0.7 : 0.18));
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start();
      oscillator.stop(context.currentTime + (winner ? 0.7 : 0.2));
    },
    [sound],
  );

  const registerBall = useCallback(
    async (rawNumber: string | number) => {
      if (!state || !game) return;
      const demoLimit = state.access.demoDrawLimit ?? 10;
      const demoUsed = state.access.demoDrawsUsed ?? state.draws.length;
      if (demoMode && demoUsed >= demoLimit) {
        notify("Llegaste al límite de 10 bolillas de esta jugada. Puedes seguir usando la aplicación; solicita una membresía para continuar registrando bolillas.", "warning");
        return;
      }
      const number = Number(rawNumber);
      if (!Number.isInteger(number) || number < 1 || number > 75) {
        notify("Ingresa un número entero entre 1 y 75.", "warning");
        return;
      }
      if (called.has(number)) {
        notify(`La bolilla ${number} ya salió.`, "warning");
        return;
      }
      if (game.status === "paused") {
        notify("La partida está pausada. Reanúdala para continuar.", "warning");
        return;
      }
      try {
        const result = demoMode
          ? authUser
            ? await api<{ draw: Draw; drawsUsed: number; remaining: number }>({ action: "saveDemoDraw", gameId: game.id, number })
            : { draw: { id: crypto.randomUUID(), number, drawnAt: new Date().toISOString() } }
          : await api<{ draw: Draw }>({ action: "saveDraw", gameId: game.id, number });
        const nextCalled = new Set(called);
        nextCalled.add(number);
        const detected = state.cards.flatMap<Winner>((card) =>
          winningPatternsForCard(
            card,
            nextCalled,
            allPatterns,
            new Set(
              state.winners
                .filter((winner) => winner.cardId === card.id)
                .map((winner) => winner.patternId),
            ),
          ).map<Winner>((pattern) => ({
            id: crypto.randomUUID(),
            cardId: card.id,
            cardNumber: card.number,
            patternId: pattern.id,
            patternName: pattern.name,
            validatedAt: result.draw.drawnAt,
          })),
        );
        setState((current) =>
          current
            ? {
                ...current,
                draws: [...current.draws, result.draw],
                access: demoMode ? { ...current.access, demoDrawsUsed: "drawsUsed" in result ? result.drawsUsed : demoUsed + 1 } : current.access,
                winners: [...detected, ...current.winners],
                game: {
                  ...current.game,
                  status: detected.length && current.game.autoPause ? "paused" : "running",
                  startedAt: current.game.startedAt || result.draw.drawnAt,
                },
              }
            : current,
        );
        setBallInput("");
        playTone(Boolean(detected.length));
        if (detected.length) {
          if (!demoMode) await api({ action: "recordWinners", gameId: game.id, winners: detected, autoPause: game.autoPause });
          setWinnerModal(detected);
        }
        if (demoMode && demoUsed + 1 >= demoLimit) {
          notify("Terminaste las 10 bolillas demo de esta jugada. Puedes cargar cartones y editar patrones; solicita una membresía para seguir registrando bolillas.", "warning");
        }
      } catch (caught) {
        notify(caught instanceof Error ? caught.message : "No se pudo registrar la bolilla.", "error");
      }
    },
    [allPatterns, authUser, called, demoMode, game, notify, playTone, state],
  );

  const undoLastDraw = async () => {
    if (!state || !lastDraw) return;
    try {
      await api({ action: "undoDraw", gameId: state.game.id });
      await refresh();
      notify(`Se retiró la bolilla ${lastDraw.number}.`, "warning");
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : "No se pudo deshacer.", "error");
    }
  };

  const resetGame = async () => {
    if (!state || !state.draws.length) return;
    if (!window.confirm("¿Reiniciar las bolillas y ganadores de esta partida? Los cartones se conservarán.")) return;
    try {
      await api({ action: "resetGame", gameId: state.game.id });
      await refresh();
      notify("La partida quedó lista para comenzar.");
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : "No se pudo reiniciar.", "error");
    }
  };

  const togglePause = async () => {
    if (!state) return;
    const status: Game["status"] = state.game.status === "paused" ? "running" : "paused";
    try {
      await api({
        action: "updateGame",
        gameId: state.game.id,
        fields: { ...state.game, status },
      });
      setState({ ...state, game: { ...state.game, status } });
      notify(status === "paused" ? "Partida pausada." : "Partida reanudada.");
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : "No se pudo cambiar el estado.", "error");
    }
  };

  const continueAfterWin = async () => {
    if (!state) return;
    try {
      if (state.game.status === "paused") {
        const nextGame = { ...state.game, status: "running" as const };
        await api({ action: "updateGame", gameId: state.game.id, fields: nextGame });
        setState({ ...state, game: nextGame });
      }
      setWinnerModal([]);
      notify("El cartón ganador sigue activo para los demás patrones en juego.");
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : "No se pudo reanudar la partida.", "error");
    }
  };

  const disableWinningPatterns = async () => {
    if (!state || !winnerModal.length) return;
    const ids = [...new Set(winnerModal.map((winner) => winner.patternId))];
    try {
      await Promise.all(
        ids.map((patternId) =>
          api({
            action: "togglePattern",
            gameId: state.game.id,
            patternId,
            enabled: false,
          }),
        ),
      );
      setState({
        ...state,
        disabledPatternIds: [...new Set([...state.disabledPatternIds, ...ids])],
      });
      setWinnerModal([]);
      notify(`${ids.length} patrón${ids.length === 1 ? "" : "es"} ganador${ids.length === 1 ? "" : "es"} inhabilitado${ids.length === 1 ? "" : "s"}.`, "warning");
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : "No se pudieron inhabilitar los patrones.", "error");
    }
  };

  const toggleCardStatus = async (card: BingoCard) => {
    if (!state) return;
    const status = card.status === "active" ? "void" : "active";
    try {
      if (temporaryCardsRef.current.has(card.id)) {
        temporaryCardsRef.current.set(card.id, { ...card, status });
        markTemporaryCardsChanged();
      } else {
        await api({ action: "updateCardStatus", gameId: state.game.id, cardId: card.id, status });
      }
      setState({
        ...state,
        cards: state.cards.map((item) => (item.id === card.id ? { ...item, status } : item)),
      });
      notify(status === "void" ? `Cartón #${card.number} anulado.` : `Cartón #${card.number} reactivado.`, "warning");
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : "No se pudo actualizar el cartón.", "error");
    }
  };

  const deleteCard = async (card: BingoCard) => {
    if (!state || !window.confirm(`¿Eliminar definitivamente el cartón #${card.number} de esta partida?`)) return;
    try {
      await removeCardsByIds([card.id]);
      notify(`Cartón #${card.number} eliminado.`, "warning");
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : "No se pudo eliminar el cartón.", "error");
    }
  };

  const removeCardsByIds = async (cardIds: string[]) => {
    if (!state || !cardIds.length) return 0;
    const ids = new Set(cardIds);
    const cardsToRemove = state.cards.filter((card) => ids.has(card.id));
    if (!cardsToRemove.length) return 0;
    const temporaryIds = cardsToRemove
      .filter((card) => temporaryCardsRef.current.has(card.id))
      .map((card) => card.id);
    const savedIds = cardsToRemove
      .filter((card) => !temporaryCardsRef.current.has(card.id))
      .map((card) => card.id);
    if (savedIds.length) {
      await api({ action: "deleteCards", gameId: state.game.id, cardIds: savedIds });
    }
    temporaryIds.forEach((id) => temporaryCardsRef.current.delete(id));
    if (temporaryIds.length) markTemporaryCardsChanged();
    setState((current) => current ? {
      ...current,
      cards: current.cards.filter((card) => !ids.has(card.id)),
      winners: current.winners.filter((winner) => !ids.has(winner.cardId)),
    } : current);
    setSelectedCardIds((current) => current.filter((id) => !ids.has(id)));
    return cardsToRemove.length;
  };

  const toggleSelectedCard = (cardId: string) => {
    setSelectedCardIds((current) => current.includes(cardId)
      ? current.filter((id) => id !== cardId)
      : [...current, cardId]);
  };

  const toggleAllFilteredCards = () => {
    const filteredIds = filteredCards.map(({ card }) => card.id);
    if (!filteredIds.length) return;
    const allFilteredSelected = filteredIds.every((id) => selectedCardIds.includes(id));
    setSelectedCardIds((current) => allFilteredSelected
      ? current.filter((id) => !filteredIds.includes(id))
      : [...new Set([...current, ...filteredIds])]);
  };

  const deleteSelectedCards = async () => {
    if (!state || access?.role !== "admin") return;
    const selected = state.cards.filter((card) => selectedCardIds.includes(card.id));
    if (!selected.length) {
      setSelectedCardIds([]);
      notify("No hay cartones seleccionados para eliminar.", "warning");
      return;
    }
    if (!window.confirm(`¿Eliminar definitivamente los ${selected.length} cartones seleccionados de esta partida? Esta acción no se puede deshacer.`)) return;
    try {
      const deleted = await removeCardsByIds(selected.map((card) => card.id));
      notify(`${deleted} cartones seleccionados eliminados de esta partida.`, "warning");
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : "No se pudieron eliminar los cartones seleccionados.", "error");
    }
  };

  const setSelectedCardsStatus = async (status: CardStatus) => {
    if (!state || access?.role !== "admin") return;
    const selected = state.cards.filter((card) => selectedCardIds.includes(card.id));
    if (!selected.length) {
      setSelectedCardIds([]);
      notify("No hay cartones seleccionados para actualizar.", "warning");
      return;
    }
    const actionLabel = status === "inactive" ? "inhabilitar temporalmente" : status === "void" ? "anular" : "reactivar";
    const stateLabel = status === "inactive" ? "inhabilitados" : status === "void" ? "anulados" : "reactivados";
    const detail = status === "inactive"
      ? "Se conservarán en la partida y podrás reactivarlos después."
      : status === "void"
        ? "Se conservarán como anulados; no participarán en la jugada y podrás reactivarlos o eliminarlos después."
        : "Volverán a participar en la jugada.";
    if (!window.confirm(`¿${actionLabel.charAt(0).toUpperCase()}${actionLabel.slice(1)} ${selected.length} cartones seleccionados? ${detail}`)) return;

    const ids = new Set(selected.map((card) => card.id));
    const temporaryIds = selected.filter((card) => temporaryCardsRef.current.has(card.id) && card.status !== status).map((card) => card.id);
    const savedIds = selected.filter((card) => !temporaryCardsRef.current.has(card.id) && card.status !== status).map((card) => card.id);
    try {
      if (savedIds.length) {
        const result = await api<{ updated: number }>({ action: "updateCardStatusBulk", gameId: state.game.id, cardIds: savedIds, status });
        if (result.updated !== savedIds.length) {
          throw new Error(`Se actualizaron ${result.updated} de ${savedIds.length} cartones guardados. Actualiza la lista e inténtalo de nuevo.`);
        }
      }
      for (const id of temporaryIds) {
        const card = temporaryCardsRef.current.get(id);
        if (card) temporaryCardsRef.current.set(id, { ...card, status });
      }
      if (temporaryIds.length) markTemporaryCardsChanged();
      setState((current) => current ? {
        ...current,
        cards: current.cards.map((card) => ids.has(card.id) ? { ...card, status } : card),
      } : current);
      setSelectedCardIds((current) => current.filter((id) => !ids.has(id)));
      notify(`${selected.length} cartones ${stateLabel}.`, status === "active" ? "success" : "warning");
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : "No se pudieron actualizar los cartones seleccionados.", "error");
    }
  };

  const openCardEditor = (card: BingoCard, mode: CardEditorMode = "saved") => {
    if (mode === "import" && state) {
      const existing = [
        ...state.cards,
        ...importDrafts.filter((candidate) => candidate.id !== card.id),
      ];
      if (!deduplicateBingoCards([card], existing).cards.length) {
        const remaining = importDrafts.filter((candidate) => candidate.id !== card.id);
        setImportDrafts(remaining);
        if (!remaining.length) setImportReviewOpen(false);
        notify("Este cartón ya está cargado o repetido; se omitió sin pedir corrección.", "warning");
        return;
      }
    }
    const layout = cardLayoutFor(card);
    setEditingCardShape(false);
    setCardEditorMode(mode);
    setCardDraft({ ...card, layout, grid: cardEditorCanvas(card) });
  };

  const updateCardDraftType = (selection: CardEditorSelection) => {
    if (!cardDraft) return;
    setEditingCardShape(false);
    setCardDraft((current) => {
      if (!current) return current;
      const previous = cardLayoutFor(current);
      const previousCanvas = cardEditorCanvas(current);
      if (selection.startsWith("pattern:")) {
        const pattern = CARD_EDITOR_PATTERN_OPTIONS.find((candidate) => `pattern:${candidate.id}` === selection);
        if (!pattern) return current;
        const layout = createPatternCardLayout(pattern);
        const values = previous.cells
          .map((cell) => previousCanvas[cell.row * 5 + cell.column] ?? 0)
          .filter((value) => value > 0);
        const grid = Array.from({ length: 25 }, () => 0);
        layout.cells.forEach((cell, index) => { grid[cell.row * 5 + cell.column] = values[index] ?? 0; });
        return { ...current, layout, grid };
      }
      const type = selection as CardType;
      const layout = type === "custom"
        ? (previous.type === "custom" ? previous : createCardLayout("custom", 5, 5))
        : createCardLayout(type);
      return { ...current, layout: { ...layout, manualOverride: true }, grid: previousCanvas };
    });
  };

  const toggleCardDraftShapeCell = (index: number) => {
    setCardDraft((current) => {
      if (!current) return current;
      const layout = cardLayoutFor(current);
      if (layout.type === "classic-5x5" || layout.rows !== 5 || layout.columns !== 5) return current;
      const cells = layout.cells.map((cell) => cell.row * 5 + cell.column);
      const removing = cells.includes(index);
      const next = (removing ? cells.filter((cell) => cell !== index) : [...cells, index]).sort((a, b) => a - b);
      if (!next.length) return current;
      const grid = cardEditorCanvas(current);
      if (removing) grid[index] = 0;
      return {
        ...current,
        grid,
        layout: { ...layout, type: "custom", manualOverride: true, freeForm: true, cells: next.map((cell) => ({ row: Math.floor(cell / 5), column: cell % 5 })) },
      };
    });
  };

  const saveCardEdit = async () => {
    if (!state || !cardDraft) return;
    const layout = { ...(cardDraft.layout ?? cardLayoutFor(cardDraft)), manualOverride: true };
    const grid = cardGridForLayout(cardDraft.grid, layout);
    const number = cardDraft.number.trim();
    const errors = validateBingoCard({ grid, layout });
    if (layout.type !== "classic-5x5" && !layout.name.trim()) errors.unshift("Asigna un nombre al juego adicional.");
    if (!number) errors.unshift("Asigna un número al cartón.");
    const updated = { ...cardDraft, number, grid, layout, reviewStatus: "ready" as const, reviewNotes: [] };
    if (cardEditorMode === "import") {
      const existing = [
        ...state.cards,
        ...importDrafts.filter((candidate) => candidate.id !== updated.id),
      ];
      if (!deduplicateBingoCards([updated], existing).cards.length) {
        const remaining = importDrafts.filter((card) => card.id !== updated.id);
        setImportDrafts(remaining);
        if (!remaining.length) setImportReviewOpen(false);
        setCardDraft(null);
        notify("Este cartón ya está cargado o repetido; se omitió sin pedir corrección.", "warning");
        return;
      }
    }
    if (state.cards.some((card) => card.id !== cardDraft.id && card.number.trim().toLowerCase() === number.toLowerCase())) {
      errors.unshift("Ya existe un cartón con ese número en esta partida.");
    }
    if (errors.length) {
      setImportWarnings(errors);
      notify(errors[0], "warning");
      return;
    }
    try {
      if (cardEditorMode === "import") {
        setImportDrafts((current) => current.map((card) => card.id === updated.id ? updated : card));
        setCardDraft(null);
        notify(`Cartón #${number} corregido. Revisa y guárdalo en la partida.`);
        return;
      }
      if (temporaryCardsRef.current.has(updated.id)) {
        temporaryCardsRef.current.set(updated.id, updated);
        markTemporaryCardsChanged();
      } else {
        await api({ action: "updateCard", gameId: state.game.id, card: updated });
      }
      setState((current) => current ? {
        ...current,
        cards: current.cards.map((card) => card.id === updated.id ? updated : card),
      } : current);
      setCardDraft(null);
      notify(`Cartón #${number} actualizado como ${layout.name}.`);
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : "No se pudo actualizar el cartón.", "error");
    }
  };

  const deleteVoidedCards = async () => {
    if (!state) return;
    const voided = state.cards.filter((card) => card.status === "void");
    if (!voided.length) {
      notify("No hay cartones anulados para eliminar.", "warning");
      return;
    }
    if (!window.confirm(`¿Eliminar definitivamente los ${voided.length} cartones anulados?`)) return;
    try {
      const deleted = await removeCardsByIds(voided.map((card) => card.id));
      notify(`${deleted} cartones anulados eliminados.`, "warning");
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : "No se pudieron eliminar los cartones anulados.", "error");
    }
  };

  const togglePattern = async (pattern: BingoPattern, enabled: boolean) => {
    if (!state) return;
    try {
      await api({
        action: "togglePattern",
        gameId: state.game.id,
        patternId: pattern.id,
        enabled,
      });
      setState({
        ...state,
        disabledPatternIds: enabled
          ? state.disabledPatternIds.filter((id) => id !== pattern.id)
          : [...new Set([...state.disabledPatternIds, pattern.id])],
        deletedPatternIds: (state.deletedPatternIds ?? []).filter((id) => id !== pattern.id),
      });
      notify(
        enabled
          ? `Patrón “${pattern.name}” habilitado.`
          : `Patrón “${pattern.name}” inhabilitado para esta partida.`,
        enabled ? "success" : "warning",
      );
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : "No se pudo actualizar el patrón.", "error");
    }
  };

  const publishPatternDefaults = async () => {
    if (!state || access?.role !== "admin" || publishingPatternDefaults) return;
    const enabledCount = availablePatterns.filter((pattern) => !state.disabledPatternIds.includes(pattern.id)).length;
    if (!window.confirm(
      `¿Establecer ${availablePatterns.length} patrones como predefinidos para todos los usuarios? ${enabledCount} quedarán habilitados. Los cambios personales de esta jugada no se alterarán.`,
    )) return;
    setPublishingPatternDefaults(true);
    try {
      const result = await api<{ count: number }>({
        action: "publishPatternDefaults",
        gameId: state.game.id,
        patterns: availablePatterns.map((pattern) => ({
          ...pattern,
          enabled: !state.disabledPatternIds.includes(pattern.id),
          playOn: pattern.playOn ?? defaultPatternPlayTargets(pattern),
        })),
        deletedPatternIds: state.deletedPatternIds ?? [],
      });
      notify(`${result.count} patrones quedaron como predefinidos para todos. Se aplicarán al iniciar una nueva jugada.`, "success");
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : "No se pudieron publicar los patrones predefinidos.", "error");
    } finally {
      setPublishingPatternDefaults(false);
    }
  };

  const setPatternTarget = async (pattern: BingoPattern, target: PatternPlayTarget, checked: boolean) => {
    if (!state) return;
    const current = pattern.playOn ?? defaultPatternPlayTargets(pattern);
    const targets = checked ? [...new Set([...current, target])] : current.filter((item) => item !== target);
    try {
      await api({ action: "setPatternTargets", gameId: state.game.id, patternId: pattern.id, targets });
      setState((currentState) => currentState ? {
        ...currentState,
        patternTargets: { ...currentState.patternTargets, [pattern.id]: targets },
      } : currentState);
      notify(`Destino de “${pattern.name}” actualizado.`, "success");
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : "No se pudo actualizar dónde se juega el patrón.", "error");
    }
  };

  const deletePattern = async (pattern: BingoPattern) => {
    if (!state || !window.confirm(`¿Eliminar “${pattern.name}” de esta partida? Podrás usarlo en otras partidas.`)) return;
    try {
      await api({ action: "deletePattern", gameId: state.game.id, patternId: pattern.id });
      setState({
        ...state,
        customPatterns: pattern.custom
          ? state.customPatterns.filter((item) => item.id !== pattern.id)
          : state.customPatterns,
        disabledPatternIds: state.disabledPatternIds.filter((id) => id !== pattern.id),
        deletedPatternIds: [...new Set([...(state.deletedPatternIds ?? []), pattern.id])],
      });
      notify(`Patrón “${pattern.name}” eliminado de esta partida.`, "warning");
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : "No se pudo eliminar el patrón.", "error");
    }
  };

  const deleteSelectedPatterns = async () => {
    if (!state || !selectedPatternIds.length) return;
    const selected = availablePatterns.filter((pattern) => selectedPatternIds.includes(pattern.id));
    if (!selected.length || !window.confirm(`¿Eliminar ${selected.length} patrones seleccionados de esta partida?`)) return;
    try {
      await api({ action: "deletePatterns", gameId: state.game.id, patternIds: selected.map((pattern) => pattern.id) });
      const ids = new Set(selected.map((pattern) => pattern.id));
      setState({ ...state, customPatterns: state.customPatterns.filter((pattern) => !ids.has(pattern.id)), disabledPatternIds: state.disabledPatternIds.filter((id) => !ids.has(id)), deletedPatternIds: [...new Set([...(state.deletedPatternIds ?? []), ...ids])] });
      setSelectedPatternIds([]);
      notify(`${selected.length} patrones eliminados.`, "warning");
    } catch (caught) { notify(caught instanceof Error ? caught.message : "No se pudieron eliminar los patrones.", "error"); }
  };

  const createNewGame = async (patternMode: "defaults" | "keep") => {
    if (creatingNewGame) return;
    setCreatingNewGame(true);
    const date = new Date().toISOString().slice(0, 10);
    const name = `Nueva partida ${date}`;
    try {
      await api({
        action: "createGame",
        name,
        date,
        patternMode,
      });
      setSelectedCardIds([]);
      await refresh();
      setView("dashboard");
      setNewGamePromptOpen(false);
      if (demoMode) {
        notify("Nueva jugada demo: puedes registrar hasta 10 bolillas. Solicita una membresía para continuar sin este límite.", "warning");
      } else {
        notify(patternMode === "defaults"
          ? "Nueva jugada creada con los patrones predefinidos publicados por los desarrolladores."
          : "Nueva jugada creada conservando tu configuración personal de patrones.");
      }
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : "No se pudo crear el nuevo juego.", "error");
    } finally {
      setCreatingNewGame(false);
    }
  };

  const openManualCardEntry = () => {
    setManualCardKind("classic");
    setManualGrid(initialGrid);
    setManualNumber("");
    setManualSerial("");
    // Manual cards added while importing a supplier PDF should retain the
    // same origin label as the neighboring imported cards. Keep it editable
    // so the operator can replace it when starting a different document.
    const latestPdfSource = [...(state?.cards ?? [])].reverse().find((card) => {
      const source = card.sourceFile?.trim() ?? "";
      return source && !/^(ingreso manual|manual|importaci[oó]n temporal)$/i.test(source);
    })?.sourceFile ?? "";
    setManualSourceFile(latestPdfSource);
    setManualSourcePage("");
    setManualAdditionalPatternId(manualAdditionalOptions[0]?.id ?? "");
    setManualNumberPatternId(manualNumberOptions[0]?.id ?? "");
    setManualFreeName("");
    setManualFreeCells([]);
    setManualDesigning(false);
    setManualOpen(true);
  };

  const saveManualCard = async () => {
    if (!state) return;
    const grid = manualGrid.map((value) => Number(value));
    const selectedAdditionalPattern = manualAdditionalOptions.find((pattern) => pattern.id === manualAdditionalPatternId);
    const selectedNumberPattern = manualNumberOptions.find((pattern) => pattern.id === manualNumberPatternId);
    const freeForm = manualCardKind === "additional" && manualAdditionalPatternId === "free";
    if (manualCardKind === "additional" && (!manualFreeName.trim() || (freeForm && !manualFreeCells.length))) {
      notify("Escribe un nombre para el juego adicional y selecciona sus casillas.", "warning");
      return;
    }
    if (manualCardKind === "additional" && !selectedAdditionalPattern && !freeForm) {
      notify("No hay una forma adicional seleccionada para crear el cartón.", "warning");
      return;
    }
    if (manualCardKind === "numbers" && !selectedNumberPattern) {
      notify("No hay formas numéricas registradas para crear el cartón.", "warning");
      return;
    }
    const layout: CardLayout = manualCardKind === "numbers" && selectedNumberPattern
      ? createPatternCardLayout(selectedNumberPattern)
      : freeForm ? {
      type: "custom", name: manualFreeName.trim(), rows: 5, columns: 5,
      cells: [...manualFreeCells].sort((a, b) => a - b).map((index) => ({ row: Math.floor(index / 5), column: index % 5 })),
      manualOverride: true, freeForm: true,
    } : manualCardKind === "additional" && selectedAdditionalPattern
      ? { ...createPatternCardLayout(selectedAdditionalPattern, manualFreeName.trim()), freeForm: true }
      : createCardLayout("classic-5x5");
    const errors = validateBingoCard({ grid, layout });
    if (!manualNumber.trim()) errors.unshift("Asigna un número al cartón.");
    if (state.cards.some((card) => card.number.toLowerCase() === manualNumber.trim().toLowerCase())) {
      errors.unshift("Ya existe un cartón con ese número.");
    }
    const manualSignature = cardContentSignature({ grid, layout });
    if (state.cards.some((card) => cardContentSignature(card) === manualSignature)) {
      errors.unshift("Este cartón ya está cargado en la partida.");
    }
    if (errors.length) {
      setImportWarnings(errors);
      notify(errors[0], "warning");
      return;
    }
    const card: BingoCard = {
      id: crypto.randomUUID(),
      number: manualNumber.trim(),
      serial: manualSerial.trim(),
      grid,
      sourceFile: manualSourceFile.trim() || "Ingreso manual",
      sourcePage: Math.max(0, Math.trunc(Number(manualSourcePage) || 0)),
      status: "active",
      layout,
      reviewStatus: "ready",
    };
    try {
      setState({ ...state, cards: [card, ...state.cards] });
      temporaryCardsRef.current.set(card.id, card);
      markTemporaryCardsChanged();
      setManualOpen(false);
      setManualNumber("");
      setManualSerial("");
    setManualSourcePage("");
      setManualGrid(initialGrid);
      setManualCardKind("classic");
      setImportWarnings([]);
      notify(manualCardKind === "additional"
        ? `Juego adicional “${freeForm ? manualFreeName.trim() : selectedAdditionalPattern?.name}” #${card.number} agregado.`
        : manualCardKind === "numbers"
          ? `Cartón de forma numérica “${selectedNumberPattern?.name}” #${card.number} agregado.`
        : `Cartón #${card.number} guardado.`);
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : "No se pudo guardar el cartón.", "error");
    }
  };

  const legacyProcessFiles = async (files: File[]) => {
    if (!state || !files.length) return;
    const invalid = files.find((file) => file.type !== "application/pdf" && !file.name.endsWith(".pdf"));
    if (invalid) {
      notify(`${invalid.name} no es un archivo PDF.`, "warning");
      return;
    }
    setProcessingFiles(true);
    const warnings: string[] = [];
    const signatures = new Set(state.cards.map(cardContentSignature));
    const usedNumbers = new Set(state.cards.map((card) => card.number.toLowerCase()));
    let imported = 0;
    let duplicateCount = 0;
    try {
      for (const file of files) {
        const { parseBingoPdf } = await import("@/lib/pdf-parser");
        const parsed = await parseBingoPdf(file, (progress) =>
          setPdfProgress({ ...progress, file: file.name }),
        );
        warnings.push(...parsed.warnings.map((warning) => `${file.name} · ${warning}`));
        const uniqueCards = parsed.cards.filter((card) => {
          const signature = cardContentSignature(card);
          const numberKey = card.number.trim().toLowerCase();
          if (signatures.has(signature) || (numberKey && usedNumbers.has(numberKey))) return false;
          signatures.add(signature);
          if (numberKey) usedNumbers.add(numberKey);
          return true;
        });
        duplicateCount += parsed.cards.length - uniqueCards.length;
        if (!uniqueCards.length) {
          warnings.push(`${file.name}: no se encontraron cartones nuevos para guardar.`);
          continue;
        }
        uniqueCards.forEach((card) => temporaryCardsRef.current.set(card.id, card));
        markTemporaryCardsChanged();
        setState((current) => current
          ? { ...current, cards: [...current.cards, ...uniqueCards] }
          : current);
        imported += uniqueCards.length;
      }
      await refresh();
      setImportWarnings(warnings);
      if (imported) notify(`${imported} cartones importados correctamente.`);
      if (duplicateCount) notify(`${duplicateCount} elementos duplicados fueron omitidos.`, "warning");
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "No se pudo completar la importación.";
      warnings.push(message);
      setImportWarnings(warnings);
      notify(message, "error");
    } finally {
      setProcessingFiles(false);
      setPdfProgress(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const prepareFilesForImport = async (files: File[]) => {
    if (!state || !files.length || preparingPageSelection || processingFiles) return;
    setPreparingPageSelection(true);
    const warnings: string[] = [];
    const selections: PageSelectionDraft[] = [];
    try {
      for (const file of files) {
        if (file.size > 50 * 1024 * 1024) {
          warnings.push(`${file.name}: excede el límite de 50 MB.`);
          continue;
        }
        try {
          const { getBingoSourcePageCount, identifyBingoSource } = await import("@/lib/pdf-parser");
          const kind = await identifyBingoSource(file);
          const pageCount = await getBingoSourcePageCount(file);
          selections.push({
            id: crypto.randomUUID(),
            file,
            kind,
            pageCount,
            selectedPages: Array.from({ length: pageCount }, (_, index) => index + 1),
            sellerName: "",
            distributorName: "",
          });
        } catch (caught) {
          warnings.push(`${file.name}: ${caught instanceof Error ? caught.message : "formato no compatible"}`);
        }
      }
      setImportWarnings(warnings);
      setPageSelectionDrafts(selections);
      setPageSelectionOpen(selections.length > 0);
      if (!selections.length && !warnings.length) notify("No se seleccionaron archivos válidos.", "warning");
    } finally {
      setPreparingPageSelection(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const updateSelectedPages = (id: string, nextPages: number[]) => {
    setPageSelectionDrafts((current) => current.map((entry) => entry.id === id
      ? { ...entry, selectedPages: [...new Set(nextPages)].filter((page) => page >= 1 && page <= entry.pageCount).sort((a, b) => a - b) }
      : entry));
  };

  const processSelectedFiles = async () => {
    if (!state) return;
    const filesToProcess = pageSelectionDrafts.filter((entry) => entry.selectedPages.length > 0);
    if (!filesToProcess.length) {
      notify("Selecciona al menos una página para cargar.", "warning");
      return;
    }
    setPageSelectionOpen(false);
    setProcessingFiles(true);
    const warnings: string[] = [];
    const drafts: BingoCard[] = [];
    let pages = 0;
    let duplicateCount = 0;
    try {
      for (const entry of filesToProcess) {
        const { parseBingoFile } = await import("@/lib/pdf-parser");
        const parsed = await parseBingoFile(
          entry.file,
          (progress) => setPdfProgress({ ...progress, file: entry.file.name }),
          entry.selectedPages,
        );
        pages += parsed.pages;
        warnings.push(...parsed.warnings.map((warning) => `${entry.file.name} · ${warning}`));
        parsed.cards.forEach((card) => {
          drafts.push({
            ...card,
            sourceSeller: entry.sellerName.trim(),
            sourceDistributor: entry.distributorName.trim(),
            reviewStatus: card.reviewStatus === "needs-review" ? "needs-review" : "ready",
            reviewNotes: card.reviewNotes ?? [],
          });
        });
      }
      const unique = deduplicateBingoCards(drafts, state.cards);
      duplicateCount = unique.duplicates;
      const readyDrafts = unique.cards.filter((card) => card.reviewStatus !== "needs-review");
      const pendingDrafts = unique.cards.filter((card) => card.reviewStatus === "needs-review");
      if (readyDrafts.length) {
        // Imported PDF cards are intentionally session-only. Keep them in the
        // active game state without sending the PDF or card rows to D1/R2.
        readyDrafts.forEach((card) => temporaryCardsRef.current.set(card.id, card));
        markTemporaryCardsChanged();
        setState((current) => current
          ? { ...current, cards: [...current.cards, ...readyDrafts] }
          : current);
        notify(`${readyDrafts.length} cartón(es) cargados temporalmente en la partida.`);
      }
      setImportWarnings(warnings);
      setImportDrafts(pendingDrafts);
      setImportPages(pages);
      if (pendingDrafts.length) {
        setImportReviewOpen(true);
        notify(`${pendingDrafts.length} cartón(es) requieren revisión antes de guardarse.`, "warning");
      } else {
        setImportReviewOpen(false);
        if (!readyDrafts.length) notify("No se detectaron cartones válidos para guardar.", "warning");
      }
      if (duplicateCount) {
        warnings.push(`${duplicateCount} cartón(es) repetidos fueron omitidos; no se agregaron a la partida.`);
        setImportWarnings([...warnings]);
        notify(`${duplicateCount} cartón(es) repetidos omitidos.`, "warning");
      }
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "No se pudo completar la importación.";
      warnings.push(message);
      setImportWarnings(warnings);
      notify(message, "error");
    } finally {
      setProcessingFiles(false);
      setPdfProgress(null);
      setPageSelectionDrafts([]);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const inspectProMaxPackage = async (file: File) => {
    setProMaxImportBusy(true);
    try {
      const result = parseProMaxPackage(await file.text());
      setProMaxImport(result);
      setImportWarnings([...result.warnings, ...result.rejected].slice(0, 12));
      notify(`${result.cards.length} cartón(es) listos para importar desde Studio.`);
    } catch (caught) {
      setProMaxImport(null);
      notify(caught instanceof Error ? caught.message : "No se pudo leer el paquete de Studio.", "error");
    } finally {
      setProMaxImportBusy(false);
      if (proMaxFileInputRef.current) proMaxFileInputRef.current.value = "";
    }
  };

  const importProMaxPackage = async () => {
    if (!state || !proMaxImport) return;
    setProMaxImportBusy(true);
    setProMaxImportProgress({ completed: 0, total: proMaxImport.cards.length });
    try {
      const uniqueImport = deduplicateBingoCards(proMaxImport.cards, state.cards);
      const uniqueCards = uniqueImport.cards;
      setState((current) => current
        ? { ...current, cards: [...current.cards, ...uniqueCards] }
        : current);
      uniqueCards.forEach((card) => temporaryCardsRef.current.set(card.id, card));
      markTemporaryCardsChanged();
      setProMaxImportProgress({ completed: uniqueCards.length, total: proMaxImport.cards.length });
      let syncedPatterns = 0;
      if (syncProMaxPatterns && proMaxImport.patterns.length && access?.role === "admin") {
        const patternResult = await api<{ synced: number }>({
          action: "syncPatterns",
          gameId: state.game.id,
          patterns: proMaxImport.patterns,
          activePatternId: proMaxImport.game?.activePatternId ?? "",
        });
        syncedPatterns = patternResult.synced;
      }
      setProMaxImport(null);
      const messages = [...proMaxImport.warnings, ...proMaxImport.rejected];
      setImportWarnings(messages.slice(0, 12));
      if (uniqueCards.length) notify(`${uniqueCards.length} cartón(es) únicos cargados temporalmente desde Studio.`);
      if (uniqueImport.duplicates) notify(`${uniqueImport.duplicates} cartón(es) repetidos de Studio fueron omitidos.`, "warning");
      if (syncedPatterns) notify(`${syncedPatterns} patrón(es) de Studio sincronizados para la partida.`);
    } catch (caught) {
      setImportWarnings((current) => [`La importación temporal se detuvo: ${caught instanceof Error ? caught.message : "error desconocido"}`, ...current]);
      notify(caught instanceof Error ? caught.message : "No se pudo importar el paquete de Studio.", "error");
    } finally {
      setProMaxImportBusy(false);
      setProMaxImportProgress(null);
    }
  };

  const saveImportedCards = async () => {
    if (!state || !importDrafts.length) return;
    // Opening the review is the explicit confirmation for cards that OCR
    // flagged. The API still validates every grid and rejects invalid cards.
    const uniqueReview = deduplicateBingoCards(importDrafts, state.cards);
    const readyCards = uniqueReview.cards.map((card) => ({ ...card, reviewStatus: "ready" as const }));
    const skippedDuplicates = uniqueReview.duplicates;
    try {
      setState((current) => current
        ? { ...current, cards: [...current.cards, ...readyCards] }
        : current);
      readyCards.forEach((card) => temporaryCardsRef.current.set(card.id, card));
      markTemporaryCardsChanged();
      setImportReviewOpen(false);
      setImportDrafts([]);
      const followUp: string[] = [];
      setImportWarnings((current) => [...current, ...followUp]);
      if (readyCards.length) notify(`${readyCards.length} cartón(es) únicos cargados temporalmente en la partida.`);
      if (skippedDuplicates) notify(`${skippedDuplicates} cartón(es) repetidos fueron omitidos y no se agregaron.`, "warning");
      if (followUp.length) notify(followUp[0], "warning");
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : "No se pudieron guardar los cartones.", "error");
    }
  };

  const openPatternEditor = (pattern?: BingoPattern) => {
    setEditingPattern(pattern ?? null);
    setPatternName(pattern?.name ?? "");
    setPatternDescription(pattern?.description ?? "");
    setPatternColor(pattern?.color ?? "#d7ff3f");
    setPatternCells(pattern?.cells ?? [10, 11, 12, 13, 14]);
    setPatternOpen(true);
  };

  const saveCustomPattern = async () => {
    if (!state || !patternName.trim() || !patternCells.length) {
      notify("Escribe un nombre y selecciona al menos una casilla.", "warning");
      return;
    }
    const editingOfficial = Boolean(
      editingPattern &&
      (!editingPattern.custom || state.globalPatternIds?.includes(editingPattern.id)),
    );
    const pattern: BingoPattern = {
      id: editingOfficial ? `custom-${crypto.randomUUID()}` : (editingPattern?.id ?? `custom-${crypto.randomUUID()}`),
      name: patternName.trim(),
      description: patternDescription.trim() || "Patrón personalizado",
      color: patternColor,
      category: "Personalizado",
      difficulty: patternCells.length > 12 ? "Alta" : patternCells.length > 7 ? "Media" : "Fácil",
      cells: patternCells,
      variants: [patternCells],
      custom: true,
    };
    try {
      await api({
        action: editingOfficial ? "replacePattern" : (editingPattern ? "updatePattern" : "savePattern"),
        gameId: state.game.id,
        pattern,
        ...(editingOfficial ? { replacesPatternId: editingPattern?.id } : {}),
      });
      setState({
        ...state,
        customPatterns: editingPattern && !editingOfficial
          ? state.customPatterns.map((item) => item.id === pattern.id ? pattern : item)
          : [pattern, ...state.customPatterns],
        deletedPatternIds: editingOfficial && editingPattern
          ? [...new Set([...(state.deletedPatternIds ?? []), editingPattern.id])]
          : state.deletedPatternIds,
        disabledPatternIds: editingOfficial && editingPattern
          ? state.disabledPatternIds.filter((id) => id !== editingPattern.id)
          : state.disabledPatternIds,
      });
      setPatternOpen(false);
      setEditingPattern(null);
      setPatternName("");
      setPatternDescription("");
      setPatternCells([10, 11, 12, 13, 14]);
      notify(`Patrón “${pattern.name}” ${editingPattern ? "actualizado" : "guardado y activo"} en la partida.`);
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : "No se pudo guardar el patrón.", "error");
    }
  };

  const saveGame = async () => {
    if (!state || !gameDraft.name.trim()) {
      notify("La partida necesita un nombre.", "warning");
      return;
    }
    try {
      await api({
        action: "updateGame",
        gameId: state.game.id,
        fields: { ...state.game, ...gameDraft },
      });
      setState({ ...state, game: { ...state.game, ...gameDraft } });
      setGameOpen(false);
      notify("Datos de la partida actualizados.");
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : "No se pudo guardar la partida.", "error");
    }
  };

  const updateAutoPause = async (autoPause: boolean) => {
    if (!state) return;
    const nextGame = { ...state.game, autoPause };
    setState({ ...state, game: nextGame });
    try {
      await api({ action: "updateGame", gameId: state.game.id, fields: nextGame });
      notify(autoPause ? "Pausa automática activada." : "La partida continuará al detectar bingo.");
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : "No se pudo guardar el ajuste.", "error");
    }
  };

  const exportCsv = () => {
    if (!state) return;
    const lines = [
      ["PARTIDA", state.game.name],
      ["PATRONES ACTIVOS", gamePatterns.map((pattern) => pattern.name).join(" · ")],
      ["BOLILLAS", state.draws.map((draw) => draw.number).join(" - ")],
      [],
      ["N.º IMPRESO", "ID INTERNO", "ESTADO", "ORIGEN", "PÁGINA", "NÚMEROS"],
      ...state.cards.map((card) => [
        card.printedNumber || "",
        card.number,
        card.status === "active" ? "Activo" : card.status === "inactive" ? "Inhabilitado" : "Anulado",
        card.sourceFile,
        String(card.sourcePage || ""),
        card.grid.map((number) => number || "LIBRE").join(" "),
      ]),
      [],
      ["GANADORES"],
      ["CARTÓN", "PATRÓN", "VALIDADO"],
      ...state.winners.map((winner) => [
        winner.cardNumber,
        winner.patternName,
        new Date(winner.validatedAt).toLocaleString("es-EC"),
      ]),
    ];
    const csv = lines
      .map((row) => row.map((cell) => `"${String(cell ?? "").replace(/"/g, '""')}"`).join(","))
      .join("\r\n");
    downloadBlob(new Blob([`\ufeff${csv}`], { type: "text/csv;charset=utf-8" }), "reporte-bingo.csv");
  };

  const exportExcel = async () => {
    if (!state) return;
    const XLSX = await import("xlsx");
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.json_to_sheet(
        state.cards.map((card) => ({
          "N.º impreso": card.printedNumber || "",
          "ID interno": card.number,
          Estado: card.status === "active" ? "Activo" : card.status === "inactive" ? "Inhabilitado" : "Anulado",
          Origen: card.sourceFile,
          Página: card.sourcePage || "",
          Números: card.grid.map((number) => number || "LIBRE").join(" "),
        })),
      ),
      "Cartones",
    );
    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.json_to_sheet(
        state.draws.map((draw, index) => ({
          Orden: index + 1,
          Bolilla: draw.number,
          Hora: new Date(draw.drawnAt).toLocaleString("es-EC"),
        })),
      ),
      "Bolillas",
    );
    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.json_to_sheet(
        state.winners.map((winner) => ({
          Cartón: winner.cardNumber,
          Patrón: winner.patternName,
          Validado: new Date(winner.validatedAt).toLocaleString("es-EC"),
        })),
      ),
      "Ganadores",
    );
    XLSX.writeFile(workbook, "reporte-bingo.xlsx");
  };

  const exportPdf = async () => {
    if (!state) return;
    const { jsPDF } = await import("jspdf");
    const pdf = new jsPDF();
    pdf.setFontSize(20);
    pdf.text("Reporte de partida — Bingo Control", 16, 20);
    pdf.setFontSize(11);
    pdf.text(`Partida: ${state.game.name}`, 16, 31);
    pdf.text(`Patrones activos: ${gamePatterns.length}`, 16, 38);
    pdf.text(`Cartones: ${state.cards.length}   Bolillas: ${state.draws.length}   Ganadores: ${state.winners.length}`, 16, 45);
    pdf.setFontSize(13);
    pdf.text("Historial de bolillas", 16, 58);
    pdf.setFontSize(10);
    pdf.text(state.draws.map((draw) => draw.number).join(" · ") || "Sin bolillas registradas", 16, 66, {
      maxWidth: 178,
    });
    let y = 88;
    pdf.setFontSize(13);
    pdf.text("Ganadores", 16, y);
    y += 8;
    pdf.setFontSize(10);
    if (!state.winners.length) {
      pdf.text("Aún no hay ganadores.", 16, y);
    } else {
      for (const winner of state.winners) {
        const card = state.cards.find((item) => item.id === winner.cardId);
        const pattern = availablePatterns.find((item) => item.id === winner.patternId);
        const blockHeight = card?.grid.length === 5 ? 28 : 58;
        if (y + blockHeight > 282) {
          pdf.addPage();
          y = 20;
        }
        pdf.setFont("helvetica", "bold");
        pdf.text(`Cartón #${winner.cardNumber} — ${winner.patternName}`, 16, y);
        pdf.setFont("helvetica", "normal");
        pdf.text(new Date(winner.validatedAt).toLocaleString("es-EC"), 128, y);
        y += 5;
        if (card && pattern) {
          const columns = card.grid.length === 5 ? 5 : 5;
          const rows = card.grid.length === 5 ? 1 : 5;
          const cellSize = 8;
          for (let row = 0; row < rows; row += 1) {
            for (let column = 0; column < columns; column += 1) {
              const index = row * columns + column;
              const value = card.grid[index];
              const target = pattern.cells.includes(index);
              const marked = value === 0 || called.has(value);
              pdf.setFillColor(target ? 215 : marked ? 220 : 245, target ? 255 : marked ? 235 : 245, target ? 63 : marked ? 220 : 245);
              pdf.rect(16 + column * cellSize, y + row * cellSize, cellSize, cellSize, "FD");
              pdf.setTextColor(target ? 20 : 45, 50, 45);
              pdf.text(value === 0 ? "L" : String(value), 20 + column * cellSize, y + 5.2 + row * cellSize, { align: "center" });
            }
          }
          pdf.setTextColor(0, 0, 0);
          pdf.text(`Origen: ${card.sourceFile}${card.sourcePage ? ` · pág. ${card.sourcePage}` : ""}`, 62, y + 6, { maxWidth: 125 });
          y += rows * cellSize + 9;
        } else {
          y += 7;
        }
      }
    }
    pdf.save("reporte-bingo.pdf");
  };

  const filteredCards = useMemo(() => {
    if (!state || view !== "cards") return [];
    const term = search.trim().toLowerCase();
    return state.cards
      .filter(
        (card) => {
          const matchesFilter = cardFilter === "all" || cardFilterFor(card) === cardFilter;
          const matchesSearch = !term
            || card.number.toLowerCase().includes(term)
            || card.sourceFile.toLowerCase().includes(term)
            || card.serial?.toLowerCase().includes(term);
          return matchesFilter && matchesSearch;
        },
      )
      .map((card, index) => {
        const wins = winnersByCard.get(card.id) ?? [];
        const nearest = nearestPatternForCard(card, called, allPatterns, wins);
        return { card, index, wins, nearest, progress: nearest.progress.progress };
      })
      .sort((a, b) => Number(b.wins.length > 0) - Number(a.wins.length > 0) || b.progress - a.progress || a.index - b.index);
  }, [allPatterns, called, cardFilter, search, state?.cards, view, winnersByCard]);
  const selectedCardIdSet = useMemo(() => new Set(selectedCardIds), [selectedCardIds]);
  const selectedCardCount = state?.cards.filter((card) => selectedCardIdSet.has(card.id)).length ?? 0;
  const allFilteredCardsSelected = filteredCards.length > 0 && filteredCards.every(({ card }) => selectedCardIdSet.has(card.id));

  const navItems: { id: View; label: string; icon: typeof Activity }[] = [
    { id: "dashboard", label: "Sala de juego", icon: LayoutDashboard },
    { id: "cards", label: "Cartones", icon: Grid3X3 },
    { id: "patterns", label: "Patrones", icon: Sparkles },
    { id: "verify", label: "Verificar bingo", icon: FileCheck2 },
    { id: "reports", label: "Reportes", icon: FileSpreadsheet },
    ...(state?.access.role === "admin"
      ? [{ id: "memberships" as View, label: "Usuarios", icon: UserRound }]
      : [{ id: "memberships" as View, label: "Membresía", icon: ShieldCheck }]),
  ];

  if (!authReady) {
    return (
      <main className="loading-screen">
        <div className="loading-mark"><span>B</span><i /></div>
        <p>Verificando tu cuenta</p>
      </main>
    );
  }

  if ((!authUser && !demoMode) || authMode === "update") {
    const title =
      authMode === "register"
        ? "Crear cuenta con Google"
        : authMode === "recover"
          ? "Recuperar acceso"
          : authMode === "update"
            ? "Define tu contraseña"
            : "Bienvenido";
    const description =
      authMode === "register"
        ? "Crea tu cuenta directamente con Google. Después, dentro de la aplicación, podrás solicitar una membresía."
        : authMode === "recover"
          ? "Te enviaremos un enlace seguro para cambiar tu contraseña."
          : authMode === "update"
            ? "Escribe una contraseña nueva para completar la activación."
            : "Inicia sesión para entrar a Bingo Control Pro.";
    return (
      <main className="auth-screen">
        <section className="auth-card">
          <div className="brand auth-brand">
            <div className="brand-mark"><span>B</span><i /></div>
            <div><strong>BINGO</strong><small>CONTROL PRO</small></div>
          </div>
          <span className="eyebrow"><ShieldCheck size={14} /> ACCESO SEGURO</span>
          <h1>{title}</h1>
          <p>{description}</p>
          {authMode !== "update" && (
            <div className="auth-tabs">
              <button className={authMode === "login" ? "active" : ""} onClick={() => { setAuthMode("login"); setAuthMessage(""); }} type="button">Ingresar</button>
              <button className={authMode === "register" ? "active" : ""} onClick={() => { setAuthMode("register"); setAuthMessage(""); }} type="button">Registrarse</button>
            </div>
          )}
          {authMode !== "register" && <form className="form-stack auth-form" onSubmit={(event) => { event.preventDefault(); void submitAuth(); }}>
            {authMode !== "update" && (
              <label>Correo electrónico<input autoComplete="email" onChange={(event) => setAuthEmail(event.target.value)} placeholder="nombre@correo.com" type="email" value={authEmail} /></label>
            )}
            {authMode !== "recover" && (
              <label>Contraseña<input autoComplete={authMode === "login" ? "current-password" : "new-password"} minLength={8} onChange={(event) => setAuthPassword(event.target.value)} placeholder="Mínimo 8 caracteres" type="password" value={authPassword} /></label>
            )}
            {authMessage && <div className="auth-message">{authMessage}</div>}
            <button className="primary-button auth-submit" disabled={authBusy} type="submit">
              {authBusy ? "Procesando..." : authMode === "recover" ? "Enviar enlace" : authMode === "update" ? "Guardar contraseña" : "Iniciar sesión"}
            </button>
          </form>}
          {(authMode === "login" || authMode === "register") && (
            <>
              {authMode !== "register" && <div className="auth-divider"><span>o</span></div>}
              <button className={`${authMode === "register" ? "primary-button" : "secondary-button"} auth-google`} disabled={authBusy} onClick={() => void signInWithGoogle()} type="button">
                {authMode === "register" ? "Crear cuenta con Google" : "Continuar con Google"}
              </button>
              {authMode === "login" && ADMIN_EMAILS.includes(authEmail.trim().toLowerCase()) && <button className="secondary-button" disabled={authBusy} onClick={() => void sendDeveloperLink()} type="button">Enviar enlace de desarrollador</button>}
            </>
          )}
          {authMode === "login" && <button className="auth-link" onClick={() => { setAuthMode("recover"); setAuthMessage(""); }} type="button">¿Olvidaste tu contraseña?</button>}
          {authMode === "recover" && <button className="auth-link" onClick={() => { setAuthMode("login"); setAuthMessage(""); }} type="button">Volver al inicio de sesión</button>}
          {authMode === "login" && <button className="secondary-button" onClick={() => { setAuthMode("register"); setAuthMessage(""); }} type="button">Crear cuenta con Google y probar demo</button>}
          <small>{authMode === "register" ? "Después de registrarte, entra a la aplicación; podrás cargar cartones y editar patrones. La demo permite 10 bolillas por jugada." : "Con Google puedes entrar y probar hasta 10 bolillas por jugada antes de solicitar una membresía."} Desarrolladores: <strong>{ADMIN_EMAILS.join(" y ")}</strong>.</small>
        </section>
      </main>
    );
  }

  if (loading && !state) {
    return (
      <main className="loading-screen">
        <div className="loading-mark"><span>B</span><i /></div>
        <p>Preparando la sala de juego</p>
      </main>
    );
  }

  if (access && !access.allowed) {
    const pending = access.membership?.status === "pending";
    const suspended = access.membership?.status === "suspended";
    return (
      <main className="member-access-layout">
        <aside className="member-access-sidebar">
          <div className="brand membership-brand">
            <div className="brand-mark"><span>B</span><i /></div>
            <div><strong>BINGO</strong><small>CONTROL PRO</small></div>
          </div>
          <span className="eyebrow">CUENTA</span>
          <button className="member-access-nav active" type="button"><ShieldCheck size={16} /> Membresía</button>
          <div className="member-access-sidebar-account"><UserRound size={16} /><span>{access.email}</span></div>
          <button className="member-access-signout" onClick={() => void supabase.auth.signOut()} type="button">Cerrar sesión</button>
        </aside>
        <section className="member-access-content">
          <header className="member-access-topbar"><span>CUENTA · MEMBRESÍA</span><span>{access.email}</span></header>
          <div className="member-access-main">
          <span className="eyebrow"><ShieldCheck size={14} /> ACCESO POR MEMBRESÍA</span>
          <h1>{suspended ? "Cuenta suspendida" : pending ? "Completa el envío de tu comprobante" : access.membership?.status === "rejected" ? "Solicitud rechazada" : "Solicita tu acceso"}</h1>
          <p>{suspended ? "Tu acceso está suspendido. Comunícate con administración para revisar el estado de tu cuenta; no puedes enviar una nueva solicitud mientras siga suspendida." : pending ? "La aplicación no puede comprobar si WhatsApp o correo llegó a enviarse. Adjunta el comprobante en el mensaje y, al volver, confirma el envío aquí. Si no lo enviaste, puedes abrir el mensaje nuevamente." : access.reason || "El administrador debe aprobar tu cuenta antes de ingresar."}</p>
          <div className="membership-email"><UserRound size={17} /><span>{access.email}</span></div>
            {suspended ? <div className="membership-suspended-note" role="status"><ShieldCheck size={18} /><span>Para solicitar una revisión, escribe a <a href={`mailto:${ADMIN_EMAIL}`}>{ADMIN_EMAIL}</a>.</span></div> : <div className="form-stack">
              {pending && <div className="membership-proof-note" role="status">Tu solicitud no se enviará a revisión hasta que confirmes que adjuntaste y enviaste el comprobante. Si todavía no lo enviaste, vuelve a abrir WhatsApp o correo.</div>}
              <label>Nombre completo<input autoComplete="name" onChange={(event) => { setMembershipName(event.target.value); setMembershipComposerOpened(false); setMembershipProofSent(false); }} placeholder="Tu nombre" required value={membershipName} /></label>
              <label>Número de comprobante<input autoComplete="off" onChange={(event) => { setMembershipReceipt(event.target.value); setMembershipComposerOpened(false); setMembershipProofSent(false); }} placeholder="Ej. 0012345678" required value={membershipReceipt} /></label>
              <label>Comprobante de depósito o transferencia<input accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" onChange={(event) => { setMembershipProofFile(event.target.files?.[0] ?? null); setMembershipRequestError(""); setMembershipComposerOpened(false); setMembershipProofSent(false); }} required type="file" /></label>
              <small className="membership-proof-note">Selecciona un comprobante legible y verificable (PDF/JPG/PNG, máximo 15 MB). WhatsApp/correo no adjunta archivos automáticamente: debes adjuntar el archivo seleccionado y enviarlo. El archivo no se guarda en la aplicación.</small>
              <label>WhatsApp <small>opcional</small><input onChange={(event) => { setMembershipPhone(event.target.value); setMembershipComposerOpened(false); setMembershipProofSent(false); }} placeholder="593999999999" value={membershipPhone} /></label>
              <div className="membership-plans">
                <button className={membershipPlan === "monthly" ? "active" : ""} onClick={() => { setMembershipPlan("monthly"); setMembershipComposerOpened(false); setMembershipProofSent(false); }} type="button"><strong>1 mes</strong><span>$10</span></button>
                <button className={membershipPlan === "six-months" ? "active" : ""} onClick={() => { setMembershipPlan("six-months"); setMembershipComposerOpened(false); setMembershipProofSent(false); }} type="button"><strong>6 meses</strong><span>$50</span></button>
                <button className={membershipPlan === "annual" ? "active" : ""} onClick={() => { setMembershipPlan("annual"); setMembershipComposerOpened(false); setMembershipProofSent(false); }} type="button"><strong>1 año</strong><span>$80</span></button>
              </div>
              <div className="membership-payment"><strong>Datos para la transferencia</strong><small>Titular: Byron Vera</small><small>Banco Pichincha · Ahorros 2210107606</small><small>Banco Internacional · Ahorros 1950703151</small><small>Banco Guayaquil · Ahorros 0061962064</small></div>
              <div className="membership-channel"><button className={membershipChannel === "email" ? "active" : ""} onClick={() => { setMembershipChannel("email"); setMembershipComposerOpened(false); setMembershipProofSent(false); }} type="button">Enviar por correo</button><button className={membershipChannel === "whatsapp" ? "active" : ""} onClick={() => { setMembershipChannel("whatsapp"); setMembershipComposerOpened(false); setMembershipProofSent(false); }} type="button">Enviar por WhatsApp</button></div>
              {membershipRequestError && <div aria-live="polite" className="membership-error">{membershipRequestError}</div>}
              <button className="secondary-button" disabled={membershipRequestBusy} onClick={openMembershipComposer} type="button">{membershipChannel === "whatsapp" ? "Abrir WhatsApp para enviar comprobante" : "Abrir correo para enviar comprobante"}</button>
              <label className="membership-confirm-sent"><input checked={membershipProofSent} disabled={!membershipComposerOpened} onChange={(event) => setMembershipProofSent(event.target.checked)} type="checkbox" />Ya adjunté y envié el comprobante por {membershipChannel === "whatsapp" ? "WhatsApp" : "correo"}.</label>
              <button className="primary-button" disabled={membershipRequestBusy || !membershipComposerOpened || !membershipProofSent} onClick={() => void requestMembership()} type="button">{membershipRequestBusy ? "Registrando solicitud…" : "Confirmar envío y solicitar membresía"}</button>
            </div>}
          {!suspended && <small>Administración y pagos: <a href={`mailto:${ADMIN_EMAIL}`}>{ADMIN_EMAIL}</a>. Cada cuenta funciona en un solo dispositivo.</small>}
          </div>
        </section>
      </main>
    );
  }

  if (error || !state || !game) {
    return (
      <main className="loading-screen error-screen">
        <AlertTriangle size={34} />
        <h1>No pudimos abrir la partida</h1>
        <p>{error || "La información no está disponible."}</p>
        <button className="primary-button" onClick={() => void refresh()} type="button">
          <RefreshCw size={17} /> Reintentar
        </button>
      </main>
    );
  }

  return (
    <main className="app-shell">
      <aside className={`sidebar ${sidebarOpen ? "open" : ""}`}>
        <div className="brand">
          <div className="brand-mark"><span>B</span><i /></div>
          <div><strong>BINGO</strong><small>CONTROL PRO</small></div>
          <button className="sidebar-close" onClick={() => setSidebarOpen(false)} type="button"><X size={20} /></button>
        </div>
        <div className="operator">
          <div className="operator-avatar"><UserRound size={18} /></div>
          <div><strong>{state.access.role === "admin" ? "Administrador" : "Operador"}</strong><span><i /> {authUser?.email || "Modo demo"}</span></div>
          <ChevronRight size={17} />
        </div>
        <nav>
          <span className="nav-label">OPERACIÓN</span>
          {navItems.map(({ id, label, icon: Icon }) => (
            <button
              className={view === id ? "active" : ""}
              key={id}
              onClick={() => { setView(id); setSidebarOpen(false); }}
              type="button"
            >
              <Icon size={19} />
              {label}
              {id === "cards" && <em>{state.cards.length}</em>}
            </button>
          ))}
          <span className="nav-label">SISTEMA</span>
          <button onClick={() => setSettingsOpen(true)} type="button"><Settings2 size={19} /> Configuración</button>
          <button onClick={() => setView("reports")} type="button"><History size={19} /> Auditoría</button>
        </nav>
        <div className="sidebar-pattern">
          <div className="eyebrow"><Zap size={13} /> TODOS ACTIVOS</div>
          <div className="pattern-lockup">
            <span className="pattern-multi-icon"><Sparkles size={20} /></span>
            <div><strong>{gamePatterns.length} patrones</strong><span>Evaluación simultánea</span></div>
          </div>
          <button onClick={() => setView("patterns")} type="button">Ver patrones <ChevronRight size={15} /></button>
        </div>
        <footer className="sidebar-footer"><ShieldCheck size={15} /> Guardado automático activo</footer>
      </aside>
      {sidebarOpen && <button aria-label="Cerrar menú" className="sidebar-backdrop" onClick={() => setSidebarOpen(false)} type="button" />}

      <section className="main-stage">
        <header className="topbar">
          <button className="mobile-menu icon-button" onClick={() => setSidebarOpen(true)} type="button"><Menu size={21} /></button>
          <div className="game-title">
            <span>PARTIDA ACTUAL</span>
            <div>
              <h1>{game.name}</h1>
              <button onClick={() => setGameOpen(true)} type="button"><PencilLine size={14} /></button>
              <b className={`status-pill status-${game.status}`}>
                <i />
                {game.status === "running" ? "En juego" : game.status === "paused" ? "Pausada" : game.status === "finished" ? "Finalizada" : "Lista"}
              </b>
            </div>
          </div>
          <div className="top-actions">
            <div className="game-clock"><Clock3 size={18} /><div><span>TIEMPO DE JUEGO</span><strong><GameDuration startedAt={game?.startedAt} /></strong></div></div>
            <button className="icon-button" onClick={() => setSound(!sound)} title={sound ? "Silenciar" : "Activar sonido"} type="button">
              {sound ? <Volume2 size={19} /> : <VolumeX size={19} />}
            </button>
            <button className="icon-button" onClick={() => setSettingsOpen(true)} type="button"><Settings2 size={19} /></button>
            <button className="secondary-button compact" onClick={() => setNewGamePromptOpen(true)} type="button"><RefreshCw size={16} /> Nuevo juego</button>
            <button className="primary-button compact" onClick={openManualCardEntry} type="button"><Plus size={17} /> Cartón</button>
          </div>
        </header>

        <div className="content">
          {demoMode && <div className="demo-membership-banner"><div><strong>Modo demo · {Math.max(0, (state.access.demoDrawLimit ?? 10) - (state.access.demoDrawsUsed ?? 0))} bolillas disponibles en esta jugada</strong><span>Puedes navegar, cargar cartones y editar patrones. Para registrar más bolillas, solicita una membresía.</span></div><button className="secondary-button compact" onClick={() => setView("memberships")} type="button">Solicitar membresía</button></div>}
          {view === "dashboard" && (
            <motion.div animate={{ opacity: 1, y: 0 }} className="view-stack" initial={{ opacity: 0, y: 8 }}>
              <div className="section-heading">
                <div><span className="eyebrow">CENTRO DE CONTROL</span><h2>La partida, en un vistazo.</h2></div>
                <div className="heading-actions">
                  {state.draws.length > 0 && (
                    <button className="secondary-button" onClick={togglePause} type="button">
                      {game.status === "paused" ? <Play size={16} /> : <Pause size={16} />}
                      {game.status === "paused" ? "Reanudar" : "Pausar"}
                    </button>
                  )}
                  <button className="ghost-button" onClick={resetGame} type="button"><RotateCcw size={16} /> Reiniciar</button>
                </div>
              </div>

              <div className="stats-grid">
                <StatCard accent="lime" detail={`${state.cards.filter((card) => card.status === "active").length} activos`} icon={Grid3X3} label="Cartones cargados" value={state.cards.length} />
                <StatCard accent="mint" detail={`${75 - state.draws.length} restantes`} icon={CircleGauge} label="Bolillas sorteadas" value={state.draws.length} />
                <StatCard accent="amber" detail={state.winners.length ? "Validación confirmada" : "Sin coincidencias completas"} icon={Trophy} label="Ganadores" value={state.winners.length} />
                <StatCard accent="blue" detail="Evaluación simultánea" icon={Sparkles} label="Patrones activos" value={gamePatterns.length} />
              </div>

              <div className="dashboard-layout">
              <div className="game-grid">
                <section className="panel caller-panel">
                  <div className="panel-heading">
                    <div><span className="eyebrow"><Activity size={13} /> CONTROL DE BOLILLAS</span><h3>Registrar nueva bolilla</h3></div>
                    <span className="secure-badge"><ShieldCheck size={14} /> Sin duplicados</span>
                  </div>
                  <div className="caller-body">
                    <div className={`last-ball ${lastDraw ? "has-ball" : ""}`}>
                      <span>ÚLTIMA BOLILLA</span>
                      <strong>{lastDraw?.number ?? "—"}</strong>
                      <small>{lastDraw ? new Date(lastDraw.drawnAt).toLocaleTimeString("es-EC", { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "Esperando el primer número"}</small>
                    </div>
                    <div className="ball-entry">
                      <label htmlFor="ball-number">Número extraído</label>
                      <div>
                        <input
                          id="ball-number"
                          inputMode="numeric"
                          max="75"
                          min="1"
                          onChange={(event) => setBallInput(event.target.value.replace(/\D/g, "").slice(0, 2))}
                          onKeyDown={(event) => { if (event.key === "Enter") void registerBall(ballInput); }}
                          placeholder="00"
                          value={ballInput}
                        />
                        <button className="draw-button" onClick={() => void registerBall(ballInput)} type="button">
                          Confirmar bolilla <ArrowLeft size={18} />
                        </button>
                      </div>
                      <div className="entry-shortcuts">
                        <button onClick={() => setBallBoardOpen(!ballBoardOpen)} type="button"><Gamepad2 size={15} /> Teclado visual</button>
                        <button disabled={!lastDraw} onClick={undoLastDraw} type="button"><RotateCcw size={15} /> Deshacer última</button>
                      </div>
                    </div>
                  </div>
                  <AnimatePresence>
                    {ballBoardOpen && (
                      <motion.div animate={{ height: "auto", opacity: 1 }} className="number-board-wrap" exit={{ height: 0, opacity: 0 }} initial={{ height: 0, opacity: 0 }}>
                        <div className="number-board">
                          {Array.from({ length: 75 }, (_, index) => index + 1).map((number) => (
                            <button
                              className={called.has(number) ? "called" : ""}
                              disabled={called.has(number) || game.status === "paused"}
                              key={number}
                              onClick={() => void registerBall(number)}
                              type="button"
                            >
                              {number}
                            </button>
                          ))}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </section>

              </div>

              <div className="dashboard-side-stack">
                <section className="panel live-patterns-panel">
                  <div className="panel-heading">
                    <div><span className="eyebrow"><Sparkles size={13} /> PATRONES EN JUEGO</span><h3>Todos se verifican con cada bolilla</h3></div>
                    <span className="secure-badge"><Activity size={14} /> {gamePatterns.length} activos</span>
                  </div>
                  <div className="live-pattern-grid">
                    {patternStatuses.map(({ pattern, cards, nearest, winners }) => (
                      <article className={`live-pattern-card ${winners ? "live-pattern-won" : ""}`} key={pattern.id}>
                        <div>
                          <PatternMini pattern={pattern} />
                          <span><strong>{pattern.name}</strong><small>{pattern.category} · {pattern.difficulty}</small></span>
                        </div>
                        <div className="pattern-live-progress">
                          <span><i style={{ width: `${Math.round(nearest * 100)}%` }} /></span>
                          <b>{Math.round(nearest * 100)}%</b>
                        </div>
                        <footer>
                          <span>{cards} cartones compatibles</span>
                          <strong>{winners ? `${winners} ganador${winners === 1 ? "" : "es"}` : "En juego"}</strong>
                          {winners > 0 && (
                            <button
                              aria-label={`Inhabilitar ${pattern.name} después de su premio`}
                              className="live-pattern-disable"
                              onClick={() => void togglePattern(pattern, false)}
                              type="button"
                            >
                              Inhabilitar patrón
                            </button>
                          )}
                        </footer>
                      </article>
                    ))}
                  </div>
                </section>

                <section className="panel history-panel">
                  <div className="panel-heading">
                    <div><span className="eyebrow"><History size={13} /> SECUENCIA</span><h3>Historial de bolillas</h3></div>
                    <strong>{Math.round((state.draws.length / 75) * 100)}%</strong>
                  </div>
                  {state.draws.length ? (
                    <>
                      <div className="draw-history">
                        {[...state.draws].reverse().slice(0, 18).map((draw, index) => (
                          <span className={index === 0 ? "latest" : ""} key={draw.id}>{draw.number}</span>
                        ))}
                      </div>
                      <div className="game-progress"><span><i style={{ width: `${(state.draws.length / 75) * 100}%` }} /></span><small>{75 - state.draws.length} números restantes</small></div>
                    </>
                  ) : (
                    <EmptyState icon={CircleGauge} text="Cada bolilla aparecerá aquí en el orden exacto de salida." title="Aún no empieza el sorteo" />
                  )}
                </section>
              </div>

              <div className="lower-grid">
                <section className="panel">
                  <div className="panel-heading">
                    <div><span className="eyebrow">CARTONES MÁS CERCA</span><h3>Seguimiento en tiempo real</h3></div>
                    <button className="text-button" onClick={() => setView("cards")} type="button">Ver todos <ChevronRight size={15} /></button>
                  </div>
                  {dashboardCards.length ? (
                    <div className="live-ticket-grid">
                      {dashboardCards.map(({ card, wins, nearest }) => (
                          <CardPreview
                            called={called}
                            card={card}
                            key={card.id}
                            onToggleStatus={toggleCardStatus}
                            patterns={allPatterns}
                            precomputedNearest={nearest}
                            wins={wins}
                          />
                        ))}
                    </div>
                  ) : (
                    <EmptyState
                      action={<button className="secondary-button" onClick={() => setView("cards")} type="button"><UploadCloud size={16} /> Cargar cartones</button>}
                      icon={Grid3X3}
                      text="Importa un PDF o crea el primer cartón manualmente."
                      title="Sin cartones en juego"
                    />
                  )}
                </section>
              </div>
              </div>
              <section className="panel winners-panel">
                <div className="panel-heading">
                  <div><span className="eyebrow"><Award size={13} /> VALIDACIONES</span><h3>Ganadores recientes</h3></div>
                  {state.winners.length > 0 && <span className="winner-count">{state.winners.length}</span>}
                </div>
                {state.winners.length ? (
                  <div className="winner-list">
                    {state.winners.slice(0, 4).map((winner) => (
                      <button key={winner.id} onClick={() => setWinnerModal([winner])} type="button">
                        <span><Trophy size={17} /></span>
                        <div><strong>Cartón {cardNumberLabel(state.cards.find((card) => card.id === winner.cardId) ?? { number: winner.cardNumber })}</strong><small>{winner.patternName}</small></div>
                        <time>{new Date(winner.validatedAt).toLocaleTimeString("es-EC", { hour: "2-digit", minute: "2-digit" })}</time>
                      </button>
                    ))}
                  </div>
                ) : (
                  <EmptyState icon={Trophy} text="El motor verificará automáticamente todos los cartones." title="Esperando un bingo" />
                )}
              </section>
            </motion.div>
          )}

          {view === "cards" && (
            <motion.div animate={{ opacity: 1, y: 0 }} className="view-stack" initial={{ opacity: 0, y: 8 }}>
              <div className="section-heading">
                <div><span className="eyebrow">ADMINISTRACIÓN</span><h2>Cartones de la partida.</h2><p>Importa PDFs digitales o escaneados; también puedes completar una tabla manualmente.</p></div>
                <div className="section-actions">{access?.role === "admin" && <><button className="secondary-button" onClick={() => proMaxFileInputRef.current?.click()} type="button"><FileText size={17} /> Importar Studio</button><button className="primary-button" onClick={openManualCardEntry} type="button"><SquarePen size={17} /> Ingreso manual</button></>}</div>
              </div>
              <input
                accept="application/pdf,.pdf,image/jpeg,.jpg,.jpeg,image/png,.png"
                className="visually-hidden"
                multiple
                onChange={(event) => void prepareFilesForImport(Array.from(event.target.files ?? []))}
                ref={fileInputRef}
                type="file"
              />
              {access?.role === "admin" && <input
                accept="application/json,.json"
                className="visually-hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) void inspectProMaxPackage(file);
                }}
                ref={proMaxFileInputRef}
                type="file"
              />}
              <section
                className={`upload-zone ${processingFiles ? "processing" : ""}`}
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => {
                  event.preventDefault();
                  void prepareFilesForImport(Array.from(event.dataTransfer.files));
                }}
              >
                {preparingPageSelection ? (
                  <>
                    <span className="upload-icon"><LoaderCircle className="spin" size={29} /></span>
                    <div><strong>Preparando selección de páginas</strong><p>Leyendo la cantidad de páginas de cada archivo; todavía no inicia el OCR.</p></div>
                  </>
                ) : processingFiles ? (
                  <>
                    <span className="upload-icon"><LoaderCircle className="spin" size={29} /></span>
                    <div><strong>{pdfProgress?.stage ?? "Preparando PDF"}</strong><p>{pdfProgress?.file} · página {pdfProgress?.page ?? 0} de {pdfProgress?.pages ?? 0}</p></div>
                    <div className="upload-progress"><i style={{ width: `${pdfProgress?.percent ?? 4}%` }} /></div>
                  </>
                ) : (
                  <>
                    <span className="upload-icon"><UploadCloud size={29} /></span>
                    <div><strong>Suelta aquí PDF o imágenes JPG/PNG</strong><p>Detectamos texto digital y usamos OCR cuando la página es una imagen.</p></div>
                    <button className="secondary-button" onClick={() => fileInputRef.current?.click()} type="button">Seleccionar archivos</button>
                    <small>PDF multipágina, JPG o PNG · hasta 50 MB por archivo</small>
                  </>
                )}
              </section>
              {proMaxImport && (
                <section className="promax-import-panel">
                  <div className="promax-import-head">
                    <div><span className="eyebrow">PAQUETE VALIDADO</span><h3>Importación desde Bingo ProMax Studio</h3><p>Se incorporarán estos cartones a la partida actual. La partida y los cartones existentes no se reemplazarán.</p></div>
                    <span className="secure-badge">v{proMaxImport.schemaVersion}</span>
                  </div>
                  <div className="promax-import-summary">
                    <span><strong>{proMaxImport.cards.length}</strong><small>cartones válidos</small></span>
                    <span><strong>{proMaxImport.rejected.length}</strong><small>pendientes</small></span>
                    <span><strong>{proMaxImport.blocks}</strong><small>bloques</small></span>
                    <span><strong>{proMaxImport.campaigns}</strong><small>campañas</small></span>
                    <span><strong>{proMaxImport.patterns.length}</strong><small>patrones incluidos</small></span>
                  </div>
                  {proMaxImport.game && <div className="promax-import-game"><strong>{proMaxImport.game.name}</strong><span>{proMaxImport.game.date || "Fecha no indicada"} · patrón sugerido: {proMaxImport.game.activePatternName || "no indicado"}</span></div>}
                  {access?.role === "admin" && proMaxImport.patterns.length > 0 && <label className="promax-import-option"><input checked={syncProMaxPatterns} disabled={proMaxImportBusy} onChange={(event) => setSyncProMaxPatterns(event.target.checked)} type="checkbox" /><span><strong>Sincronizar patrones del paquete</strong><small>Crea o actualiza los patrones de Studio y habilita los que estén marcados como activos.</small></span></label>}
                  {proMaxImportProgress && <div className="promax-import-progress"><div><span>Importando por lotes de {PROMAX_IMPORT_CHUNK_SIZE} cartones</span><b>{proMaxImportProgress.completed.toLocaleString("es-EC")} / {proMaxImportProgress.total.toLocaleString("es-EC")}</b></div><i><em style={{ width: `${(proMaxImportProgress.completed / proMaxImportProgress.total) * 100}%` }} /></i></div>}
                  <div className="promax-import-actions"><button className="ghost-button" disabled={proMaxImportBusy} onClick={() => setProMaxImport(null)} type="button">Cancelar</button><button className="primary-button" disabled={proMaxImportBusy || !proMaxImport.cards.length} onClick={() => void importProMaxPackage()} type="button">{proMaxImportBusy ? <LoaderCircle className="spin" size={16} /> : <Check size={16} />} {proMaxImportBusy ? "Importando…" : "Importar en la partida actual"}</button></div>
                </section>
              )}
              {importWarnings.length > 0 && (
                <section className="warning-box">
                  <AlertTriangle size={19} />
                  <div><strong>Revisión de la última importación</strong>{importWarnings.slice(0, 8).map((warning) => <p key={warning}>{warning}</p>)}</div>
                  <button onClick={() => setImportWarnings([])} type="button"><X size={17} /></button>
                </section>
              )}
              {state.files.length > 0 && (
                <section className="file-strip">
                  {state.files.slice(0, 4).map((file) => (
                    <div key={file.id}><span><FileCheck2 size={18} /></span><div><strong>{file.name}</strong><small>{file.pages} páginas · {file.cards} cartones</small></div><Check size={16} /></div>
                  ))}
                </section>
              )}
              <div className="cards-toolbar">
                <div className="search-box"><Search size={17} /><input onChange={(event) => setSearch(event.target.value)} placeholder="Buscar por cartón, serie o archivo…" value={search} /></div>
                <div><span>{filteredCards.length} cartones · ordenados por avance</span><span>{state.cards.filter((card) => card.status === "void").length} anulados</span><span>{state.cards.filter((card) => card.status === "inactive").length} inhabilitados</span>{state.cards.some((card) => card.status === "void") && <button className="ghost-button compact danger-button" onClick={() => void deleteVoidedCards()} type="button"><Trash2 size={14} /> Eliminar anulados</button>}</div>
              </div>
              {access?.role === "admin" && <div className="cards-selection-toolbar">
                <label><input aria-label="Seleccionar todos los cartones filtrados" checked={allFilteredCardsSelected} disabled={!filteredCards.length} onChange={toggleAllFilteredCards} type="checkbox" /><span>Seleccionar todos los resultados ({filteredCards.length})</span></label>
                <div className="cards-selection-actions"><span aria-live="polite">{selectedCardCount} seleccionados</span>{selectedCardCount > 0 && <button className="ghost-button compact" onClick={() => setSelectedCardIds([])} type="button">Limpiar selección</button>}<button className="ghost-button compact" disabled={!selectedCardCount} onClick={() => void setSelectedCardsStatus("inactive")} type="button"><Pause size={14} /> Inhabilitar seleccionados</button><button className="ghost-button compact" disabled={!selectedCardCount} onClick={() => void setSelectedCardsStatus("void")} type="button"><Ban size={14} /> Anular seleccionados</button>{selectedCardCount > 0 && state.cards.some((card) => selectedCardIdSet.has(card.id) && card.status !== "active") && <button className="ghost-button compact" onClick={() => void setSelectedCardsStatus("active")} type="button"><RotateCcw size={14} /> Reactivar</button>}<button className="ghost-button compact danger-button" disabled={!selectedCardCount} onClick={() => void deleteSelectedCards()} type="button"><Trash2 size={14} /> Eliminar seleccionados ({selectedCardCount})</button></div>
              </div>}
              <div className="pattern-filter-bar card-filter-bar" aria-label="Filtrar cartones por formato">
                <span>Filtrar cartones:</span>
                {([
                  ["all", "Todos"],
                  ["5x5", "Cartones 5×5"],
                  ["sabrositos", "Sabrositos"],
                  ["numeros", "Números"],
                  ["adicionales", "Juegos adicionales"],
                ] as Array<[CardFilter, string]>).map(([value, label]) => {
                  const count = value === "all" ? state.cards.length : state.cards.filter((card) => cardFilterFor(card) === value).length;
                  return <button aria-pressed={cardFilter === value} className={cardFilter === value ? "active" : ""} key={value} onClick={() => setCardFilter(value)} type="button">{label} <b>{count}</b></button>;
                })}
              </div>
              <div className="card-legend" aria-label="Controles de visualización del cartón">
                <button aria-pressed={cardLayers.called} className={cardLayers.called ? "active" : ""} onClick={() => setCardLayers((current) => ({ ...current, called: !current.called }))} type="button"><i className="called-number" /> Número sorteado</button>
                <button aria-pressed={cardLayers.pattern} className={cardLayers.pattern ? "active" : ""} onClick={() => setCardLayers((current) => ({ ...current, pattern: !current.pattern }))} type="button"><i className="pattern-cell" /> Patrón más cercano</button>
                <button aria-pressed={cardLayers.pending} className={cardLayers.pending ? "active" : ""} onClick={() => setCardLayers((current) => ({ ...current, pending: !current.pending }))} type="button"><i /> Pendientes</button>
                <b><Activity size={13} /> Sincronización en vivo cada 4 s</b>
              </div>
              {filteredCards.length ? (
                <>
                <div className="ticket-grid">
                  {filteredCards.map(({ card, nearest }) => (
                    <CardPreview
                      card={card}
                      called={called}
                      key={card.id}
                      onDelete={access?.role === "admin" ? deleteCard : undefined}
                      onEdit={access?.role === "admin" ? openCardEditor : undefined}
                      onToggleStatus={access?.role === "admin" ? toggleCardStatus : undefined}
                      patterns={allPatterns}
                      precomputedNearest={nearest}
                      selected={selectedCardIdSet.has(card.id)}
                      onSelect={access?.role === "admin" ? toggleSelectedCard : undefined}
                      showCalled={cardLayers.called}
                      showPattern={cardLayers.pattern}
                      showPending={cardLayers.pending}
                        wins={winnersByCard.get(card.id) ?? []}
                    />
                  ))}
                </div>
                </>
              ) : (
                <EmptyState
                  action={<div className="empty-actions"><button className="primary-button" onClick={() => fileInputRef.current?.click()} type="button"><UploadCloud size={16} /> Importar PDF</button>{access?.role === "admin" && <button className="secondary-button" onClick={openManualCardEntry} type="button"><SquarePen size={16} /> Crear manual</button>}</div>}
                  icon={Grid3X3}
                  text={search ? "Prueba con otro número, serie o nombre de archivo." : "Los cartones aparecerán aquí después de importarlos o crearlos."}
                  title={search ? "No hay coincidencias" : "La colección está vacía"}
                />
              )}
            </motion.div>
          )}

          {view === "patterns" && (
            <motion.div animate={{ opacity: 1, y: 0 }} className="view-stack" initial={{ opacity: 0, y: 8 }}>
                <div className="section-heading">
                <div><span className="eyebrow">MODALIDADES</span><h2>Administra los patrones del juego.</h2><p>Los filtros por categoría muestran solo patrones habilitados en esta jugada. Usa «Inhabilitados» para revisarlos o reactivarlos. Solo desarrolladores pueden publicar patrones predefinidos para todos.</p></div>
                <div className="section-actions">{access?.role === "admin" && <button aria-label="Dejar los patrones actuales como predefinidos para todos los usuarios" className="secondary-button" disabled={publishingPatternDefaults} onClick={() => void publishPatternDefaults()} title="Guardar los patrones y su estado actual como predefinidos para todas las cuentas" type="button"><Check size={16} /> {publishingPatternDefaults ? "Publicando…" : "Dejar como predefinidos"}</button>}<button className="ghost-button" onClick={() => setSelectedPatternIds((current) => { const visibleIds = filteredPatterns.map((pattern) => pattern.id); const allVisibleSelected = visibleIds.length > 0 && visibleIds.every((id) => current.includes(id)); return allVisibleSelected ? current.filter((id) => !visibleIds.includes(id)) : [...new Set([...current, ...visibleIds])]; })} type="button">{filteredPatterns.length > 0 && filteredPatterns.every((pattern) => selectedPatternIds.includes(pattern.id)) ? "Deseleccionar todos" : "Seleccionar todos los patrones"}</button><button className="secondary-button" disabled={!selectedPatternIds.length} onClick={() => void deleteSelectedPatterns()} type="button"><Trash2 size={16} /> Eliminar seleccionados ({selectedPatternIds.length})</button><button className="primary-button" onClick={() => openPatternEditor()} type="button"><Plus size={17} /> Crear patrón</button></div>
              </div>
              <div className="pattern-filter-bar" aria-label="Filtrar patrones">
                <span>Filtrar patrones:</span>
                {([
                  ["all", "Todos"],
                  ["cartones", "Cartones"],
                  ["numeros", "Números"],
                  ["adicionales", "Adicionales"],
                  ["sabrositos", "Sabrositos"],
                  ["inhabilitados", "Inhabilitados"],
                ] as Array<[PatternFilter, string]>).map(([value, label]) => {
                  const count = value === "all"
                    ? allPatterns.length
                    : value === "inhabilitados"
                      ? inactivePatterns.length
                      : allPatterns.filter((pattern) => patternMatchesFilter(pattern, value)).length;
                  return <button aria-pressed={patternFilter === value} className={patternFilter === value ? "active" : ""} key={value} onClick={() => { setPatternFilter(value); setPatternLimit(60); }} type="button">{label} <b>{count}</b></button>;
                })}
              </div>
              <section className="active-pattern-hero all-patterns-hero">
                <div>
                  <span className="eyebrow"><Zap size={14} /> VERIFICACIÓN SIMULTÁNEA</span>
                  <h3>{gamePatterns.length} patrones habilitados</h3>
                  <p>Solo las figuras habilitadas se verifican con cada bolilla. Los cambios afectan únicamente al juego actual.</p>
                  <div><b>{BUILTIN_PATTERNS.length} oficiales</b><b>{state.customPatterns.length} personalizados</b><b>{state.disabledPatternIds.length} inhabilitados</b></div>
                </div>
                <div className="pattern-stack-preview">
                  {gamePatterns.slice(0, 4).map((pattern) => <PatternMini key={pattern.id} pattern={pattern} />)}
                </div>
              </section>
              <div className="pattern-grid">
                {visiblePatterns.map((pattern) => {
                  const enabled = !state.disabledPatternIds.includes(pattern.id);
                  const hasWinner = state.winners.some((winner) => winner.patternId === pattern.id);
                  return (
                  <article className={`pattern-card ${enabled ? "active" : "disabled"}`} key={pattern.id}>
                      <div className="pattern-card-top"><PatternMini pattern={pattern} /><span><input aria-label={`Seleccionar ${pattern.name}`} checked={selectedPatternIds.includes(pattern.id)} onChange={(event) => setSelectedPatternIds((current) => event.target.checked ? [...new Set([...current, pattern.id])] : current.filter((id) => id !== pattern.id))} type="checkbox" /> {enabled ? <Check size={14} /> : <Pause size={14} />} {enabled ? "En juego" : "Inhabilitado"}</span></div>
                      <strong>{pattern.name}</strong>
                      <p>{pattern.description}</p>
                      {hasWinner && <div className="pattern-winner-note"><Trophy size={13} /> Ya tiene ganador</div>}
                      <div className="pattern-actions">
                        <button className={enabled ? "ghost-button" : "secondary-button"} onClick={() => void togglePattern(pattern, !enabled)} type="button">
                          {enabled ? "Inhabilitar" : "Habilitar"}
                        </button>
                        <button className="icon-button" onClick={() => openPatternEditor(pattern)} title="Editar patrón en esta partida" type="button"><SquarePen size={15} /></button>
                        <button className="icon-button danger-button" onClick={() => void deletePattern(pattern)} title="Eliminar patrón de esta partida" type="button"><Trash2 size={15} /></button>
                      </div>
                      {(normalizePatternCategory(pattern) === "Números" || normalizePatternCategory(pattern) === "Numeros") && <fieldset className="pattern-targets">
                        <legend>Jugar este patrón en</legend>
                        <label><input checked={pattern.playOn?.includes("numbers") ?? true} onChange={(event) => void setPatternTarget(pattern, "numbers", event.target.checked)} type="checkbox" /> Hojas de números (figura completa)</label>
                        <label><input checked={pattern.playOn?.includes("classic-5x5") ?? false} onChange={(event) => void setPatternTarget(pattern, "classic-5x5", event.target.checked)} type="checkbox" /> Tablones 5×5</label>
                      </fieldset>}
                      <footer><span>{pattern.category}</span><span>{pattern.difficulty}</span></footer>
                  </article>
                  );
                })}
              </div>
              {visiblePatterns.length < filteredPatterns.length && <button className="secondary-button" onClick={() => setPatternLimit((current) => current + 60)} type="button">Cargar más patrones ({filteredPatterns.length - visiblePatterns.length} restantes)</button>}
            </motion.div>
          )}

          {view === "reports" && (
            <motion.div animate={{ opacity: 1, y: 0 }} className="view-stack" initial={{ opacity: 0, y: 8 }}>
              <div className="section-heading">
                <div><span className="eyebrow">INFORMES Y CONTROL</span><h2>Todo queda registrado.</h2><p>Exporta la partida actual y consulta sus indicadores clave.</p></div>
              </div>
              <div className="report-grid">
                <button onClick={exportPdf} type="button"><span className="report-icon pdf"><FileText size={23} /></span><div><strong>Reporte PDF</strong><p>Resumen ejecutivo, bolillas y ganadores.</p></div><Download size={18} /></button>
                <button onClick={() => void exportExcel()} type="button"><span className="report-icon excel"><FileSpreadsheet size={23} /></span><div><strong>Libro Excel</strong><p>Hojas separadas para cartones, bolillas y ganadores.</p></div><Download size={18} /></button>
                <button onClick={exportCsv} type="button"><span className="report-icon csv"><BookOpen size={23} /></span><div><strong>Archivo CSV</strong><p>Datos compatibles con cualquier sistema.</p></div><Download size={18} /></button>
              </div>
              <section className="panel winning-cards-report">
                <div className="panel-heading">
                  <div><span className="eyebrow">CARTONES GANADORES</span><h3>Tabla y patrón premiado</h3></div>
                  <span className="winner-count">{state.winners.length}</span>
                </div>
                {state.winners.length ? (
                  <div className="winning-cards-grid">
                    {state.winners.map((winner) => {
                      const card = state.cards.find((item) => item.id === winner.cardId);
                      const pattern = [...availablePatterns, COMPACT_CARD_PATTERN].find((item) => item.id === winner.patternId);
                      if (!card || !pattern) return null;
                      return (
                        <article className="winning-card-report" key={winner.id}>
                          <header><span><Trophy size={15} /> Cartón {cardNumberLabel(card)}</span><b>{winner.patternName}</b></header>
                          <BingoGrid called={called} compact grid={card.grid} pattern={pattern} />
                          <footer><span>{card.sourceFile}{card.sourcePage ? ` · pág. ${card.sourcePage}` : ""}</span><time>{new Date(winner.validatedAt).toLocaleString("es-EC")}</time></footer>
                        </article>
                      );
                    })}
                  </div>
                ) : (
                  <EmptyState icon={Trophy} text="Cuando exista un bingo se mostrará aquí el cartón completo y la figura ganadora." title="Aún no hay cartones ganadores" />
                )}
              </section>
              <div className="report-summary">
                <section className="panel">
                  <div className="panel-heading"><div><span className="eyebrow">RESUMEN</span><h3>{game.name}</h3></div><span className={`status-pill status-${game.status}`}><i />{game.status}</span></div>
                  <dl>
                    <div><dt>Fecha</dt><dd>{new Date(`${game.date}T12:00:00`).toLocaleDateString("es-EC", { dateStyle: "long" })}</dd></div>
                    <div><dt>Premio</dt><dd>{game.prize || "No especificado"}</dd></div>
                    <div><dt>Patrones activos</dt><dd>{gamePatterns.length}</dd></div>
                    <div><dt>Duración</dt><dd><GameDuration startedAt={game?.startedAt} /></dd></div>
                    <div><dt>Cartones activos</dt><dd>{state.cards.filter((card) => card.status === "active").length}</dd></div>
                    <div><dt>PDF importados</dt><dd>{state.files.length}</dd></div>
                  </dl>
                </section>
                <section className="panel audit-panel">
                  <div className="panel-heading"><div><span className="eyebrow">TRAZABILIDAD</span><h3>Eventos de la partida</h3></div><ShieldCheck size={20} /></div>
                  <div className="audit-list">
                    {state.draws.slice(-6).reverse().map((draw) => (
                      <div key={draw.id}><i /><div><strong>Bolilla {draw.number} registrada</strong><span>Validación automática completada</span></div><time>{new Date(draw.drawnAt).toLocaleTimeString("es-EC", { hour: "2-digit", minute: "2-digit" })}</time></div>
                    ))}
                    {!state.draws.length && <EmptyState icon={History} text="Los movimientos aparecerán al comenzar el juego." title="Sin actividad todavía" />}
                  </div>
                </section>
              </div>
            </motion.div>
          )}

          {view === "verify" && <CardPhotoReview called={called} gameName={game.name} patterns={gamePatterns} />}

          {view === "memberships" && state.access.role === "admin" && (
            <motion.div animate={{ opacity: 1, y: 0 }} className="view-stack" initial={{ opacity: 0, y: 8 }}>
              <div className="section-heading">
                <div><span className="eyebrow">ADMINISTRACIÓN</span><h2>Usuarios y membresías</h2><p>Aprueba solicitudes, controla la vigencia y restablece el dispositivo autorizado.</p></div>
                <a className="secondary-button" href={`mailto:${ADMIN_EMAIL}`}><FileText size={16} /> Correo administrador</a>
              </div>
              <div className="membership-stats">
                <StatCard accent="amber" detail="Requieren revisión" icon={Clock3} label="Pendientes" value={(state.memberships ?? []).filter((item) => item.status === "pending").length} />
                <StatCard accent="mint" detail="Con vigencia" icon={ShieldCheck} label="Aprobados" value={(state.memberships ?? []).filter((item) => item.status === "approved").length} />
                <StatCard accent="blue" detail="Un equipo por cuenta" icon={UserRound} label="Dispositivos vinculados" value={(state.memberships ?? []).filter((item) => item.deviceBound).length} />
              </div>
              <section className="panel membership-admin-panel">
                <div className="panel-heading"><div><span className="eyebrow">SOLICITUDES</span><h3>Control de acceso</h3></div><span className="secure-badge"><ShieldCheck size={14} /> Administrador</span></div>
                <div className="membership-filters" aria-label="Filtrar cuentas por estado">
                  {([
                    ["all", `Todas ${(state.memberships ?? []).length}`],
                    ["active", `Activas ${(state.memberships ?? []).filter((item) => item.status === "approved" && Boolean(item.expiresAt) && new Date(item.expiresAt as string).getTime() > Date.now()).length}`],
                    ["inactive", `Inactivas ${(state.memberships ?? []).filter((item) => !(item.status === "approved" && Boolean(item.expiresAt) && new Date(item.expiresAt as string).getTime() > Date.now())).length}`],
                  ] as const).map(([filter, label]) => (
                    <button className={membershipFilter === filter ? "active" : ""} key={filter} onClick={() => setMembershipFilter(filter)} type="button">{label}</button>
                  ))}
                  <small>Inactivas: membresía vencida o solicitud aún no aprobada.</small>
                </div>
                <div className="membership-list">
                  {(state.memberships ?? []).filter((membership) => {
                    const active = membership.status === "approved" && Boolean(membership.expiresAt) && new Date(membership.expiresAt as string).getTime() > Date.now();
                    return membershipFilter === "all" || (membershipFilter === "active" ? active : !active);
                  }).map((membership) => {
                    const isDeveloper = ADMIN_EMAILS.includes(membership.email.toLowerCase());
                    const statusLabel = membership.status === "approved" ? "Aprobado" : membership.status === "pending" ? "Pendiente" : membership.status === "rejected" ? "Rechazado" : membership.status === "suspended" ? "Suspendido" : "Vencido";
                    return (
                    <article key={membership.id}>
                      <span className={`membership-status status-${membership.status}`}>{statusLabel}</span>
                      <div><strong>{membership.name || "Sin nombre"}</strong><small>{membership.email}</small></div>
                      <div><b>{membership.plan === "annual" ? "1 año · $80" : membership.plan === "six-months" ? "6 meses · $50" : "1 mes · $10"}</b><small>Comprobante: {membership.receiptNumber || "No indicado"} · {membership.expiresAt ? `Hasta ${new Date(membership.expiresAt).toLocaleDateString("es-EC")}` : "Sin activar"}</small><small>Avisos: {membership.renewalNotificationsEnabled === false ? "Baja solicitada" : "Activos"}</small></div>
                      <div className="membership-actions">
                        {isDeveloper ? <span className="membership-protected"><ShieldCheck size={13} /> Protegido</span> : <>
                          {membership.status === "pending" && <button className="primary-button compact" onClick={() => void manageMembership(membership, "approveMembership")} type="button">Aprobar</button>}
                          {membership.deviceBound && <button className="secondary-button compact" onClick={() => void manageMembership(membership, "resetMembershipDevice")} type="button">Cambiar dispositivo</button>}
                          {membership.status === "pending" && <button className="ghost-button compact" onClick={() => void manageMembership(membership, "rejectMembership")} type="button">Rechazar</button>}
                          <button aria-label={`Editar usuario ${membership.email}`} className="secondary-button compact membership-icon-action" onClick={() => openMembershipEditor(membership)} title="Editar usuario" type="button"><PencilLine size={14} /> Editar</button>
                          {membership.status === "suspended"
                            ? <button className="secondary-button compact membership-icon-action" onClick={() => void manageMembership(membership, "restoreMembership")} title="Reactivar usuario" type="button"><RotateCcw size={14} /> Reactivar</button>
                            : <button className="secondary-button compact membership-icon-action" onClick={() => { if (window.confirm(`Suspender la cuenta ${membership.email}? Se bloqueará su acceso hasta que la reactives.`)) void manageMembership(membership, "suspendMembership"); }} title="Suspender usuario" type="button"><Pause size={14} /> Suspender</button>}
                          <button aria-label={`Eliminar registro de ${membership.email}`} className="ghost-button compact membership-icon-action membership-delete-action" onClick={() => void deleteMembershipRecord(membership)} title="Eliminar registro de membresía" type="button"><Trash2 size={14} /> Eliminar</button>
                        </>}
                      </div>
                    </article>
                    );
                  })}
                  {!(state.memberships ?? []).filter((membership) => {
                    const active = membership.status === "approved" && Boolean(membership.expiresAt) && new Date(membership.expiresAt as string).getTime() > Date.now();
                    return membershipFilter === "all" || (membershipFilter === "active" ? active : !active);
                  }).length && <EmptyState icon={UserRound} text="No hay cuentas en este filtro." title="Sin resultados" />}
                </div>
              </section>
            </motion.div>
          )}

          {view === "memberships" && state.access.role !== "admin" && (
            <motion.div animate={{ opacity: 1, y: 0 }} className="view-stack" initial={{ opacity: 0, y: 8 }}>
              <div className="section-heading"><div><span className="eyebrow">CUENTA</span><h2>Membresía</h2><p>Consulta tu vigencia o solicita acceso para continuar usando Bingo Control Pro.</p></div></div>
              {state.access.membership?.status === "approved" && state.access.membership.expiresAt && new Date(state.access.membership.expiresAt).getTime() > Date.now() ? (
                <section className="panel member-plan-panel"><span className="membership-status status-approved">ACTIVA</span><h3>{state.access.membership.plan === "annual" ? "Plan anual" : state.access.membership.plan === "six-months" ? "Plan de 6 meses" : "Plan mensual"}</h3><p>Tu membresía está vigente hasta el {new Date(state.access.membership.expiresAt).toLocaleDateString("es-EC")}.</p><small>Te avisaremos por correo 7 días antes del vencimiento, el día que venza y semanalmente después. Puedes cancelar esos avisos desde el enlace incluido en cada correo.</small></section>
              ) : (state.access.membership?.status ?? state.access.membershipStatus) === "pending" && !membershipRetry ? (
                <section className="panel member-plan-panel"><span className="membership-status status-pending">EN REVISIÓN</span><h3>Solicitud pendiente de verificación</h3><p>La aplicación no puede confirmar si WhatsApp recibió el mensaje. Si el administrador aún no recibió tu comprobante, puedes volver a enviarlo; si ya lo enviaste, espera la revisión.</p><button className="secondary-button compact" onClick={() => { setMembershipRetry(true); setMembershipRequestError(""); setMembershipComposerOpened(false); setMembershipProofSent(false); }} type="button">Volver a solicitar / enviar comprobante</button></section>
              ) : (
                <section className="membership-card membership-inline-card">
                  <span className="eyebrow"><ShieldCheck size={14} /> ACCESO POR MEMBRESÍA</span><h3>{membershipRetry ? "Completa o reenvía tu comprobante" : "Solicita o reactiva tu acceso"}</h3><p>Elige un plan y registra el número del comprobante de transferencia. La solicitud solo se registra después de que indiques que lo enviaste.</p>
                  {!authUser ? <div className="form-stack"><p>Para enviar una solicitud, primero crea tu cuenta con Google.</p><button className="primary-button" onClick={() => { setDemoMode(false); setState(null); setAccess(null); setAuthMode("register"); setAuthMessage(""); }} type="button">Crear cuenta con Google</button></div> : <div className="form-stack">
                    <div className="membership-email"><UserRound size={17} /><span>{state.access.email}</span></div>
                    <label>Nombre completo<input autoComplete="name" onChange={(event) => { setMembershipName(event.target.value); setMembershipComposerOpened(false); setMembershipProofSent(false); }} placeholder="Tu nombre" required value={membershipName} /></label>
                    <label>Número de comprobante<input autoComplete="off" onChange={(event) => { setMembershipReceipt(event.target.value); setMembershipComposerOpened(false); setMembershipProofSent(false); }} placeholder="Ej. 0012345678" required value={membershipReceipt} /></label>
                    <label>Comprobante de depósito o transferencia<input accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" onChange={(event) => { setMembershipProofFile(event.target.files?.[0] ?? null); setMembershipRequestError(""); setMembershipComposerOpened(false); setMembershipProofSent(false); }} required type="file" /></label>
                    <small className="membership-proof-note">Selecciona un comprobante legible y verificable (PDF/JPG/PNG, máximo 15 MB). WhatsApp/correo no adjunta archivos automáticamente: debes adjuntar el archivo seleccionado y enviarlo. El archivo no se guarda en la aplicación.</small>
                    <label>WhatsApp <small>opcional</small><input onChange={(event) => { setMembershipPhone(event.target.value); setMembershipComposerOpened(false); setMembershipProofSent(false); }} placeholder="593999999999" value={membershipPhone} /></label>
                    <div className="membership-plans">
                      <button className={membershipPlan === "monthly" ? "active" : ""} onClick={() => { setMembershipPlan("monthly"); setMembershipComposerOpened(false); setMembershipProofSent(false); }} type="button"><strong>1 mes</strong><span>$10</span></button>
                      <button className={membershipPlan === "six-months" ? "active" : ""} onClick={() => { setMembershipPlan("six-months"); setMembershipComposerOpened(false); setMembershipProofSent(false); }} type="button"><strong>6 meses</strong><span>$50</span></button>
                      <button className={membershipPlan === "annual" ? "active" : ""} onClick={() => { setMembershipPlan("annual"); setMembershipComposerOpened(false); setMembershipProofSent(false); }} type="button"><strong>1 año</strong><span>$80</span></button>
                    </div>
                    <div className="membership-payment"><strong>Datos para la transferencia</strong><small>Titular: Byron Vera</small><small>Banco Pichincha · Ahorros 2210107606</small><small>Banco Internacional · Ahorros 1950703151</small><small>Banco Guayaquil · Ahorros 0061962064</small></div>
                    <div className="membership-channel"><button className={membershipChannel === "email" ? "active" : ""} onClick={() => { setMembershipChannel("email"); setMembershipComposerOpened(false); setMembershipProofSent(false); }} type="button">Enviar por correo</button><button className={membershipChannel === "whatsapp" ? "active" : ""} onClick={() => { setMembershipChannel("whatsapp"); setMembershipComposerOpened(false); setMembershipProofSent(false); }} type="button">Enviar por WhatsApp</button></div>
                    {membershipRequestError && <div aria-live="polite" className="membership-error">{membershipRequestError}</div>}
                    <button className="secondary-button" disabled={membershipRequestBusy} onClick={openMembershipComposer} type="button">{membershipChannel === "whatsapp" ? "Abrir WhatsApp para enviar comprobante" : "Abrir correo para enviar comprobante"}</button>
                    <label className="membership-confirm-sent"><input checked={membershipProofSent} disabled={!membershipComposerOpened} onChange={(event) => setMembershipProofSent(event.target.checked)} type="checkbox" />Ya adjunté y envié el comprobante por {membershipChannel === "whatsapp" ? "WhatsApp" : "correo"}.</label>
                    <button className="primary-button" disabled={membershipRequestBusy || !membershipComposerOpened || !membershipProofSent} onClick={() => void requestMembership()} type="button">{membershipRequestBusy ? "Registrando solicitud…" : "Confirmar envío y solicitar membresía"}</button>
                  </div>}
                </section>
              )}
            </motion.div>
          )}
        </div>
      </section>

      <AnimatePresence>
        {newGamePromptOpen && (
          <motion.div animate={{ opacity: 1 }} className="modal-backdrop" exit={{ opacity: 0 }} initial={{ opacity: 0 }}>
            <motion.section animate={{ opacity: 1, scale: 1, y: 0 }} aria-modal="true" className="modal" exit={{ opacity: 0, scale: 0.98, y: 12 }} initial={{ opacity: 0, scale: 0.98, y: 12 }} role="dialog">
              <header><div><span className="eyebrow">NUEVA JUGADA</span><h2>¿Qué patrones quieres usar?</h2></div><button aria-label="Cerrar" className="icon-button" disabled={creatingNewGame} onClick={() => setNewGamePromptOpen(false)} type="button"><X size={19} /></button></header>
              <p>Elige si esta jugada comienza con los predefinidos publicados por los desarrolladores o conserva tu configuración personal de patrones. La jugada nueva inicia sin cartones, bolillas ni ganadores anteriores.{demoMode ? " Esta nueva jugada tendrá un límite demo de 10 bolillas; solicita una membresía para seguir registrando sin ese límite." : ""}</p>
              <footer>
                <button className="ghost-button" disabled={creatingNewGame} onClick={() => setNewGamePromptOpen(false)} type="button">Cancelar</button>
                <button className="secondary-button" disabled={creatingNewGame} onClick={() => void createNewGame("keep")} type="button"><Sparkles size={16} /> Conservar mi arreglo</button>
                <button className="primary-button" disabled={creatingNewGame} onClick={() => void createNewGame("defaults")} type="button"><RefreshCw size={16} /> {creatingNewGame ? "Creando…" : "Restaurar predefinidos"}</button>
              </footer>
            </motion.section>
          </motion.div>
        )}
        {pageSelectionOpen && (
          <motion.div animate={{ opacity: 1 }} className="modal-backdrop" exit={{ opacity: 0 }} initial={{ opacity: 0 }}>
            <motion.section animate={{ opacity: 1, scale: 1, y: 0 }} className="modal page-selection-modal" exit={{ opacity: 0, scale: 0.98, y: 12 }} initial={{ opacity: 0, scale: 0.98, y: 12 }}>
              <header>
                <div><span className="eyebrow">IMPORTACIÓN TEMPORAL</span><h2>Selecciona las páginas a cargar</h2></div>
                <button aria-label="Cerrar selección de páginas" className="icon-button" onClick={() => { setPageSelectionOpen(false); setPageSelectionDrafts([]); }} type="button"><X size={19} /></button>
              </header>
              <p className="page-selection-help">Por defecto están seleccionadas todas las páginas. Ajusta cada archivo por separado; solo las páginas marcadas pasarán al reconocimiento de cartones.</p>
              <div className="page-selection-files">
                {pageSelectionDrafts.map((entry) => (
                  <section className="page-selection-file" key={entry.id}>
                    <div className="page-selection-heading">
                      <div><strong title={entry.file.name}>{entry.file.name}</strong><small>{entry.pageCount} {entry.pageCount === 1 ? "página" : "páginas"} · {entry.selectedPages.length} seleccionadas</small></div>
                      <div><button className="ghost-button compact" onClick={() => updateSelectedPages(entry.id, Array.from({ length: entry.pageCount }, (_, index) => index + 1))} type="button">Todas</button><button className="ghost-button compact" onClick={() => updateSelectedPages(entry.id, [])} type="button">Ninguna</button></div>
                    </div>
                    <div className="page-selection-metadata">
                      <label>Nombre del vendedor <input onChange={(event) => setPageSelectionDrafts((current) => current.map((item) => item.id === entry.id ? { ...item, sellerName: event.target.value } : item))} placeholder="Opcional" value={entry.sellerName} /></label>
                      <label>Nombre del distribuidor <input onChange={(event) => setPageSelectionDrafts((current) => current.map((item) => item.id === entry.id ? { ...item, distributorName: event.target.value } : item))} placeholder="Opcional" value={entry.distributorName} /></label>
                    </div>
                    <div aria-label={`Páginas de ${entry.file.name}`} className="page-selection-grid">
                      {Array.from({ length: entry.pageCount }, (_, index) => index + 1).map((page) => (
                        <label className={entry.selectedPages.includes(page) ? "selected" : ""} key={page}>
                          <input checked={entry.selectedPages.includes(page)} onChange={(event) => updateSelectedPages(entry.id, event.target.checked ? [...entry.selectedPages, page] : entry.selectedPages.filter((value) => value !== page))} type="checkbox" />
                          <span>Página {page}</span>
                        </label>
                      ))}
                    </div>
                  </section>
                ))}
              </div>
              <footer><button className="ghost-button" onClick={() => { setPageSelectionOpen(false); setPageSelectionDrafts([]); }} type="button">Cancelar</button><button className="primary-button" disabled={!pageSelectionDrafts.some((entry) => entry.selectedPages.length)} onClick={() => void processSelectedFiles()} type="button"><UploadCloud size={16} /> Cargar {pageSelectionDrafts.reduce((total, entry) => total + entry.selectedPages.length, 0)} páginas</button></footer>
            </motion.section>
          </motion.div>
        )}
        {importReviewOpen && (
          <motion.div animate={{ opacity: 1 }} className="modal-backdrop" exit={{ opacity: 0 }} initial={{ opacity: 0 }}>
            <motion.section animate={{ opacity: 1, scale: 1, y: 0 }} className="modal import-review-modal" exit={{ opacity: 0, scale: 0.98, y: 12 }} initial={{ opacity: 0, scale: 0.98, y: 12 }}>
              <header>
                <div><span className="eyebrow">REVISIÓN ANTES DE GUARDAR</span><h2>Cartones detectados</h2></div>
                <button className="icon-button" onClick={() => setImportReviewOpen(false)} type="button"><X size={19} /></button>
              </header>
              <div className="import-review-summary">
                <span><strong>{importPages}</strong> página(s)</span>
                <span><strong>{importDrafts.length}</strong> cartón(es)</span>
                <span><strong>{importDrafts.filter((card) => card.reviewStatus !== "needs-review").length}</strong> listos para guardar</span>
                <span><strong>{importDrafts.filter((card) => card.reviewStatus === "needs-review").length}</strong> pendientes</span>
              </div>
              <p className="import-review-help">Confirma la numeración y el tipo de cartón. Los cartones pendientes pueden tener casillas sin leer o números dudosos: edítalos y completa esas casillas antes de guardar. Solo se guardarán los cartones revisados; el PDF se procesa localmente y no se conserva.</p>
              <div className="import-review-list">
                {importDrafts.map((card) => {
                  const needsReview = card.reviewStatus === "needs-review";
                  return (
                    <article className={needsReview ? "needs-review" : "ready-to-save"} key={card.id}>
                      <div><strong>Cartón #{card.number || "sin número"}</strong><small>{card.sourceFile} · {card.sourcePage ? `pág. ${card.sourcePage}` : "ingreso"}</small></div>
                      <span>{needsReview ? "Revisión requerida" : "Listo para guardar"}</span>
                      <button className="secondary-button compact" onClick={() => openCardEditor(card, "import")} type="button"><SquarePen size={13} /> Editar casillas y forma</button>
                      {card.reviewNotes?.length ? <p>{card.reviewNotes.join(" · ")}</p> : null}
                    </article>
                  );
                })}
              </div>
              <footer>
                <button className="ghost-button" onClick={() => { setImportReviewOpen(false); setImportDrafts([]); }} type="button">Cancelar</button>
                <button className="primary-button" disabled={!importDrafts.length} onClick={() => void saveImportedCards()} type="button"><Check size={17} /> Guardar cartones revisados</button>
              </footer>
            </motion.section>
          </motion.div>
        )}

        {manualOpen && (
          <motion.div animate={{ opacity: 1 }} className="modal-backdrop" exit={{ opacity: 0 }} initial={{ opacity: 0 }}>
            <motion.section animate={{ opacity: 1, scale: 1, y: 0 }} className="modal manual-modal" exit={{ opacity: 0, scale: 0.98, y: 12 }} initial={{ opacity: 0, scale: 0.98, y: 12 }}>
              <header><div><span className="eyebrow">INGRESO MANUAL</span><h2>{manualCardKind === "additional" ? "Crear un juego adicional" : manualCardKind === "numbers" ? "Crear cartón de forma numérica" : "Crear un cartón"}</h2></div><button className="icon-button" onClick={() => setManualOpen(false)} type="button"><X size={19} /></button></header>
              <div className="manual-layout">
                <div className="manual-fields">
                  <label>Tipo de juego<select onChange={(event) => { const kind = event.target.value as "classic" | "additional" | "numbers"; setManualCardKind(kind); setManualGrid(kind === "classic" ? initialGrid : Array.from({ length: 25 }, () => "")); setManualFreeName(kind === "additional" ? selectedManualAdditionalPattern?.name ?? "" : ""); }} value={manualCardKind}><option value="classic">Cartón tradicional 5×5</option><option value="numbers">Forma de número</option><option value="additional">Juego adicional</option></select></label>
                  {manualCardKind === "numbers" && <>
                    <label>Forma numérica<select onChange={(event) => { setManualNumberPatternId(event.target.value); setManualGrid(Array.from({ length: 25 }, () => "")); }} value={manualNumberPatternId}>{manualNumberOptions.map((pattern) => <option key={pattern.id} value={pattern.id}>{pattern.name}</option>)}</select></label>
                    <div className="manual-note"><Sparkles size={17} /><p><strong>Forma de número</strong>Ingresa todos los números de la figura. El bingo se valida al completar la forma completa.</p></div>
                  </>}
                  {manualCardKind === "additional" && <>
                  <label>Forma adicional<select onChange={(event) => { const patternId = event.target.value; setManualAdditionalPatternId(patternId); setManualFreeName(manualAdditionalOptions.find((pattern) => pattern.id === patternId)?.name ?? ""); setManualDesigning(patternId === "free"); setManualFreeCells([]); setManualGrid(Array.from({ length: 25 }, () => "")); }} value={manualAdditionalPatternId}>{manualAdditionalOptions.map((pattern) => <option key={pattern.id} value={pattern.id}>{pattern.name}</option>)}<option value="free">Crear forma libre…</option></select></label>
                    <label>Nombre del juego adicional<input maxLength={60} onChange={(event) => setManualFreeName(event.target.value)} placeholder="Ej. Estrella" value={manualFreeName} /></label>
                    {manualAdditionalPatternId === "free" && <>
                      <small>{manualFreeCells.length} casillas seleccionadas.</small>
                    </>}
                    <div className="manual-note"><Sparkles size={17} /><p><strong>Juego adicional</strong>Ingresa los números solo en las casillas de la forma. Se guardará como adicional y no como cartón 5×5.</p></div>
                  </>}
                  <label>Número del cartón<input onChange={(event) => setManualNumber(event.target.value)} placeholder="Ej. A-001" value={manualNumber} /></label>
                  <label>Serie <small>opcional</small><input onChange={(event) => setManualSerial(event.target.value)} placeholder="Ej. LOTE-2026" value={manualSerial} /></label>
                  <label>Nombre del archivo PDF <small>se propone el último archivo importado; puedes cambiarlo</small><input maxLength={240} onChange={(event) => setManualSourceFile(event.target.value)} placeholder="Ej. Loquito2-CamScanner 12-19-2026.pdf" value={manualSourceFile} /></label>
                  <label>Página del archivo <small>opcional</small><input inputMode="numeric" min="1" onChange={(event) => setManualSourcePage(event.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="Ej. 17" type="number" value={manualSourcePage} /></label>
                  {manualCardKind === "classic" && <>
                    <div className="manual-note"><ShieldCheck size={17} /><p><strong>Validación automática</strong>Comprobaremos casillas vacías, duplicados y números fuera de rango.</p></div>
                    <label className="free-toggle"><input checked={manualGrid[12] === "0"} onChange={(event) => setManualGrid((current) => current.map((value, index) => index === 12 ? (event.target.checked ? "0" : "") : value))} type="checkbox" /><span /><div><strong>Centro libre</strong><small>La casilla central contará como marcada.</small></div></label>
                  </>}
                  {manualCardKind === "numbers" && manualNumberCells.has(12) && <label className="free-toggle"><input checked={manualGrid[12] === "0"} onChange={(event) => setManualGrid((current) => current.map((value, index) => index === 12 ? (event.target.checked ? "0" : "") : value))} type="checkbox" /><span /><div><strong>Centro libre</strong><small>La casilla central contará como marcada y no requerirá un número.</small></div></label>}
                </div>
                <div className="manual-grid" id="manual-card-grid">
                  {manualCardKind !== "classic" && <div className="grid-entry-tools">
                    <strong>{manualCardKind === "additional" && manualAdditionalPatternId === "free" && manualDesigning ? "1. Diseñar forma" : "Ingresar números"}</strong>
                    {manualAdditionalPatternId === "free" && <button className="secondary-button" disabled={manualDesigning && !manualFreeCells.length} onClick={() => {
                      setManualDesigning(!manualDesigning);
                      if (manualDesigning) focusFirstCardNumber("manual-card-grid");
                    }} type="button">{manualDesigning ? "2. Ingresar números" : "Editar forma"}</button>}
                    <p>{manualCardKind === "additional" && manualAdditionalPatternId === "free" && manualDesigning ? "Selecciona las casillas y pulsa Ingresar números." : "Escribe un número en cada casilla habilitada."}</p>
                  </div>}
                  {manualCardKind === "classic" && <div className="manual-bingo-head">{BINGO.map((letter) => <span key={letter}>{letter}</span>)}</div>}
                  <div>
                    {manualGrid.map((value, index) => manualCardKind === "additional" && manualAdditionalPatternId === "free" && manualDesigning ? (
                      <button aria-label={`Casilla ${index + 1}`} aria-pressed={manualAdditionalCells.has(index)} className={`shape-cell ${manualAdditionalCells.has(index) ? "active" : ""}`} key={index} onClick={() => {
                        setManualFreeCells((current) => current.includes(index) ? current.filter((cell) => cell !== index) : [...current, index]);
                        setManualGrid((current) => current.map((item, cell) => cell === index ? "" : item));
                      }} type="button">{manualAdditionalCells.has(index) ? "✓" : "·"}</button>
                    ) : (
                      <input
                        aria-label={`Casilla ${index + 1}`}
                        className={(manualCardKind === "classic" || manualCardKind === "numbers") && index === 12 && value === "0" ? "free" : ""}
                        disabled={manualCardKind === "classic" ? index === 12 && value === "0" : manualCardKind === "numbers" && index === 12 && value === "0" ? true : !manualEntryCells?.has(index)}
                        inputMode="numeric"
                        key={index}
                        max="90"
                        min="1"
                        onChange={(event) => {
                          const next = event.currentTarget.value.replace(/\D/g, "").slice(0, 2);
                          setManualGrid((current) => current.map((item, cell) => cell === index ? next : item));
                        }}
                        placeholder={(manualCardKind === "classic" || manualCardKind === "numbers") && index === 12 && value === "0" ? "LIBRE" : manualCardKind !== "classic" && !manualEntryCells?.has(index) ? "·" : "—"}
                        value={(manualCardKind === "classic" || manualCardKind === "numbers") && index === 12 && value === "0" ? "LIBRE" : value}
                      />
                    ))}
                  </div>
                </div>
              </div>
              <footer><button className="ghost-button" onClick={() => setManualOpen(false)} type="button">Cancelar</button><button className="primary-button" onClick={() => void saveManualCard()} type="button"><Check size={17} /> {manualCardKind === "additional" ? "Agregar juego adicional" : manualCardKind === "numbers" ? "Guardar cartón numérico" : "Guardar cartón"}</button></footer>
            </motion.section>
          </motion.div>
        )}

        {cardDraft && (
          <motion.div animate={{ opacity: 1 }} className="modal-backdrop" exit={{ opacity: 0 }} initial={{ opacity: 0 }}>
            <motion.section animate={{ opacity: 1, scale: 1, y: 0 }} className="modal card-editor-modal" exit={{ opacity: 0, scale: 0.98, y: 12 }} initial={{ opacity: 0, scale: 0.98, y: 12 }}>
              <header>
                <div><span className="eyebrow">EDICIÓN DE CARTÓN</span><h2>{cardEditorMode === "import" ? "Corregir cartón detectado" : "Editar cartón"}</h2></div>
                <button className="icon-button" onClick={() => setCardDraft(null)} type="button"><X size={19} /></button>
              </header>
              <div className="card-editor-layout">
                <div className="card-editor-fields">
                  <label>Número del cartón<input onChange={(event) => setCardDraft((current) => current ? { ...current, number: event.target.value } : current)} value={cardDraft.number} /></label>
                  <label>Número impreso en el PDF <small>opcional</small><input onChange={(event) => setCardDraft((current) => current ? { ...current, printedNumber: event.target.value } : current)} placeholder="Ej. S #1 o #026253" value={cardDraft.printedNumber ?? ""} /></label>
                  <label>Serie <small>opcional</small><input onChange={(event) => setCardDraft((current) => current ? { ...current, serial: event.target.value } : current)} value={cardDraft.serial ?? ""} /></label>
                  <label>Nombre del archivo PDF <small>opcional</small><input maxLength={240} onChange={(event) => setCardDraft((current) => current ? { ...current, sourceFile: event.target.value } : current)} placeholder="Ingreso manual" value={cardDraft.sourceFile} /></label>
                  <label>Página del archivo <small>opcional</small><input inputMode="numeric" min="1" onChange={(event) => setCardDraft((current) => current ? { ...current, sourcePage: Math.max(0, Math.trunc(Number(event.target.value) || 0)) } : current)} placeholder="Sin página" type="number" value={cardDraft.sourcePage || ""} /></label>
                  <label>Tipo de juego
                    <select onChange={(event) => updateCardDraftType(event.target.value as CardEditorSelection)} value={cardEditorSelection(cardDraft)}>
                      <optgroup label="Estructuras">{CARD_TYPE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</optgroup>
                      <optgroup label="Formas de números y adicionales">{CARD_EDITOR_PATTERN_OPTIONS.map((pattern) => <option key={pattern.id} value={`pattern:${pattern.id}`}>{pattern.name}</option>)}</optgroup>
                    </select>
                  </label>
                  <div className="manual-note"><PencilLine size={17} /><p><strong>Corrección manual</strong>Completa las casillas faltantes o cambia la forma detectada. Al guardar se validan rangos, repetidos y duplicados.</p></div>
                  {cardLayoutFor(cardDraft).type !== "classic-5x5" && cardLayoutFor(cardDraft).rows === 5 && cardLayoutFor(cardDraft).columns === 5 && (
                    <button aria-pressed={editingCardShape} className="secondary-button" onClick={() => {
                      setEditingCardShape((active) => !active);
                      if (editingCardShape) focusFirstCardNumber("edit-card-grid");
                    }} type="button">
                      <PencilLine size={16} /> {editingCardShape ? "Volver a editar números" : "Editar forma de casillas"}
                    </button>
                  )}
                  {(cardLayoutFor(cardDraft).freeForm || additionalPatternForCard(cardDraft) || (!isClassicCard(cardDraft) && !isNumberPatternCard(cardDraft) && cardLayoutFor(cardDraft).type !== "sabrosito-5")) && <label>Nombre del juego adicional<input maxLength={60} onChange={(event) => {
                    const name = event.currentTarget.value;
                    setCardDraft((current) => {
                      if (!current) return current;
                      const layout = cardLayoutFor(current);
                      return { ...current, layout: { ...layout, type: "custom", name, manualOverride: true, freeForm: true } };
                    });
                  }} value={cardLayoutFor(cardDraft).name} /></label>}
                  {editingCardShape && <p className="card-shape-instructions">Pulsa cada casilla para incluirla o quitarla de la figura. Al quitarla se borra su número. Después vuelve a editar los números.</p>}
                </div>
                <div className="card-editor-grid" id="edit-card-grid">
                  <div className="grid-entry-tools"><strong>{editingCardShape ? "Diseñar forma" : "Editar números"}</strong><p>{editingCardShape ? "Selecciona las casillas y vuelve a editar números." : "Pulsa cada casilla de la figura para escribir su número."}</p></div>
                  <div className="manual-bingo-head">{BINGO.map((letter) => <span key={letter}>{letter}</span>)}</div>
                  <div>
                    {Array.from({ length: 25 }, (_, index) => {
                      const layout = cardLayoutFor(cardDraft);
                      const allowed = layout.cells.some((cell) => cell.row * 5 + cell.column === index);
                      const free = index === 12 && layout.type === "classic-5x5" && cardDraft.grid[index] === 0;
                      if (editingCardShape && layout.type !== "classic-5x5") return (
                        <button aria-label={`Casilla ${index + 1}`} aria-pressed={allowed} className={`shape-cell ${allowed ? "active" : ""}`} key={index} onClick={() => toggleCardDraftShapeCell(index)} type="button">
                          {allowed ? cardDraft.grid[index] || <Check size={18} /> : "·"}
                        </button>
                      );
                      return <input
                        aria-label={`Casilla ${index + 1}`}
                        className={free ? "free" : ""}
                        disabled={!allowed || free}
                        inputMode="numeric"
                        key={index}
                        max="90"
                        min="1"
                        onChange={(event) => {
                          const next = Number(event.currentTarget.value.replace(/\D/g, "").slice(0, 2) || 0);
                          setCardDraft((current) => current ? { ...current, grid: current.grid.map((value, cell) => cell === index ? next : value) } : current);
                        }}
                        placeholder={free ? "LIBRE" : allowed ? "—" : "·"}
                        value={free ? "LIBRE" : cardDraft.grid[index] || ""}
                      />;
                    })}
                  </div>
                </div>
              </div>
              <p className="card-editor-help">{cardDraft.layout?.type === "classic-5x5" ? "Completa las 25 casillas del cartón tradicional; el centro puede quedar libre." : `Ingresa solo los números impresos de «${cardDraft.layout?.name ?? "la forma seleccionada"}». Las casillas fuera de la figura permanecen vacías.`}</p>
              <footer><button className="ghost-button" onClick={() => setCardDraft(null)} type="button">Cancelar</button><button className="primary-button" onClick={() => void saveCardEdit()} type="button"><Check size={17} /> Guardar corrección</button></footer>
            </motion.section>
          </motion.div>
        )}

        {patternOpen && (
          <motion.div animate={{ opacity: 1 }} className="modal-backdrop" exit={{ opacity: 0 }} initial={{ opacity: 0 }}>
            <motion.section animate={{ opacity: 1, scale: 1, y: 0 }} className="modal pattern-modal" exit={{ opacity: 0, scale: 0.98, y: 12 }} initial={{ opacity: 0, scale: 0.98, y: 12 }}>
              <header><div><span className="eyebrow">EDITOR VISUAL</span><h2>{editingPattern ? "Editar patrón" : "Nuevo patrón"}</h2></div><button className="icon-button" onClick={() => { setPatternOpen(false); setEditingPattern(null); }} type="button"><X size={19} /></button></header>
              <div className="pattern-editor">
                <div>
                  <BingoGrid editable onCellClick={(index) => setPatternCells((current) => current.includes(index) ? current.filter((cell) => cell !== index) : [...current, index])} selected={patternCells} />
                  <p>Selecciona todas las casillas necesarias para ganar.</p>
                </div>
                <div className="form-stack">
                  <label>Nombre<input onChange={(event) => setPatternName(event.target.value)} placeholder="Ej. La flecha" value={patternName} /></label>
                  <label>Descripción<textarea onChange={(event) => setPatternDescription(event.target.value)} placeholder="Describe la figura y sus reglas…" rows={3} value={patternDescription} /></label>
                  <label>Color de acento<div className="color-field"><input onChange={(event) => setPatternColor(event.target.value)} type="color" value={patternColor} /><span>{patternColor.toUpperCase()}</span></div></label>
                  <div className="selection-count"><Sparkles size={18} /><div><strong>{patternCells.length} casillas seleccionadas</strong><span>Dificultad estimada: {patternCells.length > 12 ? "Alta" : patternCells.length > 7 ? "Media" : "Fácil"}</span></div></div>
                </div>
              </div>
              <footer><button className="ghost-button" onClick={() => { setPatternOpen(false); setEditingPattern(null); }} type="button">Cancelar</button><button className="primary-button" onClick={() => void saveCustomPattern()} type="button"><Check size={17} /> {editingPattern ? "Guardar cambios" : "Guardar patrón"}</button></footer>
            </motion.section>
          </motion.div>
        )}

        {editingMembership && (
          <motion.div animate={{ opacity: 1 }} className="modal-backdrop" exit={{ opacity: 0 }} initial={{ opacity: 0 }}>
            <motion.section animate={{ opacity: 1, scale: 1, y: 0 }} aria-labelledby="membership-edit-title" aria-modal="true" className="modal small-modal membership-edit-modal" exit={{ opacity: 0, scale: 0.98, y: 12 }} initial={{ opacity: 0, scale: 0.98, y: 12 }} role="dialog">
              <header><div><span className="eyebrow">ADMINISTRACIÓN DE CUENTA</span><h2 id="membership-edit-title">Editar usuario</h2></div><button aria-label="Cerrar edición" className="icon-button" onClick={() => setEditingMembership(null)} type="button"><X size={19} /></button></header>
              <div className="membership-edit-identity"><UserRound size={17} /><div><strong>{editingMembership.email}</strong><small>El correo de Google no se puede cambiar desde aquí.</small></div></div>
              <form className="membership-edit-fields" onSubmit={(event) => { event.preventDefault(); void saveMembershipEdit(); }}>
                <label>Nombre completo<input autoComplete="name" onChange={(event) => setMembershipEditDraft((current) => ({ ...current, name: event.target.value }))} required value={membershipEditDraft.name} /></label>
                <div className="form-row">
                  <label>Plan<select onChange={(event) => setMembershipEditDraft((current) => ({ ...current, plan: event.target.value as Membership["plan"] }))} value={membershipEditDraft.plan}><option value="monthly">1 mes · $10</option><option value="six-months">6 meses · $50</option><option value="annual">1 año · $80</option></select></label>
                  <label>Vigencia hasta<input onChange={(event) => setMembershipEditDraft((current) => ({ ...current, expiresAt: event.target.value }))} type="date" value={membershipEditDraft.expiresAt} /></label>
                </div>
                <label>Número de comprobante<input autoComplete="off" onChange={(event) => setMembershipEditDraft((current) => ({ ...current, receiptNumber: event.target.value }))} value={membershipEditDraft.receiptNumber} /></label>
                <div className="form-row">
                  <label>WhatsApp<input autoComplete="tel" onChange={(event) => setMembershipEditDraft((current) => ({ ...current, phone: event.target.value }))} value={membershipEditDraft.phone} /></label>
                  <label>Canal de contacto<select onChange={(event) => setMembershipEditDraft((current) => ({ ...current, contactChannel: event.target.value as MembershipEditDraft["contactChannel"] }))} value={membershipEditDraft.contactChannel}><option value="email">Correo</option><option value="whatsapp">WhatsApp</option></select></label>
                </div>
                <label className="membership-edit-notifications"><input checked={membershipEditDraft.renewalNotificationsEnabled} onChange={(event) => setMembershipEditDraft((current) => ({ ...current, renewalNotificationsEnabled: event.target.checked }))} type="checkbox" /><span>Permitir avisos de renovación por correo</span></label>
                <footer><button className="ghost-button" onClick={() => setEditingMembership(null)} type="button">Cancelar</button><button className="primary-button" disabled={membershipEditBusy} type="submit"><Check size={16} /> {membershipEditBusy ? "Guardando…" : "Guardar cambios"}</button></footer>
              </form>
            </motion.section>
          </motion.div>
        )}

        {winnerModal.length > 0 && (
          <motion.div animate={{ opacity: 1 }} className="modal-backdrop winner-backdrop" exit={{ opacity: 0 }} initial={{ opacity: 0 }}>
            <motion.section animate={{ opacity: 1, scale: 1, y: 0 }} className="winner-modal" exit={{ opacity: 0, scale: 0.92, y: 24 }} initial={{ opacity: 0, scale: 0.92, y: 24 }}>
              <div className="winner-rays" />
              <span className="winner-trophy"><Trophy size={38} /></span>
              <span className="eyebrow">VALIDACIÓN COMPLETA</span>
              <h2>¡BINGO!</h2>
              <p>{`Se detectaron ${winnerModal.length} bingo${winnerModal.length === 1 ? "" : "s"} en ${new Set(winnerModal.map((winner) => winner.cardId)).size} cartón${new Set(winnerModal.map((winner) => winner.cardId)).size === 1 ? "" : "es"}.`}</p>
              <div className={`winner-details ${new Set(winnerModal.map((winner) => winner.cardId)).size === 1 ? "single-winner" : "multiple-winners"}`}>
                {[...new Set(winnerModal.map((winner) => winner.cardId))].map((cardId) => {
                  const cardWinners = winnerModal.filter((winner) => winner.cardId === cardId);
                  const firstWinner = cardWinners[0];
                  const card = state.cards.find((item) => item.id === cardId);
                  const winningPatterns = cardWinners.map((winner) => availablePatterns.find((pattern) => pattern.id === winner.patternId)).filter((pattern): pattern is BingoPattern => Boolean(pattern));
                  const winningCells = [...new Set(winningPatterns.flatMap((pattern) => pattern.cells))];
                  const combinedPattern = winningPatterns.length
                    ? { ...winningPatterns[0], name: cardWinners.map((winner) => winner.patternName).join(" + "), cells: winningCells, variants: [winningCells] }
                    : undefined;
                  return (
                    <article className="winner-ticket" key={cardId}>
                      <header>
                        <div><span>CARTÓN GANADOR</span><strong>{card ? cardNumberLabel(card) : `#${firstWinner.cardNumber}`}</strong><small>{card?.sourceFile ?? "Cartón"}{card?.sourcePage ? ` · página ${card.sourcePage}` : " · ingreso manual"}</small></div>
                        <time>{new Date(firstWinner.validatedAt).toLocaleTimeString("es-EC")}</time>
                      </header>
                      {card && <div className="winner-ticket-board"><BingoGrid called={called} compact grid={card.grid} layout={card.layout} pattern={combinedPattern} /></div>}
                      <div className="winner-ticket-patterns"><span>FORMA{cardWinners.length > 1 ? "S" : ""} GANADORA{cardWinners.length > 1 ? "S" : ""}</span>{cardWinners.map((winner) => <b key={winner.id}>{winner.patternName}</b>)}</div>
                    </article>
                  );
                })}
              </div>
              <div className="winner-actions">
                <button className="ghost-button" onClick={() => { setWinnerModal([]); setView("reports"); }} type="button"><FileText size={16} /> Ver reporte</button>
                <button className="secondary-button" onClick={() => { setWinnerModal([]); setView("patterns"); }} type="button"><Sparkles size={16} /> Ver patrones</button>
                <button className="secondary-button" onClick={() => void disableWinningPatterns()} type="button"><Pause size={16} /> Inhabilitar patrón</button>
                <button className="primary-button" onClick={() => void continueAfterWin()} type="button"><Play size={17} /> Continuar jugando</button>
              </div>
            </motion.section>
          </motion.div>
        )}

        {gameOpen && (
          <motion.div animate={{ opacity: 1 }} className="modal-backdrop" exit={{ opacity: 0 }} initial={{ opacity: 0 }}>
            <motion.section animate={{ opacity: 1, scale: 1 }} className="modal small-modal" exit={{ opacity: 0, scale: 0.98 }} initial={{ opacity: 0, scale: 0.98 }}>
              <header><div><span className="eyebrow">PARTIDA ACTUAL</span><h2>Editar información</h2></div><button className="icon-button" onClick={() => setGameOpen(false)} type="button"><X size={19} /></button></header>
              <div className="form-stack">
                <label>Nombre<input onChange={(event) => setGameDraft({ ...gameDraft, name: event.target.value })} value={gameDraft.name} /></label>
                <div className="form-row"><label>Fecha<input onChange={(event) => setGameDraft({ ...gameDraft, date: event.target.value })} type="date" value={gameDraft.date} /></label><label>Premio<input onChange={(event) => setGameDraft({ ...gameDraft, prize: event.target.value })} placeholder="Ej. Premio mayor" value={gameDraft.prize} /></label></div>
                <label>Observaciones<textarea onChange={(event) => setGameDraft({ ...gameDraft, notes: event.target.value })} rows={3} value={gameDraft.notes} /></label>
              </div>
              <footer><button className="ghost-button" onClick={() => setGameOpen(false)} type="button">Cancelar</button><button className="primary-button" onClick={() => void saveGame()} type="button">Guardar cambios</button></footer>
            </motion.section>
          </motion.div>
        )}

        {settingsOpen && (
          <>
            <motion.button animate={{ opacity: 1 }} aria-label="Cerrar configuración" className="drawer-backdrop" exit={{ opacity: 0 }} initial={{ opacity: 0 }} onClick={() => setSettingsOpen(false)} type="button" />
            <motion.aside animate={{ x: 0 }} className="settings-drawer" exit={{ x: "100%" }} initial={{ x: "100%" }}>
              <header><div><span className="eyebrow">PREFERENCIAS</span><h2>Configuración</h2></div><button className="icon-button" onClick={() => setSettingsOpen(false)} type="button"><X size={19} /></button></header>
              <section>
                <span className="settings-label">APARIENCIA</span>
                <div className="theme-picker"><button aria-pressed={theme === "dark"} className={theme === "dark" ? "active" : ""} onClick={() => setTheme("dark")} type="button"><Moon size={18} /> Oscuro</button><button aria-pressed={theme === "light"} className={theme === "light" ? "active" : ""} onClick={() => setTheme("light")} type="button"><Sun size={18} /> Claro</button></div>
                <span className="settings-label accent-theme-label">COLOR NEÓN</span>
                <div aria-label="Tema de color" className="accent-theme-picker">
                  {ACCENT_THEMES.map((option) => (
                    <button aria-pressed={accentTheme === option.id} className={`accent-theme-option ${accentTheme === option.id ? "active" : ""}`} key={option.id} onClick={() => setAccentTheme(option.id)} type="button">
                      <i aria-hidden="true" style={{ backgroundColor: option.color, boxShadow: `0 0 12px ${option.color}88` }} />
                      <span>{option.label}</span>
                    </button>
                  ))}
                </div>
              </section>
              <section><span className="settings-label">COMPORTAMIENTO</span><label className="setting-row"><span><Volume2 size={18} /></span><div><strong>Sonidos</strong><small>Bolillas y anuncio de ganador</small></div><input checked={sound} onChange={(event) => setSound(event.target.checked)} type="checkbox" /></label><label className="setting-row"><span><Pause size={18} /></span><div><strong>Pausa automática</strong><small>Detener al detectar un bingo</small></div><input checked={game.autoPause} onChange={(event) => void updateAutoPause(event.target.checked)} type="checkbox" /></label></section>
              <section className="system-status"><span className="settings-label">ESTADO DEL SISTEMA</span><div><ShieldCheck size={20} /><p><strong>Todo operativo</strong><small>Datos persistentes y validación en tiempo real.</small></p></div></section>
              <section><span className="settings-label">CUENTA</span><div className="account-summary"><UserRound size={18} /><div><strong>{authUser?.email || "Cuenta"}</strong><small>{state.access.role === "admin" ? "Administrador" : demoMode ? "Cuenta demo · máximo 10 bolillas por jugada" : "Membresía activa"}</small></div></div><button className="secondary-button account-signout" onClick={() => authUser ? void supabase.auth.signOut() : (setDemoMode(false), setState(null), setAccess(null))} type="button">Cerrar sesión</button></section>
            </motion.aside>
          </>
        )}
      </AnimatePresence>

      <div className="toast-stack">
        <AnimatePresence>
          {toasts.map((toast) => (
            <motion.div animate={{ opacity: 1, x: 0 }} className={`toast toast-${toast.tone}`} exit={{ opacity: 0, x: 24 }} initial={{ opacity: 0, x: 24 }} key={toast.id}>
              {toast.tone === "success" ? <Check size={17} /> : <AlertTriangle size={17} />}
              <span>{toast.message}</span>
              <button onClick={() => setToasts((current) => current.filter((item) => item.id !== toast.id))} type="button"><X size={15} /></button>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </main>
  );
}
