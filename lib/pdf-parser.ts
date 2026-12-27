"use client";

import {
  BUILTIN_PATTERNS,
  cardLayoutFor,
  isTraditionalBingoGrid,
  createPatternCardLayout,
  createCardLayout,
  additionalPatternForCard,
  type BingoCard,
  type CardLayout,
} from "./bingo";

export interface PdfTextItem {
  str: string;
  transform: number[];
  width?: number;
  height?: number;
}

/** Assign a stable, page-local C1/C2/... label without changing card IDs or printed ticket numbers. */
export function assignSourceCardIndexes(cards: BingoCard[]): BingoCard[] {
  const nextIndexByPage = new Map<string, number>();
  return cards.map((card) => {
    const pageKey = `${card.sourceFile}\u0000${card.sourcePage}`;
    const sourceCardIndex = (nextIndexByPage.get(pageKey) ?? 0) + 1;
    nextIndexByPage.set(pageKey, sourceCardIndex);
    return { ...card, sourceCardIndex };
  });
}

interface PositionedNumber {
  value: number;
  x: number;
  y: number;
  width: number;
  height: number;
  order: number;
}

interface RowSegment {
  values: PositionedNumber[];
  xStart: number;
  xEnd: number;
  xCenter: number;
  y: number;
  width: number;
  rowId: string;
}

interface DetectedGrid {
  grid: number[];
  x: number;
  y: number;
  score: number;
  rowIds: string[];
  layout?: CardLayout;
  reviewNotes?: string[];
}

interface Identifier {
  value: string;
  displayValue?: string;
  x: number;
  y: number;
}

interface OcrBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

interface OcrSymbol {
  text: string;
  confidence: number;
  bbox: OcrBox;
}

interface OcrWord {
  text: string;
  confidence: number;
  bbox: OcrBox;
  symbols?: OcrSymbol[];
}

export interface OcrBlock {
  paragraphs: Array<{
    lines: Array<{
      words: OcrWord[];
    }>;
  }>;
}

type OcrWorker = {
  setParameters: (parameters: Record<string, string>) => Promise<unknown>;
  recognize: (
    image: HTMLCanvasElement,
    options?: Record<string, unknown>,
    output?: Record<string, boolean>,
  ) => Promise<{
    data: {
      text: string;
      tsv: string | null;
      blocks: OcrBlock[] | null;
      confidence?: number;
    };
  }>;
  terminate: () => Promise<unknown>;
};

export interface PdfParseProgress {
  page: number;
  pages: number;
  stage: "Leyendo texto" | "Aplicando OCR" | "Validando";
  percent: number;
}

export interface PdfParseResult {
  cards: BingoCard[];
  pages: number;
  warnings: string[];
}

export function normalizePdfPageSelection(pageCount: number, selectedPages?: number[]) {
  const validPageCount = Math.max(0, Math.floor(pageCount));
  if (selectedPages === undefined) {
    return Array.from({ length: validPageCount }, (_, index) => index + 1);
  }
  return [...new Set(selectedPages
    .filter((page) => Number.isInteger(page) && page >= 1 && page <= validPageCount))]
    .sort((left, right) => left - right);
}

export interface GridRectangle {
  x: number;
  y: number;
  width: number;
  height: number;
  verticalLines: number[];
  horizontalLines: number[];
  score: number;
}

export interface CompactRectangle {
  x: number;
  y: number;
  width: number;
  height: number;
  score: number;
}

function sabrositoFallbackRectangles(width: number, height: number): CompactRectangle[] {
  // CamScanner Sabrosito sheets have a stable 2×5 layout even when the
  // printed borders are broken by a watermark. Keep the crop inside each
  // ticket so OCR never sees the neighbouring ticket or the page header.
  const left = width * 0.045;
  const right = width * 0.535;
  const cardWidth = width * 0.42;
  const top = height * 0.15;
  const cardHeight = height * 0.155;
  const pitch = height * 0.165;
  return Array.from({ length: 5 }, (_, row) => [
    { x: left, y: top + row * pitch, width: cardWidth, height: cardHeight },
    { x: right, y: top + row * pitch, width: cardWidth, height: cardHeight },
  ]).flat().map((rectangle) => ({ ...rectangle, score: 70 }));
}

export function additionalSheetRectangles(
  width: number,
  height: number,
  hasDedicatedHeader = false,
  formOrder: readonly string[] | null = null,
): CompactRectangle[] {
  const xPositions = [0.045, 0.535];
  // The supplied additional sheets use two common layouts: older pages put
  // the cards directly below their game titles, while "HOJA DE ADICIONAL"
  // pages have a taller masthead. These bands are the card body, not the
  // title/receipt area that used to contaminate regional OCR.
  const bands = hasDedicatedHeader
    ? additionalSheetRowBands(formOrder)
    : [
        { y: 0.1, height: 0.23 },
        { y: 0.42, height: 0.23 },
        { y: 0.75, height: 0.23 },
      ];
  return bands.flatMap(({ y, height: rowHeight }) => xPositions.map((x) => ({
    x: width * x,
    y: height * y,
    width: width * 0.42,
    height: height * rowHeight,
    score: 65,
  })));
}

export function numberPatternSheetRectangles(
  width: number,
  height: number,
  detectedGrids: GridRectangle[] = [],
): CompactRectangle[] {
  // The supplied "HOJA DE NÚMEROS" is a two-by-two sheet of 5×5 grids.
  // Prefer the actual printed grid borders: the vertical spacing varies by
  // supplier template, so fixed coordinates either clip the lower cards or
  // shift every OCR cell into the wrong row. Keep only the four full-page
  // boards in the expected two-column/two-row area, excluding promo artwork.
  const detected = detectedGrids
    .filter((grid) =>
      grid.width / width >= 0.34 && grid.width / width <= 0.48 &&
      grid.height / height >= 0.21 && grid.height / height <= 0.34 &&
      grid.x / width >= 0.02 && grid.x / width <= 0.58 &&
      grid.y / height >= 0.2 && grid.y / height <= 0.72,
    )
    .sort((left, right) => left.y - right.y || left.x - right.x);
  if (detected.length === 4) {
    const top = detected.slice(0, 2);
    const bottom = detected.slice(2);
    const twoColumns = top[0].x < top[1].x && bottom[0].x < bottom[1].x;
    const alignedRows =
      Math.abs(top[0].y - top[1].y) < height * 0.06 &&
      Math.abs(bottom[0].y - bottom[1].y) < height * 0.06 &&
      bottom[0].y - top[0].y > height * 0.25;
    if (twoColumns && alignedRows) {
      return detected.map((grid) => ({
        x: grid.x, y: grid.y, width: grid.width, height: grid.height, score: grid.score,
      }));
    }
  }
  // On the Yoli/AnyScanner scan, the diagonal watermark breaks the outer
  // borders into many plausible partial grids. Those fragments are too narrow
  // to pass the full-grid filter above, and the generic fallback starts the
  // top row ~9% too high and the bottom row ~6% too low. Recognize that
  // fragmentation signature and use the observed 2×2 ticket bounds instead
  // of treating the partial fragments as complete cards.
  const fragmentedSupplierGrids = detectedGrids.filter((grid) =>
    grid.width / width >= 0.29 && grid.width / width <= 0.34 &&
    grid.height / height >= 0.17 && grid.height / height <= 0.20 &&
    grid.x / width >= 0.02 && grid.x / width <= 0.70 &&
    grid.y / height >= 0.20 && grid.y / height <= 0.75,
  );
  if (fragmentedSupplierGrids.length >= 8 && width / height >= 0.68 && width / height <= 0.74) {
    return [0.328, 0.618].flatMap((y) => [0.055, 0.510].map((x) => ({
      x: width * x,
      y: height * y,
      width: width * 0.425,
      height: height * 0.281,
      score: 75,
    })));
  }
  // Known fallback for these photographed supplier pages. The upper pair
  // begins at 26%; the lower pair begins near 68% (not 58%).
  return [0.262, 0.676].flatMap((y) => [0.045, 0.535].map((x) => ({
    x: width * x,
    y: height * y,
    width: width * 0.42,
    height: height * 0.275,
    score: 70,
  })));
}

export function numberPatternCellIndexes(id: 1 | 3 | 5 | 9) {
  const cells: Record<1 | 3 | 5 | 9, number[]> = {
    1: [2, 6, 7, 10, 17, 20, 21, 22, 23, 24],
    3: [0, 1, 2, 3, 4, 9, 10, 11, 13, 14, 19, 20, 21, 22, 23, 24],
    5: [0, 1, 2, 3, 4, 5, 10, 11, 13, 14, 19, 20, 21, 22, 23, 24],
    9: [0, 1, 2, 3, 4, 5, 9, 10, 11, 13, 14, 19, 20, 21, 22, 23, 24],
  };
  return cells[id];
}

export function isNumberPatternSheetHeading(text: string) {
  const normalized = text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  const compact = normalized.replace(/[^a-z0-9]/g, "");
  return /\bhoja\s+de\s+numer(?:o|os|0|05)\b/.test(normalized) ||
    /hojadenumer/.test(compact) ||
    // Some suppliers identify the number tickets with this callout instead
    // of saying “hoja de números”. The scan is often image-only, so this is
    // also used to route the page through the anchored number-form OCR path.
    /\bcompleta\s+los\s+numer(?:o|os|0|05)\b/.test(normalized) ||
    /completalosnumer/.test(compact);
}

/** Detects the landscape two-ticket template with the printed Línea and Loco forms. */
export function isLineLocoTicketSheetHeading(text: string, width: number, height: number) {
  if (width / Math.max(height, 1) < 1.2) return false;
  const compact = text.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]/g, "");
  // Require both ticket labels, the ten-number Loco caption, and the page's
  // “jugamos/hojas” masthead. A regular 5×5 promotion may mention Línea or
  // Loco, but should never be routed through these fixed ticket regions.
  return compact.includes("linea") && compact.includes("loco") &&
    // Scanned headers commonly read “10 Números” as “10 Nameros”.
    /10n(?:u|a|i|1|l)?mer/.test(compact) && compact.includes("hojasde");
}

function countGridValues(cards: BingoCard[]) {
  return cards.reduce(
    (total, card) => total + card.grid.filter((value) => value > 0).length,
    0,
  );
}

function hasCompletePageRead(cards: BingoCard[], observedNumbers: number) {
  if (!cards.length) return false;
  const namedCards = cards.filter((card) => card.layout?.type !== "classic-5x5");
  // Sabrosito cards are also non-classic layouts, so don't let six partially
  // detected Sabrositos satisfy the six-game additional-sheet threshold.
  const sabrositos = namedCards.filter(
    (card) => card.layout?.type === "sabrosito-5",
  );
  const additionalGames = namedCards.length - sabrositos.length;
  // These supplier sheets have stable counts. A partial set must continue to
  // the regional fallback instead of prematurely returning its first cards.
  if (sabrositos.length >= 10) return true;
  if (additionalGames >= 6 && sabrositos.length === 0) return true;
  return countGridValues(cards) >= Math.max(12, observedNumbers * 0.77);
}

export function shouldReadSpecialSheetRegions({
  forceFullPageOcr,
  pageComplete,
  classicRectangleCount,
  compactRectangleCount,
  explicitSpecialMarker = false,
}: {
  forceFullPageOcr: boolean;
  pageComplete: boolean;
  classicRectangleCount: number;
  compactRectangleCount: number;
  explicitSpecialMarker?: boolean;
}) {
  if (!forceFullPageOcr || (pageComplete && !explicitSpecialMarker)) return false;
  if (classicRectangleCount >= 2 && !explicitSpecialMarker) return false;
  // Image uploads often have too few high-confidence page-wide OCR tokens to
  // reach the normal threshold. Inspect regional templates only when the
  // page marker or compact-form geometry identifies a special sheet. Without
  // this gate, every scanned 5×5 page paid for six unnecessary OCR crops.
  const specialSheetGeometry =
    compactRectangleCount >= 6 && compactRectangleCount <= 35;
  return explicitSpecialMarker || specialSheetGeometry;
}

export function shouldForceImagePageOcr({
  hasTextItems,
  hasCards,
  textNumberCount,
  specialMarker,
  underReadText,
}: {
  hasTextItems: boolean;
  hasCards: boolean;
  textNumberCount: number;
  specialMarker: boolean;
  underReadText: boolean;
}) {
  // Scanners sometimes leave a PDF text layer made only of watermark words.
  // It is present, but has no card numbers or extracted cards, so the page
  // still needs the visual geometry/OCR path.
  return specialMarker || !hasTextItems || underReadText ||
    (!hasCards && textNumberCount === 0);
}

/** On a titled additional sheet, prefer visual OCR over a noisy PDF text layer. */
export function cardsForExplicitAdditionalSheet(textCards: BingoCard[], ocrCards: BingoCard[]) {
  return ocrCards.length ? ocrCards : textCards;
}

export function effectiveClassicGridCount(
  classicRectangleCount: number,
  compactRectangleCount: number,
) {
  // Many interrupted 5×5 scans do not satisfy the strict 6×6 line detector,
  // but their dozens of repeated cell frames still identify a regular card
  // sheet. Use that evidence to reject coincidental 3+2 Sabrosito signatures.
  return classicRectangleCount >= 2 || compactRectangleCount > 35
    ? Math.max(classicRectangleCount, 2)
    : classicRectangleCount;
}

function sourcePageKey(sourceFile: string, sourcePage: number) {
  return `${sourceFile.trim().toLocaleLowerCase("es")}\u0000${sourcePage}`;
}

export function removeMisclassifiedClassicCards(
  cards: BingoCard[],
  explicitSpecialPages: ReadonlySet<string> = new Set(),
) {
  const normalizedCards = cards.map((card) => isTraditionalBingoGrid(card.grid)
    ? { ...card, layout: createCardLayout("classic-5x5") }
    : card);
  const classicCardsByPage = new Map<string, BingoCard[]>();
  for (const card of normalizedCards) {
    if (!isTraditionalBingoGrid(card.grid) || !card.sourceFile || card.sourcePage < 1) continue;
    const pageKey = sourcePageKey(card.sourceFile, card.sourcePage);
    classicCardsByPage.set(pageKey, [...(classicCardsByPage.get(pageKey) ?? []), card]);
  }

  return normalizedCards.filter((card) => {
    // A page containing a validated B-I-N-G-O 5×5 ticket is a 5×5 page. OCR
    // can mistake text/rows within that ticket (or the page header) for a
    // number/additional game; do not import those phantom candidates into a
    // different category. Other pages in the same PDF are classified
    // independently, so dedicated number/additional sheets remain eligible.
    if (isTraditionalBingoGrid(card.grid) || card.sourcePage < 1 || !card.sourceFile) return true;
    const pageKey = sourcePageKey(card.sourceFile, card.sourcePage);
    // A titled additional/number/Sabrosito sheet can legitimately contain
    // multiple formats on the same page. Keep that explicit classification;
    // the geometry-only rule below applies to otherwise ordinary 5×5 sheets.
    if (explicitSpecialPages.has(pageKey)) return true;
    const classicCards = classicCardsByPage.get(pageKey) ?? [];
    if (classicCards.length === 0 || card.layout?.type === "classic-5x5") return true;
    return false;
  });
}

/**
 * On a regular page, repeated complete B-I-N-G-O frames outweigh sparse OCR
 * guesses assembled from the same printed numbers. Explicit special-sheet
 * headings remain eligible for their intended additional formats.
 */
export function filterCardsForDetectedPageType(
  cards: BingoCard[],
  {
    classicRectangleCount,
    compactRectangleCount,
    explicitSpecialSheet = false,
  }: {
    classicRectangleCount: number;
    compactRectangleCount: number;
    explicitSpecialSheet?: boolean;
  },
) {
  const explicitSpecialPages = explicitSpecialSheet
    ? new Set(cards
        .filter((card) => card.sourceFile && card.sourcePage > 0)
        .map((card) => sourcePageKey(card.sourceFile, card.sourcePage)))
    : new Set<string>();
  const normalizedCards = removeMisclassifiedClassicCards(cards, explicitSpecialPages);
  if (!shouldSuppressFalseSpecialCards({
    classicRectangleCount,
    compactRectangleCount,
    explicitSpecialSheet,
  })) return normalizedCards;
  return normalizedCards.filter((card) => card.layout?.type === "classic-5x5");
}

export function removeSabrositoCardsFromClassicSheets(
  cards: BingoCard[],
  classicGridCount: number,
) {
  // A Sabrosito sheet contains compact 3+2-number tickets, while these scan
  // pages contain several full B-I-N-G-O 5×5 grids. OCR can accidentally
  // stitch partial rows inside those grids into a 3+2 signature; the sheet's
  // repeated 5×5 geometry is stronger evidence than that coincidental shape.
  if (classicGridCount < 2) return cards;
  return cards.filter((card) => card.layout?.type !== "sabrosito-5");
}

function longestDarkRun(
  length: number,
  isDark: (index: number) => boolean,
  allowedGap = 2,
) {
  let best = 0;
  let start = 0;
  let lastDark = -1;
  let gap = 0;
  for (let index = 0; index < length; index += 1) {
    if (isDark(index)) {
      if (lastDark < 0 || gap > allowedGap) start = index;
      lastDark = index;
      gap = 0;
      best = Math.max(best, lastDark - start + 1);
    } else if (lastDark >= 0) {
      gap += 1;
    }
  }
  return best;
}

function groupLineBands(values: Array<{ position: number; strength: number }>) {
  const groups: Array<Array<{ position: number; strength: number }>> = [];
  for (const value of values) {
    const current = groups.at(-1);
    if (
      current &&
      value.position - current[current.length - 1].position <= 3
    ) {
      current.push(value);
    } else {
      groups.push([value]);
    }
  }
  return groups.map((group) =>
    group.sort((a, b) => b.strength - a.strength)[0],
  );
}

function lineSequences(
  lines: Array<{ position: number; strength: number }>,
  fullSize: number,
  spacingTolerance = 0.16,
) {
  const sequences: number[][] = [];
  for (let first = 0; first < lines.length; first += 1) {
    for (let second = first + 1; second < lines.length; second += 1) {
      const spacing = lines[second].position - lines[first].position;
      const span = spacing * 5;
      if (
        spacing < fullSize * 0.025 ||
        span < fullSize * 0.14 ||
        span > fullSize * 0.72
      ) {
        continue;
      }
      const positions = [lines[first].position, lines[second].position];
      let valid = true;
      for (let index = 2; index < 6; index += 1) {
        // Track the expected next interval from the previous matched line.
        // Referencing the first line accumulates scan drift: a six-row grid
        // with 2–3 px variation per row can miss its final border even though
        // each adjacent interval is clean.
        const expected = positions[positions.length - 1] + spacing;
        const match = lines
          .filter((line) => line.position > positions[positions.length - 1])
          .map((line) => ({
            position: line.position,
            distance: Math.abs(line.position - expected),
          }))
          .filter((line) => line.distance <= spacing * spacingTolerance)
          .sort((a, b) => a.distance - b.distance)[0];
        if (!match) {
          valid = false;
          break;
        }
        positions.push(match.position);
      }
      if (!valid) continue;
      const key = positions.join(",");
      if (!sequences.some((sequence) => sequence.join(",") === key)) {
        sequences.push(positions);
      }
    }
  }
  return sequences;
}

export function detectGridRectangles(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  options: {
    luminanceThreshold?: number;
    verticalRunRatio?: number;
    horizontalRunRatio?: number;
  } = {},
) {
  const luminanceThreshold = options.luminanceThreshold ?? 112;
  const verticalRunRatio = options.verticalRunRatio ?? 0.1;
  const horizontalRunRatio = options.horizontalRunRatio ?? 0.26;
  const isDark = (x: number, y: number) => {
    const offset = (y * width + x) * 4;
    const red = rgba[offset];
    const green = rgba[offset + 1];
    const blue = rgba[offset + 2];
    return red * 0.3 + green * 0.59 + blue * 0.11 < luminanceThreshold;
  };
  const horizontal = groupLineBands(
    Array.from({ length: height }, (_, y) => ({
      position: y,
      strength: longestDarkRun(width, (x) => isDark(x, y), 3),
    // Use a meaningful fraction of page width so OCR text (ticket IDs and
    // promo copy) is not mistaken for a missing grid border. True 5×5 rows
    // span roughly half the page in two-column ticket sheets.
    })).filter((line) => line.strength >= width * horizontalRunRatio),
  );
  const vertical = groupLineBands(
    Array.from({ length: width }, (_, x) => ({
      position: x,
      strength: longestDarkRun(height, (y) => isDark(x, y), 3),
    })).filter((line) => line.strength >= height * verticalRunRatio),
  );
  // Horizontal grid lines are often interrupted by watermarks and printed
  // ticket headers. Their small per-row spacing drift accumulates across five
  // rows, so allow a little more tolerance than the straighter vertical rules.
  const horizontalSequences = lineSequences(horizontal, height, 0.18);
  const verticalSequences = lineSequences(vertical, width, 0.18);
  const rectangles: GridRectangle[] = [];

  for (const horizontalLines of horizontalSequences) {
    for (const verticalLines of verticalSequences) {
      const rectangleWidth = verticalLines[5] - verticalLines[0];
      const rectangleHeight = horizontalLines[5] - horizontalLines[0];
      const ratio = rectangleWidth / Math.max(rectangleHeight, 1);
      if (ratio < 0.72 || ratio > 1.7) continue;
      const radius = Math.max(2, Math.round(Math.min(width, height) * 0.002));
      let intersections = 0;
      for (const y of horizontalLines) {
        for (const x of verticalLines) {
          let found = false;
          for (let offsetY = -radius; offsetY <= radius && !found; offsetY += 1) {
            for (let offsetX = -radius; offsetX <= radius; offsetX += 1) {
              const sampleX = Math.max(0, Math.min(width - 1, x + offsetX));
              const sampleY = Math.max(0, Math.min(height - 1, y + offsetY));
              if (isDark(sampleX, sampleY)) {
                found = true;
                break;
              }
            }
          }
          if (found) intersections += 1;
        }
      }
      if (intersections < 29) continue;
      const verticalDensity =
        verticalLines.reduce((sum, x) => {
          let darkPixels = 0;
          for (let y = horizontalLines[0]; y <= horizontalLines[5]; y += 1) {
            if (isDark(x, y)) darkPixels += 1;
          }
          return sum + darkPixels / Math.max(1, rectangleHeight);
        }, 0) / 6;
      const horizontalDensity =
        horizontalLines.reduce((sum, y) => {
          let darkPixels = 0;
          for (let x = verticalLines[0]; x <= verticalLines[5]; x += 1) {
            if (isDark(x, y)) darkPixels += 1;
          }
          return sum + darkPixels / Math.max(1, rectangleWidth);
        }, 0) / 6;
      rectangles.push({
        x: verticalLines[0],
        y: horizontalLines[0],
        width: rectangleWidth,
        height: rectangleHeight,
        verticalLines,
        horizontalLines,
        score:
          intersections +
          verticalDensity * 28 +
          horizontalDensity * 28,
      });
    }
  }

  const selected: GridRectangle[] = [];
  for (const rectangle of rectangles.sort((a, b) => b.score - a.score)) {
    const duplicate = selected.some((other) => {
      const intersectionWidth = Math.max(
        0,
        Math.min(rectangle.x + rectangle.width, other.x + other.width) -
          Math.max(rectangle.x, other.x),
      );
      const intersectionHeight = Math.max(
        0,
        Math.min(rectangle.y + rectangle.height, other.y + other.height) -
          Math.max(rectangle.y, other.y),
      );
      const intersection = intersectionWidth * intersectionHeight;
      const smallerArea = Math.min(
        rectangle.width * rectangle.height,
        other.width * other.height,
      );
      return intersection / Math.max(1, smallerArea) > 0.38;
    });
    if (!duplicate) selected.push(rectangle);
  }
  return selected.sort((a, b) => a.y - b.y || a.x - b.x);
}

export function detectCompactRectangles(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
) {
  const isDark = (x: number, y: number) => {
    const offset = (y * width + x) * 4;
    return (
      rgba[offset] * 0.3 +
        rgba[offset + 1] * 0.59 +
        rgba[offset + 2] * 0.11 <
      112
    );
  };
  const horizontal = groupLineBands(
    Array.from({ length: height }, (_, y) => ({
      position: y,
      strength: longestDarkRun(width, (x) => isDark(x, y), 3),
    // Watermarks interrupt the printed frame, so accept shorter continuous
    // runs while the corner and edge-density checks below still reject noise.
    })).filter((line) => line.strength >= width * 0.16),
  );
  const vertical = groupLineBands(
    Array.from({ length: width }, (_, x) => ({
      position: x,
      strength: longestDarkRun(height, (y) => isDark(x, y), 3),
    })).filter((line) => line.strength >= height * 0.055),
  );
  const candidates: CompactRectangle[] = [];
  for (let leftIndex = 0; leftIndex < vertical.length; leftIndex += 1) {
    for (
      let rightIndex = leftIndex + 1;
      rightIndex < vertical.length;
      rightIndex += 1
    ) {
      const left = vertical[leftIndex].position;
      const right = vertical[rightIndex].position;
      const rectangleWidth = right - left;
      if (
        rectangleWidth < width * 0.25 ||
        rectangleWidth > width * 0.55
      ) {
        continue;
      }
      for (let topIndex = 0; topIndex < horizontal.length; topIndex += 1) {
        for (
          let bottomIndex = topIndex + 1;
          bottomIndex < horizontal.length;
          bottomIndex += 1
        ) {
          const top = horizontal[topIndex].position;
          const bottom = horizontal[bottomIndex].position;
          const rectangleHeight = bottom - top;
          if (
            top < height * 0.14 ||
            // Sabrosito cards are short 3+2 cards; on A4 scans their
            // height is commonly close to 8–11% of the page.
            rectangleHeight < height * 0.065 ||
            rectangleHeight > height * 0.3
          ) {
            continue;
          }
          const ratio = rectangleWidth / rectangleHeight;
          // The printed Sabrosito frame is wider than the synthetic compact
          // fixtures used by older tests (roughly 2.4–2.8:1).
          if (ratio < 1.25 || ratio > 3.2) continue;
          const radius = Math.max(2, Math.round(Math.min(width, height) * 0.002));
          const corners = [
            [left, top],
            [right, top],
            [left, bottom],
            [right, bottom],
          ];
          const cornerCount = corners.filter(([x, y]) => {
            for (let offsetY = -radius; offsetY <= radius; offsetY += 1) {
              for (let offsetX = -radius; offsetX <= radius; offsetX += 1) {
                const sampleX = Math.max(0, Math.min(width - 1, x + offsetX));
                const sampleY = Math.max(0, Math.min(height - 1, y + offsetY));
                if (isDark(sampleX, sampleY)) return true;
              }
            }
            return false;
          }).length;
          if (cornerCount < 4) continue;
          const edgeDensity = [
            [left, top, left, bottom],
            [right, top, right, bottom],
            [left, top, right, top],
            [left, bottom, right, bottom],
          ].reduce((sum, [x0, y0, x1, y1]) => {
            const samples = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
            let dark = 0;
            for (let sample = 0; sample <= samples; sample += 1) {
              const x = Math.round(x0 + ((x1 - x0) * sample) / samples);
              const y = Math.round(y0 + ((y1 - y0) * sample) / samples);
              if (isDark(x, y)) dark += 1;
            }
            return sum + dark / Math.max(1, samples);
          }, 0) / 4;
          if (edgeDensity < 0.32) continue;
          candidates.push({
            x: left,
            y: top,
            width: rectangleWidth,
            height: rectangleHeight,
            score: edgeDensity * 100,
          });
        }
      }
    }
  }
  const selected: CompactRectangle[] = [];
  for (const rectangle of candidates.sort((a, b) => b.score - a.score)) {
    const overlaps = selected.some((other) => {
      const intersectionWidth = Math.max(
        0,
        Math.min(rectangle.x + rectangle.width, other.x + other.width) -
          Math.max(rectangle.x, other.x),
      );
      const intersectionHeight = Math.max(
        0,
        Math.min(rectangle.y + rectangle.height, other.y + other.height) -
          Math.max(rectangle.y, other.y),
      );
      const intersection = intersectionWidth * intersectionHeight;
      const smaller = Math.min(
        rectangle.width * rectangle.height,
        other.width * other.height,
      );
      return intersection / Math.max(1, smaller) > 0.55;
    });
    if (!overlaps) selected.push(rectangle);
  }
  return selected.sort((a, b) => a.y - b.y || a.x - b.x);
}

function median(values: number[]) {
  if (!values.length) return 0;
  const ordered = [...values].sort((a, b) => a - b);
  const middle = Math.floor(ordered.length / 2);
  return ordered.length % 2
    ? ordered[middle]
    : (ordered[middle - 1] + ordered[middle]) / 2;
}

function coefficientOfVariation(values: number[]) {
  if (!values.length) return 1;
  const average = values.reduce((sum, value) => sum + value, 0) / values.length;
  if (!average) return 1;
  const variance =
    values.reduce((sum, value) => sum + (value - average) ** 2, 0) / values.length;
  return Math.sqrt(variance) / average;
}

function isPlausibleGrid(grid: number[]) {
  if (grid.length !== 25) return false;
  const values = grid.filter((value) => value !== 0);
  if (values.length < 24 || new Set(values).size !== values.length) return false;
  return values.every((value) => Number.isInteger(value) && value >= 1 && value <= 90);
}

function gridQuality(grid: number[]) {
  if (!isPlausibleGrid(grid)) return -1;
  let score = 8;
  if (grid[12] === 0) score += 1;
  const standardRanges = [
    [1, 15],
    [16, 30],
    [31, 45],
    [46, 60],
    [61, 75],
  ];
  let standardMatches = 0;
  let standardTotal = 0;
  for (let index = 0; index < grid.length; index += 1) {
    if (grid[index] === 0) continue;
    const [minimum, maximum] = standardRanges[index % 5];
    standardTotal += 1;
    if (grid[index] >= minimum && grid[index] <= maximum) standardMatches += 1;
  }
  score += standardTotal ? (standardMatches / standardTotal) * 7 : 0;
  return score;
}

function numberMatches(text: string) {
  return [...text.matchAll(/(?<![\d])(?:[1-9]|[1-8]\d|90)(?![\d])/g)];
}

function tokensFromTextItems(items: PdfTextItem[]) {
  const tokens: PositionedNumber[] = [];
  items.forEach((item, itemIndex) => {
    const matches = numberMatches(item.str);
    if (!matches.length || item.transform.length < 6) return;
    const fullWidth = Math.max(Number(item.width) || item.str.length * 7, matches.length * 7);
    const height = Math.max(Number(item.height) || Math.abs(item.transform[3]) || 8, 6);
    for (const [matchIndex, match] of matches.entries()) {
      const characterIndex = match.index ?? 0;
      const characterWidth = fullWidth / Math.max(item.str.length, 1);
      const value = Number(match[0]);
      tokens.push({
        value,
        x: item.transform[4] + characterIndex * characterWidth,
        y: item.transform[5],
        width: Math.max(match[0].length * characterWidth, 5),
        height,
        order: itemIndex * 100 + matchIndex,
      });
    }
  });
  return tokens;
}

function identifiersFromTextItems(items: PdfTextItem[]) {
  const identifiers: Identifier[] = [];
  const additionalLabel = /\b(ADI[Y-]?\s*\d+)\s*#\s*(\d{3,10})\b/giu;
  // ``Tab-3``/``Tab-4`` label a grid's position on some sheets; they are not
  // the printed card number. Capture the actual code printed after # instead.
  const tabExpression = /(?:ticket|serie)\s*#?\s*([a-z0-9][a-z0-9._-]{0,23})/giu;
  const bareNumber = /#\s*([0-9]{3,}(?:[-_][a-z0-9]{1,8})?)/giu;
  // Bingo-generated 5×5 sheets commonly print the ticket identifier alone
  // below each grid (for example BP-2026-...-C1), without the word “cartón”.
  // Capture only identifiers ending in a card suffix so page/batch headers do
  // not become ticket numbers.
  const printedCardId = /\b([a-z]{1,8}-\d{4}(?:[-_][a-z0-9]{1,18}){2,}[-_]c\d{1,4})\b/giu;
  const expression =
    /(?:cart[oó]n|tabla|ticket|serie)\s*(?:n(?:úm(?:ero)?)?\.?|n[°ºo]?|#)?\s*[:\-]?\s*([a-z0-9][a-z0-9._-]{0,23})/giu;
  for (const item of items) {
    if (item.transform.length < 6) continue;
    for (const match of item.str.matchAll(additionalLabel)) {
      identifiers.push({
        value: match[2],
        displayValue: `#${match[2]}`,
        x: item.transform[4] + (match.index ?? 0),
        y: item.transform[5],
      });
    }
    for (const match of item.str.matchAll(expression)) {
      identifiers.push({
        value: match[1],
        displayValue: `#${match[1]}`,
        x: item.transform[4],
        y: item.transform[5],
      });
    }
    for (const match of item.str.matchAll(tabExpression)) {
      identifiers.push({ value: match[1], displayValue: `#${match[1]}`, x: item.transform[4], y: item.transform[5] });
    }
    for (const match of item.str.matchAll(bareNumber)) {
      identifiers.push({ value: match[1], displayValue: `#${match[1]}`, x: item.transform[4] + (match.index ?? 0), y: item.transform[5] });
    }
    for (const match of item.str.matchAll(printedCardId)) {
      identifiers.push({ value: match[1], displayValue: match[1], x: item.transform[4] + (match.index ?? 0), y: item.transform[5] });
    }
  }
  return identifiers
    // Prefer the actual # code over nearby positional labels. Form names are
    // shown separately as the card layout.
    .sort((left, right) => (right.displayValue?.length ?? 0) - (left.displayValue?.length ?? 0))
    .filter((identifier, index, all) =>
      all.findIndex((other) =>
        other.value === identifier.value &&
        Math.abs(other.x - identifier.x) < 18 &&
        Math.abs(other.y - identifier.y) < 2,
      ) === index,
    );
}

/** Recover a printed ticket/batch code from the page heading OCR. */
export function printedNumberFromOcrText(text: string) {
  const normalize = (value: string) => value
    .replace(/[Oo]/g, "0")
    .replace(/[Il|]/g, "1");
  const explicit = text.match(/#\s*([0-9OoIl|]{3,10})\b/i)?.[1];
  if (explicit) return `#${normalize(explicit)}`;
  // Some scans lose the # glyph but retain the ADIS label next to its code.
  const additional = text.match(/\bADIS[-\s]?\d+\s*#?\s*([0-9]{3,10})\b/i)?.[1];
  return additional ? `#${additional}` : "";
}

function commonPrintedNumber(identifiers: Identifier[]) {
  const codes = [...new Set(identifiers
    .map((identifier) => identifier.displayValue ?? `#${identifier.value}`)
    .filter((value) => /^#\d{3,10}$/.test(value)))];
  return codes.length === 1 ? codes[0] : "";
}

export function hasAdditionalGameMarker(items: PdfTextItem[]) {
  const text = items.map((item) => item.str).join(" ").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  // Only force OCR for pages explicitly identified as special sheets. A
  // generic "línea" or "número" mention appears in ordinary 5×5 headers and
  // used to trigger a second full-page OCR pass for every already-readable
  // page, making large PDFs unnecessarily slow.
  // A regular 5×5 sheet often mentions the Sabrosito prize in its header
  // (for example “2 H. SABROSITO”).  That text must not force the expensive
  // special-sheet OCR path; only an explicit sheet heading identifies a
  // Sabrosito/additional page.
  return /\bhoja\s+de\s+(?:adicional|numero(?:s)?)\b|\bhoja\s+de\s+sabrosit(?:o|os)\b|\bad[i1l][sy]?\s*[-#]?\s*\d\s*#?\s*\d{4,}/.test(text) ||
    isNumberPatternSheetHeading(text);
}

export function isSabrositoSheetHeading(text: string) {
  const normalized = text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  const compact = normalized.replace(/[^a-z0-9]/g, "");
  // OCR often confuses O/0 and I/1 in the large scanned masthead. Recognize
  // that title here so a Sabrosito page is not sent to the generic additional-
  // game detector (which can hallucinate shapes such as "Más" from its cards).
  const sabrositoWord = /sabr[o0]s[i1l]t/.test(compact);
  const hojaWord = /h[o0]j[ae]/.test(compact);
  return (hojaWord && sabrositoWord) ||
    (/5/.test(compact) && sabrositoWord && /30/.test(compact));
}

export function isExplicitSpecialSheetHeading(text: string) {
  const normalized = text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  const compact = normalized.replace(/[^a-z0-9]/g, "");
  return /\bhoja\s+de\s+(?:adiciona(?:l|1)?|numeros?)/.test(normalized) ||
    /hojade(?:adiciona(?:l|1)?|numeros?)/.test(compact) ||
    /\bad[i1l][sy]?[\s-]*\d\s*#?\s*\d{4,}/.test(normalized) ||
    isNumberPatternSheetHeading(text);
}

/** Only trust the additional-game masthead, not an incidental word in a promo. */
export function isDedicatedAdditionalSheetHeading(text: string) {
  const normalized = text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  const compact = normalized.replace(/[^a-z0-9]/g, "");
  return /\bhoja\s+(?:de\s+)?adicional(?:es)?\b/.test(normalized) ||
    /hojadeadicional(?:es)?/.test(compact);
}

/** Regular 5x5 sheets can accidentally match a sparse additional-game shape. */
export function shouldSuppressFalseSpecialCards({
  classicRectangleCount,
  compactRectangleCount,
  explicitSpecialSheet,
}: {
  classicRectangleCount: number;
  compactRectangleCount: number;
  explicitSpecialSheet: boolean;
}) {
  return !explicitSpecialSheet &&
    (classicRectangleCount >= 2 || compactRectangleCount > 35);
}

export function shouldProbeSabrositoGeometryFallback({
  explicitHeading,
  explicitSpecialSheet = false,
  classicRectangleCount,
  compactRectangleCount,
}: {
  explicitHeading: boolean;
  explicitSpecialSheet?: boolean;
  classicRectangleCount: number;
  compactRectangleCount: number;
}) {
  if (explicitSpecialSheet) return false;
  if (classicRectangleCount >= 2) return false;
  // A genuine ten-ticket sheet produces about ten compact frames. Ordinary
  // 5×5 pages produce many more small cell/frame candidates, and should not
  // be sampled as if they were two columns of Sabrositos.
  // The frame detector can produce a few duplicates where a ticket border is
  // interrupted by the scan watermark. Ten real tickets can therefore yield
  // 16–20 compact rectangles. Additional-game pages also create 13–15 frames,
  // so require at least 16 and never use this heuristic on a titled special page.
  return explicitHeading ||
    (compactRectangleCount >= 16 && compactRectangleCount <= 24);
}

export function expectedSpecialCardCount(items: PdfTextItem[]) {
  const text = items.map((item) => item.str).join(" ").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("es");
  if (/hoja\s+de\s+sabrosit/.test(text)) return 10;
  if (/hoja\s+de\s+adicional|\bad[i1l][sy]?\s*[-#]?\s*1\s*#?\s*\d{4,}/.test(text)) return 6;
  if (/hoja\s+de\s+numero/.test(text) || isNumberPatternSheetHeading(text)) return 4;
  return 0;
}

function groupIntoRows(numbers: PositionedNumber[]) {
  const ordered = [...numbers].sort((a, b) => b.y - a.y || a.x - b.x);
  const typicalHeight = median(numbers.map((number) => number.height)) || 8;
  const tolerance = Math.max(3, Math.min(10, typicalHeight * 0.58));
  const rows: PositionedNumber[][] = [];
  for (const number of ordered) {
    const closest = rows
      .map((row, index) => ({
        index,
        distance: Math.abs(
          row.reduce((sum, item) => sum + item.y, 0) / row.length - number.y,
        ),
      }))
      .filter((candidate) => candidate.distance <= tolerance)
      .sort((a, b) => a.distance - b.distance)[0];
    if (closest) rows[closest.index].push(number);
    else rows.push([number]);
  }
  return rows.map((row) => row.sort((a, b) => a.x - b.x));
}

function splitAtLargeGaps(row: PositionedNumber[]) {
  if (row.length <= 5) return [row];
  const gaps = row.slice(1).map((item, index) => item.x - (row[index].x + row[index].width));
  const positiveGaps = gaps.filter((gap) => gap > 1).sort((a, b) => a - b);
  const typicalGap = median(positiveGaps.slice(0, Math.max(1, Math.ceil(positiveGaps.length * 0.65)))) || 8;
  const typicalWidth = median(row.map((item) => item.width)) || 8;
  const threshold = Math.max(typicalGap * 2.25, typicalWidth * 2.3, 16);
  const groups: PositionedNumber[][] = [];
  let current: PositionedNumber[] = [];
  row.forEach((item, index) => {
    if (index > 0 && gaps[index - 1] > threshold && current.length >= 4) {
      groups.push(current);
      current = [];
    }
    current.push(item);
  });
  if (current.length) groups.push(current);
  return groups;
}

function chunkRowGroup(group: PositionedNumber[]) {
  if (group.length < 4) return [];
  if (group.length <= 5) return [group];
  const candidates: PositionedNumber[][] = [];
  if (group.length % 5 === 0) {
    for (let index = 0; index < group.length; index += 5) {
      candidates.push(group.slice(index, index + 5));
    }
    return candidates;
  }
  for (let index = 0; index + 4 < group.length; index += 5) {
    candidates.push(group.slice(index, index + 5));
  }
  const remainder = group.length % 5;
  if (remainder === 4) candidates.push(group.slice(-4));
  return candidates;
}

function normalizeRow(values: PositionedNumber[]) {
  const sorted = [...values].sort((a, b) => a.x - b.x);
  if (sorted.length === 5) return sorted.map((item) => item.value);
  if (sorted.length !== 4) return [];
  const centers = sorted.map((item) => item.x + item.width / 2);
  const gaps = centers.slice(1).map((center, index) => center - centers[index]);
  const typicalGap = median(gaps) || 1;
  const largestGap = Math.max(...gaps);
  const insertion =
    largestGap > typicalGap * 1.45 ? gaps.indexOf(largestGap) + 1 : 2;
  const result = sorted.map((item) => item.value);
  result.splice(insertion, 0, 0);
  return result;
}

function rowSegments(numbers: PositionedNumber[]) {
  return groupIntoRows(numbers).flatMap((row, rowIndex) =>
    splitAtLargeGaps(row).flatMap((group, groupIndex) =>
      chunkRowGroup(group)
        .filter((chunk) => chunk.length >= 4)
        .map((chunk, chunkIndex) => {
          const xStart = Math.min(...chunk.map((item) => item.x));
          const xEnd = Math.max(...chunk.map((item) => item.x + item.width));
          return {
            values: chunk,
            xStart,
            xEnd,
            xCenter: (xStart + xEnd) / 2,
            y: chunk.reduce((sum, item) => sum + item.y, 0) / chunk.length,
            width: xEnd - xStart,
            rowId: `${rowIndex}:${groupIndex}:${chunkIndex}`,
          } satisfies RowSegment;
        }),
    ),
  );
}

function clusterSegments(segments: RowSegment[]) {
  const clusters: RowSegment[][] = [];
  for (const segment of [...segments].sort((a, b) => a.xCenter - b.xCenter)) {
    const best = clusters
      .map((cluster, index) => {
        const center = median(cluster.map((item) => item.xCenter));
        const width = median(cluster.map((item) => item.width)) || segment.width;
        const overlap = Math.max(
          0,
          Math.min(segment.xEnd, Math.max(...cluster.map((item) => item.xEnd))) -
            Math.max(segment.xStart, Math.min(...cluster.map((item) => item.xStart))),
        );
        const overlapRatio = overlap / Math.max(1, Math.min(width, segment.width));
        return {
          index,
          distance: Math.abs(center - segment.xCenter),
          acceptable:
            overlapRatio > 0.42 ||
            Math.abs(center - segment.xCenter) < Math.max(28, width * 0.28),
        };
      })
      .filter((candidate) => candidate.acceptable)
      .sort((a, b) => a.distance - b.distance)[0];
    if (best) clusters[best.index].push(segment);
    else clusters.push([segment]);
  }
  return clusters;
}

function detectPositionedGrids(numbers: PositionedNumber[]) {
  const detected: DetectedGrid[] = [];
  for (const cluster of clusterSegments(rowSegments(numbers))) {
    const ordered = [...cluster].sort((a, b) => b.y - a.y);
    const candidates: DetectedGrid[] = [];
    for (let index = 0; index + 4 < ordered.length; index += 1) {
      const group = ordered.slice(index, index + 5);
      const grid = group.flatMap((segment) => normalizeRow(segment.values));
      const quality = gridQuality(grid);
      if (quality < 8) continue;
      const verticalGaps = group
        .slice(1)
        .map((segment, gapIndex) => Math.abs(group[gapIndex].y - segment.y));
      const spacingScore = Math.max(0, 3 - coefficientOfVariation(verticalGaps) * 4);
      const horizontalScore = Math.max(
        0,
        2 -
          coefficientOfVariation(group.map((segment) => segment.xCenter)) * 5,
      );
      candidates.push({
        grid,
        x: median(group.map((segment) => segment.xCenter)),
        y: Math.max(...group.map((segment) => segment.y)),
        score: quality + spacingScore + horizontalScore,
        rowIds: group.map((segment) => segment.rowId),
      });
    }
    const usedRows = new Set<string>();
    for (const candidate of candidates.sort((a, b) => b.score - a.score)) {
      if (candidate.rowIds.some((rowId) => usedRows.has(rowId))) continue;
      candidate.rowIds.forEach((rowId) => usedRows.add(rowId));
      detected.push(candidate);
    }
  }
  return detected.filter(
    (candidate, index, all) =>
      all.findIndex((other) => other.grid.join(",") === candidate.grid.join(",")) ===
      index,
  );
}

function detectSequentialGrids(numbers: PositionedNumber[]) {
  const ordered = [...numbers].sort((a, b) => a.order - b.order);
  const candidates: Array<DetectedGrid & { start: number; length: number }> = [];
  for (let start = 0; start + 23 < ordered.length; start += 1) {
    for (const length of [25, 24]) {
      if (start + length > ordered.length) continue;
      const values = ordered.slice(start, start + length).map((item) => item.value);
      const grid =
        length === 24
          ? [...values.slice(0, 12), 0, ...values.slice(12)]
          : values;
      const quality = gridQuality(grid);
      if (quality < 8) continue;
      candidates.push({
        grid,
        x: ordered[start].x,
        y: ordered[start].y,
        score: quality,
        rowIds: [],
        start,
        length,
      });
    }
  }
  const selected: typeof candidates = [];
  const occupied = new Set<number>();
  for (const candidate of candidates.sort((a, b) => b.score - a.score)) {
    const indexes = Array.from(
      { length: candidate.length },
      (_, offset) => candidate.start + offset,
    );
    if (indexes.some((index) => occupied.has(index))) continue;
    indexes.forEach((index) => occupied.add(index));
    selected.push(candidate);
  }
  return selected
    .sort((a, b) => a.start - b.start)
    .filter(
      (candidate, index, all) =>
        all.findIndex((other) => other.grid.join(",") === candidate.grid.join(",")) ===
        index,
    );
}

function cardsFromDetectedGrids(
  grids: DetectedGrid[],
  fileName: string,
  page: number,
  identifiers: Identifier[] = [],
) {
  const orderedGrids = [...grids].sort((a, b) => b.y - a.y || a.x - b.x);
  const orderedIdentifiers = [...identifiers].sort(
    (a, b) => b.y - a.y || a.x - b.x,
  );
  const usedNumbers = new Set<string>();
  return orderedGrids.map((detected, index) => {
    const positionalIdentifier =
      orderedIdentifiers.length === orderedGrids.length
        ? orderedIdentifiers[index]
        : undefined;
    const nearestIdentifier = positionalIdentifier ?? orderedIdentifiers
      .map((identifier) => ({
        identifier,
        distance:
          Math.abs(identifier.x - detected.x) +
          Math.abs(identifier.y - detected.y) * 1.8,
      }))
      .filter(({ identifier }) => identifier.y >= detected.y - 90)
      .sort((a, b) => a.distance - b.distance)[0]?.identifier;
    const layout = isTraditionalBingoGrid(detected.grid)
      ? createCardLayout("classic-5x5")
      : detected.layout ?? cardLayoutFor({ grid: detected.grid });
    const reviewNotes = [...(detected.reviewNotes ?? [])];
    let number = nearestIdentifier?.value ?? "";
    // The human-facing number is the actual printed # code, even when the
    // same batch/ticket code appears on several cards. Keep the internal
    // ``number`` below unique for storage and gameplay; never invent a number
    // from the card's position in the sheet.
    const printedNumber = nearestIdentifier?.displayValue ?? (nearestIdentifier ? `#${nearestIdentifier.value}` : "");
    // A sheet of additional games normally prints the same batch number on
    // every mini-card (for example ``#015263`` appears six times).  Keeping
    // that value verbatim makes the first card save and all remaining cards
    // look like duplicates.  Include the detected form in the identifier so
    // every additional card from the sheet is persisted independently while
    // retaining the original number for ordinary 5×5 tickets.
    const isAdditionalCard =
      layout.type !== "classic-5x5" ||
      detected.grid.length !== 25 ||
      Boolean(additionalPatternForCard({ grid: detected.grid }));
    if (isAdditionalCard && number) {
      const form = layout.name
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]+/gi, "-")
        .replace(/^-|-$/g, "")
        .toLowerCase();
      number = `${number}-${form || "adicional"}`;
    }
    // Image-only sheets often have no machine-readable ticket number at all.
    // Give those valid additional cards a deterministic local identifier so
    // they can still be saved and played instead of being stranded in the
    // review queue with an empty number.
    if (isAdditionalCard && !number) {
      const form = layout.name
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]+/gi, "-")
        .replace(/^-|-$/g, "")
        .toLowerCase();
      const sourceStem = fileName
        .replace(/\.[^.]+$/i, "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]+/gi, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 18)
        .toLowerCase() || "pdf";
      number = `${sourceStem}-p${page}-c${index + 1}-${form || "adicional"}`;
    }
    // Some scanned 5×5 sheets have no machine-readable ticket number at all.
    // Do not strand an otherwise valid grid in the review queue: assign a
    // deterministic local identifier that the user can edit after import.
    if (!number) {
      const sourceStem = fileName
        .replace(/\.[^.]+$/i, "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]+/gi, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 18)
        .toLowerCase() || "pdf";
      number = `${sourceStem}-p${page}-c${index + 1}-5x5`;
    }
    const baseNumber = number;
    let suffix = 2;
    while (number && usedNumbers.has(number.toLowerCase())) {
      number = `${baseNumber}-${suffix}`;
      suffix += 1;
    }
    if (number) usedNumbers.add(number.toLowerCase());
    return {
      id: crypto.randomUUID(),
      printedNumber,
      number,
      serial: "",
      grid: detected.grid,
      sourceFile: fileName,
      sourcePage: page,
      status: "active" as const,
      layout,
      reviewStatus: reviewNotes.length ? "needs-review" as const : "ready" as const,
      reviewNotes,
    };
  });
}

function detectionKey(card: Pick<BingoCard, "grid">) {
  return card.grid.join(",");
}

/**
 * OCR can find the same card through the line detector, token grouping and
 * the special-form detector.  Merge those results before showing the review
 * dialog.  A named layout always wins over a generic length-based fallback.
 */
export function mergeDetectedCards(...groups: BingoCard[][]) {
  const merged = new Map<string, BingoCard>();
  const quality = (card: BingoCard) => {
    const layout = card.layout;
    const named = layout && layout.type !== "classic-5x5" && layout.type !== "custom";
    const notes = card.reviewNotes?.length ?? 0;
    return (card.printedNumber ? 1000 : 0) + (named ? 100 : 0) + (layout?.type === "custom" ? 40 : 0) + card.grid.length - notes;
  };
  for (const group of groups) {
    for (const candidate of group) {
      const card = isTraditionalBingoGrid(candidate.grid)
        ? { ...candidate, layout: createCardLayout("classic-5x5") }
        : candidate;
      const key = detectionKey(card);
      const current = merged.get(key);
      if (!current || quality(card) > quality(current)) merged.set(key, card);
    }
  }
  return [...merged.values()];
}

function cardsFromTokens(
  tokens: PositionedNumber[],
  fileName: string,
  page: number,
  identifiers: Identifier[] = [],
) {
  const positioned = detectPositionedGrids(tokens);
  const grids =
    positioned.length > 0 ? positioned : detectSequentialGrids(tokens);
  return cardsFromDetectedGrids(grids, fileName, page, identifiers);
}

type SpecialCardDefinition = {
  layout: CardLayout;
  rowLengths: number[];
  /** Zero-based positions to insert for the printed centre/free cells. */
  freeIndexes?: number[];
};

function additionalLayout(
  name: string,
  cells: Array<{ row: number; column: number }>,
  options: { rows?: number; columns?: number; cellShape?: CardLayout["cellShape"] } = {},
): CardLayout {
  return {
    type: "custom",
    name,
    rows: options.rows ?? 5,
    columns: options.columns ?? 5,
    cells,
    cellShape: options.cellShape,
  };
}

function geometricAdditionalLayout(name: string): CardLayout {
  const normalizeName = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "");
  const normalizedName = normalizeName(name);
  const pattern = BUILTIN_PATTERNS.find((candidate) =>
    candidate.category === "Juegos adicionales" &&
    (normalizeName(candidate.name) === normalizedName ||
      (normalizedName === "cruz" && candidate.id === "adicional-cruz-adicional")),
  );
  return pattern ? createPatternCardLayout(pattern, name) : additionalLayout(name, []);
}

const specialCardDefinitions: SpecialCardDefinition[] = [
  // Some Sabrosito sheets (especially scanned/back pages) do not preserve
  // their outer card rectangles. The five values remain arranged as 3 + 2,
  // so keep a text/OCR fallback for the existing Sabrosito layout as well.
  { layout: createCardLayout("sabrosito-5"), rowLengths: [3, 2] },
  {
    layout: createCardLayout("linea-5"),
    rowLengths: [2, 5, 2, 5, 2],
  },
  {
    layout: createCardLayout("loco-10"),
    rowLengths: [1, 5, 1, 3],
  },
  {
    layout: createCardLayout("loco-11"),
    rowLengths: [1, 5, 1, 1, 3],
  },
  {
    layout: geometricAdditionalLayout("Mini O"),
    rowLengths: [3, 2, 3],
  },
  {
    layout: geometricAdditionalLayout("Sonrisa"),
    rowLengths: [2, 2, 3],
  },
  {
    layout: geometricAdditionalLayout("Perrito"),
    rowLengths: [2, 2, 3, 2],
  },
  {
    layout: geometricAdditionalLayout("Cruz"),
    rowLengths: [1, 5, 1, 1],
  },
  {
    layout: geometricAdditionalLayout("Más"),
    rowLengths: [1, 1, 4, 1, 1],
  },
  {
    layout: geometricAdditionalLayout("Martillo"),
    rowLengths: [1, 1, 3, 2, 1],
  },
  { layout: createCardLayout("avion-9"), rowLengths: [1, 2, 3, 2, 1] },
  { layout: createCardLayout("flecha-9"), rowLengths: [3, 2, 2, 1, 1] },
  { layout: createCardLayout("espada-7"), rowLengths: [1, 1, 2, 1, 2] },
  { layout: createCardLayout("pesa-7"), rowLengths: [2, 3, 2] },
  { layout: createCardLayout("rombo-8"), rowLengths: [1, 2, 2, 2, 1] },
  { layout: createCardLayout("bomba-8"), rowLengths: [2, 1, 2, 1, 2] },
  { layout: createCardLayout("yapa-3x3"), rowLengths: [3, 3, 3] },
  { layout: createCardLayout("eche-leche-7"), rowLengths: [4, 3] },
  { layout: createCardLayout("bom-bom-8"), rowLengths: [4, 4] },
  { layout: createCardLayout("keke-keke-6"), rowLengths: [2, 2, 2] },
  // Numeric sheets use the same five-row 5×5 canvas as the letter sheets,
  // but only the cells that draw the glyph contain numbers.  They used to be
  // present in the catalog but absent from the OCR shape detector, so the
  // importer returned zero cards for pages containing Número 1, 3, 4, 5, 7,
  // 9, + or =.  Build their row signatures directly from the canonical
  // pattern definitions so recognition stays in sync with the UI catalog.
  ...BUILTIN_PATTERNS
    .filter((pattern) =>
      pattern.category === "Números" ||
      ["adicional-forma-mas", "adicional-forma-igual"].includes(pattern.id),
    )
    .map((pattern) => {
      const rowLengths = Array.from({ length: 5 }, (_, row) =>
        pattern.cells.filter((cell) => Math.floor(cell / 5) === row).length,
      );
      return {
        layout: additionalLayout(pattern.name, pattern.cells.map((cell) => ({
          row: Math.floor(cell / 5),
          column: cell % 5,
        }))),
        rowLengths,
      } satisfies SpecialCardDefinition;
    }),
];

function specialRowSignatureDistance(actual: number[], expected: number[]) {
  const costs = Array.from({ length: actual.length + 1 }, () =>
    Array<number>(expected.length + 1).fill(0),
  );
  for (let row = 1; row <= actual.length; row += 1) costs[row][0] = costs[row - 1][0] + actual[row - 1];
  for (let column = 1; column <= expected.length; column += 1) costs[0][column] = costs[0][column - 1] + expected[column - 1];
  for (let row = 1; row <= actual.length; row += 1) {
    for (let column = 1; column <= expected.length; column += 1) {
      costs[row][column] = Math.min(
        costs[row - 1][column] + actual[row - 1],
        costs[row][column - 1] + expected[column - 1],
        costs[row - 1][column - 1] + Math.abs(actual[row - 1] - expected[column - 1]),
      );
    }
  }
  return costs[actual.length][expected.length];
}

function specialCellMatchScore(matrix: number[][], definition: SpecialCardDefinition) {
  const free = new Set(definition.freeIndexes ?? []);
  const expectedRows = Array.from({ length: definition.layout.rows }, (_, row) =>
    definition.layout.cells
      .map((cell, index) => ({ cell, index }))
      .filter(({ cell, index }) => cell.row === row && !free.has(index))
      .map(({ cell }) => cell.column),
  ).filter((columns) => columns.length);
  const observedRows = matrix
    .map((row) => row.map((value, column) => ({ value, column })).filter(({ value }) => value > 0))
    .filter((row) => row.length);
  if (!observedRows.length || !expectedRows.length) return Number.NEGATIVE_INFINITY;

  const rowDistance = specialRowSignatureDistance(
    observedRows.map((row) => row.length),
    definition.rowLengths,
  );
  if (rowDistance > 2) return Number.NEGATIVE_INFINITY;

  let matched = 0;
  let extras = 0;
  const pairedRows = Math.min(observedRows.length, expectedRows.length);
  for (let row = 0; row < pairedRows; row += 1) {
    const available = [...observedRows[row]];
    for (const expectedColumn of expectedRows[row]) {
      const candidateIndex = available
        .map((candidate, index) => ({ index, distance: Math.abs(candidate.column - expectedColumn) }))
        .filter((candidate) => candidate.distance <= (definition.layout.columns < 5 ? 1 : 1))
        .sort((a, b) => a.distance - b.distance)[0]?.index;
      if (candidateIndex === undefined) {
        continue;
      } else {
        matched += 1;
        available.splice(candidateIndex, 1);
      }
    }
    extras += available.length;
  }
  extras += observedRows.slice(pairedRows).reduce((sum, row) => sum + row.length, 0);
  const observedCount = matrix.flat().filter((value) => value > 0).length;
  return matched * 2 - rowDistance * 1.5 - Math.abs(definition.rowLengths.reduce((a, b) => a + b, 0) - observedCount) * 0.5 - extras;
}

/** Select the known additional-game layout from the occupied row/cell map. */
export function specialLayoutNameForCellRows(matrix: number[][]) {
  const observedRows = matrix.map((row) => row.filter((value) => value > 0)).filter((row) => row.length);
  const observedCount = observedRows.reduce((sum, row) => sum + row.length, 0);
  if (observedCount < 5) return null;
  const candidates = specialCardDefinitions
    .filter((definition) => definition.layout.type !== "sabrosito-5")
    .map((definition) => ({
      definition,
      distance: specialRowSignatureDistance(
        observedRows.map((row) => row.length),
        definition.rowLengths,
      ),
      score: specialCellMatchScore(matrix, definition),
    }))
    .filter(({ distance, score }) => distance <= 2 && Number.isFinite(score))
    .sort((a, b) => b.score - a.score || a.distance - b.distance);
  const best = candidates[0];
  if (!best || best.score < 5 || best.distance > 2) return null;
  return best.definition.layout.name;
}

function flexibleRowSegments(numbers: PositionedNumber[]) {
  return groupIntoRows(numbers).flatMap((row, rowIndex) => {
    // Additional games such as Sonrisa, Cruz and Martillo contain rows with
    // one or two numbers, so they must remain eligible for shape matching.
    if (row.length < 1) return [];
    const gaps = row.slice(1).map((item, index) => item.x - (row[index].x + row[index].width));
    const positiveGaps = gaps.filter((gap) => gap > 0).sort((a, b) => a - b);
    const usualGap = median(positiveGaps.slice(0, Math.max(1, Math.ceil(positiveGaps.length * 0.65)))) || 8;
    const usualWidth = median(row.map((item) => item.width)) || 8;
    // A page can contain two additional cards on the same horizontal band.
    // When a row has only one value per card, its only gap is the inter-card
    // gap; using that gap as the local median made the threshold enormous and
    // merged both cards into one segment.  Cap the threshold relative to the
    // OCR glyph width so clearly separated columns are split reliably while
    // normal spacing inside one card remains intact.
    const threshold = Math.min(
      Math.max(usualGap * 2.2, usualWidth * 2.35, 22),
      Math.max(usualWidth * 6.5, 50),
    );
    const groups: PositionedNumber[][] = [];
    let current: PositionedNumber[] = [];
    row.forEach((item, index) => {
      if (index > 0 && gaps[index - 1] >= threshold && current.length) {
        groups.push(current);
        current = [];
      }
      current.push(item);
    });
    if (current.length) groups.push(current);
    return groups.flatMap((group, groupIndex) => {
      if (group.length < 1) return [];
      // Keep each detected row as one segment. Sliding windows over a normal
      // five-number bingo row made the special-format detector reinterpret
      // classic cards as several additional cards. Rows belonging to the
      // supported extra formats are already separated by their scan gaps and
      // have between one and five numbers, so no synthetic sub-rows are needed.
      const chunks = group.length <= 5 ? [group] : [];
      return chunks.map((chunk, chunkIndex) => {
        const xStart = Math.min(...chunk.map((item) => item.x));
        const xEnd = Math.max(...chunk.map((item) => item.x + item.width));
        return {
          values: chunk,
          xStart,
          xEnd,
          xCenter: (xStart + xEnd) / 2,
          y: chunk.reduce((sum, item) => sum + item.y, 0) / chunk.length,
          width: xEnd - xStart,
          rowId: `special:${rowIndex}:${groupIndex}:${chunkIndex}`,
        } satisfies RowSegment;
      });
    });
  });
}

function detectSpecialCardGrids(numbers: PositionedNumber[]) {
  const segments = flexibleRowSegments(numbers);
  const candidates: DetectedGrid[] = [];
  for (const definition of specialCardDefinitions) {
    for (const first of segments.filter((segment) => segment.values.length === definition.rowLengths[0])) {
      const rows = [first];
      let previous = first;
      for (const [rowIndex, expectedLength] of definition.rowLengths.slice(1).entries()) {
        // The printed 10-number Loco ticket includes a non-playing “LOCO
        // AQUÍ” label between its five-number band and the next numbered
        // cell. Full-page OCR ignores that label, leaving an intentionally
        // larger vertical gap between those two number rows. Bridge only
        // that known gap for this layout; other forms retain the stricter
        // spacing guard to avoid stitching neighboring tickets.
        const maxRowGap = definition.layout.type === "loco-10" && rowIndex === 1
          ? Math.max(180, median(previous.values.map((value) => value.height)) * 4.5)
          : Math.max(55, Math.min(100, median(previous.values.map((value) => value.height)) * 3.2));
        const next = segments
          .filter((segment) =>
            segment.values.length === expectedLength &&
            segment.y < previous.y - 12 &&
            previous.y - segment.y < maxRowGap &&
            // The additional cards are not always centered row-by-row: the
            // wide middle row of Cruz/Más and the stepped Perrito/Martillo
            // rows can shift the row center considerably. Keep the match
            // within the same card band while avoiding rows from neighbors.
            Math.abs(segment.xCenter - first.xCenter) < Math.max(90, first.width * 1.2),
          )
          // Choose the closest eligible row beneath the previous one. The
          // former comparator compared candidates to each other rather than
          // to the current row, so it could stitch adjacent Sabrositos into
          // a false Yapa/numeric shape across card boundaries.
          .sort((a, b) => b.y - a.y)[0];
        if (!next) break;
        rows.push(next);
        previous = next;
      }
      if (rows.length !== definition.rowLengths.length) continue;
      const values = rows.flatMap((row) => row.values.map((value) => value.value));
      const grid = [...values];
      for (const freeIndex of definition.freeIndexes ?? []) {
        grid.splice(freeIndex, 0, 0);
      }
      if (
        grid.length !== definition.layout.cells.length ||
        grid.some((value) => value !== 0 && (value < 1 || value > 90)) ||
        new Set(grid.filter((value) => value !== 0)).size !== grid.filter((value) => value !== 0).length
      ) {
        continue;
      }
      const gaps = rows.slice(1).map((row, index) => rows[index].y - row.y);
      const spacingScore = Math.max(0, 4 - coefficientOfVariation(gaps) * 6);
      candidates.push({
        grid,
        x: first.xCenter,
        y: first.y,
        score: 12 + spacingScore,
        rowIds: rows.map((row) => row.rowId),
        layout: definition.layout,
        // The grid has already passed the range/uniqueness checks below. Do
        // not force every valid additional card into a blocking review modal;
        // users can still edit it after import if a scan needs correction.
        reviewNotes: [],
      });
    }
  }
  const selected: DetectedGrid[] = [];
  for (const candidate of candidates.sort((a, b) => {
    const cells = (layout: DetectedGrid) =>
      layout.grid.filter((value) => value !== 0).length;
    return b.score - a.score || cells(b) - cells(a) || b.rowIds.length - a.rowIds.length;
  })) {
    const duplicate = selected.some((other) =>
      other.rowIds.some((rowId) => candidate.rowIds.includes(rowId)) ||
      (other.layout?.type === candidate.layout?.type &&
        Math.abs(other.x - candidate.x) < 35 &&
        Math.abs(other.y - candidate.y) < 35),
    );
    if (!duplicate) selected.push(candidate);
  }
  return selected.sort((a, b) => b.y - a.y || a.x - b.x);
}

export function specialCardsFromOcrBlocks(
  blocks: OcrBlock[],
  canvasHeight: number,
  fileName: string,
  page: number,
) {
  return cardsFromDetectedGrids(
    detectSpecialCardGrids(positionedNumbersFromOcrBlocks(blocks, canvasHeight)),
    fileName,
    page,
  );
}

export function extractCardsFromTextItems(
  items: PdfTextItem[],
  fileName: string,
  page: number,
) {
  const tokens = tokensFromTextItems(items);
  const identifiers = identifiersFromTextItems(items);
  const classicGridCount = detectPositionedGrids(tokens).length;
  const explicitSpecialSheet = hasAdditionalGameMarker(items);
  return filterCardsForDetectedPageType(removeSabrositoCardsFromClassicSheets(mergeDetectedCards(
    cardsFromTokens(tokens, fileName, page, identifiers),
    cardsFromDetectedGrids(
      detectSpecialCardGrids(tokens),
      fileName,
      page,
      identifiers,
    ),
  ), classicGridCount), {
    classicRectangleCount: classicGridCount,
    compactRectangleCount: 0,
    explicitSpecialSheet,
  });
}

const bingoColumnRanges = [
  [1, 15],
  [16, 30],
  [31, 45],
  [46, 60],
  [61, 75],
] as const;

interface DecodedOcrRow {
  values: number[];
  xStart: number;
  xEnd: number;
  y: number;
  height: number;
  confidence: number;
}

function decodeBingoDigits(raw: string) {
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 8 || digits.length > 13) return null;
  let best:
    | { values: number[]; skipped: number; confidence: number }
    | null = null;

  function visit(
    position: number,
    column: number,
    values: number[],
    skipped: number,
  ) {
    if (skipped > 3) return;
    if (column === 5) {
      const totalSkipped = skipped + digits.length - position;
      if (totalSkipped > 3) return;
      const confidence = values.length * 20 - totalSkipped * 18;
      if (!best || confidence > best.confidence) {
        best = { values, skipped: totalSkipped, confidence };
      }
      return;
    }
    if (position >= digits.length) return;

    visit(position + 1, column, values, skipped + 1);
    for (const length of [1, 2]) {
      if (position + length > digits.length) continue;
      const text = digits.slice(position, position + length);
      if (text.startsWith("0")) continue;
      const value = Number(text);
      const [minimum, maximum] = bingoColumnRanges[column];
      if (value < minimum || value > maximum) continue;
      visit(position + length, column + 1, [...values, value], skipped);
    }
  }

  visit(0, 0, [], 0);
  return best as {
    values: number[];
    skipped: number;
    confidence: number;
  } | null;
}

function ocrWords(blocks: OcrBlock[]) {
  return blocks.flatMap((block) =>
    (block.paragraphs ?? []).flatMap((paragraph) =>
      (paragraph.lines ?? []).flatMap((line) => line.words ?? []),
    ),
  );
}

function flattenOcrSymbols(words: OcrWord[]) {
  return words.flatMap((word) =>
    (word.symbols ?? []).filter((symbol) => /^\d$/.test(symbol.text)),
  );
}

function anchorRowsFromWords(words: OcrWord[], canvasHeight: number) {
  return words.flatMap<DecodedOcrRow>((word) => {
    const height = word.bbox.y1 - word.bbox.y0;
    const width = word.bbox.x1 - word.bbox.x0;
    if (
      height < canvasHeight * 0.022 ||
      height > canvasHeight * 0.16 ||
      width < height * 3.2
    ) {
      return [];
    }
    const decoded = decodeBingoDigits(word.text);
    if (!decoded) return [];
    return [{
      values: decoded.values,
      xStart: word.bbox.x0,
      xEnd: word.bbox.x1,
      y: (word.bbox.y0 + word.bbox.y1) / 2,
      height,
      confidence: decoded.confidence + Math.max(0, word.confidence),
    }];
  });
}

interface OcrNumberCandidate {
  value: number;
  xStart: number;
  xEnd: number;
  center: number;
  confidence: number;
  symbolIndexes: number[];
}

function symbolRowGroups(symbols: OcrSymbol[], canvasHeight: number) {
  const eligible = symbols
    .map((symbol, index) => ({ symbol, index }))
    .filter(({ symbol }) => {
      const height = symbol.bbox.y1 - symbol.bbox.y0;
      return (
        height >= canvasHeight * 0.018 &&
        height <= canvasHeight * 0.17 &&
        symbol.confidence >= 5
      );
    })
    .sort(
      (a, b) =>
        (a.symbol.bbox.y0 + a.symbol.bbox.y1) / 2 -
        (b.symbol.bbox.y0 + b.symbol.bbox.y1) / 2,
    );
  const groups: Array<Array<{ symbol: OcrSymbol; index: number }>> = [];
  for (const item of eligible) {
    const centerY = (item.symbol.bbox.y0 + item.symbol.bbox.y1) / 2;
    const height = item.symbol.bbox.y1 - item.symbol.bbox.y0;
    const closest = groups
      .map((group, index) => {
        const groupCenter = median(
          group.map(
            ({ symbol }) => (symbol.bbox.y0 + symbol.bbox.y1) / 2,
          ),
        );
        const groupHeight = median(
          group.map(({ symbol }) => symbol.bbox.y1 - symbol.bbox.y0),
        );
        return {
          index,
          distance: Math.abs(groupCenter - centerY),
          tolerance: Math.max(12, Math.min(height, groupHeight) * 0.48),
        };
      })
      .filter((candidate) => candidate.distance <= candidate.tolerance)
      .sort((a, b) => a.distance - b.distance)[0];
    if (closest) groups[closest.index].push(item);
    else groups.push([item]);
  }
  return groups;
}

function numberCandidatesForRow(
  row: Array<{ symbol: OcrSymbol; index: number }>,
) {
  const ordered = [...row].sort(
    (a, b) =>
      (a.symbol.bbox.x0 + a.symbol.bbox.x1) / 2 -
      (b.symbol.bbox.x0 + b.symbol.bbox.x1) / 2,
  );
  const rowHeight = median(
    ordered.map(({ symbol }) => symbol.bbox.y1 - symbol.bbox.y0),
  );
  const candidates: OcrNumberCandidate[] = [];

  ordered.forEach((first, firstIndex) => {
    const firstCenter =
      (first.symbol.bbox.x0 + first.symbol.bbox.x1) / 2;
    const single = Number(first.symbol.text);
    if (single >= 1 && single <= 75) {
      candidates.push({
        value: single,
        xStart: first.symbol.bbox.x0,
        xEnd: first.symbol.bbox.x1,
        center: firstCenter,
        confidence: first.symbol.confidence,
        symbolIndexes: [first.index],
      });
    }
    for (
      let secondIndex = firstIndex + 1;
      secondIndex < ordered.length;
      secondIndex += 1
    ) {
      const second = ordered[secondIndex];
      const secondCenter =
        (second.symbol.bbox.x0 + second.symbol.bbox.x1) / 2;
      if (secondCenter - firstCenter > rowHeight * 1.18) break;
      const value = Number(`${first.symbol.text}${second.symbol.text}`);
      if (value < 10 || value > 75) continue;
      candidates.push({
        value,
        xStart: Math.min(first.symbol.bbox.x0, second.symbol.bbox.x0),
        xEnd: Math.max(first.symbol.bbox.x1, second.symbol.bbox.x1),
        center:
          (Math.min(first.symbol.bbox.x0, second.symbol.bbox.x0) +
            Math.max(first.symbol.bbox.x1, second.symbol.bbox.x1)) /
          2,
        confidence:
          (first.symbol.confidence + second.symbol.confidence) / 2,
        symbolIndexes: [first.index, second.index],
      });
    }
  });
  return { candidates, rowHeight };
}

export function positionedNumbersFromOcrBlocks(blocks: OcrBlock[], canvasHeight: number) {
  const symbols = flattenOcrSymbols(ocrWords(blocks));
  const positioned: PositionedNumber[] = [];
  for (const row of symbolRowGroups(symbols, canvasHeight)) {
    const { candidates } = numberCandidatesForRow(row);
    const usedSymbols = new Set<number>();
    for (const candidate of candidates.sort((a, b) => b.confidence - a.confidence)) {
      if (
        candidate.confidence < 8 ||
        candidate.symbolIndexes.some((index) => usedSymbols.has(index))
      ) continue;
      candidate.symbolIndexes.forEach((index) => usedSymbols.add(index));
      const selected = row.filter((item) => candidate.symbolIndexes.includes(item.index));
      if (!selected.length) continue;
      positioned.push({
        value: candidate.value,
        x: candidate.xStart,
        y: canvasHeight - median(selected.map(({ symbol }) =>
          (symbol.bbox.y0 + symbol.bbox.y1) / 2,
        )),
        width: Math.max(candidate.xEnd - candidate.xStart, 5),
        height: median(selected.map(({ symbol }) =>
          symbol.bbox.y1 - symbol.bbox.y0,
        )),
        order: positioned.length,
      });
    }
  }
  return positioned;
}

function anchorsFromSymbolRows(
  symbols: OcrSymbol[],
  canvasHeight: number,
) {
  const anchors: DecodedOcrRow[] = [];
  for (const row of symbolRowGroups(symbols, canvasHeight)) {
    const { candidates, rowHeight } = numberCandidatesForRow(row);
    const byColumn = bingoColumnRanges.map(([minimum, maximum]) =>
      candidates.filter(
        (candidate) => candidate.value >= minimum && candidate.value <= maximum,
      ),
    );
    const rowCandidates: DecodedOcrRow[] = [];
    for (const first of byColumn[0]) {
      for (const second of byColumn[1]) {
        const spacing = second.center - first.center;
        if (
          spacing < rowHeight * 0.72 ||
          spacing > canvasHeight * 0.2
        ) {
          continue;
        }
        const used = new Set([
          ...first.symbolIndexes,
          ...second.symbolIndexes,
        ]);
        const selected: Array<OcrNumberCandidate | null> = [first, second];
        let score = first.confidence + second.confidence;
        let valid = true;
        for (let column = 2; column < 5; column += 1) {
          const expected = first.center + column * spacing;
          const options = byColumn[column]
            .filter(
              (candidate) =>
                !candidate.symbolIndexes.some((index) => used.has(index)) &&
                Math.abs(candidate.center - expected) <= spacing * 0.42,
            )
            .map((candidate) => ({
              candidate,
              score:
                candidate.confidence -
                (Math.abs(candidate.center - expected) / spacing) * 55,
            }))
            .sort((a, b) => b.score - a.score);
          if (!options.length && column === 2) {
            selected.push(null);
            score -= 10;
            continue;
          }
          if (!options.length) {
            valid = false;
            break;
          }
          const choice = options[0];
          selected.push(choice.candidate);
          choice.candidate.symbolIndexes.forEach((index) => used.add(index));
          score += choice.score;
        }
        if (!valid || selected.length !== 5) continue;
        const last = selected[4];
        if (!last) continue;
        rowCandidates.push({
          values: selected.map((candidate) => candidate?.value ?? 0),
          xStart: first.xStart,
          xEnd: last.xEnd,
          y: median(
            row
              .filter((item) => used.has(item.index))
              .map(
                ({ symbol }) => (symbol.bbox.y0 + symbol.bbox.y1) / 2,
              ),
          ),
          height: rowHeight,
          confidence: score,
        });
      }
    }

    const selectedRows: DecodedOcrRow[] = [];
    for (const candidate of rowCandidates.sort(
      (a, b) => b.confidence - a.confidence,
    )) {
      const overlaps = selectedRows.some(
        (other) =>
          Math.max(candidate.xStart, other.xStart) <
          Math.min(candidate.xEnd, other.xEnd),
      );
      if (!overlaps) selectedRows.push(candidate);
    }
    anchors.push(...selectedRows);
  }
  return anchors;
}

function clusterOcrRows(rows: DecodedOcrRow[]) {
  const clusters: DecodedOcrRow[][] = [];
  for (const row of [...rows].sort(
    (a, b) => (a.xStart + a.xEnd) / 2 - (b.xStart + b.xEnd) / 2,
  )) {
    const center = (row.xStart + row.xEnd) / 2;
    const width = row.xEnd - row.xStart;
    const match = clusters
      .map((cluster, index) => {
        const clusterCenter = median(
          cluster.map((item) => (item.xStart + item.xEnd) / 2),
        );
        const clusterWidth = median(
          cluster.map((item) => item.xEnd - item.xStart),
        );
        return {
          index,
          distance: Math.abs(clusterCenter - center),
          acceptable:
            Math.abs(clusterCenter - center) <
            Math.max(42, Math.min(width, clusterWidth) * 0.28),
        };
      })
      .filter((candidate) => candidate.acceptable)
      .sort((a, b) => a.distance - b.distance)[0];
    if (match) clusters[match.index].push(row);
    else clusters.push([row]);
  }
  return clusters;
}

function bestCellValue(
  symbols: OcrSymbol[],
  column: number,
  expectedCenter: number,
  columnSpacing: number,
) {
  const [minimum, maximum] = bingoColumnRanges[column];
  const ordered = [...symbols].sort(
    (a, b) =>
      (a.bbox.x0 + a.bbox.x1) / 2 - (b.bbox.x0 + b.bbox.x1) / 2,
  );
  const candidates: Array<{ value: number; score: number }> = [];

  ordered.forEach((first, index) => {
    const firstCenter = (first.bbox.x0 + first.bbox.x1) / 2;
    const single = Number(first.text);
    if (single >= minimum && single <= maximum) {
      candidates.push({
        value: single,
        score:
          first.confidence -
          (Math.abs(firstCenter - expectedCenter) / columnSpacing) * 35,
      });
    }
    for (let nextIndex = index + 1; nextIndex < ordered.length; nextIndex += 1) {
      const second = ordered[nextIndex];
      const secondCenter = (second.bbox.x0 + second.bbox.x1) / 2;
      if (secondCenter - firstCenter > columnSpacing * 0.72) break;
      const value = Number(`${first.text}${second.text}`);
      if (value < minimum || value > maximum) continue;
      const pairCenter =
        (Math.min(first.bbox.x0, second.bbox.x0) +
          Math.max(first.bbox.x1, second.bbox.x1)) /
        2;
      candidates.push({
        value,
        score:
          (first.confidence + second.confidence) / 2 +
          12 -
          (Math.abs(pairCenter - expectedCenter) / columnSpacing) * 35,
      });
    }
  });

  return candidates.sort((a, b) => b.score - a.score)[0]?.value ?? null;
}

function decodeOcrCells(
  symbols: OcrSymbol[],
  rowY: number,
  rowHeight: number,
  xStart: number,
  xEnd: number,
  rowSpacing: number,
) {
  const margin = rowHeight * 0.55;
  const firstCenter = xStart + margin;
  const lastCenter = xEnd - margin;
  const columnSpacing = (lastCenter - firstCenter) / 4;
  if (columnSpacing <= rowHeight * 0.65) return [];

  const rowSymbols = symbols.filter((symbol) => {
    const height = symbol.bbox.y1 - symbol.bbox.y0;
    const centerY = (symbol.bbox.y0 + symbol.bbox.y1) / 2;
    const centerX = (symbol.bbox.x0 + symbol.bbox.x1) / 2;
    return (
      height >= rowHeight * 0.48 &&
      height <= rowHeight * 1.72 &&
      Math.abs(centerY - rowY) <= Math.min(rowSpacing * 0.34, rowHeight * 0.72) &&
      centerX >= xStart - columnSpacing * 0.18 &&
      centerX <= xEnd + columnSpacing * 0.18
    );
  });

  return bingoColumnRanges.map((_, column) => {
    const expectedCenter = firstCenter + column * columnSpacing;
    const inCell = rowSymbols.filter((symbol) => {
      const centerX = (symbol.bbox.x0 + symbol.bbox.x1) / 2;
      return Math.abs(centerX - expectedCenter) <= columnSpacing * 0.58;
    });
    return bestCellValue(inCell, column, expectedCenter, columnSpacing);
  });
}

function detectOcrGrids(
  anchors: DecodedOcrRow[],
  symbols: OcrSymbol[],
  canvasHeight: number,
) {
  const candidates: DetectedGrid[] = [];

  for (const cluster of clusterOcrRows(anchors)) {
    if (cluster.length < 3) continue;
    const rows = [...cluster].sort((a, b) => a.y - b.y);
    for (let first = 0; first < rows.length; first += 1) {
      for (let second = first + 1; second < rows.length; second += 1) {
        for (let firstIndex = 0; firstIndex < 4; firstIndex += 1) {
          for (
            let secondIndex = firstIndex + 1;
            secondIndex < 5;
            secondIndex += 1
          ) {
            const rowSpacing =
              (rows[second].y - rows[first].y) /
              (secondIndex - firstIndex);
            const typicalHeight = median(cluster.map((row) => row.height));
            if (
              rowSpacing < typicalHeight * 0.78 ||
              rowSpacing > canvasHeight * 0.17
            ) {
              continue;
            }
            const top = rows[first].y - firstIndex * rowSpacing;
            const matched = Array.from({ length: 5 }, (_, rowIndex) => {
              const expectedY = top + rowIndex * rowSpacing;
              return rows
                .map((row) => ({ row, distance: Math.abs(row.y - expectedY) }))
                .filter((item) => item.distance <= rowSpacing * 0.23)
                .sort((a, b) => a.distance - b.distance)[0];
            });
            const matchedRows = matched.filter(Boolean);
            if (matchedRows.length < 3) continue;
            const xStart = median(
              matchedRows.map((item) => item.row.xStart),
            );
            const xEnd = median(matchedRows.map((item) => item.row.xEnd));
            const rowHeight = median(
              matchedRows.map((item) => item.row.height),
            );
            const grid = matched.flatMap((item, rowIndex) => {
              const values = decodeOcrCells(
                symbols,
                top + rowIndex * rowSpacing,
                rowHeight,
                xStart,
                xEnd,
                rowSpacing,
              );
              return values.map((value, column) =>
                value ??
                item?.row.values[column] ??
                (rowIndex === 2 && column === 2 ? 0 : -1),
              );
            });
            if (gridQuality(grid) < 8) continue;
            const matchError = matchedRows.reduce(
              (sum, item) =>
                sum +
                Math.min(
                  ...Array.from({ length: 5 }, (_, rowIndex) =>
                    Math.abs(item.row.y - (top + rowIndex * rowSpacing)),
                  ),
                ),
              0,
            );
            candidates.push({
              grid,
              x: (xStart + xEnd) / 2,
              y: canvasHeight - top,
              score: matchedRows.length * 15 - matchError / rowSpacing,
              rowIds: [],
            });
          }
        }
      }
    }
  }

  const selected: DetectedGrid[] = [];
  for (const candidate of candidates.sort((a, b) => b.score - a.score)) {
    const duplicate = selected.some(
      (other) =>
        Math.abs(other.x - candidate.x) < canvasHeight * 0.05 &&
        Math.abs(other.y - candidate.y) < canvasHeight * 0.12,
    );
    if (!duplicate) selected.push(candidate);
  }
  return selected;
}

export function extractCardsFromOcrBlocks(
  blocks: OcrBlock[],
  canvasHeight: number,
  fileName: string,
  page: number,
) {
  const words = ocrWords(blocks);
  const symbols = flattenOcrSymbols(words);
  const anchors = [
    ...anchorRowsFromWords(words, canvasHeight),
    ...anchorsFromSymbolRows(symbols, canvasHeight),
  ]
    .sort((a, b) => b.confidence - a.confidence)
    .filter(
      (candidate, index, all) =>
        all.findIndex(
          (other) =>
            Math.abs(other.y - candidate.y) <
              Math.max(other.height, candidate.height) * 0.4 &&
            Math.abs(
              (other.xStart + other.xEnd) / 2 -
                (candidate.xStart + candidate.xEnd) / 2,
            ) <
              Math.max(other.xEnd - other.xStart, candidate.xEnd - candidate.xStart) *
                0.18,
        ) === index,
    );
  const grids = detectOcrGrids(anchors, symbols, canvasHeight);
  return cardsFromDetectedGrids(grids, fileName, page);
}

export function extractPartialGridFromKnownOcrBlocks(
  blocks: OcrBlock[],
  width: number,
  height: number,
) {
  const symbols = flattenOcrSymbols(ocrWords(blocks));
  const cellWidth = width / 5;
  const cellHeight = height / 5;
  const grid = Array.from({ length: 25 }, (_, index) => {
    const row = Math.floor(index / 5);
    const column = index % 5;
    if (row === 2 && column === 2) return 0;
    const expectedX = (column + 0.5) * cellWidth;
    const expectedY = (row + 0.5) * cellHeight;
    const inCell = symbols.filter((symbol) => {
      const symbolWidth = symbol.bbox.x1 - symbol.bbox.x0;
      const symbolHeight = symbol.bbox.y1 - symbol.bbox.y0;
      const centerX = (symbol.bbox.x0 + symbol.bbox.x1) / 2;
      const centerY = (symbol.bbox.y0 + symbol.bbox.y1) / 2;
      return (
        symbolHeight >= cellHeight * 0.18 &&
        symbolHeight <= cellHeight * 1.45 &&
        symbolWidth <= cellWidth * 1.15 &&
        Math.abs(centerX - expectedX) <= cellWidth * 0.55 &&
        Math.abs(centerY - expectedY) <= cellHeight * 0.5
      );
    });
    return bestCellValue(inCell, column, expectedX, cellWidth) ?? -1;
  });
  return grid;
}

export function extractGridFromKnownOcrBlocks(
  blocks: OcrBlock[],
  width: number,
  height: number,
) {
  const grid = extractPartialGridFromKnownOcrBlocks(blocks, width, height);
  return gridQuality(grid) >= 8 ? grid : null;
}

function tokensFromTsv(tsv: string, canvasHeight: number) {
  const tokens: PositionedNumber[] = [];
  const lines = tsv.split(/\r?\n/);
  lines.slice(1).forEach((line, lineIndex) => {
    const columns = line.split("\t");
    if (columns.length < 12) return;
    const confidence = Number(columns[10]);
    const text = columns.slice(11).join("\t").trim();
    if (confidence < 20 || !text) return;
    const left = Number(columns[6]);
    const top = Number(columns[7]);
    const width = Number(columns[8]);
    const height = Number(columns[9]);
    const matches = numberMatches(text);
    matches.forEach((match, matchIndex) => {
      const characterWidth = width / Math.max(text.length, 1);
      tokens.push({
        value: Number(match[0]),
        x: left + (match.index ?? 0) * characterWidth,
        y: canvasHeight - top - height / 2,
        width: Math.max(match[0].length * characterWidth, 5),
        height: Math.max(height, 6),
        order: lineIndex * 100 + matchIndex,
      });
    });
  });
  return tokens;
}

async function createOcrWorker() {
  const tesseract = await import("tesseract.js");
  const worker = (await tesseract.createWorker("eng", tesseract.OEM.LSTM_ONLY, {
    logger: () => undefined,
    // Keep OCR self-contained in the deployed app. The library defaults to
    // jsDelivr and tessdata.projectnaptha.com; when either request is blocked,
    // createWorker never resolves and imports remain stuck on page 1 forever.
    workerPath: "/tesseract/worker.min.js",
    corePath: "/tesseract/tesseract-core-lstm.wasm.js",
    langPath: "/tesseract",
    workerBlobURL: false,
  })) as unknown as OcrWorker;
  await worker.setParameters({
    tessedit_char_whitelist: "0123456789",
    tessedit_pageseg_mode: String(tesseract.PSM.SPARSE_TEXT),
    preserve_interword_spaces: "1",
  });
  return worker;
}

function makeCanvas(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  return { canvas, context };
}

function binarizeNumbers(
  canvas: HTMLCanvasElement,
  context: CanvasRenderingContext2D,
  options: { luminance?: number; chroma?: number } = {},
) {
  const luminanceLimit = options.luminance ?? 175;
  const chromaLimit = options.chroma ?? 58;
  const image = context.getImageData(0, 0, canvas.width, canvas.height);
  for (let offset = 0; offset < image.data.length; offset += 4) {
    const red = image.data[offset];
    const green = image.data[offset + 1];
    const blue = image.data[offset + 2];
    const luminance = red * 0.3 + green * 0.59 + blue * 0.11;
    const chroma = Math.max(red, green, blue) - Math.min(red, green, blue);
    const ink = luminance < luminanceLimit && chroma < chromaLimit;
    const value = ink ? 0 : 255;
    image.data[offset] = value;
    image.data[offset + 1] = value;
    image.data[offset + 2] = value;
    image.data[offset + 3] = 255;
  }
  context.putImageData(image, 0, 0);
}

function cropGridCanvas(source: HTMLCanvasElement, rectangle: GridRectangle) {
  const target = makeCanvas(rectangle.width, rectangle.height);
  if (!target) return null;
  target.context.drawImage(
    source,
    rectangle.x,
    rectangle.y,
    rectangle.width,
    rectangle.height,
    0,
    0,
    target.canvas.width,
    target.canvas.height,
  );
  return target.canvas;
}

function cleanGridCanvas(source: HTMLCanvasElement, rectangle: GridRectangle) {
  const cellWidth = 150;
  const cellHeight = 120;
  const target = makeCanvas(cellWidth * 5, cellHeight * 5);
  if (!target) return null;
  for (let row = 0; row < 5; row += 1) {
    for (let column = 0; column < 5; column += 1) {
      if (row === 2 && column === 2) continue;
      const left = rectangle.verticalLines[column] + 4;
      const top = rectangle.horizontalLines[row] + 4;
      const width = Math.max(
        1,
        rectangle.verticalLines[column + 1] - left - 4,
      );
      const height = Math.max(
        1,
        rectangle.horizontalLines[row + 1] - top - 4,
      );
      target.context.drawImage(
        source,
        left,
        top,
        width,
        height,
        column * cellWidth + 10,
        row * cellHeight + 10,
        cellWidth - 20,
        cellHeight - 20,
      );
    }
  }
  // Scanned sheets can contain gray diagonal watermarks over the digits.
  // Keep only dark, low-chroma ink for the primary OCR pass; the original
  // crop remains available as a fallback when a scan is unusually light.
  binarizeNumbers(target.canvas, target.context, { luminance: 125, chroma: 48 });
  return target.canvas;
}

async function recognizeMissingCells(
  source: HTMLCanvasElement,
  rectangle: GridRectangle,
  grid: number[],
  worker: OcrWorker,
) {
  const counts = new Map<number, number>();
  grid
    .filter((value) => value > 0)
    .forEach((value) => counts.set(value, (counts.get(value) ?? 0) + 1));
  const missing = grid
    .map((value, index) => ({ value, index }))
    .filter(
      ({ value, index }) =>
        index !== 12 && (value < 0 || (counts.get(value) ?? 0) > 1),
    );
  if (!missing.length) return grid;
  await worker.setParameters({
    tessedit_char_whitelist: "0123456789",
    tessedit_pageseg_mode: "8",
    preserve_interword_spaces: "1",
  });
  const resolved = [...grid];
  for (const { index } of missing) {
    const row = Math.floor(index / 5);
    const column = index % 5;
    const left = rectangle.verticalLines[column] + 5;
    const top = rectangle.horizontalLines[row] + 5;
    const width = Math.max(
      1,
      rectangle.verticalLines[column + 1] - left - 5,
    );
    const height = Math.max(
      1,
      rectangle.horizontalLines[row + 1] - top - 5,
    );
    const target = makeCanvas(240, 190);
    if (!target) continue;
    target.context.drawImage(
      source,
      left,
      top,
      width,
      height,
      15,
      15,
      210,
      160,
    );
    binarizeNumbers(target.canvas, target.context, { luminance: 125, chroma: 48 });
    const result = await worker.recognize(
      target.canvas,
      {},
      { blocks: true, tsv: true, text: true },
    );
    const symbols = result.data.blocks?.length
      ? flattenOcrSymbols(ocrWords(result.data.blocks))
      : [];
    let value = bestCellValue(symbols, column, 120, 240);
    if (value === null) {
      const digits = (result.data.text ?? "").replace(/\D/g, "");
      const [minimum, maximum] = bingoColumnRanges[column];
      const options: number[] = [];
      for (let start = 0; start < digits.length; start += 1) {
        for (const length of [2, 1]) {
          const candidate = Number(digits.slice(start, start + length));
          if (candidate >= minimum && candidate <= maximum) {
            options.push(candidate);
          }
        }
      }
      value = options[0] ?? null;
    }
    resolved[index] = value ?? -1;
  }
  await worker.setParameters({
    tessedit_char_whitelist: "0123456789",
    tessedit_pageseg_mode: "11",
    preserve_interword_spaces: "1",
  });
  return resolved;
}

async function recognizeDetectedGrids(
  source: HTMLCanvasElement,
  rectangles: GridRectangle[],
  worker: OcrWorker,
  fileName: string,
  pageNumber: number,
) {
  const detected: DetectedGrid[] = [];
  for (const rectangle of rectangles.filter((item) => item.score >= 85)) {
    const original = cropGridCanvas(source, rectangle);
    if (!original) continue;
    const originalResult = await worker.recognize(
      original,
      {},
      { blocks: true, tsv: true, text: true },
    );
    let grid = extractPartialGridFromKnownOcrBlocks(
      originalResult.data.blocks ?? [],
      original.width,
      original.height,
    );
    const missingCount = grid.filter((value) => value < 0).length;
    if (
      gridQuality(grid) < 8 &&
      (missingCount > 3 || missingCount === 0)
    ) {
      const clean = cleanGridCanvas(source, rectangle);
      if (clean) {
        const cleanResult = await worker.recognize(
          clean,
          {},
          { blocks: true, tsv: true, text: true },
        );
        const cleanGrid = extractPartialGridFromKnownOcrBlocks(
          cleanResult.data.blocks ?? [],
          clean.width,
          clean.height,
        );
        grid = grid.map((value, index) =>
          cleanGrid[index] >= 0 ? cleanGrid[index] : value,
        );
      }
    }
    if (gridQuality(grid) < 8) {
      grid = await recognizeMissingCells(source, rectangle, grid, worker);
    }
    if (gridQuality(grid) < 8) continue;
    detected.push({
      grid,
      x: rectangle.x + rectangle.width / 2,
      y: source.height - rectangle.y,
      score: rectangle.score,
      rowIds: [],
    });
  }
  return cardsFromDetectedGrids(detected, fileName, pageNumber);
}

const compactCellPositions = [
  {
    range: [1, 30] as const,
    primary: { x: 0, y: 0.015, width: 0.21, height: 0.27 },
    fallback: { x: 0, y: 0, width: 0.23, height: 0.36 },
  },
  {
    range: [31, 45] as const,
    primary: { x: 0.39, y: 0.015, width: 0.22, height: 0.27 },
    fallback: { x: 0.37, y: 0, width: 0.26, height: 0.36 },
  },
  {
    range: [46, 75] as const,
    primary: { x: 0.79, y: 0.015, width: 0.17, height: 0.27 },
    fallback: { x: 0.77, y: 0, width: 0.23, height: 0.36 },
  },
  {
    range: [1, 30] as const,
    primary: { x: 0, y: 0.715, width: 0.21, height: 0.27 },
    fallback: { x: 0, y: 0.64, width: 0.23, height: 0.36 },
  },
  {
    range: [46, 75] as const,
    primary: { x: 0.79, y: 0.715, width: 0.17, height: 0.27 },
    fallback: { x: 0.77, y: 0.64, width: 0.23, height: 0.36 },
  },
];

function compactValueFromText(
  text: string,
  range: readonly [number, number],
  allowInference = false,
) {
  const digits = text.replace(/\D/g, "");
  for (let start = 0; start < digits.length; start += 1) {
    for (const length of [2, 1]) {
      const value = Number(digits.slice(start, start + length));
      if (value >= range[0] && value <= range[1]) return value;
    }
  }
  if (allowInference && range[0] === 31 && digits === "1") return 41;
  if (
    allowInference &&
    range[0] === 46 &&
    (digits === "7" || digits === "77")
  ) {
    return 71;
  }
  return null;
}

async function recognizeCompactCell(
  source: HTMLCanvasElement,
  rectangle: CompactRectangle,
  crop: { x: number; y: number; width: number; height: number },
  range: readonly [number, number],
  worker: OcrWorker,
  observedDigits: Set<string>,
  binarize = true,
  allowInference = false,
) {
  const target = makeCanvas(250, 200);
  if (!target) return null;
  target.context.drawImage(
    source,
    rectangle.x + rectangle.width * crop.x,
    rectangle.y + rectangle.height * crop.y,
    rectangle.width * crop.width,
    rectangle.height * crop.height,
    0,
    0,
    target.canvas.width,
    target.canvas.height,
  );
      if (binarize) {
        binarizeNumbers(target.canvas, target.context, { luminance: 125, chroma: 48 });
      }
  const result = await worker.recognize(
    target.canvas,
    {},
    { blocks: false, tsv: false, text: true },
  );
  observedDigits.add((result.data.text ?? "").replace(/\D/g, ""));
  return compactValueFromText(
    result.data.text ?? "",
    range,
    allowInference,
  );
}

async function recognizeCompactCards(
  source: HTMLCanvasElement,
  rectangles: CompactRectangle[],
  worker: OcrWorker,
  fileName: string,
  pageNumber: number,
) {
  if (!rectangles.length) return [];
  await worker.setParameters({
    tessedit_char_whitelist: "0123456789",
    tessedit_pageseg_mode: "8",
    preserve_interword_spaces: "1",
  });
  const detected: DetectedGrid[] = [];
  for (const rectangle of rectangles) {
    const grid: number[] = [];
    for (const cell of compactCellPositions) {
      const observedDigits = new Set<string>();
      let value = await recognizeCompactCell(
        source,
        rectangle,
        cell.primary,
        cell.range,
        worker,
        observedDigits,
      );
      if (value === null) {
        value = await recognizeCompactCell(
          source,
          rectangle,
          cell.fallback,
          cell.range,
          worker,
          observedDigits,
        );
      }
      if (value === null) {
        value = await recognizeCompactCell(
          source,
          rectangle,
          cell.primary,
          cell.range,
          worker,
          observedDigits,
          false,
        );
      }
      if (value === null) {
        value = await recognizeCompactCell(
          source,
          rectangle,
          cell.fallback,
          cell.range,
          worker,
          observedDigits,
          false,
          true,
        );
      }
      if (value === null) {
        value = await recognizeCompactCell(
          source,
          rectangle,
          cell.primary,
          cell.range,
          worker,
          observedDigits,
          true,
          true,
        );
      }
      if (
        value === null &&
        cell.range[0] === 31 &&
        observedDigits.has("1")
      ) {
        value = 41;
      }
      if (
        value === null &&
        cell.range[0] === 46 &&
        (observedDigits.has("7") || observedDigits.has("77"))
      ) {
        value = 71;
      }
      grid.push(value ?? -1);
    }
    if (
      grid.some((value) => value < 1 || value > 75) ||
      new Set(grid).size !== grid.length
    ) {
      continue;
    }
    detected.push({
      grid,
      x: rectangle.x + rectangle.width / 2,
      y: source.height - rectangle.y,
      score: rectangle.score,
      rowIds: [],
    });
  }
  await worker.setParameters({
    tessedit_char_whitelist: "0123456789",
    tessedit_pageseg_mode: "11",
    preserve_interword_spaces: "1",
  });
  return cardsFromDetectedGrids(detected, fileName, pageNumber);
}

async function recognizeSpecialSheetRegions(
  source: HTMLCanvasElement,
  rectangles: CompactRectangle[],
  worker: OcrWorker,
  fileName: string,
  pageNumber: number,
  minimumTokenHeight = 0.03,
) {
  const cards: BingoCard[] = [];
  await worker.setParameters({
    tessedit_char_whitelist: "0123456789",
    tessedit_pageseg_mode: "11",
    preserve_interword_spaces: "1",
  });
  for (const [regionIndex, rectangle] of rectangles.entries()) {
    const scale = Math.min(3, Math.max(1, 900 / rectangle.width));
    const crop = makeCanvas(
      Math.round(rectangle.width * scale),
      Math.round(rectangle.height * scale),
    );
    if (!crop) continue;
    crop.context.drawImage(
      source,
      rectangle.x,
      rectangle.y,
      rectangle.width,
      rectangle.height,
      0,
      0,
      crop.canvas.width,
      crop.canvas.height,
    );
    const readRegion = async () => {
      const result = await worker.recognize(
        crop.canvas,
        {},
        { blocks: true, tsv: true, text: true },
      );
      const textTokens = result.data.tsv
        ? tokensFromTsv(result.data.tsv, crop.canvas.height).filter(
            (token) => token.height >= crop.canvas.height * minimumTokenHeight,
          )
        : [];
      const symbolTokens = result.data.blocks?.length
        ? positionedNumbersFromOcrBlocks(result.data.blocks, crop.canvas.height)
        : [];
      const tokens = [
        ...textTokens,
        ...symbolTokens.filter((candidate) =>
          !textTokens.some((token) =>
            token.value === candidate.value &&
            Math.abs(token.x - candidate.x) < Math.max(8, token.width * 0.45) &&
            Math.abs(token.y - candidate.y) < Math.max(8, token.height * 0.45),
          ),
        ),
      ];
      const grids = tokens.length >= 5
        ? detectSpecialCardGrids(tokens).filter(
            (grid) => grid.layout?.type !== "classic-5x5",
          )
        : [];
      return { tokens, grids };
    };
    // Preserve the scan's original grayscale first. Hard thresholding can
    // erase thin digits and turn (for example) a printed 41 into 31.
    let { tokens, grids } = await readRegion();
    if (!grids.length) {
      binarizeNumbers(crop.canvas, crop.context, { luminance: 165, chroma: 72 });
      const cleaned = await readRegion();
      tokens = [...tokens, ...cleaned.tokens];
      grids = cleaned.grids;
    }
    if (!grids.length) continue;
    const detected = cardsFromDetectedGrids(grids, fileName, pageNumber);
    detected.forEach((card, index) => {
      const name = card.layout?.name ?? "forma";
      const form = name
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]+/gi, "-")
        .replace(/^-|-$/g, "")
        .toLowerCase();
      cards.push({
        ...card,
        number: `${fileName.replace(/\.[^.]+$/i, "")}-p${pageNumber}-r${regionIndex + 1}-c${index + 1}-${form}`,
      });
    });
  }
  await worker.setParameters({
    tessedit_char_whitelist: "0123456789",
    tessedit_pageseg_mode: "11",
    preserve_interword_spaces: "1",
  });
  return cards;
}

async function recognizeSpecialCardsByCell(
  source: HTMLCanvasElement,
  rectangles: CompactRectangle[],
  worker: OcrWorker,
  fileName: string,
  pageNumber: number,
) {
  const detected: DetectedGrid[] = [];
  await worker.setParameters({
    tessedit_char_whitelist: "0123456789",
    tessedit_pageseg_mode: "8",
    preserve_interword_spaces: "1",
  });
  for (const [regionIndex, rectangle] of rectangles.entries()) {
    const cellWidth = rectangle.width / 5;
    const cellHeight = rectangle.height / 5;
    // Read one printed number at a time. Page-level OCR joins touching digits
    // (e.g. 9, 22, 36, 50, 73 → "9122365073"), while a padded cell crop keeps
    // the individual value legible even through box borders and watermarks.
    const side = Math.max(24, Math.round(Math.min(cellWidth * 0.95, cellHeight * 1.3)));
    const matrix: number[][] = [];
    for (let row = 0; row < 5; row += 1) {
      const values: number[] = [];
      for (let column = 0; column < 5; column += 1) {
        const centerX = rectangle.x + (column + 0.5) * cellWidth;
        const centerY = rectangle.y + (row + 0.5) * cellHeight;
        const crop = makeCanvas(220, 220);
        if (!crop) {
          values.push(0);
          continue;
        }
        crop.context.drawImage(
          source,
          Math.max(0, Math.round(centerX - side / 2)),
          Math.max(0, Math.round(centerY - side / 2)),
          side,
          side,
          0,
          0,
          crop.canvas.width,
          crop.canvas.height,
        );
        binarizeNumbers(crop.canvas, crop.context, { luminance: 130, chroma: 78 });
        const result = await worker.recognize(
          crop.canvas,
          {},
          { blocks: false, tsv: false, text: true },
        );
        const digits = (result.data.text.match(/\d+/g) ?? []).join("");
        let value = 0;
        if (digits.length >= 3 && digits[0] !== "9") {
          const firstTwo = Number(digits.slice(0, 2));
          if (firstTwo >= 1 && firstTwo <= 75) value = firstTwo;
        }
        if (!value) {
          const matches = digits.match(/(?:[1-9]|[1-7]\d)/g) ?? [];
          value = matches.map(Number).find((candidate) => candidate >= 1 && candidate <= 75) ?? 0;
        }
        values.push(value);
      }
      matrix.push(values);
    }

    const layoutName = specialLayoutNameForCellRows(matrix);
    if (!layoutName) continue;
    const definition = specialCardDefinitions.find((candidate) => candidate.layout.name === layoutName);
    if (!definition) continue;

    const observedRows = matrix
      .map((row) => row.map((value, column) => ({ value, column })).filter(({ value }) => value > 0))
      .filter((row) => row.length);
    const expectedRows = [...new Set(definition.layout.cells.map((cell) => cell.row))].sort((a, b) => a - b);
    const free = new Set(definition.freeIndexes ?? []);
    const usedByRow = new Map<number, Set<number>>();
    const grid = definition.layout.cells.map((cell, cellIndex) => {
      if (free.has(cellIndex)) return 0;
      const rowRank = expectedRows.indexOf(cell.row);
      const row = observedRows[rowRank] ?? [];
      const used = usedByRow.get(rowRank) ?? new Set<number>();
      const available = row
        .map((candidate, index) => ({ ...candidate, index, distance: Math.abs(candidate.column - cell.column) }))
        .filter((candidate) => candidate.distance <= 1 && !used.has(candidate.index))
        .sort((a, b) => a.distance - b.distance)[0];
      if (!available) return 0;
      used.add(available.index);
      usedByRow.set(rowRank, used);
      return available.value;
    });
    const values = grid.filter((value) => value > 0);
    const duplicateValues = new Set(values).size !== values.length;
    const expectedCount = definition.rowLengths.reduce((sum, count) => sum + count, 0);
    const missingValues = values.length < expectedCount;
    detected.push({
      grid,
      x: rectangle.x + rectangle.width / 2,
      y: source.height - rectangle.y,
      score: 24 + values.length,
      rowIds: [`special-cell:${regionIndex}`],
      layout: definition.layout,
      reviewNotes: [
        "Verifica los números de esta forma antes de confirmar la importación.",
        ...(missingValues ? ["Faltan números que no se pudieron leer automáticamente."] : []),
        ...(duplicateValues ? ["Se detectaron números repetidos; corrige las casillas antes de jugar."] : []),
      ],
    });
    // Keep the per-card layout in the grid metadata; cardsFromDetectedGrids
    // assigns a stable image/PDF identifier when no printed ID is found.
  }
  await worker.setParameters({
    tessedit_char_whitelist: "0123456789",
    tessedit_pageseg_mode: "11",
    preserve_interword_spaces: "1",
  });
  return cardsFromDetectedGrids(detected, fileName, pageNumber);
}

const supplierAdditionalSheetForms = [
  "Avión", "Flecha", "Espada", "Pesa", "Rombo", "Bomba",
] as const;
const geometricAdditionalSheetForms = [
  "Sonrisa", "Mini O", "Perrito", "Cruz", "Más", "Martillo",
] as const;
const classicAdditionalSheetOrder = [
  { label: "linea", aliases: ["linea", "linea de 5 numeros"], name: "Línea de 5 números" },
  { label: "loco", aliases: ["loco", "llena el loco"], name: "Llena el loco (11 números)" },
  { label: "echeleche", aliases: ["eche leche", "eche leche llenalo"], name: "Eche leche (7 números)" },
  { label: "bombombum", aliases: ["bombombum", "bom bom bum", "bombombum llenalo"], name: "Bom bom bum (8 números)" },
  { label: "kekekeke", aliases: ["kekekeke", "keke keke", "keke keke llenalo"], name: "Keke Keke (6 números)" },
  { label: "yapa", aliases: ["yapa"], name: "Yapa 3×3" },
] as const;

export function additionalSheetRowBands(formOrder: readonly string[] | null) {
  const normalized = (formOrder ?? []).map(normalizeOcrLabel);
  const classicSheet = normalized.includes(normalizeOcrLabel("Línea de 5 números"));
  const supplierSheet = normalized.includes(normalizeOcrLabel("Avión"));
  const geometricSheet = normalized.includes(normalizeOcrLabel("Sonrisa"));
  if (classicSheet) {
    // Classic ADIY sheets place the six games in three horizontal bands.
    // The middle games (Eche leche / Bombombum) extend well below their
    // titles; a 0.16-height crop clipped their lower numbers and made valid
    // cards look incomplete. Keep each crop inside its own row while
    // covering the full printed shapes, regardless of the supplier name.
    return [
      // These start at the printed number area, not at the title/header.
      // Earlier offsets began below the first line of numbers and cut the
      // bottom of the last row, producing partial Linea/Loco tickets.
      { y: 0.18, height: 0.245 },
      { y: 0.465, height: 0.22 },
      { y: 0.72, height: 0.245 },
    ] as const;
  }
  if (supplierSheet) {
    // The Avión/Flecha/Espada/Pesa/Rombo/Bomba print has three large,
    // evenly spaced boxes. Their numbers sit much lower on the page than the
    // headline, so don't reuse header-relative or classic-template offsets.
    return [
      { y: 0.17, height: 0.21 },
      { y: 0.47, height: 0.21 },
      { y: 0.73, height: 0.245 },
    ] as const;
  }
  if (geometricSheet) {
    // Sonrisa/Mini O/Perrito/Cruz/Más/Martillo have a shorter header and
    // their upper numbers begin above the generic additional-sheet crop.
    return [
      { y: 0.19, height: 0.2 },
      { y: 0.455, height: 0.21 },
      // The bottom row begins at ~75% of the page. Starting at 69% included
      // too much blank area above the cards and clipped their last row.
      { y: 0.75, height: 0.22 },
    ] as const;
  }
  // Preserve the geometry used by the other established additional-sheet
  // family and by pages whose heading does not identify a known template.
  return [
    { y: 0.24, height: 0.22 },
    { y: 0.5, height: 0.18 },
    { y: 0.72, height: 0.2 },
  ] as const;
}

/**
 * Centers of the printed values in the six geometric additional-game panels.
 * These are relative to each panel's cropped body, not to a regular 5×5
 * grid: the print layouts have uneven row spacing (and some irregular
 * columns), so deriving positions from the abstract card cells shifts OCR
 * values into adjacent cells.
 */
export function additionalSheetCellCenters(layoutName: string): Array<[number, number]> | null {
  const centers: Record<string, Array<[number, number]>> = {
    Sonrisa: [[.30,.175],[.70,.175],[.10,.585],[.90,.585],[.30,.785],[.50,.785],[.69,.785]],
    // On the printed sheet, the center date/serial sits between rows two and
    // three; using a regular 3×3 vertical grid sampled that text instead of
    // the ball values and left Mini O incomplete.
    "Mini O": [[.29,.175],[.52,.175],[.72,.175],[.29,.50],[.72,.50],[.29,.65],[.52,.65],[.713,.65]],
    Perrito: [[.16,.31],[.34,.31],[.29,.50],[.70,.50],[.29,.71],[.49,.71],[.70,.71],[.29,.90],[.70,.90]],
    Cruz: [[.52,.10],[.10,.30],[.29,.30],[.52,.30],[.71,.30],[.90,.30],[.52,.60],[.52,.79]],
    Más: [[.50,.15],[.50,.315],[.07,.51],[.28,.51],[.70,.51],[.89,.51],[.50,.72],[.50,.89]],
    // Martillo's first ball (47) is in the upper-right corner; the second
    // (45) is centered below it. The swapped centers caused 47 to be read
    // from watermark/date content and left most Martillo cards unresolved.
    Martillo: [[.79,.14],[.52,.32],[.13,.50],[.34,.50],[.70,.50],[.13,.70],[.34,.70],[.91,.90]],
  };
  return centers[layoutName] ?? null;
}

export function normalizedCellCenter(row: number, column: number, rows: number, columns: number): [number, number] {
  return [
    Number(((column + 0.5) / Math.max(columns, 1)).toFixed(4)),
    Number((rows === 3 ? (row === 1 ? 0.5 : row === 0 ? 0.2 : 0.8) : (row + 0.5) / Math.max(rows, 1)).toFixed(4)),
  ];
}

export function additionalOcrCellCenter(
  layoutName: string,
  row: number,
  column: number,
  rows: number,
  columns: number,
): [number, number] {
  // The ADIY sheet prints Eche Leche and Bombombum as two centered blocks;
  // Yapa is three horizontal rows. The catalog's abstract cell coordinates
  // do not reflect the physical spacing in these compact printed shapes.
  if (layoutName === "Eche leche (7 números)") {
    // ADIY-3 has a wide gap in its 4+3 layout: the top row is split into two
    // pairs around the date/serial, while the lower three are centered.
    const x = row === 0 ? [0.11, 0.31, 0.71, 0.91][column] : [0.21, 0.51, 0.82][column];
    return [x ?? 0.5, row === 0 ? 0.30 : 0.60];
  }
  if (layoutName === "Keke Keke (6 números)") {
    // ADIY-5 is a six-circle hexagon: the middle pair is inset toward the
    // centre, unlike the outer pairs above and below it.
    const x = row === 1
      ? (column === 0 ? 0.30 : 0.70)
      : (column === 0 ? 0.105 : 0.895);
    return [x, [0.17, 0.49, 0.83][row] ?? 0.5];
  }
  if (layoutName === "Bom bom bum (8 números)") {
    // Four diamonds form each of two separated 2×2 clusters, with the
    // serial/date gap between clusters.
    return [[0.10, 0.29, 0.70, 0.87][column] ?? 0.5, row === 0 ? 0.30 : 0.59];
  }
  if (layoutName === "Yapa 3×3") {
    return [([0.10, 0.50, 0.885][column] ?? 0.5), ([0.17, 0.49, 0.83][row] ?? 0.5)];
  }
  if (layoutName === "Línea de 5 números") {
    return [Number((0.1 + column * 0.2).toFixed(4)), [0.14, 0.30, 0.47, 0.65, 0.8][row] ?? 0.5];
  }
  if (layoutName.startsWith("Llena el loco")) {
    return [Number((0.1 + column * 0.2).toFixed(4)), [0.14, 0.30, 0.47, 0.63, 0.8][row] ?? 0.5];
  }
  return normalizedCellCenter(row, column, rows, columns);
}

function normalizeOcrLabel(text: string) {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "");
}

/** Distinguishes the two six-card additional-sheet families from their masthead list. */
export function additionalFormOrderForHeading(text: string): readonly string[] | null {
  const label = normalizeOcrLabel(text);
  const countMatches = (forms: readonly string[]) => forms.filter((form) =>
    label.includes(normalizeOcrLabel(form)),
  ).length;
  const supplierMatches = countMatches(supplierAdditionalSheetForms);
  const geometricMatches = countMatches(geometricAdditionalSheetForms);
  const classicMatches = classicAdditionalSheetOrder.filter(({ aliases }) =>
    aliases.some((alias) => label.includes(normalizeOcrLabel(alias))),
  ).length;
  // This supplier identifies this exact six-form family with ADIY-1…ADIY-6.
  // Unlike the general ADIS code, it is sufficient evidence on its own: the
  // OCR header can lose every game title while retaining the high-contrast
  // ADIY ticket marker. Assigning the fixed order prevents a partial text
  // layer from turning Eche, Bombombum, Keke or Yapa into Línea/Loco.
  if (/\badiy\s*[-#]?\s*[1-6]\b/i.test(text)) {
    return classicAdditionalSheetOrder.map(({ name }) => name);
  }
  const hasClassicMasthead = /hoja\s+de\s+adicional|hojadeadicional|adiy\s*[-#]?\s*1/i.test(text);
  if ((classicMatches >= 3 || (hasClassicMasthead && classicMatches >= 1)) &&
    classicMatches > supplierMatches && classicMatches > geometricMatches) {
    return classicAdditionalSheetOrder.map(({ name }) => name);
  }
  if (supplierMatches >= 2 && supplierMatches > geometricMatches) return supplierAdditionalSheetForms;
  if (geometricMatches >= 2 && geometricMatches > supplierMatches) return geometricAdditionalSheetForms;
  return null;
}

/**
 * A list of game names can appear as a promotion on a traditional 5×5 page.
 * Use it to classify a sheet only when OCR also sees its own masthead or an
 * ADIS ticket identifier; otherwise the regular grid geometry takes priority.
 */
export function additionalFormOrderForDedicatedHeading(text: string): readonly string[] | null {
  const explicitAdditionalSheet = isDedicatedAdditionalSheetHeading(text) ||
    /\bad[i1l][sy]?[\s-]*\d\s*#?\s*\d{4,}/i.test(text);
  return explicitAdditionalSheet ? additionalFormOrderForHeading(text) : null;
}

export function specialCellRelativePosition(
  row: number,
  column: number,
  rows: number,
  columns: number,
): [number, number] {
  return [
    Number((0.1 + (column + (5 - columns) / 2) * 0.2).toFixed(4)),
    Number((0.1 + (row + (5 - rows) / 2) * 0.2).toFixed(4)),
  ];
}

function expectedFormFromLabel(text: string, definitions: SpecialCardDefinition[]) {
  const label = normalizeOcrLabel(text);
  const known = [...supplierAdditionalSheetForms, ...geometricAdditionalSheetForms].find((name) =>
    label.includes(normalizeOcrLabel(name)),
  );
  if (known) return definitions.find((definition) => definition.layout.name === known);
  const classic = classicAdditionalSheetOrder.find(({ aliases }) =>
    aliases.some((alias) => label.includes(normalizeOcrLabel(alias))),
  );
  if (classic) return definitions.find((definition) => definition.layout.name === classic.name);
  const adiyIndex = label.match(/adiy([1-6])/i)?.[1];
  if (adiyIndex) {
    const name = classicAdditionalSheetOrder[Number(adiyIndex) - 1]?.name;
    return definitions.find((definition) => definition.layout.name === name);
  }
  const numericLabel = label.match(/(?:forma(?:adicional)?|numero)?(?:adicional)?#?([134579])(?:\D|$)/);
  if (!numericLabel) return undefined;
  return definitions.find((definition) =>
    normalizeOcrLabel(definition.layout.name).includes(`#${numericLabel[1]}`) ||
    normalizeOcrLabel(definition.layout.name).endsWith(numericLabel[1]),
  );
}

/**
 * A printed masthead identifies the six games and their fixed reading order.
 * Prefer that explicit page-level evidence over a noisy per-card OCR caption,
 * which can mistake a watermark or a neighboring word for another game name.
 */
export function additionalFormNameForRegion(
  labelText: string,
  formOrder: readonly string[] | null,
  regionIndex: number,
) {
  return formOrder?.[regionIndex] ?? expectedFormFromLabel(labelText, specialCardDefinitions)?.layout.name;
}

export interface PositionedOcrNumber {
  value: number;
  x: number;
  y: number;
  confidence: number;
}

export interface AssignedOcrCell {
  value: number;
  confidence: number;
  uncertain?: boolean;
}

export function reconcileOcrReadings(readings: AssignedOcrCell[]) {
  const valid = readings.filter(({ value }) => value > 0);
  if (!valid.length) return { value: 0, confidence: 0, uncertain: false };
  const votes = new Map<number, AssignedOcrCell[]>();
  valid.forEach((reading) => votes.set(reading.value, [...(votes.get(reading.value) ?? []), reading]));
  const ranked = [...votes.entries()].sort((left, right) =>
    right[1].length - left[1].length ||
    Math.max(...right[1].map(({ confidence }) => confidence)) - Math.max(...left[1].map(({ confidence }) => confidence)),
  );
  const [value, agreeing] = ranked[0];
  const strongestConflict = ranked.slice(1).flatMap(([, group]) => group)
    .some(({ confidence }) => confidence >= 45);
  return {
    value,
    confidence: Math.max(...agreeing.map(({ confidence }) => confidence)),
    uncertain: agreeing.length < 2 || strongestConflict,
  };
}

/** Two strong, independently preprocessed readings settle a number-sheet cell. */
export function reconcileNumberCellReadings(readings: AssignedOcrCell[]) {
  const result = reconcileOcrReadings(readings);
  const confirmations = readings.filter((item) => item.value === result.value && item.confidence >= 65);
  return confirmations.length >= 2 ? { ...result, uncertain: false } : result;
}

/** Assigns cropped-page OCR words to known sparse-form cells, one-to-one. */
export function assignOcrNumbersToCardCellsWithConfidence(
  candidates: PositionedOcrNumber[],
  positions: Array<[number, number]>,
) {
  const matches = candidates.flatMap((candidate, tokenIndex) => {
    if (
      !Number.isInteger(candidate.value) ||
      candidate.value < 1 ||
      candidate.value > 75 ||
      !Number.isFinite(candidate.confidence) ||
      candidate.confidence < 20
    ) return [];
    return positions.map(([x, y], cellIndex) => ({
      tokenIndex,
      cellIndex,
      distance: Math.hypot((candidate.x - x) / 0.2, (candidate.y - y) / 0.2),
      confidence: candidate.confidence,
    })).filter((match) => match.distance <= 0.58);
  }).sort((left, right) => left.distance - right.distance || right.confidence - left.confidence);
  const values: AssignedOcrCell[] = Array.from({ length: positions.length }, () => ({ value: 0, confidence: 0 }));
  const usedTokens = new Set<number>();
  const usedCells = new Set<number>();
  for (const match of matches) {
    if (usedTokens.has(match.tokenIndex) || usedCells.has(match.cellIndex)) continue;
    values[match.cellIndex] = {
      value: candidates[match.tokenIndex].value,
      confidence: match.confidence,
    };
    usedTokens.add(match.tokenIndex);
    usedCells.add(match.cellIndex);
  }
  return values;
}

export function assignOcrNumbersToCardCells(
  candidates: PositionedOcrNumber[],
  positions: Array<[number, number]>,
) {
  return assignOcrNumbersToCardCellsWithConfidence(candidates, positions).map(({ value }) => value);
}

/** Additional-form batch OCR gets a per-cell confirmation for short or weak reads. */
export function shouldRetryBatchedCardCell(
  kind: "additional" | "number" | "line-loco",
  value: number,
  confidence: number,
) {
  if (!Number.isInteger(value) || value < 1 || value > 75) return true;
  if (value < 10) return true;
  // Additional sheets have a watermark, irregular geometry and no B-I-N-G-O
  // column range to catch an adjacent value. Require a stronger batch OCR
  // result before skipping the isolated-cell reader.
  if (kind === "additional" || kind === "line-loco") return confidence < 90;
  return confidence < 50;
}

async function recognizeAnchoredSheetCards(
  source: HTMLCanvasElement,
  worker: OcrWorker,
  fileName: string,
  pageNumber: number,
  kind: "additional" | "number" | "line-loco",
  additionalFormOrder: readonly string[] | null = null,
  detectedNumberGrids: GridRectangle[] = [],
) {
  const cards: BingoCard[] = [];
  const normalizeRect = (x: number, y: number, width: number, height: number) => ({
    x: source.width * x, y: source.height * y,
    width: source.width * width, height: source.height * height,
  });
  const readText = async (rect: ReturnType<typeof normalizeRect>, whitelist: string) => {
    const crop = makeCanvas(rect.width * 2, rect.height * 2);
    if (!crop) return "";
    crop.context.drawImage(source, rect.x, rect.y, rect.width, rect.height,
      0, 0, crop.canvas.width, crop.canvas.height);
    await worker.setParameters({
      tessedit_char_whitelist: whitelist,
      tessedit_pageseg_mode: "11",
      preserve_interword_spaces: "1",
    });
    const result = await worker.recognize(crop.canvas, {}, { blocks: false, tsv: false, text: true });
    return result.data.text ?? "";
  };
  const readNumber = async (
    x: number,
    y: number,
    size: number,
    options: {
      allowedRange?: [number, number];
      preferGrayscale?: boolean;
      verifyShortRead?: boolean;
      aggressive?: boolean;
      cellSize?: [number, number];
    } = {},
  ) => {
    if (options.cellSize) {
      // A printed bingo cell contains a *number*, not a single character.
      // PSM 10 truncates 14/24/41/59/75 to 1/2/4/5/7 on these scans.
      // Crop the full rectangular cell, excluding its border, and read it as
      // one text line. Keep the column range as a check, never invent digits.
      const [cellWidth, cellHeight] = options.cellSize;
      const [minimum, maximum] = options.allowedRange ?? [1, 75];
      const readCell = async (psm: "7" | "8" | "13", threshold?: number): Promise<AssignedOcrCell> => {
        const width = Math.max(1, cellWidth * 0.82);
        const height = Math.max(1, cellHeight * 0.78);
        const crop = makeCanvas(width * 3, height * 3);
        if (!crop) return { value: 0, confidence: 0 };
        crop.context.drawImage(source,
          source.width * x - width / 2, source.height * y - height / 2,
          width, height, 0, 0, crop.canvas.width, crop.canvas.height);
        if (threshold) binarizeNumbers(crop.canvas, crop.context, { luminance: threshold, chroma: 100 });
        await worker.setParameters({ tessedit_char_whitelist: "0123456789", tessedit_pageseg_mode: psm, preserve_interword_spaces: "1" });
        const result = await worker.recognize(crop.canvas, {}, { blocks: false, tsv: false, text: true });
        const text = result.data.text.trim();
        const value = /^\d{1,2}$/.test(text) ? Number(text) : 0;
        return { value: value >= minimum && value <= maximum ? value : 0, confidence: result.data.confidence ?? 0 };
      };
      const first = await readCell("8", 125);
      const second = await readCell("7");
      if (first.value && first.value === second.value && first.confidence >= 65) {
        return { value: first.value, confidence: Math.max(first.confidence, second.confidence) };
      }
      const third = await readCell("13", 115);
      const readings = [first, second, third];
      const reconciled = reconcileNumberCellReadings(readings);
      return { ...reconciled, uncertain: reconciled.uncertain ||
        (reconciled.value > 0 && reconciled.value < 10 && readings.filter((item) => item.value === reconciled.value).length < 3) };
    }
    const side = Math.min(size, source.width * 0.095, source.height * 0.055);
    const [minimum, maximum] = options.allowedRange ?? [1, 75];
    const recognize = async (
      cropSide: number,
      threshold: boolean,
      psm: "8" | "10" | "13",
      verticalOffset = 0,
    ): Promise<AssignedOcrCell> => {
      const crop = makeCanvas(cropSide * 2, cropSide * 2);
      if (!crop) return { value: 0, confidence: 0 };
      crop.context.drawImage(source,
        Math.max(0, source.width * x - cropSide / 2),
        Math.max(0, source.height * (y + verticalOffset) - cropSide / 2),
        cropSide, cropSide, 0, 0, crop.canvas.width, crop.canvas.height);
      if (threshold) binarizeNumbers(crop.canvas, crop.context, { luminance: 165, chroma: 78 });
      await worker.setParameters({
        tessedit_char_whitelist: "0123456789",
        tessedit_pageseg_mode: psm,
        preserve_interword_spaces: "1",
      });
      const result = await worker.recognize(crop.canvas, {}, { blocks: false, tsv: false, text: true });
      const digits = (result.data.text.match(/\d+/g) ?? []).join("");
      const value = Number(digits.length > 2 ? digits.slice(0, 2) : digits);
      return value >= minimum && value <= maximum
        ? { value, confidence: result.data.confidence ?? 0 }
        : { value: 0, confidence: result.data.confidence ?? 0 };
    };
    // Keep the original scan texture for digit reading: binarization can turn
    // a 6 into a 5 on watermarked sheets. Number-form cards also have strict
    // B-I-N-G-O column ranges, which let us retry only genuinely suspicious
    // readings instead of adding another OCR pass to every cell.
    // Printed additional games have watermarks behind the digits. Preserve
    // grayscale first for those cells; thresholding remains a retry. Number
    // sheets keep the range-constrained threshold pass as their first read.
    const first = await recognize(
      side,
      Boolean(options.allowedRange && !options.preferGrayscale),
      "10",
    );
    if (first.value && first.confidence >= 85 &&
      !(options.verifyShortRead && first.value < 10)) return first;
    // Retry only weak or unreadable cells. Readings that agree across render
    // modes can be accepted; conflicting plausible digits remain reviewable.
    const retrySide = Math.min(side * 1.28, source.width * 0.11, source.height * 0.075);
    const grayscaleRetry = await recognize(retrySide, false, "10", 0.003);
    if (first.value && first.value === grayscaleRetry.value &&
      !(options.verifyShortRead && first.value < 10)) {
      return { value: first.value, confidence: Math.max(first.confidence, grayscaleRetry.confidence) };
    }
    if (grayscaleRetry.value && grayscaleRetry.confidence >= 75 &&
      !(options.verifyShortRead && grayscaleRetry.value < 10)) {
      return {
        ...grayscaleRetry,
        uncertain: Boolean(first.value && first.confidence >= 45 && first.value !== grayscaleRetry.value),
      };
    }
    const thresholdRetry = await recognize(retrySide, true, "13", 0.003);
    // Sparse additional forms have generous whitespace around each printed
    // value. A single-word pass on the unmodified crop often recovers digits
    // that thresholding loses behind the supplier's gray watermark. Keep this
    // extra attempt exclusive to additional forms.
    const wordRetry = options.aggressive
      ? await recognize(retrySide, false, "8")
      : undefined;
    // A last isolated-character pass uses a slightly shifted crop. It is
    // deliberately reserved for cells that the earlier passes could not
    // settle, so additional sheets get more recovery power without slowing
    // ordinary 5×5 or number-sheet imports.
    const offsetRetry = await recognize(retrySide, true, "8", -0.003);
    const readings = [first, grayscaleRetry, thresholdRetry, offsetRetry, wordRetry]
      .filter((reading): reading is AssignedOcrCell => Boolean(reading));
    const reconciled = reconcileOcrReadings(readings);
    const matchingReads = readings
      .filter((reading) => reading.value === reconciled.value).length;
    return {
      ...reconciled,
      // A high-confidence leading digit can still be a truncated 17 -> 1.
      // Confirm short values in all three render variants or leave them for
      // the review dialog instead of silently importing the wrong ball.
      uncertain: reconciled.uncertain || Boolean(
        options.verifyShortRead && reconciled.value > 0 && reconciled.value < 10 && matchingReads < 3,
      ),
    };
  };

  const readTicketNumbers = async (
    rect: ReturnType<typeof normalizeRect>,
    positions: Array<[number, number]>,
  ) => {
    const scale = 2;
    const crop = makeCanvas(rect.width * scale, rect.height * scale);
    if (!crop) return Array.from({ length: positions.length }, () => ({ value: 0, confidence: 0 }));
    crop.context.drawImage(source, rect.x, rect.y, rect.width, rect.height,
      0, 0, crop.canvas.width, crop.canvas.height);
    await worker.setParameters({
      tessedit_char_whitelist: "0123456789",
      tessedit_pageseg_mode: "11",
      preserve_interword_spaces: "1",
    });
    const result = await worker.recognize(crop.canvas, {}, { blocks: false, tsv: true, text: false });
    const candidates: PositionedOcrNumber[] = [];
    for (const line of (result.data.tsv ?? "").split(/\r?\n/).slice(1)) {
      const columns = line.split("\t");
      if (columns.length < 12) continue;
      const text = columns.slice(11).join("\t").trim();
      const value = /^\d{1,2}$/.test(text) ? Number(text) : 0;
      const confidence = Number(columns[10]);
      const left = Number(columns[6]);
      const top = Number(columns[7]);
      const width = Number(columns[8]);
      const height = Number(columns[9]);
      if (!value || ![confidence, left, top, width, height].every(Number.isFinite)) continue;
      candidates.push({
        value,
        x: (left + width / 2) / crop.canvas.width,
        y: (top + height / 2) / crop.canvas.height,
        confidence,
      });
    }
    return assignOcrNumbersToCardCellsWithConfidence(candidates, positions);
  };

  const regions = kind === "additional"
    ? additionalSheetRowBands(additionalFormOrder)
      .flatMap(({ y, height }) => [0.045, 0.535].map((x) => normalizeRect(x, y, 0.42, height)))
    : kind === "line-loco"
      // Pages 19–24 of the Loquito supplier scan place one 5×5-shaped
      // Línea ticket on the left and one Loco ticket on the right. Their
      // boxes share a consistent two-column template, unlike the six-game
      // ADIY sheets handled by additionalSheetRowBands.
      ? [normalizeRect(0.03, 0.344, 0.442, 0.603), normalizeRect(0.53, 0.344, 0.442, 0.603)]
    : numberPatternSheetRectangles(source.width, source.height, detectedNumberGrids)
      .map((rect) => normalizeRect(rect.x / source.width, rect.y / source.height, rect.width / source.width, rect.height / source.height));
  for (const [index, rect] of regions.entries()) {
    // Numeric cards use a fixed order. Additional forms can come from two
    // different six-game sheets, so read each card's caption before falling
    // back to the game list in the masthead. Never assume every sheet starts
    // with Sonrisa: that mislabeled Avión as Sonrisa in supplier sheets.
    const numericIds = [1, 3, 5, 9];
    let regionDefinition: SpecialCardDefinition | undefined;
    if (kind === "additional") {
      const orderedName = additionalFormNameForRegion("", additionalFormOrder, index);
      regionDefinition = specialCardDefinitions.find((candidate) =>
        normalizeOcrLabel(candidate.layout.name) === normalizeOcrLabel(orderedName ?? ""),
      );
      if (!regionDefinition) {
        const labelRect = {
          ...rect,
          y: rect.y - source.height * (index >= 4 ? 0.04 : 0.025),
          height: source.height * 0.052,
        };
        const labelText = await readText(
          labelRect,
          "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyzÁÉÍÓÚÜÑáéíóúüñ0123456789",
        );
        const labelName = additionalFormNameForRegion(labelText, null, index);
        regionDefinition = specialCardDefinitions.find((candidate) =>
          normalizeOcrLabel(candidate.layout.name) === normalizeOcrLabel(labelName ?? ""),
        );
      }
    }
    const expectedName = kind === "additional"
      ? regionDefinition?.layout.name ?? additionalFormOrder?.[index]
      : kind === "line-loco"
        ? index === 0 ? "Línea de 5 números" : "Llena el loco (11 números)"
        : `Forma adicional #${numericIds[index]}`;
    const catalogDefinition = specialCardDefinitions.find((candidate) =>
      normalizeOcrLabel(candidate.layout.name) === normalizeOcrLabel(expectedName ?? ""),
    );
    const numberId = numericIds[index] as 1 | 3 | 5 | 9;
    const numberCells = kind === "number" ? numberPatternCellIndexes(numberId) : undefined;
    const lineLocoDefinition: SpecialCardDefinition | undefined = kind === "line-loco"
      ? index === 0
        ? specialCardDefinitions.find((candidate) => candidate.layout.type === "linea-5")
        : {
            // The center says “LOCO AQUÍ”; it is not a playable number.
            // Preserve the printed positions while requiring only the ten balls.
            layout: {
              ...createCardLayout("loco-11"),
              type: "loco-10",
              name: "Llena el loco (10 números)",
              manualOverride: true,
              cells: createCardLayout("loco-11").cells.filter((cell) => cell.row !== 2 || cell.column !== 2),
            },
            rowLengths: [1, 5, 0, 1, 3],
          }
      : undefined;
    const definition: SpecialCardDefinition | undefined = numberCells
      ? (() => {
          const cells = numberCells.map((cell) => ({ row: Math.floor(cell / 5), column: cell % 5 }));
          const rowLengths = Array.from({ length: 5 }, (_, row) => cells.filter((cell) => cell.row === row).length);
          return { layout: additionalLayout(`Forma ${numericIds[index]}`, cells), rowLengths };
        })()
      : lineLocoDefinition ?? regionDefinition ?? catalogDefinition ?? await (async () => {
      const labelRect = kind === "additional"
        ? { ...rect, y: rect.y - source.height * (index >= 4 ? 0.04 : 0.025), height: source.height * 0.052 }
        : normalizeRect(
            rect.x / source.width + 0.42 * 0.39,
            rect.y / source.height + 0.275 * 0.34,
            0.42 * 0.22,
            0.275 * 0.32,
          );
      const text = await readText(labelRect,
        kind === "additional"
          ? "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyzÁÉÍÓÚÜÑáéíóúüñ0123456789"
          : "#FORMAadicionalADICIONAL0123456789");
      return expectedFormFromLabel(text, specialCardDefinitions);
    })();
    if (!definition) continue;
    const layout = definition.layout;
    const matrix = Array.from({ length: 5 }, () => Array<number>(5).fill(0));
    const free = new Set(definition.freeIndexes ?? []);
    // The central print on number sheets is the form identifier, not a ball.
    if (kind === "number") {
      const centerIndex = layout.cells.findIndex((cell) => cell.row === 2 && cell.column === 2);
      if (centerIndex >= 0) free.add(centerIndex);
    }
    const activeCells = layout.cells
      .map((cell, cellIndex) => ({ ...cell, cellIndex }))
      .filter(({ cellIndex }) => !free.has(cellIndex));
    const genericCoordinates = activeCells.map(({ row, column }) =>
      additionalOcrCellCenter(layout.name, row, column, layout.rows, layout.columns),
    );
    const coordinates = kind === "line-loco"
      // These two tickets occupy actual equal-width 5×5 cells. The generic
      // sparse-form offsets shift the crop into neighboring rows on this sheet.
      ? activeCells.map(({ row, column }) => normalizedCellCenter(row, column, 5, 5))
      : kind === "additional"
      ? additionalSheetCellCenters(layout.name) ?? genericCoordinates
      : layout.cells
      .filter((_, cellIndex) => !free.has(cellIndex))
      .map((cell) => specialCellRelativePosition(cell.row, cell.column, layout.rows, layout.columns));
    const cellPositions: Array<[number, number]> = activeCells.map((_, index) =>
      (coordinates[index] as [number, number] | undefined) ?? [-1, -1],
    );
    const batchedValues = kind === "number"
      ? activeCells.map(() => ({ value: 0, confidence: 0 }))
      : await readTicketNumbers(rect, cellPositions);
    const uncertainCells = new Set<number>();
    // Number sheets print very large digits inside a full 5×5 grid. A narrow
    // crop cuts off the round strokes on 5/6/8/9 (e.g. 50 -> 00, 69 -> 09),
    // especially after CamScanner compression. Include most of the cell while
    // staying inside the row/column borders; readNumber applies a page-based
    // upper bound so neighbouring cells cannot leak into the OCR crop.
    const size = Math.min(rect.width * (kind === "number" ? 0.18 : 0.16), rect.height * 0.23);
    for (let cellIndex = 0; cellIndex < activeCells.length; cellIndex += 1) {
      const [x, y] = cellPositions[cellIndex] ?? [];
      if (x === undefined || y === undefined || x < 0 || y < 0) continue;
      const cell = activeCells[cellIndex];
      const batchedValue = batchedValues[cellIndex];
      // Number sheets require the complete two-digit value in every printed
      // cell. Batch OCR can confidently return a clipped digit, so verify
      // these cells individually even when the batch result looks plausible.
      if (kind === "additional" && !shouldRetryBatchedCardCell(kind, batchedValue.value, batchedValue.confidence)) {
        matrix[cell.row][cell.column] = batchedValue.value;
        continue;
      }
      const bingoColumnRanges: [number, number][] = [[1, 15], [16, 30], [31, 45], [46, 60], [61, 75]];
      const reading = await readNumber(rect.x / source.width + x * rect.width / source.width,
        rect.y / source.height + y * rect.height / source.height, size, kind === "number" || kind === "line-loco"
          ? { allowedRange: bingoColumnRanges[cell.column], verifyShortRead: true, cellSize: [rect.width / 5, rect.height / 5] }
          : { verifyShortRead: true, aggressive: true });
      matrix[cell.row][cell.column] = reading.value;
      if (reading.value && (reading.confidence < 50 || reading.uncertain)) uncertainCells.add(cellIndex);
    }
    const initiallyRepeated = new Map<number, number[]>();
    activeCells.forEach((cell, cellIndex) => {
      const value = matrix[cell.row][cell.column];
      if (value > 0) initiallyRepeated.set(value, [...(initiallyRepeated.get(value) ?? []), cellIndex]);
    });
    for (const indexes of initiallyRepeated.values()) {
      if (indexes.length < 2) continue;
      for (const cellIndex of indexes.slice(1)) {
        const cell = activeCells[cellIndex];
        const [x, y] = cellPositions[cellIndex];
        const bingoColumnRanges: [number, number][] = [[1, 15], [16, 30], [31, 45], [46, 60], [61, 75]];
        const retry = await readNumber(
          rect.x / source.width + x * rect.width / source.width,
          rect.y / source.height + y * rect.height / source.height,
          size,
          kind === "number" || kind === "line-loco"
            ? { allowedRange: bingoColumnRanges[cell.column], preferGrayscale: true, cellSize: [rect.width / 5, rect.height / 5] }
            : { preferGrayscale: true, aggressive: true },
        );
        const usedElsewhere = activeCells.some((other, otherIndex) =>
          otherIndex !== cellIndex && matrix[other.row][other.column] === retry.value,
        );
        const minValue = cell.column * 15 + 1;
        const maxValue = (cell.column + 1) * 15;
        const inColumnRange = (kind !== "number" && kind !== "line-loco") || (retry.value >= minValue && retry.value <= maxValue);
        if (retry.value && retry.value !== matrix[cell.row][cell.column] && !usedElsewhere && inColumnRange && retry.confidence >= 65 && !retry.uncertain) {
          matrix[cell.row][cell.column] = retry.value;
          uncertainCells.delete(cellIndex);
        } else if (retry.uncertain || (retry.value && retry.confidence < 50)) {
          uncertainCells.add(cellIndex);
        }
      }
    }
    const grid = layout.cells.map((cell, cellIndex) =>
      free.has(cellIndex) ? 0 : matrix[cell.row][cell.column] || -1,
    );
    const validCount = grid.filter((value) => value > 0).length;
    if (validCount < Math.max(3, Math.ceil(activeCells.length * 0.5))) continue;
    const playableValues = grid.filter((value) => value > 0);
    const duplicateValues = new Set(playableValues).size !== playableValues.length;
    const incomplete = validCount < activeCells.length;
    const uncertain = uncertainCells.size > 0;
    const detected: DetectedGrid = {
      grid, x: rect.x + rect.width / 2, y: source.height - rect.y,
      score: 80 + validCount, rowIds: [`anchored:${kind}:${index}`],
      layout,
      reviewNotes: incomplete || duplicateValues || uncertain ? [
        "Verifica los números de esta forma antes de confirmar la importación.",
        ...(incomplete ? ["Faltan números que no se pudieron leer automáticamente."] : []),
        ...(duplicateValues ? ["Se detectaron números repetidos; corrige las casillas antes de jugar."] : []),
        ...(uncertain ? ["Hay números con baja confianza; confirma esas casillas antes de jugar."] : []),
      ] : [],
    };
    cards.push(...cardsFromDetectedGrids([detected], fileName, pageNumber));
  }
  await worker.setParameters({ tessedit_char_whitelist: "0123456789", tessedit_pageseg_mode: "11" });
  return cards;
}

async function recognizeSabrositoCards(
  source: HTMLCanvasElement,
  rectangles: CompactRectangle[],
  worker: OcrWorker,
  fileName: string,
  pageNumber: number,
) {
  const detected: DetectedGrid[] = [];
  const ballPositions = [
    [0.17, 0.28], [0.5, 0.28], [0.83, 0.28],
    [0.17, 0.72], [0.83, 0.72],
  ] as const;
  await worker.setParameters({
    tessedit_char_whitelist: "0123456789",
    tessedit_pageseg_mode: "10",
    preserve_interword_spaces: "1",
  });
  let pageSegmentationMode = "10";
  for (const [cardIndex, rectangle] of rectangles.entries()) {
    const side = Math.max(
      24,
      Math.round(Math.min(rectangle.width * 0.23, rectangle.height * 0.46)),
    );
    const candidatesByCell: number[][] = [];
    for (const [xRatio, yRatio] of ballPositions) {
      const centerX = rectangle.x + rectangle.width * xRatio;
      const centerY = rectangle.y + rectangle.height * yRatio;
      const readBall = async (
        captureSide: number,
        threshold?: number,
        segmentationMode = "10",
      ) => {
        if (pageSegmentationMode !== segmentationMode) {
          await worker.setParameters({ tessedit_pageseg_mode: segmentationMode });
          pageSegmentationMode = segmentationMode;
        }
        const crop = makeCanvas(220, 220);
        if (!crop) return undefined;
        crop.context.drawImage(
          source,
          Math.max(0, Math.round(centerX - captureSide / 2)),
          Math.max(0, Math.round(centerY - captureSide / 2)),
          captureSide,
          captureSide,
          0,
          0,
          220,
          220,
        );
        if (threshold !== undefined) {
          binarizeNumbers(crop.canvas, crop.context, {
            luminance: threshold,
            chroma: 78,
          });
        }
        const result = await worker.recognize(
          crop.canvas,
          {},
          { blocks: false, tsv: false, text: true },
        );
        return (result.data.text.match(/\d{1,2}/g) ?? [])
          .map(Number)
          .find((candidate) => candidate >= 1 && candidate <= 75);
      };
      const firstRead = await readBall(side);
      candidatesByCell.push(firstRead === undefined ? [] : [firstRead]);
    }
    // A common scan error is reading two different balls as the same number
    // (e.g. 32 as 30). Retry both cells in a collision, not only the later
    // one: OCR may have mistaken either side of the pair. Keep the first read
    // preferred, then search for a complete, distinct five-number reading.
    const firstReadFrequency = new Map<number, number>();
    for (const [index, candidates] of candidatesByCell.entries()) {
      const value = candidates[0];
      if (value !== undefined) firstReadFrequency.set(value, (firstReadFrequency.get(value) ?? 0) + 1);
      if (value === undefined) candidatesByCell[index] = [];
    }
    for (const [index, candidates] of candidatesByCell.entries()) {
      const firstRead = candidates[0];
      if (firstRead !== undefined && (firstReadFrequency.get(firstRead) ?? 0) < 2) continue;
      const centerX = rectangle.x + rectangle.width * ballPositions[index][0];
      const centerY = rectangle.y + rectangle.height * ballPositions[index][1];
      const readBall = async (captureSide: number, threshold?: number, mode = "10") => {
        if (pageSegmentationMode !== mode) {
          await worker.setParameters({ tessedit_pageseg_mode: mode });
          pageSegmentationMode = mode;
        }
        const crop = makeCanvas(220, 220);
        if (!crop) return undefined;
        crop.context.drawImage(
          source,
          Math.max(0, Math.round(centerX - captureSide / 2)),
          Math.max(0, Math.round(centerY - captureSide / 2)),
          captureSide,
          captureSide,
          0,
          0,
          220,
          220,
        );
        if (threshold !== undefined) {
          binarizeNumbers(crop.canvas, crop.context, { luminance: threshold, chroma: 78 });
        }
        const result = await worker.recognize(crop.canvas, {}, { blocks: false, tsv: false, text: true });
        return (result.data.text.match(/\d{1,2}/g) ?? [])
          .map(Number)
          .find((candidate) => candidate >= 1 && candidate <= 75);
      };
      const retryReads = [
        () => readBall(Math.round(side * 1.22), undefined, "8"),
        () => readBall(Math.round(side * 1.22), 175, "8"),
        () => readBall(Math.round(side * 1.22), 195, "6"),
        () => readBall(side, undefined, "6"),
      ];
      for (const retry of retryReads) {
        const value = await retry();
        if (value !== undefined && !candidates.includes(value)) candidates.push(value);
      }
    }
    const selectDistinct = (index: number, selected: number[]): number[] | undefined => {
      if (index === candidatesByCell.length) return selected;
      for (const candidate of candidatesByCell[index]) {
        if (selected.includes(candidate)) continue;
        const result = selectDistinct(index + 1, [...selected, candidate]);
        if (result) return result;
      }
      return undefined;
    };
    const values = selectDistinct(0, []);
    if (!values || values.length !== 5) continue;
    detected.push({
      grid: values,
      x: rectangle.x + rectangle.width / 2,
      y: source.height - rectangle.y,
      score: rectangle.score,
      rowIds: [`sabrosito:${cardIndex}`],
      layout: createCardLayout("sabrosito-5"),
    });
  }
  await worker.setParameters({
    tessedit_char_whitelist: "0123456789",
    tessedit_pageseg_mode: "11",
    preserve_interword_spaces: "1",
  });
  return cardsFromDetectedGrids(detected, fileName, pageNumber);
}

export async function runOcrCanvas(
  canvas: HTMLCanvasElement,
  worker: OcrWorker,
  fileName: string,
  pageNumber: number,
  options: {
    forceFullPageOcr?: boolean;
    sabrositoSheet?: boolean;
    specialSheet?: boolean;
    recognizeImageHeading?: boolean;
    pagePrintedNumber?: string;
  } = {},
) {
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return [];
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  const rectangles = detectGridRectangles(
    pixels.data,
    canvas.width,
    canvas.height,
  );
  let compactRectangles: CompactRectangle[] = [];
  if (options.forceFullPageOcr) {
    compactRectangles = detectCompactRectangles(pixels.data, canvas.width, canvas.height);
  }
  let fullPageTokens: PositionedNumber[] = [];
  let pageWideCards: BingoCard[] = [];
  let headingSabrositoCards: BingoCard[] | undefined;
  let sabrositoSheet = Boolean(options.sabrositoSheet);
  let specialSheet = Boolean(options.specialSheet);
  let additionalFormOrder: readonly string[] | null = null;
  let numberSheet = false;
  // Shared with the classifier closure below; image-sheet OCR fills this in.
  let ocrHeading = "";
  let pagePrintedNumber = options.pagePrintedNumber?.trim() ?? "";
  const withPrintedNumberFallback = (cards: BingoCard[]) => {
    if (!pagePrintedNumber) return cards;
    return cards.map((card) => card.printedNumber?.trim()
      ? card
      : { ...card, printedNumber: pagePrintedNumber });
  };
  const shouldSuppressSpecialCards = () => shouldSuppressFalseSpecialCards({
    classicRectangleCount: rectangles.length,
    compactRectangleCount: compactRectangles.length,
    // Trust a full sheet title, an ordered multi-form masthead, or a
    // source-PDF sheet marker. A lone OCR word such as "adicional" in a
    // promotion is not enough to turn four regular B-I-N-G-O cards into a
    // seven-number additional game.
    explicitSpecialSheet: Boolean(
      options.specialSheet || additionalFormOrder || sabrositoSheet || numberSheet ||
      isDedicatedAdditionalSheetHeading(ocrHeading),
    ),
  });
  // Special sheets (Sabrosito, Números and additional games) are sparse and
  // often contain ten small forms. A full-page sparse OCR pass can recover all
  // of their numbers in one job; probing every mini-cell first causes hundreds
  // of serial OCR calls and makes the import appear frozen on page 1.
  if (options.forceFullPageOcr) {
    // Classify a scanned page before running page-wide OCR. Explicitly titled
    // forms have fixed, sparse regions, so a full-page OCR pass both wastes
    // minutes and tends to merge unrelated values into false candidates.
    if (options.recognizeImageHeading) {
      // Include the first row's printed ticket IDs too; some scans have a
      // damaged masthead but clear ``N°-1 #...`` labels immediately below it.
      const header = makeCanvas(canvas.width, Math.max(1, Math.round(canvas.height * 0.28)));
      if (header) {
        header.context.drawImage(canvas, 0, 0, canvas.width, header.canvas.height,
          0, 0, header.canvas.width, header.canvas.height);
        await worker.setParameters({
          tessedit_char_whitelist: "#ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789ÁÉÍÓÚÜÑáéíóúüñ",
          tessedit_pageseg_mode: "6",
          preserve_interword_spaces: "1",
        });
        const headingResult = await worker.recognize(header.canvas, {}, { blocks: false, tsv: false, text: true });
        ocrHeading = headingResult.data.text ?? "";
        pagePrintedNumber ||= printedNumberFromOcrText(ocrHeading);
      }
      sabrositoSheet ||= isSabrositoSheetHeading(ocrHeading);
      additionalFormOrder = additionalFormOrderForDedicatedHeading(ocrHeading);
      specialSheet ||= isExplicitSpecialSheetHeading(ocrHeading) || Boolean(additionalFormOrder);
      numberSheet = isNumberPatternSheetHeading(ocrHeading);
      if (shouldSuppressSpecialCards()) specialSheet = false;
      if (isLineLocoTicketSheetHeading(ocrHeading, canvas.width, canvas.height)) {
        return withPrintedNumberFallback(await recognizeAnchoredSheetCards(
          canvas,
          worker,
          fileName,
          pageNumber,
          "line-loco",
        ));
      }
      if (numberSheet) {
        return withPrintedNumberFallback(await recognizeAnchoredSheetCards(canvas, worker, fileName, pageNumber, "number", null, rectangles));
      }
      if (specialSheet && !sabrositoSheet) {
        return withPrintedNumberFallback(await recognizeAnchoredSheetCards(
          canvas,
          worker,
          fileName,
          pageNumber,
          "additional",
          additionalFormOrder,
        ));
      }
      if (sabrositoSheet) {
        headingSabrositoCards = await recognizeSabrositoCards(
          canvas,
          sabrositoFallbackRectangles(canvas.width, canvas.height),
          worker,
          fileName,
          pageNumber,
        );
        // Do not accept a one-ticket partial OCR result here: continue through
        // the page geometry pass to recover all ten, while keeping the page
        // classified as Sabrositos so generic shape OCR cannot mislabel them.
        if (headingSabrositoCards.length === 10) return withPrintedNumberFallback(headingSabrositoCards);
      }
    }
    // Normal scanned sheets usually contain four clearly framed 5×5 boards.
    // Reading the whole page as sparse text is much slower and can combine
    // nearby digits or clip a leading digit. Prefer one OCR pass per detected
    // board on these unmistakable classic pages; if even one frame is missed,
    // continue through the full-page path below as a recovery fallback.
    if (!specialSheet && !sabrositoSheet && !numberSheet && rectangles.length >= 3) {
      const framedCards = await recognizeDetectedGrids(
        canvas,
        rectangles,
        worker,
        fileName,
        pageNumber,
      );
      const classicFramedCards = removeSabrositoCardsFromClassicSheets(
        framedCards,
        rectangles.length,
      ).filter((card) => card.layout?.type === "classic-5x5");
      if (classicFramedCards.length === rectangles.length) return withPrintedNumberFallback(classicFramedCards);
    }
    const pageResult = await worker.recognize(
      canvas,
      {},
      // TSV contains the positioned numbers needed to rebuild the forms.
      // Blocks are considerably more expensive on scanned pages and are kept
      // for the regional fallback below.
      { blocks: false, tsv: true, text: true },
    );
    const pageTokens = pageResult.data.tsv
      ? tokensFromTsv(pageResult.data.tsv, canvas.height)
      : [];
    ocrHeading ||= pageResult.data.text ?? "";
    // Image imports start with a numeric whitelist so ball recognition stays
    // precise. That makes a visible "HOJA DE ADICIONAL" heading impossible
    // to recognize, however, so OCR just the top header band with letters
    // enabled. Restricting this pass to the title area is much faster and less
    // noisy than re-running OCR over every number on the full image.
    if (options.recognizeImageHeading && !isExplicitSpecialSheetHeading(ocrHeading) &&
      !isSabrositoSheetHeading(ocrHeading)) {
      const header = makeCanvas(canvas.width, Math.max(1, Math.round(canvas.height * 0.2)));
      if (header) {
        header.context.drawImage(
          canvas,
          0,
          0,
          canvas.width,
          header.canvas.height,
          0,
          0,
          header.canvas.width,
          header.canvas.height,
        );
      }
      await worker.setParameters({
        tessedit_char_whitelist: "#ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789ÁÉÍÓÚÜÑáéíóúüñ",
        tessedit_pageseg_mode: "6",
        preserve_interword_spaces: "1",
      });
      if (header) {
        const headingResult = await worker.recognize(
          header.canvas,
          {},
          { blocks: false, tsv: false, text: true },
        );
        ocrHeading = headingResult.data.text ?? "";
        pagePrintedNumber ||= printedNumberFromOcrText(ocrHeading);
      }
      await worker.setParameters({
        tessedit_char_whitelist: "0123456789",
        tessedit_pageseg_mode: "11",
        preserve_interword_spaces: "1",
      });
    }
    // Do not infer Sabrositos from generic page geometry alone. On 5×5 sheets
    // with interrupted borders, the old fixed 2×5 fallback sampled five
    // unrelated cells and presented them as valid Sabrosito tickets.
    sabrositoSheet ||= isSabrositoSheetHeading(ocrHeading);
    additionalFormOrder ??= additionalFormOrderForDedicatedHeading(ocrHeading);
    specialSheet ||= isExplicitSpecialSheetHeading(ocrHeading) || Boolean(additionalFormOrder);
    numberSheet = isNumberPatternSheetHeading(ocrHeading);
    if (shouldSuppressSpecialCards()) specialSheet = false;
    fullPageTokens = pageTokens;
    // The sparse pass can already recover a few compact cards, but it does
    // not by itself understand the row signatures of the six additional
    // forms on a sheet.  Always run the shape detector before deciding that
    // the page is complete; otherwise the first two grouped cards caused the
    // remaining forms (and many Sabrositos) to be discarded prematurely.
    const pageSpecialCards = pageTokens.length
      ? cardsFromDetectedGrids(
          detectSpecialCardGrids(pageTokens),
          fileName,
          pageNumber,
        )
      : [];
    pageWideCards = removeSabrositoCardsFromClassicSheets(mergeDetectedCards(
      pageResult.data.tsv
        ? cardsFromTokens(pageTokens, fileName, pageNumber)
        : [],
      pageSpecialCards,
    ), rectangles.length);
    if (shouldSuppressSpecialCards()) {
      // Four or more printed 5x5 boards are stronger evidence than a sparse
      // shape accidentally assembled from unrelated OCR words on the page.
      pageWideCards = pageWideCards.filter((card) => card.layout?.type === "classic-5x5");
    }
    const sabrositoGeometryCandidate = shouldProbeSabrositoGeometryFallback({
      explicitHeading: sabrositoSheet,
      explicitSpecialSheet: specialSheet || numberSheet,
      classicRectangleCount: rectangles.length,
      compactRectangleCount: compactRectangles.length,
    });
    if (
      hasCompletePageRead(pageWideCards, pageTokens.length) &&
      rectangles.length >= 2 &&
      !sabrositoGeometryCandidate
    ) return withPrintedNumberFallback(removeSabrositoCardsFromClassicSheets(
      pageWideCards,
      rectangles.length,
    ));
  }
  // A scanned page with several regular 5×5 tickets is much faster to read
  // as one sparse-text image than by OCR'ing every ticket and then every
  // missing cell. Keep the regional path as a fallback for low-quality scans.
  if (rectangles.length > 0 && !options.forceFullPageOcr) {
    const pageResult = await worker.recognize(
      canvas,
      {},
      { blocks: false, tsv: true, text: true },
    );
    const pageTokens = pageResult.data.tsv
      ? tokensFromTsv(pageResult.data.tsv, canvas.height)
      : [];
    const pageCards = mergeDetectedCards(
      pageResult.data.tsv
        ? cardsFromTokens(pageTokens, fileName, pageNumber)
        : [],
      [],
    );
    if (pageCards.length > 0) {
      const pageTypeCards = filterCardsForDetectedPageType(pageCards, {
        classicRectangleCount: rectangles.length,
        compactRectangleCount: 0,
        explicitSpecialSheet: Boolean(
          isDedicatedAdditionalSheetHeading(pageResult.data.text ?? "") ||
          isSabrositoSheetHeading(pageResult.data.text ?? "") ||
          isNumberPatternSheetHeading(pageResult.data.text ?? ""),
        ),
      });
      return withPrintedNumberFallback(removeSabrositoCardsFromClassicSheets(
        pageTypeCards,
        rectangles.length,
      ));
    }
  }
  let standardCards: BingoCard[] = [];
  if (rectangles.length) {
    standardCards = await recognizeDetectedGrids(
      canvas,
      rectangles,
      worker,
      fileName,
      pageNumber,
    );
  }
  // Compact-region OCR is intentionally limited to pages that need it. On a
  // normal scanned 5×5 sheet, probing every possible compact frame can create
  // dozens of extra OCR jobs before the page can advance. Special sheets are
  // forced by their explicit heading; otherwise we only probe compact regions
  // when the standard 5×5 detector did not recover a card.
  if (options.forceFullPageOcr || standardCards.length === 0) {
    // Run the frame detector once more on a high-contrast copy. Gray diagonal
    // watermarks can interrupt the original luminance image even though the
    // black Sabrosito borders remain clearly recoverable after binarization.
    if (!compactRectangles.length) {
      const cleaned = makeCanvas(canvas.width, canvas.height);
      if (cleaned) {
        cleaned.context.drawImage(canvas, 0, 0);
        binarizeNumbers(cleaned.canvas, cleaned.context, { luminance: 165, chroma: 72 });
        const cleanedPixels = cleaned.context.getImageData(0, 0, cleaned.canvas.width, cleaned.canvas.height);
        compactRectangles = detectCompactRectangles(
          cleanedPixels.data,
          cleaned.canvas.width,
          cleaned.canvas.height,
        );
      }
    }
  }
  const compactCards = options.forceFullPageOcr
    ? []
    : await recognizeCompactCards(
        canvas,
        compactRectangles,
        worker,
        fileName,
        pageNumber,
      );
  let regionCards = removeSabrositoCardsFromClassicSheets(
    mergeDetectedCards(standardCards, compactCards, pageWideCards),
    effectiveClassicGridCount(rectangles.length, compactRectangles.length),
  );
  if (shouldReadSpecialSheetRegions({
    forceFullPageOcr: Boolean(options.forceFullPageOcr),
    pageComplete: hasCompletePageRead(regionCards, fullPageTokens.length),
    classicRectangleCount: rectangles.length,
    compactRectangleCount: compactRectangles.length,
    explicitSpecialMarker: specialSheet,
  })) {
    // OCR each card-sized tile once. This page-geometry fallback handles
    // missing headings, split borders and watermark interruptions without
    // asking OCR to interpret the whole sheet as one 5×5 ticket.
    const sabrositoGeometryCandidate = shouldProbeSabrositoGeometryFallback({
      explicitHeading: sabrositoSheet,
      explicitSpecialSheet: specialSheet || numberSheet,
      classicRectangleCount: rectangles.length,
      compactRectangleCount: compactRectangles.length,
    });
    const sabrositoCards = sabrositoGeometryCandidate
      ? headingSabrositoCards ?? await recognizeSabrositoCards(
          canvas,
          sabrositoFallbackRectangles(canvas.width, canvas.height),
          worker,
          fileName,
          pageNumber,
        )
      : [];
    const acceptedSabrositoCards = sabrositoSheet || sabrositoGeometryCandidate || sabrositoCards.length >= 8
      ? sabrositoCards
      : [];
    const specialRectangles = numberSheet
      ? numberPatternSheetRectangles(canvas.width, canvas.height, rectangles)
      : additionalSheetRectangles(canvas.width, canvas.height, specialSheet, additionalFormOrder);
    const additionalCards = numberSheet || sabrositoSheet || sabrositoGeometryCandidate
      ? []
      : await recognizeSpecialSheetRegions(
          canvas,
          specialRectangles,
          worker,
          fileName,
          pageNumber,
          0.03,
        );
    const cellRecognizedCards = sabrositoSheet || sabrositoGeometryCandidate || (!numberSheet && additionalCards.length >= 6)
      ? []
      : await recognizeSpecialCardsByCell(
          canvas,
          specialRectangles,
          worker,
          fileName,
          pageNumber,
        );
    regionCards = sabrositoGeometryCandidate
      ? acceptedSabrositoCards
      : removeSabrositoCardsFromClassicSheets(
          removeMisclassifiedClassicCards(
            mergeDetectedCards(regionCards, acceptedSabrositoCards, additionalCards, cellRecognizedCards),
          ),
          effectiveClassicGridCount(rectangles.length, compactRectangles.length),
        );
  }
  if (shouldSuppressSpecialCards()) {
    regionCards = regionCards.filter((card) => card.layout?.type === "classic-5x5");
  }
  // Region OCR is substantially faster than a second full-page OCR pass.
  // Only run the page-wide pass when a detected region was not recovered (or
  // when the page has no card regions, as with sparse additional figures).
  // This preserves the existing fallback for incomplete scans while avoiding
  // duplicate work for clear PDF sheets.
  const standardRegionsComplete =
    rectangles.length > 0 && standardCards.length >= rectangles.length;
  const compactRegionsComplete =
    compactRectangles.length > 0 && compactCards.length >= compactRectangles.length;
  const hasCompleteRegions =
    regionCards.length > 0 &&
    (rectangles.length === 0 || standardRegionsComplete) &&
    (compactRectangles.length === 0 || compactRegionsComplete);
  // A page may contain valid-looking rectangular regions and still be a
  // sheet of Sabrositos or additional games.  In that case returning the
  // regional result early hides the sparse forms that only the full-page OCR
  // pass can assemble.  The caller sets this flag when the PDF text layer
  // identifies a special sheet (and image imports always use the same path).
  if (hasCompleteRegions && !options.forceFullPageOcr) {
    return withPrintedNumberFallback(removeSabrositoCardsFromClassicSheets(
      regionCards,
      effectiveClassicGridCount(rectangles.length, compactRectangles.length),
    ));
  }

  const result = await worker.recognize(
    canvas,
    {},
    { blocks: true, tsv: true, text: true },
  );
  const tokenCards = result.data.tsv
    ? cardsFromTokens(tokensFromTsv(result.data.tsv, canvas.height), fileName, pageNumber)
    : [];
  const specialCards = result.data.tsv
    ? cardsFromDetectedGrids(
        detectSpecialCardGrids(tokensFromTsv(result.data.tsv, canvas.height)),
        fileName,
        pageNumber,
      )
    : [];
  const blockCards = result.data.blocks?.length
    ? extractCardsFromOcrBlocks(
        result.data.blocks,
        canvas.height,
        fileName,
        pageNumber,
      )
    : [];
  const mergedDetectedCards = removeSabrositoCardsFromClassicSheets(mergeDetectedCards(
    regionCards,
    specialCards,
    blockCards,
    tokenCards,
  ), effectiveClassicGridCount(rectangles.length, compactRectangles.length));
  // The sparse token/block fallback can reconstruct familiar additional or
  // number shapes from digits printed inside ordinary 5×5 cells. Apply the
  // same page-type guard here as in the fast path, before returning *any* OCR
  // candidate. If a regular sheet's grid OCR is incomplete, don't promote
  // fragments of those boards into false special tickets.
  const detectedCards = shouldSuppressSpecialCards()
    ? mergedDetectedCards.filter((card) => card.layout?.type === "classic-5x5")
    : mergedDetectedCards;
  if (detectedCards.length) {
    return withPrintedNumberFallback(removeSabrositoCardsFromClassicSheets(
      removeMisclassifiedClassicCards(detectedCards),
      effectiveClassicGridCount(rectangles.length, compactRectangles.length),
    ));
  }
  // With repeated 5×5 frames and no trustworthy grid read, returning a sparse
  // token reconstruction would reintroduce the exact false classification
  // this geometry guard prevents. Leave the page unimported for review instead.
  if (shouldSuppressSpecialCards()) return [];
  const fallbackText = result.data.text ?? "";
  return withPrintedNumberFallback(removeSabrositoCardsFromClassicSheets(cardsFromTokens(
    numberMatches(fallbackText).map((match, index) => ({
      value: Number(match[0]),
      x: index % 5,
      y: -Math.floor(index / 5),
      width: 1,
      height: 1,
      order: index,
    })),
    fileName,
    pageNumber,
  ), effectiveClassicGridCount(rectangles.length, compactRectangles.length)));
}

async function runOcr(
  pageProxy: import("pdfjs-dist").PDFPageProxy,
  worker: OcrWorker,
  fileName: string,
  pageNumber: number,
  options: {
    forceFullPageOcr?: boolean;
    sabrositoSheet?: boolean;
    specialSheet?: boolean;
    recognizeImageHeading?: boolean;
    pagePrintedNumber?: string;
  } = {},
) {
  const baseViewport = pageProxy.getViewport({ scale: 1 });
  const scale = pdfOcrRenderScale(
    baseViewport.width,
    baseViewport.height,
    Boolean(options.forceFullPageOcr || options.specialSheet || options.sabrositoSheet),
  );
  const viewport = pageProxy.getViewport({ scale });
  const target = makeCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
  if (!target) return [];
  await pageProxy.render({
    canvas: target.canvas,
    canvasContext: target.context,
    viewport,
  }).promise;
  return runOcrCanvas(target.canvas, worker, fileName, pageNumber, options);
}

export function pdfOcrRenderScale(width: number, height: number, highDetail = false) {
  const longestSide = Math.max(width, height);
  const maxRenderSide = highDetail ? 1800 : 1400;
  const maxScale = highDetail ? 2 : 1.5;
  return Math.max(1.1, Math.min(maxScale, maxRenderSide / longestSide));
}

export async function parseBingoPdf(
  file: File,
  onProgress: (progress: PdfParseProgress) => void,
  selectedPages?: number[],
): Promise<PdfParseResult> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    "pdfjs-dist/build/pdf.worker.min.mjs",
    import.meta.url,
  ).toString();
  const pdf = await pdfjs.getDocument({
    data: await file.arrayBuffer(),
    isEvalSupported: false,
  }).promise;
  const pageCount = pdf.numPages;
  const pagesToProcess = normalizePdfPageSelection(pageCount, selectedPages);
  const pageResults: Array<{ cards: BingoCard[]; warnings: string[] }> =
    Array.from({ length: pageCount }, () => ({ cards: [], warnings: [] }));
  // Three workers keep multi-page scans moving while keeping memory bounded.
  // Pages are still merged in their original order below.
  const workerCount = Math.min(3, pagesToProcess.length);
  const ocrWorkers: Array<OcrWorker | null> = Array(workerCount).fill(null);

  try {
    const processPage = async (pageNumber: number, workerIndex: number, selectionIndex: number) => {
      const result = pageResults[pageNumber - 1];
      try {
      onProgress({
        page: pageNumber,
        pages: pageCount,
        stage: "Leyendo texto",
        percent: Math.round((selectionIndex / pagesToProcess.length) * 100),
      });
      const page = await pdf.getPage(pageNumber);
      const text = await page.getTextContent();
      const items = text.items.flatMap<PdfTextItem>((item) =>
        "str" in item && "transform" in item
          ? [
              {
                str: item.str,
                transform: [...item.transform],
                width: "width" in item ? item.width : undefined,
                height: "height" in item ? item.height : undefined,
              },
            ]
          : [],
      );
      const expectedIdentifiers = identifiersFromTextItems(items);
      const pagePrintedNumber = commonPrintedNumber(expectedIdentifiers);
      let pageCards: BingoCard[] = extractCardsFromTextItems(items, file.name, pageNumber);
      const specialMarker = hasAdditionalGameMarker(items);
      const expectedSpecial = expectedSpecialCardCount(items);
      const textNumberCount = items.reduce(
        (total, item) => total + numberMatches(item.str).length,
        0,
      );
      const underReadText =
        textNumberCount >= 15 &&
        countGridValues(pageCards) < Math.max(12, textNumberCount * 0.77);

      const tableMarkers = items
        .map((item) => item.str)
        .join(" ")
        .match(/\b(?:tabla|cart[oó]n|ticket)\b/giu)?.length ?? 0;
      if (
        specialMarker ||
        !pageCards.length ||
        expectedIdentifiers.length > pageCards.length ||
        tableMarkers > pageCards.length ||
        (specialMarker && pageCards.length < expectedSpecial) ||
        underReadText
      ) {
        onProgress({
          page: pageNumber,
          pages: pageCount,
          stage: "Aplicando OCR",
          percent: Math.round(((selectionIndex + 0.5) / pagesToProcess.length) * 100),
        });
        try {
          ocrWorkers[workerIndex] ??= await createOcrWorker();
          const ocrCards = await runOcr(
            page,
            ocrWorkers[workerIndex] as OcrWorker,
            file.name,
            pageNumber,
            {
              // Some scanners embed a text layer containing only watermarks.
              // Treat an empty card read with no extractable numbers as a
              // scanned page, even when that watermark layer has many items,
              // so visual frame detection can classify its Sabrositos.
              forceFullPageOcr: !pageCards.length || shouldForceImagePageOcr({
                hasTextItems: items.length > 0,
                hasCards: pageCards.length > 0,
                textNumberCount,
                specialMarker,
                underReadText,
              }),
              sabrositoSheet: isSabrositoSheetHeading(items.map((item) => item.str).join(" ")),
              specialSheet: specialMarker,
              recognizeImageHeading: true,
              pagePrintedNumber,
            },
          );
          // Keep classic 5×5 OCR cards as well: additional figures are often
          // printed on a 5×5-looking sheet and their identifying shape can be
          // lost if OCR output is filtered by layout type.
          pageCards = specialMarker
            ? cardsForExplicitAdditionalSheet(pageCards, ocrCards)
            : removeMisclassifiedClassicCards(mergeDetectedCards(pageCards, ocrCards));
          if (specialMarker && pageCards.length < expectedSpecial) {
            result.warnings.push(
              `Página ${pageNumber}: se recuperaron ${pageCards.length} de ${expectedSpecial} juegos adicionales; revisa esta página antes de guardar.`,
            );
          }
        } catch (error) {
          result.warnings.push(
            `Página ${pageNumber}: el OCR no pudo completarse (${error instanceof Error ? error.message : "error desconocido"}).`,
          );
        }
      }

      if (!pageCards.length) {
        result.warnings.push(
          `Página ${pageNumber}: no se encontró un cartón o juego adicional válido. Puedes corregirlo con “Ingreso manual”.`,
        );
      }
      result.cards.push(...assignSourceCardIndexes(pageCards));
      page.cleanup();
      } catch (error) {
        result.warnings.push(
          `Página ${pageNumber}: no pudo procesarse (${error instanceof Error ? error.message : "error desconocido"}).`,
        );
      }
    };
    for (let start = 0; start < pagesToProcess.length; start += workerCount) {
      const batch = pagesToProcess.slice(start, start + workerCount);
      await Promise.all(batch.map((pageNumber, offset) => processPage(pageNumber, offset, start + offset)));
    }
  } finally {
    await Promise.all(
      ocrWorkers.map((worker) => worker?.terminate().catch(() => undefined)),
    );
    await pdf.destroy();
  }

  onProgress({
    page: pagesToProcess.at(-1) ?? pageCount,
    pages: pageCount,
    stage: "Validando",
    percent: 100,
  });
  return {
    cards: pageResults.flatMap((result) => result.cards),
    pages: pagesToProcess.length,
    warnings: pageResults.flatMap((result) => result.warnings),
  };
}

export type BingoSourceKind = "pdf" | "image";

export async function getBingoSourcePageCount(file: File): Promise<number> {
  const kind = await identifyBingoSource(file);
  if (kind === "image") return 1;
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    "pdfjs-dist/build/pdf.worker.min.mjs",
    import.meta.url,
  ).toString();
  const pdf = await pdfjs.getDocument({
    data: await file.arrayBuffer(),
    isEvalSupported: false,
  }).promise;
  try {
    return pdf.numPages;
  } finally {
    await pdf.destroy();
  }
}

export async function identifyBingoSource(file: File): Promise<BingoSourceKind> {
  const bytes = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const isPdf = bytes.length >= 5 && String.fromCharCode(...bytes.slice(0, 5)) === "%PDF-";
  const isPng = bytes.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value);
  const isJpeg = bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  if (isPdf) return "pdf";
  if (isPng || isJpeg) return "image";
  throw new Error("El archivo no es un PDF, JPG, JPEG o PNG válido.");
}

export async function parseBingoImage(
  file: File,
  onProgress: (progress: PdfParseProgress) => void,
): Promise<PdfParseResult> {
  onProgress({ page: 1, pages: 1, stage: "Aplicando OCR", percent: 12 });
  const bitmap = await createImageBitmap(file);
  // Screenshots of additional-game sheets are commonly 400–700 px wide.
  // Rendering them at the old 1.7× cap left the number glyphs too small for
  // Tesseract.  Scale modest images up to 3× while keeping large uploads
  // bounded to avoid excessive memory use.
  const scale = Math.min(3, 3000 / Math.max(bitmap.width, bitmap.height));
  const target = makeCanvas(
    Math.max(1, Math.round(bitmap.width * scale)),
    Math.max(1, Math.round(bitmap.height * scale)),
  );
  if (!target) {
    bitmap.close();
    throw new Error("No se pudo preparar la imagen para el reconocimiento.");
  }
  target.context.drawImage(bitmap, 0, 0, target.canvas.width, target.canvas.height);
  bitmap.close();
  const worker = await createOcrWorker();
  try {
    const cards = await runOcrCanvas(target.canvas, worker, file.name, 1, {
      forceFullPageOcr: true,
      recognizeImageHeading: true,
    });
    const warnings = cards.length
      ? []
      : ["No se detectó un cartón en la imagen. Comprueba que esté enfocada y completa."];
    onProgress({ page: 1, pages: 1, stage: "Validando", percent: 100 });
    return { cards: assignSourceCardIndexes(cards), pages: 1, warnings };
  } finally {
    await worker.terminate().catch(() => undefined);
  }
}

export async function parseBingoFile(
  file: File,
  onProgress: (progress: PdfParseProgress) => void,
  selectedPages?: number[],
): Promise<PdfParseResult> {
  const kind = await identifyBingoSource(file);
  return kind === "pdf" ? parseBingoPdf(file, onProgress, selectedPages) : parseBingoImage(file, onProgress);
}

export async function fileChecksum(file: File) {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}
