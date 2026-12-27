export type CardStatus = "active" | "inactive" | "void";
export type GameStatus = "ready" | "running" | "paused" | "finished";
export type CardType =
  | "classic-5x5"
  | "linea-5"
  | "loco-10"
  | "loco-11"
  | "yapa-3x3"
  | "sabrosito-5"
  | "eche-leche-7"
  | "bom-bom-8"
  | "keke-keke-6"
  | "avion-9"
  | "flecha-9"
  | "espada-7"
  | "pesa-7"
  | "rombo-8"
  | "bomba-8"
  | "custom";
export type CardReviewStatus = "ready" | "needs-review";

export interface CardCellPosition {
  row: number;
  column: number;
}

export interface CardLayout {
  type: CardType;
  name: string;
  rows: number;
  columns: number;
  cells: CardCellPosition[];
  cellShape?: "square" | "circle" | "diamond";
  /** Explicit classification chosen by a person; metadata must not override it. */
  manualOverride?: boolean;
  /** A shape explicitly drawn by the user, not inferred from its numbers. */
  freeForm?: boolean;
}

export interface BingoCard {
  id: string;
  gameId?: string;
  /** Printed ticket number/label read from its source PDF, separate from the unique app ID. */
  printedNumber?: string;
  number: string;
  serial?: string;
  grid: number[];
  sourceFile: string;
  sourceSeller?: string;
  sourceDistributor?: string;
  sourcePage: number;
  /** 1-based position of this card among the cards detected on its source page. */
  sourceCardIndex?: number;
  status: CardStatus;
  layout?: CardLayout;
  reviewStatus?: CardReviewStatus;
  reviewNotes?: string[];
  createdAt?: string;
}

export interface BingoPattern {
  id: string;
  name: string;
  description: string;
  color: string;
  category: string;
  difficulty: string;
  cells: number[];
  variants: number[][];
  /** Game-local destinations for numeric glyph patterns. */
  playOn?: PatternPlayTarget[];
  custom?: boolean;
}

export type PatternPlayTarget = "numbers" | "classic-5x5";

export function defaultPatternPlayTargets(pattern: BingoPattern): PatternPlayTarget[] {
  return isNumberPattern(pattern)
    ? ["numbers"]
    : [];
}

export interface Draw {
  id: string;
  number: number;
  drawnAt: string;
}

export interface Winner {
  id: string;
  cardId: string;
  cardNumber: string;
  patternId: string;
  patternName: string;
  validatedAt: string;
}

export interface ImportedFile {
  id: string;
  name: string;
  size: number;
  checksum: string;
  pages: number;
  cards: number;
  createdAt: string;
}

export interface Game {
  id: string;
  name: string;
  date: string;
  prize: string;
  status: GameStatus;
  notes: string;
  activePatternId: string;
  activePatternName: string;
  activePatternCells: number[];
  autoPause: boolean;
  startedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Membership {
  id: string;
  email: string;
  name: string;
  plan: "monthly" | "six-months" | "annual";
  status: "pending" | "approved" | "rejected" | "expired" | "suspended";
  requestedAt: string;
  approvedAt?: string | null;
  expiresAt?: string | null;
  deviceBound: boolean;
  receiptNumber?: string;
  contactChannel?: "email" | "whatsapp";
  activationCode?: string | null;
  phone?: string;
  renewalNotificationsEnabled?: boolean;
}

export interface AccessState {
  allowed: boolean;
  role: "admin" | "member" | "pending" | "anonymous";
  email: string;
  reason?: string;
  membership?: Membership | null;
  membershipRequired?: boolean;
  membershipStatus?: "none" | "pending" | "rejected" | "expired" | "approved" | "suspended";
  demoDrawsUsed?: number;
  demoDrawLimit?: number;
}

export interface AppState {
  game: Game;
  cards: BingoCard[];
  draws: Draw[];
  winners: Winner[];
  customPatterns: BingoPattern[];
  disabledPatternIds: string[];
  deletedPatternIds: string[];
  patternTargets?: Record<string, PatternPlayTarget[]>;
  /** IDs from the shared developer-published pattern catalog. */
  globalPatternIds?: string[];
  files: ImportedFile[];
  access: AccessState;
  memberships?: Membership[];
}

const cellsForRectangle = (rows: number, columns: number) =>
  Array.from({ length: rows * columns }, (_, index) => ({
    row: Math.floor(index / columns),
    column: index % columns,
  }));

const CARD_LAYOUTS: Record<Exclude<CardType, "custom">, CardLayout> = {
  "classic-5x5": {
    type: "classic-5x5",
    name: "Tradicional 5×5",
    rows: 5,
    columns: 5,
    cells: cellsForRectangle(5, 5),
  },
  "linea-5": {
    type: "linea-5",
    name: "Línea de 5 números",
    rows: 5,
    columns: 5,
    cells: [
      { row: 0, column: 1 }, { row: 0, column: 3 },
      { row: 1, column: 0 }, { row: 1, column: 1 }, { row: 1, column: 2 }, { row: 1, column: 3 }, { row: 1, column: 4 },
      { row: 2, column: 1 }, { row: 2, column: 3 },
      { row: 3, column: 0 }, { row: 3, column: 1 }, { row: 3, column: 2 }, { row: 3, column: 3 }, { row: 3, column: 4 },
      { row: 4, column: 1 }, { row: 4, column: 3 },
    ],
  },
  "loco-10": {
    type: "loco-10",
    name: "Llena el loco",
    rows: 4,
    columns: 5,
    cells: [
      { row: 0, column: 2 },
      { row: 1, column: 0 }, { row: 1, column: 1 }, { row: 1, column: 2 }, { row: 1, column: 3 }, { row: 1, column: 4 },
      { row: 2, column: 2 },
      { row: 3, column: 1 }, { row: 3, column: 2 }, { row: 3, column: 3 },
    ],
  },
  "loco-11": {
    type: "loco-11",
    name: "Llena el loco (11 números)",
    rows: 5,
    columns: 5,
    // The provider's Loco sheet has one top cell, a full second row,
    // one centre cell, one lower centre cell and three cells at the base.
    cells: [
      { row: 0, column: 2 },
      { row: 1, column: 0 }, { row: 1, column: 1 }, { row: 1, column: 2 }, { row: 1, column: 3 }, { row: 1, column: 4 },
      { row: 2, column: 2 },
      { row: 3, column: 2 },
      { row: 4, column: 1 }, { row: 4, column: 2 }, { row: 4, column: 3 },
    ],
  },
  "yapa-3x3": {
    type: "yapa-3x3",
    name: "Yapa 3×3",
    rows: 3,
    columns: 3,
    cells: cellsForRectangle(3, 3),
  },
  "sabrosito-5": {
    type: "sabrosito-5",
    name: "Sabrosito (5 números)",
    rows: 2,
    columns: 3,
    cells: [
      { row: 0, column: 0 },
      { row: 0, column: 1 },
      { row: 0, column: 2 },
      { row: 1, column: 0 },
      { row: 1, column: 2 },
    ],
    cellShape: "circle",
  },
  "eche-leche-7": {
    type: "eche-leche-7",
    name: "Eche leche (7 números)",
    rows: 2,
    columns: 4,
    cells: [
      { row: 0, column: 0 },
      { row: 0, column: 1 },
      { row: 0, column: 2 },
      { row: 0, column: 3 },
      { row: 1, column: 0 },
      { row: 1, column: 1 },
      { row: 1, column: 2 },
    ],
  },
  "bom-bom-8": {
    type: "bom-bom-8",
    name: "Bom bom bum (8 números)",
    rows: 2,
    columns: 4,
    cells: cellsForRectangle(2, 4),
    cellShape: "diamond",
  },
  "keke-keke-6": {
    type: "keke-keke-6",
    name: "Keke Keke (6 números)",
    rows: 3,
    columns: 2,
    cells: cellsForRectangle(3, 2),
    cellShape: "circle",
  },
  "avion-9": {
    type: "avion-9",
    name: "Avión",
    rows: 5,
    columns: 5,
    cells: [
      { row: 0, column: 2 },
      { row: 1, column: 0 }, { row: 1, column: 3 },
      { row: 2, column: 0 }, { row: 2, column: 1 }, { row: 2, column: 4 },
      { row: 3, column: 0 }, { row: 3, column: 3 },
      { row: 4, column: 2 },
    ],
  },
  "flecha-9": {
    type: "flecha-9",
    name: "Flecha",
    rows: 5,
    columns: 5,
    cells: [
      { row: 0, column: 0 }, { row: 0, column: 1 }, { row: 0, column: 2 },
      { row: 1, column: 0 }, { row: 1, column: 1 },
      { row: 2, column: 0 }, { row: 2, column: 2 },
      { row: 3, column: 3 },
      { row: 4, column: 4 },
    ],
  },
  "espada-7": {
    type: "espada-7",
    name: "Espada",
    rows: 5,
    columns: 5,
    cells: [
      { row: 0, column: 0 },
      { row: 1, column: 1 },
      { row: 2, column: 2 }, { row: 2, column: 4 },
      { row: 3, column: 3 },
      { row: 4, column: 2 }, { row: 4, column: 4 },
    ],
  },
  "pesa-7": {
    type: "pesa-7",
    name: "Pesa",
    rows: 3,
    columns: 5,
    cells: [
      { row: 0, column: 1 }, { row: 0, column: 3 },
      { row: 1, column: 0 }, { row: 1, column: 2 }, { row: 1, column: 4 },
      { row: 2, column: 1 }, { row: 2, column: 3 },
    ],
  },
  "rombo-8": {
    type: "rombo-8",
    name: "Rombo",
    rows: 5,
    columns: 5,
    cells: [
      { row: 0, column: 2 },
      { row: 1, column: 1 }, { row: 1, column: 3 },
      { row: 2, column: 0 }, { row: 2, column: 4 },
      { row: 3, column: 1 }, { row: 3, column: 3 },
      { row: 4, column: 2 },
    ],
  },
  "bomba-8": {
    type: "bomba-8",
    name: "Bomba",
    rows: 5,
    columns: 5,
    cells: [
      { row: 0, column: 0 }, { row: 0, column: 4 },
      { row: 1, column: 2 },
      { row: 2, column: 1 }, { row: 2, column: 3 },
      { row: 3, column: 2 },
      { row: 4, column: 0 }, { row: 4, column: 4 },
    ],
  },
};

export function createCardLayout(
  type: CardType,
  rows?: number,
  columns?: number,
): CardLayout {
  if (type !== "custom") return structuredClone(CARD_LAYOUTS[type]);
  const safeRows = Math.max(1, Math.min(12, Math.round(rows || 1)));
  const safeColumns = Math.max(1, Math.min(12, Math.round(columns || 1)));
  return {
    type,
    name: "Formato personalizado",
    rows: safeRows,
    columns: safeColumns,
    cells: cellsForRectangle(safeRows, safeColumns),
  };
}

type CardLayoutMetadata = Pick<BingoCard, "grid" | "layout"> &
  Partial<Pick<BingoCard, "serial" | "sourceFile">>;

/**
 * Recognize a traditional B-I-N-G-O ticket from its cells, not its filename.
 * Scans usually encode the free center as 0; tolerate a few unread cells but
 * require enough column-valid numbers that sparse number/additional figures
 * cannot be mistaken for a full 5x5 ticket.
 */
export function isTraditionalBingoGrid(grid: number[]) {
  if (grid.length !== 25) return false;

  const ranges = [
    [1, 15],
    [16, 30],
    [31, 45],
    [46, 60],
    [61, 75],
  ] as const;
  const seen = new Set<number>();
  const validByColumn = Array.from({ length: 5 }, () => 0);

  grid.forEach((value, index) => {
    if (value === 0) return;
    if (!Number.isInteger(value) || value < 1 || value > 75 || seen.has(value)) return;
    seen.add(value);
    const column = index % 5;
    const [minimum, maximum] = ranges[column];
    if (value >= minimum && value <= maximum) validByColumn[column] += 1;
  });

  return seen.size >= 20 && validByColumn.every((count) => count >= 3);
}

/**
 * The 05:58 client did not send a `layout` object when saving an imported
 * card.  It did, however, preserve the detected form in `serial` (for
 * example, "Avión" or "Loco").  D1 used to fall back only by cell count,
 * which made every 9-cell card a Yapa, every 8-cell card a Bom bom bum, etc.
 * Keep the traditional 5×5 path untouched and recover the explicit form for
 * additional cards from that metadata before applying the legacy count
 * fallback.
 */
function additionalLayoutFromMetadata(card: CardLayoutMetadata): CardLayout | null {
  // A complete 5×5 grid is always the traditional card.  Sparse 5×5 grids
  // are different: the old client represented additional forms as a 25-cell
  // array with zeroes in the unprinted positions.
  if (card.grid.length === 25 && card.grid.every((value) => value !== 0)) return null;
  const metadata = `${card.serial ?? ""} ${card.sourceFile ?? ""}`
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  const metadataWords = metadata.split(/[^a-z0-9]+/).filter(Boolean);
  const containsTerm = (term: string) => {
    const words = term
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(Boolean);
    return words.length > 0 && metadataWords.some((_, start) =>
      words.every((word, offset) => metadataWords[start + offset] === word),
    );
  };
  const has = (...tokens: string[]) => tokens.some(containsTerm);

  const sparseGrid = card.grid.length === 25 && card.grid.some((value) => value === 0);
  const occupied = card.grid.filter((value) => value !== 0).length;
  const namedLayout = (type: Exclude<CardType, "custom">) => {
    const layout = createCardLayout(type);
    // The legacy importer stores compact games (Yapa, Eche Leche, Bom bom
    // and Keke Keke) in their original 5×5 positions with zeroes elsewhere.
    // Keep the form type but describe those positions on a 5×5 canvas so the
    // sparse grid can be validated and rendered correctly.
    return sparseGrid
      ? {
          ...layout,
          rows: 5,
          columns: 5,
          cells: card.grid
            .map((value, index) => (value === 0 ? null : { row: Math.floor(index / 5), column: index % 5 }))
            .filter((cell): cell is { row: number; column: number } => cell !== null),
        }
      : layout;
  };
  const matchesCellCount = (type: Exclude<CardType, "custom">) => {
    const expected = createCardLayout(type).cells.length;
    return sparseGrid ? occupied === expected : card.grid.length === expected;
  };
  if (has("avion", "avión") && matchesCellCount("avion-9")) return namedLayout("avion-9");
  if (has("flecha") && matchesCellCount("flecha-9")) return namedLayout("flecha-9");
  if (has("espada") && matchesCellCount("espada-7")) return namedLayout("espada-7");
  if (has("pesa") && matchesCellCount("pesa-7")) return namedLayout("pesa-7");
  if (has("rombo") && matchesCellCount("rombo-8")) return namedLayout("rombo-8");
  if (has("bomba") && matchesCellCount("bomba-8")) return namedLayout("bomba-8");
  const shape = additionalGamePatterns.find((pattern) => {
    const name = pattern.name
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
    return containsTerm(name) || (name === "cruz adicional" && containsTerm("cruz"));
  });
  if (shape && shape.cells.length === occupied) {
    return {
      type: "custom",
      name: shape.name,
      rows: 5,
      columns: 5,
      cells: shape.cells.map((index) => ({ row: Math.floor(index / 5), column: index % 5 })),
    };
  }
  // If a scan lost the printed title, the exact occupied cells are still a
  // reliable discriminator for the 5×5 sparse forms.
  if (sparseGrid) {
    const occupied = card.grid
      .map((value, index) => (value === 0 ? -1 : index))
      .filter((index) => index >= 0);
    const sameCells = (cells: CardCellPosition[]) =>
      cells.length === occupied.length &&
      cells.every((cell) => occupied.includes(cell.row * 5 + cell.column));
    const byShape = additionalGamePatterns.find((pattern) =>
      sameCells(pattern.cells.map((index) => ({ row: Math.floor(index / 5), column: index % 5 }))),
    );
    if (byShape) {
      return {
        type: "custom",
        name: byShape.name,
        rows: 5,
        columns: 5,
        cells: byShape.cells.map((index) => ({ row: Math.floor(index / 5), column: index % 5 })),
      };
    }
    const sparseTypes: Exclude<CardType, "classic-5x5" | "custom">[] = [
      "linea-5", "loco-10", "loco-11", "yapa-3x3", "eche-leche-7",
      "bom-bom-8", "keke-keke-6", "avion-9", "flecha-9", "espada-7",
      "pesa-7", "rombo-8", "bomba-8",
    ];
    const byLayout = sparseTypes.find((type) => sameCells(CARD_LAYOUTS[type].cells));
    if (byLayout) return namedLayout(byLayout);
  }
  if (has("linea", "línea") && matchesCellCount("linea-5")) return namedLayout("linea-5");
  if (has("loco") && matchesCellCount(card.grid.length === 10 ? "loco-10" : "loco-11")) {
    return namedLayout(card.grid.length === 10 ? "loco-10" : "loco-11");
  }
  if (has("eche leche", "eche-leche") && matchesCellCount("eche-leche-7")) return namedLayout("eche-leche-7");
  if (has("bom bom", "bom-bom", "bombom") && matchesCellCount("bom-bom-8")) return namedLayout("bom-bom-8");
  if (has("keke") && matchesCellCount("keke-keke-6")) return namedLayout("keke-keke-6");
  if (has("yapa") && matchesCellCount("yapa-3x3")) return namedLayout("yapa-3x3");
  if (has("sabrosito") && matchesCellCount("sabrosito-5")) return namedLayout("sabrosito-5");
  return null;
}

export function cardLayoutFor(card: CardLayoutMetadata): CardLayout {
  const layout = card.layout;
  const structurallyValidLayout = Boolean(
    layout &&
    Number.isInteger(layout.rows) && layout.rows > 0 &&
    Number.isInteger(layout.columns) && layout.columns > 0 &&
    Array.isArray(layout.cells) &&
    layout.cells.every((cell) =>
      Number.isInteger(cell.row) && Number.isInteger(cell.column) &&
      cell.row >= 0 && cell.column >= 0 &&
      cell.row < layout.rows && cell.column < layout.columns,
    ) &&
    new Set(layout.cells.map((cell) => `${cell.row}:${cell.column}`)).size === layout.cells.length,
  );
  // Explicitly selected number tickets must keep their numeric identity even
  // when the digit shape occupies many cells and resembles a filled 5×5 grid.
  if (layout?.manualOverride && structurallyValidLayout && /^(?:forma|n[uú]mero)\s*[1-9]$/i.test(layout.name.trim())) return layout;
  // A real B-I-N-G-O grid remains a traditional 5x5 ticket even when its
  // center is free (0), a previous manual correction mislabeled it, or legacy
  // metadata calls it a number/additional form. This check must precede the
  // manual override so a stale/incorrect saved type cannot leak 5x5 tickets
  // into the number or additional-game pools. Sparse forms are intentionally
  // left for metadata/layout classification and may still use manual edits.
  if (layout?.freeForm && layout.manualOverride && layout.type === "custom" && structurallyValidLayout) return layout;
  if (isTraditionalBingoGrid(card.grid)) return createCardLayout("classic-5x5");

  // An explicit edit in the review/editor UI remains authoritative for
  // nontraditional shapes. Otherwise old source labels such as
  // "...-sonrisa" could silently change the user's selected type again when
  // the API normalizes the card or reloads it from D1.
  if (layout?.manualOverride && structurallyValidLayout) return layout;

  const metadataLayout = additionalLayoutFromMetadata(card);
  if (metadataLayout) return metadataLayout;

  if (
    structurallyValidLayout && layout &&
    (layout.cells.length === card.grid.length ||
      (card.grid.length === layout.rows * layout.columns &&
        layout.cells.length === card.grid.filter((value) => value !== 0).length))
  ) {
    return layout;
  }
  if (card.grid.length === 25) return createCardLayout("classic-5x5");
  if (card.grid.length === 16) return createCardLayout("linea-5");
  if (card.grid.length === 10) return createCardLayout("loco-10");
  if (card.grid.length === 11) return createCardLayout("loco-11");
  if (card.grid.length === 9) return createCardLayout("yapa-3x3");
  if (card.grid.length === 7) return createCardLayout("eche-leche-7");
  if (card.grid.length === 8) return createCardLayout("bom-bom-8");
  if (card.grid.length === 6) return createCardLayout("keke-keke-6");
  if (card.grid.length === 5) return createCardLayout("sabrosito-5");
  return createCardLayout("custom", 1, Math.max(1, card.grid.length));
}

export function isClassicCard(card: Pick<BingoCard, "grid" | "layout">) {
  return cardLayoutFor(card).type === "classic-5x5";
}

/** Stable identity for a card's playable content; source file/page/id are ignored. */
export function cardContentSignature(
  card: Pick<BingoCard, "grid" | "layout"> & Partial<Pick<BingoCard, "serial" | "sourceFile">>,
) {
  const layout = cardLayoutFor(card);
  const layoutKey = layout.type === "custom"
    ? layout.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase()
    : layout.type;
  return `${layoutKey}|${card.grid.join(",")}`;
}

export function deduplicateBingoCards<T extends Pick<BingoCard, "number" | "grid" | "layout"> & Partial<Pick<BingoCard, "serial" | "sourceFile">>>(
  incoming: T[],
  existing: T[] = [],
) {
  const usedNumbers = new Set(existing.map((card) => card.number.trim().toLocaleLowerCase("es")));
  const usedSignatures = new Set(existing.map(cardContentSignature));
  const cards: T[] = [];
  let duplicates = 0;
  for (const card of incoming) {
    const number = card.number.trim().toLocaleLowerCase("es");
    const signature = cardContentSignature(card);
    if ((number && usedNumbers.has(number)) || usedSignatures.has(signature)) {
      duplicates += 1;
      continue;
    }
    if (number) usedNumbers.add(number);
    usedSignatures.add(signature);
    cards.push(card);
  }
  return { cards, duplicates };
}

const range = (start: number, end: number) =>
  Array.from({ length: end - start + 1 }, (_, index) => start + index);
const rows = range(0, 4).map((row) => range(row * 5, row * 5 + 4));
const columns = range(0, 4).map((column) => range(0, 4).map((row) => row * 5 + column));
const mainDiagonal = [0, 6, 12, 18, 24];
const secondaryDiagonal = [4, 8, 12, 16, 20];
const frame = range(0, 24).filter((cell) => {
  const row = Math.floor(cell / 5);
  const column = cell % 5;
  return row === 0 || row === 4 || column === 0 || column === 4;
});

// Juegos adicionales de las hojas del proveedor. Se expresan sobre la
// cuadrícula 5×5 para que puedan activarse y verificarse igual que los
// patrones tradicionales cuando el cartón conserva sus casillas vacías.
const additionalGamePatterns: BingoPattern[] = ([
  ["avion", "Avión", [2, 5, 8, 10, 11, 14, 15, 18, 22]],
  ["flecha", "Flecha", [0, 1, 2, 5, 6, 10, 12, 18, 24]],
  ["espada", "Espada", [0, 6, 12, 14, 18, 22, 24]],
  ["pesa", "Pesa", [6, 8, 10, 12, 14, 16, 18]],
  ["rombo", "Rombo", [2, 6, 8, 10, 14, 16, 18, 22]],
  ["bomba", "Bomba", [0, 4, 7, 11, 13, 17, 20, 24]],
  ["sonrisa", "Sonrisa", [1, 3, 10, 14, 21, 22, 23]],
  ["mini-o", "Mini O", [6, 7, 8, 11, 13, 16, 17, 18]],
  ["perrito", "Perrito", [5, 6, 11, 13, 16, 17, 18, 21, 23]],
  ["cruz-adicional", "Cruz adicional", [2, 5, 6, 7, 8, 9, 17, 22]],
  ["mas", "Más", [2, 7, 10, 11, 13, 14, 17, 22]],
  ["martillo", "Martillo", [3, 7, 10, 11, 13, 15, 16, 24]],
  // Formas numeradas que aparecen en las hojas adicionales del proveedor.
  // Se representan como una matriz de 5×5 para conservar las posiciones
  // vacías del PDF y permitir su verificación junto con el resto de figuras.
  ["forma-1", "Forma 1", [2, 7, 12, 17, 22]],
  ["forma-3", "Forma 3", [0, 1, 2, 7, 12, 17, 20, 21, 22]],
  ["forma-4", "Forma 4", [0, 4, 5, 9, 10, 11, 12, 13, 14, 19, 24]],
  ["forma-5", "Forma 5", [0, 1, 2, 3, 4, 5, 10, 11, 12, 13, 14, 20, 21, 22, 23, 24]],
  ["forma-7", "Forma 7", [0, 1, 2, 3, 4, 9, 14, 19, 24]],
  ["forma-9", "Forma 9", [0, 1, 2, 3, 4, 5, 9, 10, 11, 12, 13, 14, 19, 20, 21, 22, 23, 24]],
  ["forma-mas", "Forma +", [2, 7, 10, 11, 12, 13, 14, 17, 22]],
  ["forma-igual", "Forma =", [5, 6, 7, 8, 9, 15, 16, 17, 18, 19]],
 ] as Array<[string, string, number[]]>).map(([id, name, cells]) => ({
  id: `adicional-${id}`,
  name,
  description: `Todos los números impresos del juego ${name}.`,
  color: "#d7ff3f",
  category: id === "forma-mas" || id === "forma-igual" ? "Números" : "Juegos adicionales",
  difficulty: "Especial",
  cells,
  variants: [cells],
}));

// Glifos 5×5 que aparecen como juegos adicionales en las hojas del
// proveedor.  Se mantienen como patrones oficiales (no personalizados) para
// que estén disponibles en cada partida y puedan compararse con los cartones
// importados.  La representación textual facilita revisar las figuras sin
// mantener largas listas de índices a mano.
function bitmapCells(bitmap: readonly string[]) {
  if (bitmap.length !== 5 || bitmap.some((row) => row.length !== 5)) {
    throw new Error("Un patrón bitmap debe tener una matriz de 5×5.");
  }
  return bitmap.flatMap((row, rowIndex) =>
    [...row].flatMap((cell, columnIndex) =>
      cell === "#" ? [rowIndex * 5 + columnIndex] : [],
    ),
  );
}

const letterGlyphs: Array<[string, readonly string[]]> = [
  ["A", [".###.", "#...#", "#####", "#...#", "#...#"]],
  ["B", ["####.", "#...#", "####.", "#...#", "####."]],
  ["C", [".####", "#....", "#....", "#....", ".####"]],
  ["D", ["####.", "#...#", "#...#", "#...#", "####."]],
  ["E", ["#####", "#....", "####.", "#....", "#####"]],
  ["F", ["#####", "#....", "####.", "#....", "#...."]],
  ["G", [".####", "#....", "#.###", "#...#", ".###."]],
  ["H", ["#...#", "#...#", "#####", "#...#", "#...#"]],
  ["I", ["#####", "..#..", "..#..", "..#..", "#####"]],
  ["J", ["..###", "...#.", "...#.", "#..#.", ".##.."]],
  ["K", ["#...#", "#..#.", "###..", "#..#.", "#...#"]],
  ["L", ["#....", "#....", "#....", "#....", "#####"]],
  ["M", ["#...#", "##.##", "#.#.#", "#...#", "#...#"]],
  ["N", ["#...#", "##..#", "#.#.#", "#..##", "#...#"]],
  ["O", [".###.", "#...#", "#...#", "#...#", ".###."]],
  ["P", ["####.", "#...#", "####.", "#....", "#...."]],
  ["Q", [".###.", "#...#", "#...#", "#.###", ".####"]],
  ["R", ["####.", "#...#", "####.", "#..#.", "#...#"]],
  ["S", [".####", "#....", ".###.", "....#", "####."]],
  ["T", ["#####", "..#..", "..#..", "..#..", "..#.."]],
  ["U", ["#...#", "#...#", "#...#", "#...#", ".###."]],
  ["V", ["#...#", "#...#", "#...#", ".#.#.", "..#.."]],
  ["W", ["#...#", "#...#", "#.#.#", "##.##", "#...#"]],
  ["X", ["#...#", ".#.#.", "..#..", ".#.#.", "#...#"]],
  ["Y", ["#...#", ".#.#.", "..#..", "..#..", "..#.."]],
  ["Z", ["#####", "...#.", "..#..", ".#...", "#####"]],
];

const numberGlyphs: Array<[string, readonly string[]]> = [
  // Printed provider sheets: the center contains the ticket logo, not a number.
  ["1", ["..#..", ".##..", "#....", "..#..", "#####"]],
  ["2", [".###.", "#...#", "...#.", "..#..", "#####"]],
  ["3", ["#####", "....#", "##.##", "....#", "#####"]],
  ["4", ["#..#.", "#..#.", "#####", "...#.", "...#."]],
  ["5", ["#####", "#....", "##.##", "....#", "#####"]],
  ["6", [".###.", "#....", "####.", "#...#", ".###."]],
  ["7", ["#####", "....#", "...#.", "..#..", ".#..."]],
  ["8", [".###.", "#...#", ".###.", "#...#", ".###."]],
  ["9", ["#####", "#...#", "##.##", "....#", "#####"]],
];

const glyphPatterns: BingoPattern[] = [
  ...letterGlyphs.map(([letter, bitmap], index) => {
    const cells = bitmapCells(bitmap);
    return {
      id: `letra-${letter.toLowerCase()}`,
      name: `Letra ${letter}`,
      description: `Figura con forma de la letra ${letter}.`,
      color: ["#d7ff3f", "#77e8c9", "#a6c8ff", "#ff7f96", "#ffc857"][index % 5],
      category: "Letras",
      difficulty: "Alta",
      cells,
      variants: [cells],
    } satisfies BingoPattern;
  }),
  ...numberGlyphs.map(([number, bitmap], index) => {
    const cells = bitmapCells(bitmap);
    return {
      id: `numero-${number}`,
      name: `Número ${number}`,
      description: `Figura con forma del número ${number}.`,
      color: ["#62d5ff", "#d6a6ff", "#ff8f70", "#d7ff3f", "#77e8c9"][index % 5],
      category: "Números",
      difficulty: "Alta",
      cells,
      variants: [cells],
    } satisfies BingoPattern;
  }),
];

const candidateBuiltinPatterns: BingoPattern[] = [
  {
    id: "linea-horizontal",
    name: "Línea horizontal",
    description: "Cualquier fila completa del cartón.",
    color: "#d7ff3f",
    category: "Líneas",
    difficulty: "Fácil",
    cells: rows[2],
    variants: rows,
  },
  {
    id: "linea-vertical",
    name: "Línea vertical",
    description: "Cualquier columna completa del cartón.",
    color: "#77e8c9",
    category: "Líneas",
    difficulty: "Fácil",
    cells: columns[2],
    variants: columns,
  },
  {
    id: "diagonal-principal",
    name: "Diagonal principal",
    description: "De la esquina superior izquierda a la inferior derecha.",
    color: "#ffc857",
    category: "Diagonales",
    difficulty: "Media",
    cells: mainDiagonal,
    variants: [mainDiagonal],
  },
  {
    id: "diagonal-secundaria",
    name: "Diagonal secundaria",
    description: "De la esquina superior derecha a la inferior izquierda.",
    color: "#ff8f70",
    category: "Diagonales",
    difficulty: "Media",
    cells: secondaryDiagonal,
    variants: [secondaryDiagonal],
  },
  {
    id: "dos-diagonales",
    name: "Dos diagonales",
    description: "Las dos diagonales completas.",
    color: "#d6a6ff",
    category: "Figuras",
    difficulty: "Alta",
    cells: [...new Set([...mainDiagonal, ...secondaryDiagonal])],
    variants: [[...new Set([...mainDiagonal, ...secondaryDiagonal])]],
  },
  {
    id: "cuatro-esquinas",
    name: "Cuatro esquinas",
    description: "Las cuatro esquinas del cartón.",
    color: "#79b8ff",
    category: "Figuras",
    difficulty: "Fácil",
    cells: [0, 4, 20, 24],
    variants: [[0, 4, 20, 24]],
  },
  {
    id: "marco",
    name: "Marco",
    description: "Todo el borde exterior.",
    color: "#ffc857",
    category: "Figuras",
    difficulty: "Alta",
    cells: frame,
    variants: [frame],
  },
  {
    id: "letra-x",
    name: "Letra X",
    description: "Las dos diagonales forman una X.",
    color: "#ff7f96",
    category: "Letras",
    difficulty: "Alta",
    cells: [...new Set([...mainDiagonal, ...secondaryDiagonal])],
    variants: [[...new Set([...mainDiagonal, ...secondaryDiagonal])]],
  },
  {
    id: "letra-t",
    name: "Letra T",
    description: "Fila superior y columna central.",
    color: "#a6c8ff",
    category: "Letras",
    difficulty: "Alta",
    cells: [...new Set([...rows[0], ...columns[2]])],
    variants: [[...new Set([...rows[0], ...columns[2]])]],
  },
  {
    id: "letra-h",
    name: "Letra H",
    description: "Columnas laterales y fila central.",
    color: "#77e8c9",
    category: "Letras",
    difficulty: "Alta",
    cells: [...new Set([...columns[0], ...columns[4], ...rows[2]])],
    variants: [[...new Set([...columns[0], ...columns[4], ...rows[2]])]],
  },
  {
    id: "diamante",
    name: "Diamante",
    description: "Silueta de diamante alrededor del centro.",
    color: "#62d5ff",
    category: "Figuras",
    difficulty: "Media",
    cells: [2, 6, 8, 10, 14, 16, 18, 22],
    variants: [[2, 6, 8, 10, 14, 16, 18, 22]],
  },
  {
    id: "cruz",
    name: "Cruz",
    description: "Fila y columna centrales.",
    color: "#d7ff3f",
    category: "Figuras",
    difficulty: "Media",
    cells: [...new Set([...rows[2], ...columns[2]])],
    variants: [[...new Set([...rows[2], ...columns[2]])]],
  },
  ...additionalGamePatterns,
  ...glyphPatterns,
  {
    id: "piramide",
    name: "Pirámide",
    description: "Figura escalonada con base completa.",
    color: "#ffc857",
    category: "Figuras",
    difficulty: "Alta",
    cells: [2, 6, 8, 10, 12, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24],
    variants: [[2, 6, 8, 10, 12, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24]],
  },
  {
    id: "blackout",
    name: "Cartón lleno",
    description: "Todos los números del cartón.",
    color: "#ff8f70",
    category: "Especial",
    difficulty: "Máxima",
    cells: range(0, 24),
    variants: [range(0, 24)],
  },
  // Formas numéricas identificadas en las hojas de números (#1, #3, #5 y #9).
  // Son patrones seleccionables para cartones clásicos 5×5, no juegos adicionales.
  {
    id: "forma-adicional-1",
    name: "Forma adicional #1",
    description: "Figura especial asociada a la numeración #1.",
    color: "#ff4fd8",
    category: "Números",
    difficulty: "Alta",
    cells: [2, 6, 7, 10, 12, 17, 20, 21, 22, 23, 24],
    variants: [[2, 6, 7, 10, 12, 17, 20, 21, 22, 23, 24]],
  },
  {
    id: "forma-adicional-3",
    name: "Forma adicional #3",
    description: "Figura especial asociada a la numeración #3.",
    color: "#62d5ff",
    category: "Números",
    difficulty: "Alta",
    cells: [0, 1, 2, 3, 4, 9, 10, 11, 14, 19, 20, 21, 22, 23, 24],
    variants: [[0, 1, 2, 3, 4, 9, 10, 11, 14, 19, 20, 21, 22, 23, 24]],
  },
  {
    id: "forma-adicional-5",
    name: "Forma adicional #5",
    description: "Figura especial asociada a la numeración #5.",
    color: "#d7ff3f",
    category: "Números",
    difficulty: "Alta",
    cells: [0, 1, 2, 3, 4, 5, 10, 11, 13, 14, 17, 20, 21, 22, 23, 24],
    variants: [[0, 1, 2, 3, 4, 5, 10, 11, 13, 14, 17, 20, 21, 22, 23, 24]],
  },
  {
    id: "forma-adicional-9",
    name: "Forma adicional #9",
    description: "Figura especial asociada a la numeración #9.",
    color: "#ffc857",
    category: "Números",
    difficulty: "Alta",
    cells: [0, 4, 5, 9, 10, 14, 15, 19, 20, 21, 22, 23, 24],
    variants: [[0, 4, 5, 9, 10, 14, 15, 19, 20, 21, 22, 23, 24]],
  },
];

// Keep only the catalog the owner selected: Cartón lleno, A–Z, 1–9 and
// the exact additional-game forms provided in the reference sheets. The
// historical generic line/diagonal/figure presets and "Forma adicional #n"
// presets must not leak into the default catalog.
export const BUILTIN_PATTERNS: BingoPattern[] = candidateBuiltinPatterns.filter((pattern) =>
  pattern.id === "blackout" ||
  (pattern.category === "Juegos adicionales" &&
    pattern.id.startsWith("adicional-") &&
    !["adicional-forma-3", "adicional-forma-4", "adicional-forma-5", "adicional-forma-7", "adicional-forma-9"].includes(pattern.id)) ||
  ["adicional-forma-mas", "adicional-forma-igual"].includes(pattern.id) ||
  (pattern.category === "Letras" && pattern.description.startsWith("Figura con forma de la letra ")) ||
  (pattern.category === "Números" && /^numero-[1-9]$/.test(pattern.id)),
);

/** Build an editable 5×5 ticket layout from a predefined glyph/form pattern. */
export function createPatternCardLayout(pattern: BingoPattern, name = pattern.name): CardLayout {
  const cells = [...new Set(pattern.cells)]
    .filter((index) => Number.isInteger(index) && index >= 0 && index < 25)
    .sort((a, b) => a - b)
    .map((index) => ({ row: Math.floor(index / 5), column: index % 5 }));
  return {
    type: "custom",
    name,
    rows: 5,
    columns: 5,
    cells,
    manualOverride: true,
  };
}

/**
 * Read a card value for a rendered layout cell. Imported cards normally store
 * only their occupied values in layout order; manually corrected/custom cards
 * can instead store a sparse full canvas (for example, a 5×5 Cruz). Support
 * both representations so a saved correction renders in its actual position.
 */
export function cardValueAtLayoutCell(grid: number[], layout: CardLayout, cellIndex: number) {
  const cell = layout.cells[cellIndex];
  if (!cell) return 0;
  const canvasGrid = grid.length === layout.rows * layout.columns && grid.length !== layout.cells.length;
  const gridIndex = canvasGrid ? cell.row * layout.columns + cell.column : cellIndex;
  return grid[gridIndex] ?? 0;
}

export const DEFAULT_PATTERN = BUILTIN_PATTERNS.find((pattern) => pattern.id === "blackout")!;

export const COMPACT_CARD_PATTERN: BingoPattern = {
  id: "sabrosito-completo",
  name: "Sabrosito completo",
  description: "Los cinco números del cartón Sabrosito.",
  color: "#d7ff3f",
  category: "Sabrositos",
  difficulty: "Media",
  cells: [0, 1, 2, 3, 4],
  variants: [[0, 1, 2, 3, 4]],
};

const normalizedPatternText = (value: string) => value
  .normalize("NFD")
  .replace(/[\u0300-\u036f]/g, "")
  .toLocaleLowerCase("es")
  .replace(/[^a-z0-9]+/g, " ")
  .trim();

const patternCellsKey = (cells: number[]) => [...cells].sort((a, b) => a - b).join(",");

/** Canonical category for imported/legacy custom patterns without rewriting their saved data. */
export function normalizePatternCategory(pattern: BingoPattern) {
  const category = normalizedPatternText(String(pattern?.category ?? ""));
  const name = normalizedPatternText(String(pattern?.name ?? ""));
  const id = String(pattern?.id ?? "");
  const cells = Array.isArray(pattern?.cells) ? pattern.cells : [];
  if (id === COMPACT_CARD_PATTERN.id || category === "sabrositos") return "Sabrositos";
  if (category === "juegos adicionales" || category === "adicionales" || category === "additional games") {
    return "Juegos adicionales";
  }

  const numericName = /^(?:numero )?([1-9])$/.exec(name);
  const numericById = /^numero-([1-9])$/.exec(id);
  const numericGlyph = BUILTIN_PATTERNS.some((builtin) =>
    builtin.category === "Números" && /^numero-[1-9]$/.test(builtin.id) &&
    patternCellsKey(builtin.cells) === patternCellsKey(cells),
  );
  if (numericName || numericById || numericGlyph || category.startsWith("numero") || category === "numbers") {
    return "Números";
  }

  const additionalName = BUILTIN_PATTERNS.some((builtin) =>
    builtin.category === "Juegos adicionales" &&
    normalizedPatternText(builtin.name) === name,
  );
  const additionalGlyph = BUILTIN_PATTERNS.some((builtin) =>
    builtin.category === "Juegos adicionales" &&
    patternCellsKey(builtin.cells) === patternCellsKey(cells),
  );
  if (additionalName || additionalGlyph || category.includes("adicional") || category.includes("additional")) return "Juegos adicionales";
  if (category === "letras" || category === "letters") return "Letras";
  return pattern.category;
}

/** Number glyphs are their own ticket format, never a 5×5 bingo pattern. */
export function isNumberPattern(pattern: BingoPattern) {
  const category = normalizePatternCategory(pattern).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("es");
  return category === "numeros";
}

export function normalizeBingoPattern(pattern: BingoPattern): BingoPattern {
  const category = normalizePatternCategory(pattern);
  return category === pattern?.category ? pattern : { ...pattern, category };
}

/** Complete picker catalog for manual additional-card entry, including named ticket layouts. */
export function manualAdditionalPatternCatalog(customPatterns: BingoPattern[] = []) {
  const layoutPattern = (
    type: Exclude<CardType, "classic-5x5" | "sabrosito-5" | "custom">,
    id: string,
    name: string,
    omit?: (cell: CardCellPosition) => boolean,
  ): BingoPattern => {
    const layout = createCardLayout(type);
    const rowOffset = Math.floor((5 - layout.rows) / 2);
    const columnOffset = Math.floor((5 - layout.columns) / 2);
    const cells = layout.cells
      .filter((cell) => !omit?.(cell))
      .map((cell) => (cell.row + rowOffset) * 5 + cell.column + columnOffset);
    return {
      id,
      name,
      description: `Todos los números impresos del juego ${name}.`,
      color: "#d7ff3f",
      category: "Juegos adicionales",
      difficulty: "Especial",
      cells,
      variants: [cells],
    };
  };
  const ticketLayouts: BingoPattern[] = [
    layoutPattern("linea-5", "manual-layout-linea-5", "Línea (16 números)"),
    layoutPattern("loco-11", "manual-layout-loco-10", "Loco (10 números)", (cell) => cell.row === 2 && cell.column === 2),
    layoutPattern("yapa-3x3", "manual-layout-yapa-3x3", "Yapa 3×3"),
    layoutPattern("eche-leche-7", "manual-layout-eche-leche-7", "Eche leche (7 números)"),
    layoutPattern("bom-bom-8", "manual-layout-bom-bom-8", "Bom bom bum (8 números)"),
    layoutPattern("keke-keke-6", "manual-layout-keke-keke-6", "Keke Keke (6 números)"),
  ];
  const unique = new Map<string, BingoPattern>();
  for (const source of [...BUILTIN_PATTERNS, ...additionalGamePatterns, ...ticketLayouts, ...customPatterns]) {
    const pattern = normalizeBingoPattern(source);
    if (normalizePatternCategory(pattern).toLocaleLowerCase("es") !== "juegos adicionales") continue;
    if (!unique.has(pattern.id)) unique.set(pattern.id, pattern);
  }
  return [...unique.values()];
}

/**
 * Returns the named additional game represented by the occupied cells of a
 * traditional 5×5 card. Scanned sheets frequently omit or corrupt the game
 * title, so recognition is based on the figure itself.
 */
export function additionalPatternForCard(
  card: Pick<BingoCard, "grid" | "layout"> & Partial<Pick<BingoCard, "serial" | "sourceFile">>,
  candidates: BingoPattern[] = BUILTIN_PATTERNS,
) {
  const layout = cardLayoutFor(card);
  if (layout.freeForm) return null;
  // A regular 5×5 ticket may have a free square. Never reinterpret it as an
  // additional sheet based only on the positions of zero-valued cells.
  if (layout.type === "classic-5x5") return null;
  // Number sheets have their own identity even if a historical additional
  // pattern happens to have the same outline.
  if (/^(?:forma|n[uú]mero)\s*[1-9]$/i.test(layout.name.trim())) return null;
  const named = candidates.find((pattern) =>
    normalizePatternCategory(pattern) === "Juegos adicionales" &&
    normalizedPatternText(pattern.name) === normalizedPatternText(layout.name),
  );
  if (named) return named;
  if (card.grid.length !== 25) return null;
  const occupied = card.grid
    .map((value, index) => (value > 0 ? index : -1))
    .filter((index) => index >= 0);
  return candidates.find(
    (pattern) =>
      normalizePatternCategory(pattern) === "Juegos adicionales" &&
      pattern.cells.length === occupied.length &&
      patternCellsKey(pattern.cells) === patternCellsKey(occupied),
  ) ?? null;
}

function completionPatternFor(card: BingoCard): BingoPattern {
  const layout = cardLayoutFor(card);
  if (layout.type === "sabrosito-5") return COMPACT_CARD_PATTERN;
  // Special tickets use layout indices for both drawing and validation.
  // A missing OCR value remains required rather than silently disappearing.
  const cells = layout.cells.map((_, index) => index).filter((index) => {
    const cell = layout.cells[index];
    const numberSheetLogo = /^(?:forma|n[uú]mero)\s*[1-9]$/i.test(layout.name.trim()) &&
      cell.row === 2 && cell.column === 2 && cardValueAtLayoutCell(card.grid, layout, index) === 0;
    return !numberSheetLogo;
  });
  const name = layout.type === "yapa-3x3" ? "Yapa completa" : `${layout.name} completo`;
  return {
    id: layout.freeForm ? `forma-libre-${layout.name}-${layout.cells.map((cell) => `${cell.row}${cell.column}`).join("")}` : `${layout.type}-completo`,
    name,
    description: `Todos los números del ${layout.name}.`,
    color: "#d7ff3f",
    category: "Especial",
    difficulty: "Media",
    cells,
    variants: ticketCompletionVariants(layout, cells),
  };
}

function ticketCompletionVariants(_layout: CardLayout, cells: number[]): number[][] {
  // All dedicated additional tickets win only when every printed number
  // in that ticket's own shape has been called. Classic 5×5 line patterns
  // keep their independent line-by-line rule in the classic-card path.
  return [cells];
}

function completeSpecialPattern(card: BingoCard, pattern: BingoPattern): BingoPattern {
  const layout = cardLayoutFor(card);
  const cells = layout.cells.map((_, index) => index);
  return { ...pattern, cells, variants: ticketCompletionVariants(layout, cells) };
}

/**
 * A "Números" ticket is a printed figure, not a subset to be overlaid on a
 * 5×5 card. Its matching pattern keeps the figure identity for reporting,
 * while the required cells are every readable cell on that ticket.
 */
function completeNumberTicketPattern(card: BingoCard, activePattern: BingoPattern): BingoPattern {
  const completion = completionPatternFor(card);
  return {
    ...activePattern,
    description: `Completa todos los números de la ${cardLayoutFor(card).name}.`,
    cells: completion.cells,
    variants: [completion.cells],
  };
}

function unavailablePatternFor(card: BingoCard): BingoPattern {
  return { ...completionPatternFor(card), variants: [[]] };
}

export function patternForCard(card: BingoCard, activePattern: BingoPattern) {
  if (cardLayoutFor(card).freeForm) return completionPatternFor(card);
  const normalizedActive = normalizeBingoPattern(activePattern);
  const additional = additionalPatternForCard(card, [
    ...BUILTIN_PATTERNS,
    normalizedActive,
  ]);
  if (additional) return completeSpecialPattern(card, normalizeBingoPattern(additional));
  const numberTicket = isNumberPatternCard(card);
  if (numberTicket) {
    const targets = normalizedActive.playOn ?? defaultPatternPlayTargets(normalizedActive);
    if (!isNumberPattern(normalizedActive) || !targets.includes("numbers") || !numberPatternMatchesTicket(normalizedActive, card)) {
      return unavailablePatternFor(card);
    }
    return completeNumberTicketPattern(card, normalizedActive);
  }
  // A number figure can also be selected as a pattern for classic 5×5 cards;
  // in that case it uses the exact cells of the selected glyph.
  if (isNumberPattern(normalizedActive)) {
    const targets = normalizedActive.playOn ?? defaultPatternPlayTargets(normalizedActive);
    if (isClassicCard(card) && targets.includes("classic-5x5")) return normalizedActive;
    return unavailablePatternFor(card);
  }
  return isClassicCard(card) ? normalizedActive : completionPatternFor(card);
}

export function isNumberPatternCard(card: BingoCard) {
  if (isClassicCard(card)) return false;
  if (cardLayoutFor(card).freeForm) return false;
  return /^(?:forma|n[uú]mero)\s*[1-9]$/i.test(cardLayoutFor(card).name.trim());
}

function numberPatternMatchesTicket(pattern: BingoPattern, card: BingoCard) {
  const layout = cardLayoutFor(card);
  const identity = pattern.id.match(/(?:numero|n[uú]mero)[-_ ]?([1-9])$/i)?.[1] ??
    pattern.name.match(/(?:n[uú]mero|forma)\s*([1-9])$/i)?.[1];
  const ticketIdentity = layout.name.match(/(?:forma|n[uú]mero)\s*([1-9])$/i)?.[1];
  if (identity && ticketIdentity) return identity === ticketIdentity;
  const ticketCells = new Set(layout.cells.map((cell) => cell.row * 5 + cell.column));
  const variants = pattern.variants.length ? pattern.variants : [pattern.cells];
  return variants.some((variant) => variant.length === ticketCells.size && variant.every((cell) => ticketCells.has(cell)));
}

export function patternsForCard(
  card: BingoCard,
  activePatterns: BingoPattern[],
) {
  const normalizedActivePatterns = activePatterns.map(normalizeBingoPattern);
  const layout = cardLayoutFor(card);
  if (layout.type === "sabrosito-5") {
    return normalizedActivePatterns.some((pattern) => pattern.id === COMPACT_CARD_PATTERN.id)
      ? [COMPACT_CARD_PATTERN]
      : [];
  }
  const additional = additionalPatternForCard(card, [
    ...BUILTIN_PATTERNS,
    ...normalizedActivePatterns.filter((pattern) => !BUILTIN_PATTERNS.some((builtin) => builtin.id === pattern.id)),
  ]);
  if (additional) {
    return normalizedActivePatterns.filter((pattern) =>
      pattern.id === additional.id ||
      (normalizePatternCategory(pattern) === "Juegos adicionales" &&
        pattern.cells.length === additional.cells.length &&
        patternCellsKey(pattern.cells) === patternCellsKey(additional.cells)),
    ).map((pattern) => completeSpecialPattern(card, pattern));
  }
  if (isNumberPatternCard(card)) {
    return normalizedActivePatterns.filter((pattern) =>
      normalizePatternCategory(pattern) === "Números" || normalizePatternCategory(pattern) === "Numeros",
    ).filter((pattern) => {
      const targets = pattern.playOn ?? defaultPatternPlayTargets(pattern);
      return targets.includes("numbers") && numberPatternMatchesTicket(pattern, card);
    }).map((pattern) => patternForCard(card, pattern));
  }
  return isClassicCard(card)
    ? normalizedActivePatterns.filter((pattern) => {
        const category = normalizePatternCategory(pattern).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
        // Additional game sheets, Sabrositos, and numeric forms never run on
        // a traditional ticket. Numeric forms may be enabled explicitly.
        const numeric = category === "numeros" || category === "números";
        const targets = pattern.playOn ?? defaultPatternPlayTargets(pattern);
        return pattern.id !== COMPACT_CARD_PATTERN.id &&
          category !== "juegos adicionales" &&
          category !== "sabrositos" &&
          (!numeric || targets.includes("classic-5x5"));
      })
    : [completionPatternFor(card)];
}

/**
 * Patterns used only by the live tracking panel. A special ticket remains a
 * useful candidate even when its optional pattern is disabled: the panel must
 * still show how close that ticket is to completing its own game. This does
 * not enable the pattern for winner validation.
 */
export function liveTrackingPatternsForCard(
  card: BingoCard,
  activePatterns: BingoPattern[],
) {
  const applicable = patternsForCard(card, activePatterns);
  if (applicable.length) return applicable;
  return isClassicCard(card) ? [] : [completionPatternFor(card)];
}

export function getActivePattern(game: Game, customPatterns: BingoPattern[]) {
  const found = [...BUILTIN_PATTERNS, ...customPatterns].find(
    (pattern) => pattern.id === game.activePatternId,
  );
  if (found) return found;
  const cells = game.activePatternCells.length ? game.activePatternCells : DEFAULT_PATTERN.cells;
  return {
    id: game.activePatternId,
    name: game.activePatternName,
    description: "Patrón guardado para esta partida.",
    color: "#d7ff3f",
    category: "Personalizado",
    difficulty: "Media",
    cells,
    variants: [cells],
    custom: true,
  } satisfies BingoPattern;
}

export function cardProgress(card: BingoCard, called: Set<number>, pattern: BingoPattern) {
  const cardPattern = patternForCard(card, pattern);
  const layout = cardLayoutFor(card);
  const valueAt = (cell: number) => layout.type === "classic-5x5"
    ? card.grid[cell] : cardValueAtLayoutCell(card.grid, layout, cell);
  const results = cardPattern.variants.map((variant) => {
    const required = layout.type === "classic-5x5" ? variant.filter((cell) => valueAt(cell) !== 0) : variant;
    const completed = required.filter((cell) => valueAt(cell) > 0 && called.has(valueAt(cell))).length;
    return {
      completed,
      total: required.length,
      progress: required.length ? completed / required.length : 0,
    };
  });
  return results.sort((a, b) => b.progress - a.progress)[0] ?? {
    completed: 0,
    total: 0,
    progress: 0,
  };
}

/**
 * The live dashboard shows a larger set of the strongest cards and supplements
 * it with close Sabrosito/additional cards, so special formats aren't hidden
 * by a large pile of traditional 5×5 cards. Ranked order is preserved.
 */
export function selectLiveTrackingCards<T extends { card: BingoCard; progress: number }>(
  ranked: T[],
  topLimit = 24,
  nearProgress = 0.4,
  perSpecialTypeLimit = 50,
) {
  const selected = new Set(ranked.slice(0, topLimit).map(({ card }) => card.id));
  let sabrositoCount = 0;
  let additionalCount = 0;
  let numberFormCount = 0;
  for (const candidate of ranked) {
    const layout = cardLayoutFor(candidate.card);
    // Every non-traditional ticket is its own game and must remain visible in
    // the live panel from the start of the round, even before any ball has
    // been called. Only the large traditional 5x5 pool uses the proximity
    // threshold to keep the panel compact for very large games.
    if (isClassicCard(candidate.card) && candidate.progress < nearProgress) continue;
    if (layout.type === "sabrosito-5") {
      if (sabrositoCount < perSpecialTypeLimit) {
        selected.add(candidate.card.id);
        sabrositoCount += 1;
      }
    } else if (isNumberPatternCard(candidate.card)) {
      if (numberFormCount < perSpecialTypeLimit) {
        selected.add(candidate.card.id);
        numberFormCount += 1;
      }
    } else if (!isClassicCard(candidate.card)) {
      if (additionalCount < perSpecialTypeLimit) {
        selected.add(candidate.card.id);
        additionalCount += 1;
      }
    }
  }
  return ranked.filter(({ card }) => selected.has(card.id));
}

export function isWinningCard(card: BingoCard, called: Set<number>, pattern: BingoPattern) {
  if (card.status !== "active") return false;
  const cardPattern = patternForCard(card, pattern);
  if (!isClassicCard(card)) {
    const progress = cardProgress(card, called, cardPattern);
    return progress.total > 0 && progress.completed === progress.total;
  }
  return cardPattern.variants.some((variant) =>
    variant.length > 0 && variant.every((cell) => card.grid[cell] === 0 || called.has(card.grid[cell])),
  );
}

export function winningPatternsForCard(
  card: BingoCard,
  called: Set<number>,
  activePatterns: BingoPattern[],
  alreadyWonPatternIds = new Set<string>(),
) {
  return patternsForCard(card, activePatterns).filter(
    (pattern) =>
      !alreadyWonPatternIds.has(pattern.id) &&
      isWinningCard(card, called, pattern),
  );
}

export function reviewExternalCard(
  card: BingoCard,
  called: Set<number>,
  activePatterns: BingoPattern[],
) {
  const validationErrors = validateBingoCard(card);
  const reviewNotes = card.reviewNotes ?? [];
  const needsReview = validationErrors.length > 0 || reviewNotes.length > 0 || card.reviewStatus === "needs-review";
  const applicablePatterns = patternsForCard(card, activePatterns);
  const winningPatterns = needsReview ? [] : winningPatternsForCard(card, called, activePatterns);
  const progress = applicablePatterns
    .map((pattern) => ({ pattern, progress: cardProgress(card, called, pattern) }))
    .sort((a, b) => b.progress.progress - a.progress.progress);
  return { validationErrors, reviewNotes, needsReview, applicablePatterns, winningPatterns, progress };
}

export function asFull5x5ReviewCard(card: BingoCard): BingoCard {
  const sourceLayout = cardLayoutFor(card);
  const grid = Array<number>(25).fill(-1);
  if (sourceLayout.type === "classic-5x5" && card.grid.length === 25) {
    for (let index = 0; index < 25; index += 1) grid[index] = card.grid[index] ?? -1;
  } else {
    sourceLayout.cells.forEach((cell, index) => {
      if (cell.row < 0 || cell.column < 0 || cell.row >= 5 || cell.column >= 5) return;
      const value = cardValueAtLayoutCell(card.grid, sourceLayout, index);
      if (value !== undefined) grid[cell.row * 5 + cell.column] = value > 0 || value === 0 ? value : -1;
    });
  }
  return { ...card, grid, layout: createCardLayout("classic-5x5") };
}

export function validateBingoCard(card: Pick<BingoCard, "grid" | "layout">) {
  const errors: string[] = [];
  const layout = cardLayoutFor(card);
  const occupiedCells = card.grid.filter((number) => number !== 0).length;
  // Some saved/manual numeric-pattern records keep only the digit as their
  // display name (for example “1”), while imported ones use “Número 1”.
  // Both represent the same number form and must allow a free center when
  // that center is one of the selected cells.
  const numberShape = /^(?:(?:forma|n[uú]mero)\s*)?[1-9]$/i.test(layout.name.trim());
  const freeNumberCenter = layout.type === "custom" && numberShape &&
    layout.cells.some((cell) => cell.row === 2 && cell.column === 2) &&
    card.grid.length === 25 && card.grid[12] === 0;
  const compactSparseGrid =
    card.grid.length === layout.rows * layout.columns &&
    layout.cells.length === occupiedCells + (freeNumberCenter ? 1 : 0);
  if (card.grid.length !== layout.cells.length && !compactSparseGrid) {
    errors.push("La cantidad de casillas no coincide con la estructura del cartón.");
  }
  if (
    layout.cells.some(
      (cell) =>
        !Number.isInteger(cell.row) ||
        !Number.isInteger(cell.column) ||
        cell.row < 0 ||
        cell.column < 0 ||
        cell.row >= layout.rows ||
        cell.column >= layout.columns,
    )
  ) {
    errors.push("La posición de una casilla no coincide con la estructura del cartón.");
  }
  const layoutIndexes = layout.cells.map((cell) => cell.row * layout.columns + cell.column);
  if (new Set(layoutIndexes).size !== layoutIndexes.length) {
    errors.push("La estructura del cartón contiene casillas duplicadas.");
  }
  if (layout.manualOverride && layout.type === "custom" && layout.rows === 5 && layout.columns === 5) {
    if (card.grid.length !== 25) {
      errors.push("La forma personalizada debe conservar la cuadrícula de 25 casillas.");
    } else {
      const active = new Set(layoutIndexes);
      if (layoutIndexes.some((index) => card.grid[index] <= 0 && !(index === 12 && freeNumberCenter))) {
        errors.push("Completa todos los números impresos de la forma seleccionada.");
      }
      if (card.grid.some((value, index) => !active.has(index) && value !== 0)) {
        errors.push("Hay números fuera de las casillas impresas de la forma seleccionada.");
      }
    }
  }
  const zeroIndexes = card.grid
    .map((number, index) => (number === 0 ? index : -1))
    .filter((index) => index >= 0);
  if (
    zeroIndexes.some(
      (index) => layout.type === "classic-5x5" && index !== 12,
    )
  ) {
    errors.push("Solo el centro del cartón tradicional puede ser una casilla libre.");
  }
  const nonFree = card.grid.filter((number) => number !== 0);
  if (nonFree.some((number) => !Number.isInteger(number) || number < 1 || number > 90)) {
    errors.push("Los números deben estar entre 1 y 90.");
  }
  if (new Set(nonFree).size !== nonFree.length) errors.push("El cartón contiene números repetidos.");
  return errors;
}

export function validateCardGrid(grid: number[]) {
  return validateBingoCard({ grid, layout: createCardLayout("classic-5x5") });
}

export function formatDuration(totalSeconds: number) {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return [hours, minutes, seconds].map((value) => String(value).padStart(2, "0")).join(":");
}
