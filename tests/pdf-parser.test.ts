import assert from "node:assert/strict";
import test from "node:test";

test("una forma libre conserva sus casillas y exige todos sus números", () => {
  const cells = [0, 6, 12, 18, 24];
  const grid = Array.from({ length: 25 }, (_, index) => cells.includes(index) ? index + 1 : 0);
  const card: BingoCard = {
    id: "libre", number: "L1", grid, sourceFile: "manual", sourcePage: 0, status: "active",
    layout: { type: "custom", name: "Estrella", rows: 5, columns: 5, manualOverride: true, freeForm: true,
      cells: cells.map((index) => ({ row: Math.floor(index / 5), column: index % 5 })) },
  };
  assert.deepEqual(validateBingoCard(card), []);
  assert.equal(cardLayoutFor(card).freeForm, true);
  assert.equal(isWinningCard(card, new Set([1, 7, 13, 19]), BUILTIN_PATTERNS[0]), false);
  assert.equal(isWinningCard(card, new Set([1, 7, 13, 19, 25]), BUILTIN_PATTERNS[0]), true);
});

test("un cartón numérico ingresado a mano conserva su forma aunque el tablero tenga 25 valores", () => {
  const layout = { type: "custom" as const, name: "Número 3", rows: 5, columns: 5, manualOverride: true,
    cells: Array.from({ length: 25 }, (_, index) => ({ row: Math.floor(index / 5), column: index % 5 })) };
  const card = { id: "num-manual", number: "N3", grid: [...baseGrid], sourceFile: "Manual", sourcePage: 0, status: "active", layout } as BingoCard;
  assert.equal(cardLayoutFor(card).type, "custom");
  assert.equal(isNumberPatternCard(card), true);
  assert.deepEqual(validateBingoCard(card), []);
  const missingNumber = { ...card, grid: card.grid.map((value, index) => index === 7 ? 0 : value) };
  assert.ok(validateBingoCard(missingNumber).some((error) => error.includes("Completa todos los números")));
});

test("un centro libre se valida en formas numéricas guardadas solo con el dígito", () => {
  const cells = [2, 6, 7, 10, 12, 17, 20, 21, 22, 23, 24];
  const grid = Array<number>(25).fill(0);
  cells.filter((index) => index !== 12).forEach((index, order) => { grid[index] = order + 1; });
  const card: BingoCard = {
    id: "num-libre-centro", number: "N1", grid, sourceFile: "Manual", sourcePage: 0, status: "active",
    layout: { type: "custom", name: "1", rows: 5, columns: 5, manualOverride: true,
      cells: cells.map((index) => ({ row: Math.floor(index / 5), column: index % 5 })) },
  };
  assert.deepEqual(validateBingoCard(card), []);
});

import {
  BUILTIN_PATTERNS,
  COMPACT_CARD_PATTERN,
  additionalPatternForCard,
  cardValueAtLayoutCell,
  createCardLayout,
  createPatternCardLayout,
  cardProgress,
  cardLayoutFor,
  deduplicateBingoCards,
  validateBingoCard,
  isWinningCard,
  isNumberPatternCard,
  normalizeBingoPattern,
  normalizePatternCategory,
  patternForCard,
  patternsForCard,
  liveTrackingPatternsForCard,
  selectLiveTrackingCards,
  winningPatternsForCard,
  type BingoCard,
  type PatternPlayTarget,
} from "../lib/bingo";
import {
  detectCompactRectangles,
  cardsForExplicitAdditionalSheet,
  detectGridRectangles,
  extractGridFromKnownOcrBlocks,
  extractCardsFromTextItems,
  effectiveClassicGridCount,
  filterCardsForDetectedPageType,
  hasAdditionalGameMarker,
  additionalFormOrderForHeading,
  additionalFormOrderForDedicatedHeading,
  additionalFormNameForRegion,
  additionalSheetRectangles,
  assignOcrNumbersToCardCells,
  assignOcrNumbersToCardCellsWithConfidence,
  reconcileOcrReadings,
  specialCellRelativePosition,
  isExplicitSpecialSheetHeading,
  isDedicatedAdditionalSheetHeading,
  isNumberPatternSheetHeading,
  isLineLocoTicketSheetHeading,
  isSabrositoSheetHeading,
  mergeDetectedCards,
  numberPatternCellIndexes,
  reconcileNumberCellReadings,
  numberPatternSheetRectangles,
  expectedSpecialCardCount,
  normalizePdfPageSelection,
  removeMisclassifiedClassicCards,
  additionalSheetRowBands,
  additionalSheetCellCenters,
  printedNumberFromOcrText,
  shouldRetryBatchedCardCell,
  shouldSuppressFalseSpecialCards,
  pdfOcrRenderScale,
  additionalOcrCellCenter,
  normalizedCellCenter,
  removeSabrositoCardsFromClassicSheets,
  shouldReadSpecialSheetRegions,
  shouldForceImagePageOcr,
  shouldProbeSabrositoGeometryFallback,
  specialLayoutNameForCellRows,
  assignSourceCardIndexes,
  type OcrBlock,
  type PdfTextItem,
} from "../lib/pdf-parser";
import { parseProMaxPackage } from "../lib/promax-package";

const baseGrid = [
  1, 16, 31, 46, 61,
  2, 17, 32, 47, 62,
  3, 18, 0, 48, 63,
  4, 19, 34, 49, 64,
  5, 20, 35, 50, 65,
];

test("asigna C1, C2... por archivo y página sin sustituir el número impreso", () => {
  const cards = [
    { id: "a1", number: "#026253", printedNumber: "#026253", grid: baseGrid, sourceFile: "hoja.pdf", sourcePage: 17, status: "active" },
    { id: "a2", number: "#026253-sabrosito", printedNumber: "#026253", grid: [1, 2, 3, 4, 5], sourceFile: "hoja.pdf", sourcePage: 17, status: "active" },
    { id: "b1", number: "#026253", grid: baseGrid, sourceFile: "hoja.pdf", sourcePage: 18, status: "active" },
    { id: "c1", number: "#026253", grid: baseGrid, sourceFile: "otra.pdf", sourcePage: 17, status: "active" },
  ] as BingoCard[];

  const indexed = assignSourceCardIndexes(cards);
  assert.deepEqual(indexed.map((card) => card.sourceCardIndex), [1, 2, 1, 1]);
  assert.equal(indexed[0].printedNumber, "#026253");
  assert.equal(indexed[1].printedNumber, "#026253");
});

test("la selección de páginas PDF incluye todas por defecto y normaliza las elegidas", () => {
  assert.deepEqual(normalizePdfPageSelection(5), [1, 2, 3, 4, 5]);
  assert.deepEqual(normalizePdfPageSelection(5, [5, 4, 4, 0, 6, 2.5]), [4, 5]);
  assert.deepEqual(normalizePdfPageSelection(5, []), []);
});

test("clasifica hojas adicionales por las casillas ocupadas, no por OCR unido", () => {
  const smile = Array.from({ length: 5 }, () => Array(5).fill(0));
  smile[0][1] = 15; smile[0][3] = 49;
  smile[2][0] = 1; smile[2][4] = 62;
  smile[4][1] = 16; smile[4][2] = 28; smile[4][3] = 57;
  assert.equal(specialLayoutNameForCellRows(smile), "Sonrisa");

  const cross = Array.from({ length: 5 }, () => Array(5).fill(0));
  cross[0][2] = 24;
  cross[1] = [8, 12, 27, 67, 72];
  cross[3][2] = 35;
  cross[4][2] = 49;
  assert.equal(specialLayoutNameForCellRows(cross), "Cruz");
});

test("no clasifica una tabla completa 5×5 como juego adicional", () => {
  const classic = Array.from({ length: 5 }, (_, row) =>
    Array.from({ length: 5 }, (_, column) => row * 5 + column + 1),
  );
  assert.equal(specialLayoutNameForCellRows(classic), null);
});

test("los patrones numéricos solo ganan al completar toda su forma en hojas de números", () => {
  const numberPattern = BUILTIN_PATTERNS.find((pattern) => pattern.id === "numero-1")!;
  const numberCells = numberPattern.cells;
  const numberCard: BingoCard = {
    id: "number-1", number: "Forma 1", grid: numberCells.map((_, index) => index + 1),
    sourceFile: "numbers.pdf", sourcePage: 1, status: "active",
    layout: { type: "custom", name: "Forma 1", rows: 5, columns: 5,
      cells: numberCells.map((index) => ({ row: Math.floor(index / 5), column: index % 5 })) },
  };
  const classicCard = { id: "classic", number: "C-1", grid: baseGrid, sourceFile: "cards.pdf", sourcePage: 1, status: "active" } as BingoCard;
  const onlyNumbers = { ...numberPattern, playOn: ["numbers"] as PatternPlayTarget[] };
  const onlyClassic = { ...numberPattern, playOn: ["classic-5x5"] as PatternPlayTarget[] };
  const both = { ...numberPattern, playOn: ["numbers", "classic-5x5"] as PatternPlayTarget[] };

  assert.deepEqual(patternsForCard(numberCard, [onlyNumbers]).map((pattern) => pattern.id), [numberPattern.id]);
  assert.deepEqual(patternsForCard(classicCard, [onlyNumbers]), []);
  assert.deepEqual(patternsForCard(numberCard, [onlyClassic]), []);
  assert.deepEqual(patternsForCard(numberCard, [both]).map((pattern) => pattern.id), [numberPattern.id]);
  assert.deepEqual(patternsForCard(classicCard, [onlyClassic]).map((pattern) => pattern.id), [numberPattern.id]);
  assert.deepEqual(patternsForCard(classicCard, [both]).map((pattern) => pattern.id), [numberPattern.id]);
  assert.equal(patternForCard(numberCard, onlyNumbers).variants[0].length, numberCard.grid.length);
  assert.equal(isWinningCard(numberCard, new Set(numberCard.grid.slice(0, -1)), onlyNumbers), false);
  assert.equal(isWinningCard(numberCard, new Set(numberCard.grid), onlyNumbers), true);
  assert.equal(isWinningCard(classicCard, new Set(classicCard.grid), both), true);
  assert.deepEqual(patternsForCard(numberCard, [BUILTIN_PATTERNS.find((pattern) => pattern.id === "adicional-avion")!]), []);
});

test("usa geometría para activar OCR regional en hojas especiales con OCR escaso", () => {
  assert.equal(shouldReadSpecialSheetRegions({
    forceFullPageOcr: true,
    pageComplete: false,
    classicRectangleCount: 0,
    compactRectangleCount: 10,
  }), true);
  assert.equal(shouldReadSpecialSheetRegions({
    forceFullPageOcr: true,
    pageComplete: false,
    classicRectangleCount: 4,
    compactRectangleCount: 10,
  }), false);
  assert.equal(shouldReadSpecialSheetRegions({
    forceFullPageOcr: true,
    pageComplete: true,
    classicRectangleCount: 0,
    compactRectangleCount: 10,
  }), false);
  assert.equal(shouldReadSpecialSheetRegions({
    forceFullPageOcr: true,
    pageComplete: true,
    classicRectangleCount: 4,
    compactRectangleCount: 10,
    explicitSpecialMarker: true,
  }), true);
  assert.equal(shouldReadSpecialSheetRegions({
    forceFullPageOcr: true,
    pageComplete: false,
    classicRectangleCount: 0,
    compactRectangleCount: 45,
  }), false);
  assert.equal(shouldReadSpecialSheetRegions({
    forceFullPageOcr: true,
    pageComplete: false,
    classicRectangleCount: 0,
    compactRectangleCount: 45,
    explicitSpecialMarker: true,
  }), true);
});

test("fuerza OCR visual cuando el PDF solo contiene texto de marca de agua", () => {
  assert.equal(shouldForceImagePageOcr({
    hasTextItems: true,
    hasCards: false,
    textNumberCount: 0,
    specialMarker: false,
    underReadText: false,
  }), true);
  assert.equal(shouldForceImagePageOcr({
    hasTextItems: true,
    hasCards: true,
    textNumberCount: 25,
    specialMarker: false,
    underReadText: false,
  }), false);
});

test("una hoja de adicionales prioriza OCR visual frente a candidatos del texto PDF", () => {
  const textGuess = { id: "text", number: "text", grid: [1], sourceFile: "a.pdf", sourcePage: 1, status: "active" } as BingoCard;
  const ocrRead = { id: "ocr", number: "ocr", grid: [2], sourceFile: "a.pdf", sourcePage: 1, status: "active" } as BingoCard;
  assert.deepEqual(cardsForExplicitAdditionalSheet([textGuess], [ocrRead]), [ocrRead]);
  assert.deepEqual(cardsForExplicitAdditionalSheet([textGuess], []), [textGuess]);
});

test("no confunde la mención de Sabrosito del encabezado con una hoja especial", () => {
  assert.equal(
    hasAdditionalGameMarker([{ str: "2 H. SABROSITO", transform: [1, 0, 0, 1, 10, 10] }]),
    false,
  );
  assert.equal(
    hasAdditionalGameMarker([{ str: "HOJA DE SABROSITO", transform: [1, 0, 0, 1, 10, 10] }]),
    true,
  );
  const adiy = [{ str: "ADIY-1 #04167", transform: [1, 0, 0, 1, 10, 10] }];
  assert.equal(hasAdditionalGameMarker(adiy), true);
  assert.equal(expectedSpecialCardCount(adiy), 6);
  assert.equal(isExplicitSpecialSheetHeading("ADIY-1 #04167"), true);
  assert.deepEqual(additionalFormOrderForDedicatedHeading("ADIY-1 #04167"), [
    "Línea de 5 números", "Llena el loco (11 números)", "Eche leche (7 números)",
    "Bom bom bum (8 números)", "Keke Keke (6 números)", "Yapa 3×3",
  ]);
});

test("solo usa el fallback de Sabrositos cuando hay un encabezado explícito", () => {
  assert.equal(isSabrositoSheetHeading("HOJA DE SABROSITO · 5 SABROSITOS DE 30"), true);
  assert.equal(isSabrositoSheetHeading("H0JA DE SABROSIT0 · 5 SABROSITOS DE 30"), true);
  assert.equal(isExplicitSpecialSheetHeading("HOJA DE SABROSITO"), false);
  assert.equal(isSabrositoSheetHeading("Bingo tradicional · 2 H. SABROSITO"), false);
});

test("distingue la geometría 2×5 de Sabrositos de una hoja 5×5", () => {
  assert.equal(shouldProbeSabrositoGeometryFallback({
    explicitHeading: false,
    classicRectangleCount: 0,
    compactRectangleCount: 17,
  }), true);
  assert.equal(shouldProbeSabrositoGeometryFallback({
    explicitHeading: false,
    classicRectangleCount: 0,
    compactRectangleCount: 15,
  }), false);
  assert.equal(shouldProbeSabrositoGeometryFallback({
    explicitHeading: false,
    classicRectangleCount: 0,
    compactRectangleCount: 45,
  }), false);
  assert.equal(shouldProbeSabrositoGeometryFallback({
    explicitHeading: false,
    classicRectangleCount: 0,
    compactRectangleCount: 24,
  }), true);
  assert.equal(shouldProbeSabrositoGeometryFallback({
    explicitHeading: false,
    classicRectangleCount: 0,
    compactRectangleCount: 25,
  }), false);
  assert.equal(shouldProbeSabrositoGeometryFallback({
    explicitHeading: true,
    classicRectangleCount: 2,
    compactRectangleCount: 10,
  }), false);
  assert.equal(shouldProbeSabrositoGeometryFallback({
    explicitHeading: false,
    explicitSpecialSheet: true,
    classicRectangleCount: 0,
    compactRectangleCount: 17,
  }), false);
});

test("usa muchos marcos compactos como evidencia de página clásica 5×5", () => {
  assert.equal(effectiveClassicGridCount(0, 45), 2);
  assert.equal(effectiveClassicGridCount(0, 10), 0);
  assert.equal(effectiveClassicGridCount(4, 10), 4);
});

test("detecta encabezados OCR de juegos adicionales sin leer promociones comunes", () => {
  assert.equal(isExplicitSpecialSheetHeading("HOJA DE ADICIONAL"), true);
  assert.equal(isExplicitSpecialSheetHeading("HOJADEADICIONA"), true);
  assert.equal(isExplicitSpecialSheetHeading("ADL1 #015263"), true);
  assert.equal(isExplicitSpecialSheetHeading("2 H. SABROSITO"), false);
});

test("reconoce la rotulación alternativa de hojas de formas numéricas", () => {
  const items = [{ str: "COMPLETA LOS NÚMEROS", transform: [1, 0, 0, 1, 10, 10] }] satisfies PdfTextItem[];
  assert.equal(isNumberPatternSheetHeading("COMPLETA LOS NÚMEROS"), true);
  assert.equal(isExplicitSpecialSheetHeading("COMPLETA LOS NUMEROS"), true);
  assert.equal(hasAdditionalGameMarker(items), true);
  assert.equal(expectedSpecialCardCount(items), 4);
  assert.equal(isNumberPatternSheetHeading("PROMOCIÓN: COMPLETA TU COMPRA"), false);
});

test("no clasifica una promoción con nombres de juegos como encabezado de adicionales", () => {
  const promotionalText = "LETRAS A N V C Z R U O P E · combo completo · avión flecha espada pesa rombo bomba";
  assert.equal(additionalFormOrderForDedicatedHeading(promotionalText), null);
  assert.deepEqual(
    additionalFormOrderForDedicatedHeading("HOJA DE ADICIONAL 1 AVION 1 FLECHA 1 ESPADA 1 PESA 1 ROMBO 1 BOMBA"),
    ["Avión", "Flecha", "Espada", "Pesa", "Rombo", "Bomba"],
  );
  assert.deepEqual(
    additionalFormOrderForDedicatedHeading("ADIS-1 #051410 1 SONRISA 1 MINI O 1 PERRITO 1 CRUZ 1 MAS 1 MARTILLO"),
    ["Sonrisa", "Mini O", "Perrito", "Cruz", "Más", "Martillo"],
  );
});

test("distingue las dos listas de formas en hojas de juegos adicionales", () => {
  assert.deepEqual(
    additionalFormOrderForHeading("HOJA DE ADICIONAL 1 AVION 1 FLECHA 1 ESPADA 1 PESA 1 ROMBO 1 BOMBA"),
    ["Avión", "Flecha", "Espada", "Pesa", "Rombo", "Bomba"],
  );
  assert.deepEqual(
    additionalFormOrderForHeading("HOJA DE ADICIONAL 1 SONRISA 1 MINI O 1 PERRITO 1 CRUZ 1 MAS 1 MARTILLO"),
    ["Sonrisa", "Mini O", "Perrito", "Cruz", "Más", "Martillo"],
  );
  assert.deepEqual(
    additionalFormOrderForHeading("1 LINEA 1 LOCO 1 ECHE LECHE 1 BOMBOMBUM 1 KEKE KEKE 1 YAPA"),
    ["Línea de 5 números", "Llena el loco (11 números)", "Eche leche (7 números)", "Bom bom bum (8 números)", "Keke Keke (6 números)", "Yapa 3×3"],
  );
  assert.deepEqual(
    additionalFormOrderForDedicatedHeading(
      "HOJA DE ADICIONAL 1 LINEA 1 LOCO 1 ECHE LECHE 1 BOMBOMBUM 1 KEKE KEKE 1 YAPA",
    ),
    ["Línea de 5 números", "Llena el loco (11 números)", "Eche leche (7 números)", "Bom bom bum (8 números)", "Keke Keke (6 números)", "Yapa 3×3"],
    "el encabezado ADIY del PDF de ejemplo debe reconocer el orden aunque el OCR lea las etiquetas abreviadas",
  );
  assert.deepEqual(
    additionalFormOrderForDedicatedHeading("HOJA DE ADICIONAL ADIY-1 LINEA DE 5 NUMEROS"),
    ["Línea de 5 números", "Llena el loco (11 números)", "Eche leche (7 números)", "Bom bom bum (8 números)", "Keke Keke (6 números)", "Yapa 3×3"],
    "con encabezado ADIY y solo una etiqueta reconocida debe conservarse el orden de la plantilla de seis adicionales",
  );
  assert.deepEqual(
    ["LINEA 5 NUMEROS", "ADIY-2 LLENA EL LOCO Y GANA", "ADIY-3 ECHE LECHE LLENALO", "ADIY-4 BOMBOMBUM LLENALO", "ADIY-5 KEKE KEKE LLENALO", "ADIY-6 YAPA LLENALO"]
      .map((label, index) => additionalFormNameForRegion(label, null, index)),
    ["Línea de 5 números", "Llena el loco (11 números)", "Eche leche (7 números)", "Bom bom bum (8 números)", "Keke Keke (6 números)", "Yapa 3×3"],
    "las etiquetas ADIY-1…ADIY-6 deben resolver a las seis definiciones adicionales existentes",
  );
  assert.equal(additionalFormOrderForHeading("HOJA DE ADICIONAL"), null);
});

test("usa las filas reales de las hojas adicionales de ambos formatos escaneados", () => {
  const classic = additionalFormOrderForHeading(
    "HOJA DE ADICIONAL 1 LINEA 1 LOCO 1 ECHE LECHE 1 BOMBOMBUM 1 KEKE KEKE 1 YAPA",
  );
  const supplier = additionalFormOrderForHeading(
    "HOJA DE ADICIONAL 1 AVION 1 FLECHA 1 ESPADA 1 PESA 1 ROMBO 1 BOMBA",
  );
  const geometric = additionalFormOrderForHeading(
    "HOJA DE ADICIONAL 1 SONRISA 1 MINI O 1 PERRITO 1 CRUZ 1 MAS 1 MARTILLO",
  );
  const expectedBands = [
    { y: 0.18, height: 0.245 },
    { y: 0.465, height: 0.22 },
    { y: 0.72, height: 0.245 },
  ];
  assert.deepEqual(additionalSheetRowBands(classic), expectedBands);
  assert.deepEqual(additionalSheetRowBands(supplier), [
    { y: 0.17, height: 0.21 },
    { y: 0.47, height: 0.21 },
    { y: 0.73, height: 0.245 },
  ]);
  assert.deepEqual(additionalSheetRowBands(geometric), [
    { y: 0.19, height: 0.2 },
    { y: 0.455, height: 0.21 },
    { y: 0.75, height: 0.22 },
  ]);
  assert.deepEqual(
    additionalSheetRectangles(1000, 1400, true, supplier).slice(0, 2).map((rect) => ({ ...rect, y: Math.round(rect.y) })),
    [
      { x: 45, y: 238, width: 420, height: 294, score: 65 },
      { x: 535, y: 238, width: 420, height: 294, score: 65 },
    ],
    "la geometría realmente usada debe respetar la fila superior de la plantilla Avión/Flecha",
  );
  assert.deepEqual(
    { ...additionalSheetRectangles(1000, 1400, true, classic)[2], y: Math.round(additionalSheetRectangles(1000, 1400, true, classic)[2].y) },
    { x: 45, y: 651, width: 420, height: 308, score: 65 },
  );
  assert.deepEqual(
    { ...additionalSheetRectangles(1000, 1400, true, classic)[4], y: Math.round(additionalSheetRectangles(1000, 1400, true, classic)[4].y) },
    { x: 45, y: 1008, width: 420, height: 343, score: 65 },
  );
  assert.deepEqual(additionalSheetRowBands(null), [
    { y: 0.24, height: 0.22 },
    { y: 0.5, height: 0.18 },
    { y: 0.72, height: 0.2 },
  ]);
});

test("alinea los números con las casillas impresas de cada juego geométrico adicional", () => {
  assert.deepEqual(additionalSheetCellCenters("Sonrisa"), [
    [.30,.175],[.70,.175],[.10,.585],[.90,.585],[.30,.785],[.50,.785],[.69,.785],
  ]);
  assert.deepEqual(additionalSheetCellCenters("Mini O"), [
    [.29,.175],[.52,.175],[.72,.175],[.29,.50],[.72,.50],[.29,.65],[.52,.65],[.713,.65],
  ]);
  assert.deepEqual(additionalSheetCellCenters("Perrito"), [
    [.16,.31],[.34,.31],[.29,.50],[.70,.50],[.29,.71],[.49,.71],[.70,.71],[.29,.90],[.70,.90],
  ]);
  assert.deepEqual(additionalSheetCellCenters("Cruz"), [
    [.52,.10],[.10,.30],[.29,.30],[.52,.30],[.71,.30],[.90,.30],[.52,.60],[.52,.79],
  ]);
  assert.deepEqual(additionalSheetCellCenters("Más"), [
    [.50,.15],[.50,.315],[.07,.51],[.28,.51],[.70,.51],[.89,.51],[.50,.72],[.50,.89],
  ]);
  assert.deepEqual(additionalSheetCellCenters("Martillo"), [
    [.79,.14],[.52,.32],[.13,.50],[.34,.50],[.70,.50],[.13,.70],[.34,.70],[.91,.90],
  ]);
  assert.equal(additionalSheetCellCenters("Avión"), null);
});

test("lee el número impreso de una hoja ADIS sin confundir fecha, premio o teléfono", () => {
  assert.equal(printedNumberFromOcrText("HOJA DE ADICIONAL 30 OCT #05141 ADIS-1 #05141"), "#05141");
  assert.equal(printedNumberFromOcrText("ADIS-1 05141\nLLENA LA SONRISA"), "#05141");
  assert.equal(printedNumberFromOcrText("30 OCTUBRE / 7:00 PM - GANA $30 - 593 97848348"), "");
  assert.equal(printedNumberFromOcrText("ADIS-1 #O514I"), "#05141");
});

test("las seis formas geométricas usan posiciones impresas y resisten metadatos antiguos", () => {
  const expected: Array<[string, number[]]> = [
    ["Sonrisa", [1, 3, 10, 14, 21, 22, 23]],
    ["Mini O", [6, 7, 8, 11, 13, 16, 17, 18]],
    ["Perrito", [5, 6, 11, 13, 16, 17, 18, 21, 23]],
    ["Cruz", [2, 5, 6, 7, 8, 9, 17, 22]],
    ["Más", [2, 7, 10, 11, 13, 14, 17, 22]],
    ["Martillo", [3, 7, 10, 11, 13, 15, 16, 24]],
  ];
  for (const [name, cells] of expected) {
    const pattern = BUILTIN_PATTERNS.find((candidate) =>
      candidate.name === name || (name === "Cruz" && candidate.id === "adicional-cruz-adicional"),
    );
    assert.ok(pattern, `Falta el patrón integrado ${name}`);
    assert.deepEqual(pattern.cells, cells, `La geometría de ${name} no coincide con la hoja`);
    const layout = createPatternCardLayout(pattern, name);
    const grid = Array<number>(25).fill(0);
    cells.forEach((cell, index) => { grid[cell] = index + 1; });
    const card: BingoCard = {
      id: `edit-${name}`, number: `EDIT-${name}`, grid, sourceFile: "forma.pdf", sourcePage: 1,
      serial: "antiguo-avion", status: "active", layout,
    };
    assert.equal(cardLayoutFor(card).name, name, `El guardado volvió a cambiar ${name} por metadatos anteriores`);
    assert.equal(additionalPatternForCard(card)?.id, pattern.id);
    assert.deepEqual(validateBingoCard(card), []);
  }
});

test("una forma adicional corregida conserva las posiciones de su cuadrícula al guardarse y mostrarse", () => {
  const cruz = BUILTIN_PATTERNS.find((pattern) => pattern.id === "adicional-cruz-adicional");
  assert.ok(cruz);
  const layout = createPatternCardLayout(cruz, "Cruz adicional");
  const canvas = Array<number>(25).fill(0);
  const entries: Array<[number, number]> = [
    [2, 33],
    [5, 3], [6, 19], [7, 34], [8, 61], [9, 62],
    [17, 38], [22, 42],
  ];
  entries.forEach(([position, value]) => { canvas[position] = value; });

  assert.deepEqual(
    layout.cells.map((_, index) => cardValueAtLayoutCell(canvas, layout, index)),
    [33, 3, 19, 34, 61, 62, 38, 42],
  );
  assert.deepEqual(
    layout.cells.map((_, index) => cardValueAtLayoutCell([33, 3, 19, 34, 61, 62, 38, 42], layout, index)),
    [33, 3, 19, 34, 61, 62, 38, 42],
  );
});

test("no clasifica una hoja normal de cartones 5x5 como adicional por una palabra promocional", () => {
  assert.equal(isDedicatedAdditionalSheetHeading("COMBO COMPLETO 1 H. ADICIONAL"), false);
  assert.equal(isDedicatedAdditionalSheetHeading("HOJA DE ADICIONAL"), true);
  assert.equal(isDedicatedAdditionalSheetHeading("HOJA DE ADICIONALES"), true);
  assert.equal(shouldSuppressFalseSpecialCards({
    classicRectangleCount: 5,
    compactRectangleCount: 28,
    explicitSpecialSheet: false,
  }), true);
  assert.equal(shouldSuppressFalseSpecialCards({
    classicRectangleCount: 5,
    compactRectangleCount: 28,
    explicitSpecialSheet: true,
  }), false);
  assert.equal(shouldSuppressFalseSpecialCards({
    classicRectangleCount: 1,
    compactRectangleCount: 12,
    explicitSpecialSheet: false,
  }), false);
});

test("vuelve a verificar las lecturas OCR de una sola cifra y aumenta resolución solo en hojas especiales", () => {
  assert.equal(shouldRetryBatchedCardCell("additional", 7, 99), true);
  assert.equal(shouldRetryBatchedCardCell("number", 1, 99), true);
  assert.equal(shouldRetryBatchedCardCell("additional", 17, 80), true);
  assert.equal(shouldRetryBatchedCardCell("additional", 17, 92), false);
  assert.equal(shouldRetryBatchedCardCell("number", 17, 49), true);
  assert.equal(pdfOcrRenderScale(612, 792), 1.5);
  assert.equal(pdfOcrRenderScale(612, 792, true), 2);
});

test("ubica las formas numéricas por los bordes de las cuatro cuadrículas de cada plantilla", () => {
  const detectedGrids = [
    { x: 45, y: 368, width: 420, height: 378, score: 90, verticalLines: [], horizontalLines: [] },
    { x: 535, y: 368, width: 420, height: 378, score: 90, verticalLines: [], horizontalLines: [] },
    { x: 45, y: 948, width: 420, height: 378, score: 90, verticalLines: [], horizontalLines: [] },
    { x: 535, y: 948, width: 420, height: 378, score: 90, verticalLines: [], horizontalLines: [] },
  ];
  const regions = numberPatternSheetRectangles(1000, 1400, detectedGrids);
  assert.equal(regions.length, 4);
  assert.deepEqual(regions.map(({ x, y, width, height }) => [x, y, width, height]), [
    [45, 368, 420, 378],
    [535, 368, 420, 378],
    [45, 948, 420, 378],
    [535, 948, 420, 378],
  ]);
  const fallback = numberPatternSheetRectangles(1000, 1400);
  assert.deepEqual(fallback.map(({ y, height }) => [Math.round(y), Math.round(height)]), [
    [367, 385], [367, 385], [946, 385], [946, 385],
  ]);
  assert.equal(expectedSpecialCardCount([{ str: "HOJA DE NÚMEROS", transform: [1, 0, 0, 1, 0, 0] }]), 4);
});

test("corrige el recorte de la plantilla Yoli cuando la marca de agua fragmenta los bordes", () => {
  const width = 1034;
  const height = 1462;
  // Representative partial-grid detections measured on Yoli pages 16–18.
  const fragmented = [
    [44, 340], [270, 340], [529, 340], [395, 450], [654, 450],
    [111, 557], [303, 610], [561, 610], [136, 718], [435, 718], [694, 718],
  ].map(([x, y]) => ({ x, y, width: 328, height: 268, score: 50, verticalLines: [], horizontalLines: [] }));
  const regions = numberPatternSheetRectangles(width, height, fragmented);
  assert.deepEqual(regions.map(({ x, y, width: w, height: h }) => [
    Number((x / width).toFixed(3)), Number((y / height).toFixed(3)),
    Number((w / width).toFixed(3)), Number((h / height).toFixed(3)),
  ]), [
    [0.055, 0.328, 0.425, 0.281], [0.51, 0.328, 0.425, 0.281],
    [0.055, 0.618, 0.425, 0.281], [0.51, 0.618, 0.425, 0.281],
  ]);
});

test("ubica las casillas según las dimensiones reales de cada forma adicional", () => {
  assert.deepEqual(normalizedCellCenter(0, 0, 2, 4), [0.125, 0.25]);
  assert.deepEqual(normalizedCellCenter(1, 3, 2, 4), [0.875, 0.75]);
  assert.deepEqual(normalizedCellCenter(0, 1, 3, 5), [0.3, 0.2]);
  assert.deepEqual(normalizedCellCenter(2, 4, 3, 5), [0.9, 0.8]);
});

test("alinea Eche Leche, Keke y Loco con las posiciones impresas en la hoja clásica", () => {
  assert.deepEqual(additionalOcrCellCenter("Eche leche (7 números)", 0, 0, 2, 4), [0.11, 0.3]);
  assert.deepEqual(additionalOcrCellCenter("Eche leche (7 números)", 0, 3, 2, 4), [0.91, 0.3]);
  assert.deepEqual(additionalOcrCellCenter("Eche leche (7 números)", 1, 2, 2, 4), [0.82, 0.6]);
  assert.deepEqual(additionalOcrCellCenter("Keke Keke (6 números)", 1, 0, 3, 2), [0.3, 0.49]);
  assert.deepEqual(additionalOcrCellCenter("Keke Keke (6 números)", 1, 1, 3, 2), [0.7, 0.49]);
  assert.deepEqual(additionalOcrCellCenter("Bom bom bum (8 números)", 0, 1, 2, 2), [0.29, 0.3]);
  assert.deepEqual(additionalOcrCellCenter("Bom bom bum (8 números)", 1, 3, 2, 4), [0.87, 0.59]);
  assert.deepEqual(additionalOcrCellCenter("Yapa 3×3", 2, 2, 3, 3), [0.885, 0.83]);
  const loco = createCardLayout("loco-11");
  assert.deepEqual(loco.cells.slice(-3), [
    { row: 4, column: 1 }, { row: 4, column: 2 }, { row: 4, column: 3 },
  ]);
  const classicForms = [
    ["Línea de 5 números", 16], ["Llena el loco (11 números)", 11],
    ["Eche leche (7 números)", 7], ["Bom bom bum (8 números)", 8],
    ["Keke Keke (6 números)", 6], ["Yapa 3×3", 9],
  ] as const;
  for (const [name, count] of classicForms) {
    const layout = createCardLayout(name === "Llena el loco (11 números)" ? "loco-11" : name === "Línea de 5 números" ? "linea-5" : name === "Eche leche (7 números)" ? "eche-leche-7" : name === "Bom bom bum (8 números)" ? "bom-bom-8" : name === "Keke Keke (6 números)" ? "keke-keke-6" : "yapa-3x3");
    const coordinates = layout.cells.map(({ row, column }) => additionalOcrCellCenter(name, row, column, layout.rows, layout.columns));
    assert.equal(coordinates.length, count, `${name} debe tener una posición OCR por cada bola`);
    assert.ok(coordinates.every(([x, y]) => x > 0 && x < 1 && y > 0 && y < 1), `${name} debe mantener sus centros dentro del recorte`);
  }
});

test("prioriza la lista explícita del encabezado sobre un rótulo OCR contradictorio", () => {
  const supplierOrder = additionalFormOrderForHeading(
    "HOJA DE ADICIONAL 1 AVION 1 FLECHA 1 ESPADA 1 PESA 1 ROMBO 1 BOMBA",
  );
  assert.deepEqual(supplierOrder, ["Avión", "Flecha", "Espada", "Pesa", "Rombo", "Bomba"]);
  assert.equal(additionalFormNameForRegion("SONRISA", supplierOrder, 0), "Avión");
  assert.equal(additionalFormNameForRegion("LLENA LA FLECHA", null, 1), "Flecha");
});

test("asigna números OCR por posición de celda e ignora texto de cabecera", () => {
  const values = assignOcrNumbersToCardCells([
    { value: 37, x: 0.50, y: 0.10, confidence: 91 },
    { value: 5, x: 0.10, y: 0.30, confidence: 87 },
    { value: 629, x: 0.50, y: 0.50, confidence: 94 },
    { value: 55, x: 0.70, y: 0.30, confidence: 85 },
  ], [[0.50, 0.10], [0.10, 0.30], [0.70, 0.30]]);
  assert.deepEqual(values, [37, 5, 55]);
});

test("conserva confianza OCR y exige acuerdo si la lectura aislada es débil", () => {
  const assigned = assignOcrNumbersToCardCellsWithConfidence([
    { value: 37, x: 0.5, y: 0.1, confidence: 42 },
  ], [[0.5, 0.1]]);
  assert.deepEqual(assigned, [{ value: 37, confidence: 42 }]);
  assert.deepEqual(reconcileOcrReadings([
    { value: 37, confidence: 40 },
    { value: 37, confidence: 58 },
  ]), { value: 37, confidence: 58, uncertain: false });
  assert.deepEqual(reconcileOcrReadings([
    { value: 37, confidence: 66 },
    { value: 31, confidence: 52 },
    { value: 37, confidence: 48 },
  ]), { value: 37, confidence: 66, uncertain: true });
});

test("centra las formas adicionales de 3 filas como Pesa dentro de su región", () => {
  assert.deepEqual(specialCellRelativePosition(0, 1, 3, 5), [0.3, 0.3]);
  assert.deepEqual(specialCellRelativePosition(1, 2, 3, 5), [0.5, 0.5]);
  assert.deepEqual(specialCellRelativePosition(2, 3, 3, 5), [0.7, 0.7]);
});

test("reconoce el encabezado de páginas escaneadas con formas numéricas", () => {
  assert.equal(isNumberPatternSheetHeading("HOJA DE NÚMEROS"), true);
  assert.equal(isNumberPatternSheetHeading("HOJA DE NUMEROS"), true);
  assert.equal(isNumberPatternSheetHeading("COMPLETA LOS NÚMEROS"), true);
  assert.equal(isNumberPatternSheetHeading("BINGO 1 2 3 4 5"), false);
});

test("reconoce el encabezado de hojas que combinan Línea y Loco, no páginas comunes", () => {
  const heading = "JUGAMOS TODO AL MISMO TIEMPO HOJAS DE TABLONES YAPA BUM ECHE LINEA LOCO NUMEROS KEKE KEKE LLENA EL LOCO DE 10 NUMEROS";
  assert.equal(isLineLocoTicketSheetHeading(heading, 1404, 992), true);
  assert.equal(isLineLocoTicketSheetHeading(heading.replace("10 NUMEROS", "10 NAMEROS"), 1404, 992), true);
  assert.equal(isLineLocoTicketSheetHeading(heading, 992, 1404), false);
  assert.equal(isLineLocoTicketSheetHeading("LÍNEA y LOCO", 1404, 992), false);
});

test("no clasifica como Sabrosito una página con varios cartones 5×5", () => {
  const items: PdfTextItem[] = [];
  for (let card = 0; card < 4; card += 1) {
    const x = card % 2 === 0 ? 60 : 430;
    const top = card < 2 ? 700 : 350;
    for (let row = 0; row < 5; row += 1) {
      const offset = card;
      const values = [
        1 + row + offset,
        16 + row + offset,
        31 + row + offset,
        46 + row + offset,
        61 + row + offset,
      ];
      items.push({
        str: values.join(" "),
        transform: [1, 0, 0, 1, x, top - row * 42],
        width: 150,
        height: 20,
      });
    }
  }
  // Simulate unrelated prize/ad copy that happens to form a 3+2 OCR signature.
  items.push(
    { str: "15 9 4", transform: [1, 0, 0, 1, 260, 820], width: 90, height: 18 },
    { str: "2 1", transform: [1, 0, 0, 1, 275, 772], width: 60, height: 18 },
  );

  assert.ok(
    extractCardsFromTextItems(items.slice(-2), "anuncio.pdf", 1)
      .some((card) => card.layout?.type === "sabrosito-5"),
    "la muestra debe reproducir la falsa firma 3+2 que se elimina con la geometría 5×5",
  );
  const cards = extractCardsFromTextItems(items, "hoja-5x5-con-anuncio.pdf", 1);
  assert.equal(cards.filter((card) => card.layout?.type === "classic-5x5").length, 4);
  assert.equal(cards.some((card) => card.layout?.type === "sabrosito-5"), false);
  const falseSabrosito: BingoCard = {
    id: "s",
    number: "s",
    grid: [1, 2, 3, 4, 5],
    sourceFile: "scan.pdf",
    sourcePage: 1,
    status: "active",
    layout: cardLayoutFor({ grid: [1, 2, 3, 4, 5] }),
  };
  assert.equal(
    removeSabrositoCardsFromClassicSheets([falseSabrosito], 4).length,
    0,
  );
});

test("una página con cartones 5×5 no los duplica como números o adicionales", () => {
  const secondClassic = [
    6, 21, 36, 51, 66,
    7, 22, 37, 52, 67,
    8, 23, 0, 53, 68,
    9, 24, 39, 54, 69,
    10, 25, 40, 55, 70,
  ];
  const classic = (id: string, grid: number[], page: number): BingoCard => ({
    id, number: id, grid, sourceFile: "proveedor.pdf", sourcePage: page,
    status: "active", layout: createCardLayout("classic-5x5"),
  });
  const sparse = (id: string, page: number, type: "avion-9" | "custom"): BingoCard => {
    const grid = Array.from({ length: 25 }, () => 0);
    [0, 2, 4, 5, 8, 10, 14, 15, 20].forEach((index) => {
      grid[index] = baseGrid[index] || secondClassic[index];
    });
    return {
      id, number: id, grid, sourceFile: "proveedor.pdf", sourcePage: page,
      status: "active", layout: type === "avion-9"
        ? createCardLayout("avion-9")
        : createCardLayout("custom", 5, 5),
    };
  };
  const falseAdditional = sparse("falso-avion", 1, "avion-9");
  const falseNumber = sparse("falso-numero", 1, "custom");
  const falseSinglePageNumber = sparse("falso-numero-pagina-unica", 3, "custom");
  const realAdditionalOnOwnPage = sparse("adicional-real", 2, "avion-9");

  const result = removeMisclassifiedClassicCards([
    classic("classic-1", baseGrid, 1),
    classic("classic-2", secondClassic, 1),
    falseAdditional,
    falseNumber,
    classic("classic-single", baseGrid, 3),
    falseSinglePageNumber,
    realAdditionalOnOwnPage,
  ]);

  assert.deepEqual(result.map((card) => card.id), [
    "classic-1", "classic-2", "classic-single", "adicional-real",
  ]);
  assert.ok(result.slice(0, 3).every((card) => card.layout?.type === "classic-5x5"));
});

test("el respaldo OCR conserva solo 5×5 cuando una hoja normal tiene varias cuadrículas", () => {
  const sparseGrid = Array<number>(25).fill(0);
  [0, 2, 4, 5, 8, 10, 14, 15, 20].forEach((index) => {
    sparseGrid[index] = baseGrid[index];
  });
  const classic: BingoCard = {
    id: "classic", number: "classic", grid: baseGrid,
    sourceFile: "proveedor.pdf", sourcePage: 1, status: "active",
    layout: createCardLayout("classic-5x5"),
  };
  const additional: BingoCard = {
    id: "additional", number: "additional", grid: sparseGrid,
    sourceFile: "proveedor.pdf", sourcePage: 1, status: "active",
    layout: createCardLayout("avion-9"),
  };
  const number: BingoCard = {
    id: "number", number: "number", grid: sparseGrid,
    sourceFile: "proveedor.pdf", sourcePage: 1, status: "active",
    layout: createCardLayout("custom", 5, 5),
  };

  const regularPage = filterCardsForDetectedPageType(
    [classic, additional, number],
    { classicRectangleCount: 4, compactRectangleCount: 20 },
  );
  assert.deepEqual(regularPage.map((card) => card.id), ["classic"]);

  const dedicatedAdditionalPage = filterCardsForDetectedPageType(
    [additional],
    {
      classicRectangleCount: 0,
      compactRectangleCount: 12,
      explicitSpecialSheet: true,
    },
  );
  assert.deepEqual(dedicatedAdditionalPage.map((card) => card.id), ["additional"]);
});

test("importa patrones del paquete de Bingo ProMax Studio", () => {
  const result = parseProMaxPackage(JSON.stringify({
    schemaVersion: "1.1",
    source: "bingo-promax-studio",
    cards: [{ number: "STUDIO-001", grid: baseGrid }],
    patterns: [
      { id: "studio-cross", name: "Cruz Studio", cells: [2, 7, 12, 12, 17, 22], active: true },
      { id: "invalid", name: "Sin casillas", cells: [] },
    ],
  }));

  assert.equal(result.cards.length, 1);
  assert.equal(result.patterns.length, 1);
  assert.deepEqual(result.patterns[0].cells, [2, 7, 12, 17, 22]);
  assert.equal(result.patterns[0].active, true);
});

function rowText(grid: number[], row: number) {
  return grid
    .slice(row * 5, row * 5 + 5)
    .filter((value) => value !== 0)
    .join(" ");
}

test("detecta cuatro cartones cuando cada fila del PDF es un solo bloque de texto", () => {
  const items: PdfTextItem[] = [];
  const placements = [
    { x: 40, y: 700, id: "101" },
    { x: 330, y: 700, id: "102" },
    { x: 40, y: 380, id: "103" },
    { x: 330, y: 380, id: "104" },
  ];

  placements.forEach((placement, cardIndex) => {
    const grid = baseGrid.map((value) => {
      if (!value) return 0;
      const column = baseGrid.indexOf(value) % 5;
      const minimum = column * 15 + 1;
      return minimum + ((value - minimum + cardIndex) % 15);
    });
    items.push({
      str: `Cartón #${placement.id}`,
      transform: [1, 0, 0, 1, placement.x, placement.y + 34],
      width: 75,
      height: 12,
    });
    for (let row = 0; row < 5; row += 1) {
      items.push({
        str: rowText(grid, row),
        transform: [1, 0, 0, 1, placement.x, placement.y - row * 28],
        width: 150,
        height: 12,
      });
    }
  });

  const cards = extractCardsFromTextItems(items, "lote.pdf", 1);

  assert.equal(cards.length, 4);
  assert.deepEqual(cards.map((card) => card.number), ["101", "102", "103", "104"]);
  assert.deepEqual(cards.map((card) => card.printedNumber), ["#101", "#102", "#103", "#104"]);
  cards.forEach((card) => {
    assert.equal(card.grid.length, 25);
    assert.equal(card.grid[12], 0);
  });
});

test("recupera identificadores impresos bajo cartones 5×5 sin etiqueta", () => {
  const items: PdfTextItem[] = [];
  const ids = ["BP-2026-000000-003-H000081-C1", "BP-2026-000000-003-H000081-C2"];
  ids.forEach((id, cardIndex) => {
    const x = cardIndex * 300 + 40;
    const grid = baseGrid.map((value) => {
      if (!value) return 0;
      const column = baseGrid.indexOf(value) % 5;
      const minimum = column * 15 + 1;
      return minimum + ((value - minimum + cardIndex) % 15);
    });
    items.push({ str: id, transform: [1, 0, 0, 1, x, 735], width: 230, height: 12 });
    for (let row = 0; row < 5; row += 1) {
      items.push({
        str: rowText(grid, row),
        transform: [1, 0, 0, 1, x, 700 - row * 28],
        width: 150,
        height: 12,
      });
    }
  });

  const cards = extractCardsFromTextItems(items, "bp-2026.pdf", 1);

  assert.equal(cards.length, 2);
  assert.deepEqual(cards.map((card) => card.number), ids);
  assert.deepEqual(cards.map((card) => card.printedNumber), ids);
  assert.ok(cards.every((card) => card.reviewStatus === "ready"));
});

test("guarda un 5×5 válido aunque el PDF no tenga número legible", () => {
  const items: PdfTextItem[] = Array.from({ length: 5 }, (_, row) => ({
    str: rowText(baseGrid, row),
    transform: [1, 0, 0, 1, 40, 700 - row * 28],
    width: 150,
    height: 12,
  }));

  const cards = extractCardsFromTextItems(items, "hoja-escaneada.pdf", 3);

  assert.equal(cards.length, 1);
  assert.equal(cards[0].grid.length, 25);
  assert.equal(cards[0].reviewStatus, "ready");
  assert.equal(cards[0].number, "hoja-escaneada-p3-c1-5x5");
});

test("recupera la forma adicional enviada por el cliente antiguo sin alterar 5×5", () => {
  const sparseAvion = Array.from({ length: 25 }, () => 0);
  [2, 5, 8, 10, 11, 14, 15, 18, 22].forEach((index, value) => {
    sparseAvion[index] = value + 1;
  });

  assert.equal(
    cardLayoutFor({ grid: sparseAvion, serial: "Avión", sourceFile: "hoja.pdf" }).type,
    "avion-9",
  );
  assert.deepEqual(
    validateBingoCard({ grid: sparseAvion, serial: "Avión" } as BingoCard),
    [],
  );
  assert.equal(
    cardLayoutFor({ grid: Array.from({ length: 25 }, (_, index) => index + 1), serial: "Avión" }).type,
    "classic-5x5",
  );

  // A printed free center is stored as 0. Even if legacy labels mention a
  // number/additional form, a complete B-I-N-G-O column layout stays classic.
  assert.equal(
    cardLayoutFor({
      grid: baseGrid,
      serial: "#015263 forma-5",
      sourceFile: "hoja-adicional.pdf",
    }).type,
    "classic-5x5",
  );
  const partiallyReadClassic = [...baseGrid];
  [0, 1, 3, 4].forEach((index) => { partiallyReadClassic[index] = 0; });
  assert.equal(
    cardLayoutFor({ grid: partiallyReadClassic, serial: "Números 5" }).type,
    "classic-5x5",
  );

  const mislabeledDetection: BingoCard = {
    id: "misclassified-5x5",
    number: "015263-forma-5",
    serial: "Forma 5",
    grid: [...baseGrid],
    sourceFile: "hoja-adicional.pdf",
    sourcePage: 1,
    status: "active",
    layout: createCardLayout("custom", 5, 5),
  };
  assert.equal(mergeDetectedCards([mislabeledDetection])[0].layout?.type, "classic-5x5");

  // A previously saved manual override must not let a full, valid 5×5 ticket
  // leak back into either the number-sheet or additional-game classification.
  const staleOverride = {
    ...mislabeledDetection,
    id: "stale-manual-override",
    layout: { ...createCardLayout("avion-9"), manualOverride: true },
  };
  assert.equal(cardLayoutFor(staleOverride).type, "classic-5x5");
  assert.equal(additionalPatternForCard(staleOverride), null);
  assert.equal(isNumberPatternCard(staleOverride), false);
  assert.equal(
    patternsForCard(staleOverride, [
      BUILTIN_PATTERNS.find((pattern) => pattern.id === "adicional-avion")!,
      BUILTIN_PATTERNS.find((pattern) => pattern.id === "numero-1")!,
    ]).some((pattern) => pattern.category === "Juegos adicionales"),
    false,
  );

  const sparseYapa = Array.from({ length: 25 }, () => 0);
  [0, 2, 4, 10, 12, 14, 20, 22, 24].forEach((index, value) => {
    sparseYapa[index] = value + 1;
  });
  const yapaLayout = cardLayoutFor({ grid: sparseYapa, serial: "Yapa" });
  assert.equal(yapaLayout.type, "yapa-3x3");
  assert.equal(yapaLayout.rows, 5);
  assert.deepEqual(validateBingoCard({ grid: sparseYapa, serial: "Yapa" } as BingoCard), []);
});

test("un cartón ganador permanece elegible para un patrón distinto", () => {
  const card: BingoCard = {
    id: "card-1",
    number: "101",
    serial: "",
    grid: baseGrid,
    sourceFile: "manual",
    sourcePage: 0,
    status: "active",
  };
  const horizontal = {
    id: "test-linea-horizontal", name: "Línea de prueba", description: "", color: "#fff",
    category: "Prueba", difficulty: "Fácil", cells: [0, 1, 2, 3, 4], variants: [[0, 1, 2, 3, 4]],
  };
  const vertical = {
    id: "test-linea-vertical", name: "Columna de prueba", description: "", color: "#fff",
    category: "Prueba", difficulty: "Fácil", cells: [0, 5, 10, 15, 20], variants: [[0, 5, 10, 15, 20]],
  };

  const called = new Set([1, 16, 31, 46, 61]);
  assert.equal(isWinningCard(card, called, horizontal), true);
  assert.equal(isWinningCard(card, called, vertical), false);

  [2, 3, 4, 5].forEach((number) => called.add(number));
  assert.equal(isWinningCard(card, called, vertical), true);
  assert.equal(card.status, "active");
});

test("todos los patrones se evalúan simultáneamente sin repetir victorias", () => {
  const card: BingoCard = {
    id: "card-all-patterns",
    number: "202",
    serial: "",
    grid: baseGrid,
    sourceFile: "manual",
    sourcePage: 0,
    status: "active",
  };
  const horizontal = {
    id: "test-linea-horizontal", name: "Línea de prueba", description: "", color: "#fff",
    category: "Prueba", difficulty: "Fácil", cells: [0, 1, 2, 3, 4], variants: [[0, 1, 2, 3, 4]],
  };
  const vertical = {
    id: "test-linea-vertical", name: "Columna de prueba", description: "", color: "#fff",
    category: "Prueba", difficulty: "Fácil", cells: [0, 5, 10, 15, 20], variants: [[0, 5, 10, 15, 20]],
  };

  const called = new Set([1, 16, 31, 46, 61, 2, 3, 4, 5]);
  const firstPass = winningPatternsForCard(
    card,
    called,
    [horizontal, vertical],
  );
  const secondPass = winningPatternsForCard(
    card,
    called,
    [horizontal, vertical],
    new Set(["test-linea-horizontal"]),
  );

  assert.deepEqual(
    firstPass.map((pattern) => pattern.id),
    ["test-linea-horizontal", "test-linea-vertical"],
  );
  assert.deepEqual(
    secondPass.map((pattern) => pattern.id),
    ["test-linea-vertical"],
  );
});

test("incluye las formas adicionales de las hojas de referencia", () => {
  const additional = BUILTIN_PATTERNS.filter(
    (pattern) => pattern.category === "Juegos adicionales",
  );

  assert.deepEqual(
    additional.map((pattern) => pattern.id),
    [
      "adicional-avion",
      "adicional-flecha",
      "adicional-espada",
      "adicional-pesa",
      "adicional-rombo",
      "adicional-bomba",
      "adicional-sonrisa",
      "adicional-mini-o",
      "adicional-perrito",
      "adicional-cruz-adicional",
      "adicional-mas",
      "adicional-martillo",
      "adicional-forma-1",
    ],
  );
  additional.forEach((pattern) => {
    assert.equal(pattern.cells.length, pattern.variants[0].length);
    assert.ok(pattern.cells.every((cell) => cell >= 0 && cell < 25));
  });
});

test("incluye el catálogo de letras y números sin patrones repetidos", () => {
  const expectedLetters = Array.from("ABCDEFGHIJKLMNOPQRSTUVWXYZ", (letter) => `Letra ${letter}`);
  const expectedNumbers = Array.from({ length: 9 }, (_, index) => `Número ${index + 1}`);
  const names = new Set(BUILTIN_PATTERNS.map((pattern) => pattern.name));
  const ids = new Set(BUILTIN_PATTERNS.map((pattern) => pattern.id));

  expectedLetters.concat(expectedNumbers).forEach((name) => assert.ok(names.has(name), name));
  assert.equal(ids.size, BUILTIN_PATTERNS.length, "no debe haber IDs repetidos");

  const glyphs = BUILTIN_PATTERNS.filter(
    (pattern) => pattern.category === "Letras" || pattern.category === "Números",
  );
  const glyphShapes = new Set(glyphs.map((pattern) => pattern.cells.join(",")));
  assert.equal(glyphShapes.size, glyphs.length, "no debe haber geometrías repetidas en el catálogo nuevo");
  glyphs.forEach((pattern) => {
    assert.ok(pattern.cells.length > 0);
    assert.ok(pattern.cells.every((cell) => cell >= 0 && cell < 25));
    assert.deepEqual(pattern.variants, [pattern.cells]);
  });
});

test("mantiene letras sobre 5×5 y reserva patrones de números a sus propias hojas", () => {
  for (const patternName of ["Letra A", "Letra Z", "Número 4", "Número 9"]) {
    const pattern = BUILTIN_PATTERNS.find((item) => item.name === patternName);
    assert.ok(pattern);
    const grid = Array(25).fill(0);
    pattern.cells.forEach((cell, index) => { grid[cell] = index + 1; });
    assert.equal(additionalPatternForCard({ grid }), null);
    const matches = patternsForCard({ grid } as BingoCard, [pattern]);
    if (pattern.category === "Números") assert.equal(matches.some((item) => item.id === pattern.id), false);
    else assert.ok(matches.some((item) => item.id === pattern.id));
  }
});

test("detecta las formas numéricas de las hojas de números", () => {
  const pattern = BUILTIN_PATTERNS.find((item) => item.id === "numero-3");
  assert.ok(pattern);
  const rows = Array.from({ length: 5 }, (_, row) =>
    pattern.cells
      .filter((cell) => Math.floor(cell / 5) === row)
      .map((cell) => cell % 5),
  );
  const items: PdfTextItem[] = rows.map((columns, row) => ({
    str: columns.map((column) => String(row * 10 + column + 1)).join(" "),
    transform: [1, 0, 0, 1, 100, 700 - row * 45],
    width: Math.max(20, columns.length * 30),
    height: 20,
  }));
  const cards = extractCardsFromTextItems(items, "hoja-de-numeros.pdf", 1);
  assert.ok(cards.some((card) => card.layout?.name === "Número 3"));
});

test("mapea todas las casillas impresas de las formas 1, 3, 5 y 9", () => {
  assert.equal(numberPatternCellIndexes(1).length, 10);
  assert.equal(numberPatternCellIndexes(3).length, 16);
  assert.equal(numberPatternCellIndexes(5).length, 16);
  assert.equal(numberPatternCellIndexes(9).length, 17);
  assert.ok(numberPatternCellIndexes(5).includes(19)); // Forma 5: borde exterior derecho.
  assert.ok(numberPatternCellIndexes(9).includes(1)); // Forma 9: segunda casilla superior.
  assert.ok(numberPatternCellIndexes(9).includes(3)); // Forma 9: cuarta casilla superior.
});

test("confirma números completos de hojas de formas sin aceptar una lectura aislada", () => {
  assert.equal(reconcileNumberCellReadings([
    { value: 71, confidence: 96 }, { value: 74, confidence: 94 }, { value: 71, confidence: 96 },
  ]).uncertain, false);
  assert.equal(reconcileNumberCellReadings([
    { value: 14, confidence: 92 }, { value: 1, confidence: 80 },
  ]).uncertain, true);
});

test("reconoce un juego adicional por la figura aunque falte el título", () => {
  const grid = Array(25).fill(0);
  const avion = BUILTIN_PATTERNS.find((pattern) => pattern.id === "adicional-avion");
  assert.ok(avion);
  avion.cells.forEach((cell, index) => { grid[cell] = index + 1; });
  assert.equal(additionalPatternForCard({ grid })?.id, "adicional-avion");
});

test("un cartón Sabrosito gana al completar sus cinco números", () => {
  const card: BingoCard = {
    id: "compact-1",
    number: "094575-1",
    serial: "",
    grid: [27, 45, 61, 12, 56],
    sourceFile: "sabrosito.pdf",
    sourcePage: 1,
    status: "active",
  };
  const activePattern = BUILTIN_PATTERNS[0];
  const almostComplete = new Set([27, 45, 61, 12]);
  const complete = new Set([27, 45, 61, 12, 56]);

  assert.equal(isWinningCard(card, almostComplete, activePattern), false);
  assert.equal(isWinningCard(card, complete, activePattern), true);
  assert.deepEqual(cardProgress(card, almostComplete, activePattern), {
    completed: 4,
    total: 5,
    progress: 0.8,
  });
  assert.equal(patternForCard(card, activePattern).id, "sabrosito-completo");
});

test("el seguimiento de sala incluye Sabrositos y adicionales cercanos aunque haya muchos 5×5", () => {
  const classicCards = Array.from({ length: 9 }, (_, index) => ({
    card: { id: `5x5-${index}`, number: `5x5-${index}`, grid: baseGrid, sourceFile: "lote.pdf", sourcePage: 1, status: "active" } as BingoCard,
    progress: 0.95 - index * 0.01,
  }));
  const sabrosito = {
    card: { id: "sab-1", number: "sab-1", grid: [8, 22, 41, 55, 70], sourceFile: "lote.pdf", sourcePage: 1, status: "active" } as BingoCard,
    progress: 0.8,
  };
  const avionPattern = BUILTIN_PATTERNS.find((pattern) => pattern.id === "adicional-avion");
  assert.ok(avionPattern);
  const additional = {
    card: {
      id: "avion-1", number: "avion-1",
      grid: Array(25).fill(0).map((_, index) => avionPattern.cells.includes(index) ? index + 1 : 0),
      sourceFile: "lote.pdf", sourcePage: 1, status: "active",
      layout: createPatternCardLayout(avionPattern),
    } as BingoCard,
    progress: 0.2,
  };
  const farSabrosito = {
    card: { id: "sab-far", number: "sab-far", grid: [8, 22, 41, 55, 70], sourceFile: "lote.pdf", sourcePage: 1, status: "active" } as BingoCard,
    progress: 0.39,
  };

  const result = selectLiveTrackingCards([...classicCards, sabrosito, additional, farSabrosito], 8, 0.4, 12);
  const ids = result.map(({ card }) => card.id);
  assert.equal(ids.length, 11);
  assert.ok(ids.includes("sab-1"));
  assert.ok(ids.includes("avion-1"));
  assert.ok(ids.includes("sab-far"));
});

test("el seguimiento amplía la lista y reserva espacio para Sabrositos y adicionales cercanos", () => {
  const classicCards = Array.from({ length: 24 }, (_, index) => ({
    card: { id: `live-5x5-${index}`, number: `live-5x5-${index}`, grid: baseGrid, sourceFile: "lote.pdf", sourcePage: 1, status: "active" } as BingoCard,
    progress: 0.95 - index * 0.005,
  }));
  const sabrositos = Array.from({ length: 13 }, (_, index) => ({
    card: { id: `live-sab-${index}`, number: `live-sab-${index}`, grid: [8, 22, 41, 55, 70], sourceFile: "lote.pdf", sourcePage: 1, status: "active" } as BingoCard,
    progress: 0.5,
  }));
  const avionPattern = BUILTIN_PATTERNS.find((pattern) => pattern.id === "adicional-avion");
  assert.ok(avionPattern);
  const additionals = Array.from({ length: 13 }, (_, index) => ({
    card: {
      id: `live-adicional-${index}`, number: `live-adicional-${index}`,
      grid: Array(25).fill(0).map((_, cell) => avionPattern.cells.includes(cell) ? cell + 1 : 0),
      sourceFile: "lote.pdf", sourcePage: 1, status: "active",
      layout: createPatternCardLayout(avionPattern),
    } as BingoCard,
    progress: 0.5,
  }));

  const result = selectLiveTrackingCards([...classicCards, ...sabrositos, ...additionals]);
  const ids = new Set(result.map(({ card }) => card.id));
  assert.equal(result.length, 50);
  assert.ok(ids.has("live-sab-11"));
  assert.ok(ids.has("live-adicional-11"));
  assert.ok(ids.has("live-sab-12"));
  assert.ok(ids.has("live-adicional-12"));
});

test("Sabrosito está en el catálogo por defecto y solo valida su propio cartón cuando está habilitado", () => {
  const card = { grid: [27, 45, 61, 12, 56] } as BingoCard;
  assert.equal(COMPACT_CARD_PATTERN.category, "Sabrositos");
  assert.deepEqual(patternsForCard(card, [BUILTIN_PATTERNS[0]]), []);
  assert.deepEqual(patternsForCard(card, [COMPACT_CARD_PATTERN]).map((pattern) => pattern.id), ["sabrosito-completo"]);
  assert.deepEqual(patternsForCard({ grid: baseGrid } as BingoCard, [COMPACT_CARD_PATTERN]), []);
});

test("el seguimiento conserva Sabrositos y adicionales aunque sus patrones estén deshabilitados", () => {
  const sabrosito = { grid: [27, 45, 61, 12, 56] } as BingoCard;
  const avion = BUILTIN_PATTERNS.find((pattern) => pattern.id === "adicional-avion");
  assert.ok(avion);
  const additional = {
    grid: Array(25).fill(0).map((_, index) => avion.cells.includes(index) ? index + 1 : 0),
    layout: createPatternCardLayout(avion),
  } as BingoCard;

  assert.deepEqual(liveTrackingPatternsForCard(sabrosito, []).map((pattern) => pattern.id), ["sabrosito-completo"]);
  assert.equal(liveTrackingPatternsForCard(additional, []).length, 1);
  assert.equal(patternsForCard(sabrosito, []).length, 0);
  assert.equal(patternsForCard(additional, []).length, 0);
});

test("un cartón 5×5 admite letras y excluye números y juegos adicionales", () => {
  const active = BUILTIN_PATTERNS;
  const ids = new Set(patternsForCard({ grid: baseGrid } as BingoCard, active).map((pattern) => pattern.id));
  assert.equal(ids.has("adicional-avion"), false);
  assert.equal(ids.has("letra-a"), true);
  assert.equal(ids.has("numero-1"), false);
  assert.equal(ids.has("blackout"), true);
});

test("el catálogo oficial solo contiene las formas de las imágenes de referencia", () => {
  const ids = new Set(BUILTIN_PATTERNS.map((pattern) => pattern.id));
  for (const id of [
    "linea-horizontal", "linea-vertical", "diagonal-principal", "diagonal-secundaria",
    "dos-diagonales", "cuatro-esquinas", "marco", "diamante", "cruz", "piramide",
    "forma-adicional-1", "forma-adicional-3", "forma-adicional-5", "forma-adicional-9",
  ]) assert.equal(ids.has(id), false, `${id} no forma parte del catálogo predeterminado`);
  assert.deepEqual(
    BUILTIN_PATTERNS.filter((pattern) => pattern.category === "Letras").map((pattern) => pattern.name).sort(),
    Array.from("ABCDEFGHIJKLMNOPQRSTUVWXYZ", (letter) => `Letra ${letter}`).sort(),
  );
  assert.deepEqual(
    BUILTIN_PATTERNS.filter((pattern) => pattern.category === "Números").map((pattern) => pattern.name).sort(),
    [...Array.from({ length: 9 }, (_, index) => `Número ${index + 1}`), "Forma +", "Forma ="].sort(),
  );
  assert.equal(BUILTIN_PATTERNS.some((pattern) => pattern.name.startsWith("Forma adicional #")), false);
  assert.equal(BUILTIN_PATTERNS.find((pattern) => pattern.id === "blackout")?.name, "Cartón lleno");
});

test("un juego adicional solo se valida en la forma de hoja que le corresponde", () => {
  const avion = BUILTIN_PATTERNS.find((pattern) => pattern.id === "adicional-avion");
  const espada = BUILTIN_PATTERNS.find((pattern) => pattern.id === "adicional-espada");
  assert.ok(avion && espada);
  const grid = Array(25).fill(0);
  avion.cells.forEach((cell, index) => { grid[cell] = index + 1; });
  const card = { grid, status: "active" } as BingoCard;
  const matches = patternsForCard(card, [avion, espada]);
  assert.deepEqual(matches.map((pattern) => pattern.id), [avion.id]);
  const printedNumbers = grid.filter((value) => value > 0);
  assert.equal(isWinningCard(card, new Set(printedNumbers.slice(0, -1)), avion), false);
  assert.equal(isWinningCard(card, new Set(printedNumbers), avion), true);
});

test("omite un cartón repetido por número o por contenido, aunque cambie de página y archivo", () => {
  const layout = cardLayoutFor({ grid: baseGrid });
  const first: BingoCard = {
    id: "card-1", number: "C-001", serial: "", grid: baseGrid,
    sourceFile: "hoja-a.pdf", sourcePage: 1, status: "active", layout,
  };
  const sameContent = { ...first, id: "card-2", number: "OTRO-ID", sourceFile: "hoja-b.pdf", sourcePage: 34 };
  const sameNumber = { ...first, id: "card-3", number: "c-001", grid: [...baseGrid].reverse() };
  const unique = { ...first, id: "card-4", number: "C-002", grid: [...baseGrid].reverse() };

  const result = deduplicateBingoCards([first, sameContent, sameNumber, unique]);
  assert.deepEqual(result.cards.map((card) => card.id), ["card-1", "card-4"]);
  assert.equal(result.duplicates, 2);
});

test("conserva los patrones de adicionales sincronizados desde Studio y los aísla por geometría", () => {
  const avion = BUILTIN_PATTERNS.find((pattern) => pattern.id === "adicional-avion");
  assert.ok(avion);
  const studioAvion = { ...avion, id: "studio-avion", category: "Juegos adicionales", custom: true };
  const grid = Array(25).fill(0);
  avion.cells.forEach((cell, index) => { grid[cell] = index + 1; });
  assert.deepEqual(patternsForCard({ grid } as BingoCard, [studioAvion]).map((pattern) => pattern.id), ["studio-avion"]);
  assert.equal(patternsForCard({ grid: baseGrid } as BingoCard, [studioAvion]).length, 0);
});

test("clasifica los patrones numéricos 1, 3, 5, 7 y 9 aunque estén guardados como personalizados", () => {
  for (const digit of [1, 3, 5, 7, 9]) {
    const builtin = BUILTIN_PATTERNS.find((pattern) => pattern.id === `numero-${digit}`);
    assert.ok(builtin);
    const savedCustom = {
      ...builtin,
      id: `custom-${digit}`,
      name: String(digit),
      category: "Personalizado",
      custom: true,
    };
    assert.equal(normalizePatternCategory(savedCustom), "Números");
    assert.equal(normalizeBingoPattern(savedCustom).category, "Números");
    assert.equal(patternsForCard({ grid: baseGrid } as BingoCard, [savedCustom])
      .some((pattern) => pattern.id === savedCustom.id), false);
  }
});

test("las formas impresas 1, 3, 5 y 9 requieren todas sus casillas de referencia", () => {
  const reference = {
    1: ["..#..", ".##..", "#....", "..#..", "#####"],
    3: ["#####", "....#", "##.##", "....#", "#####"],
    5: ["#####", "#....", "##.##", "....#", "#####"],
    9: ["#####", "#...#", "##.##", "....#", "#####"],
  };
  for (const [digit, rows] of Object.entries(reference)) {
    const pattern = BUILTIN_PATTERNS.find((item) => item.id === `numero-${digit}`)!;
    const expected = rows.flatMap((row, r) => [...row].flatMap((cell, c) => cell === "#" ? [r * 5 + c] : []));
    assert.deepEqual(pattern.cells, expected);
    const layout = createPatternCardLayout(pattern);
    const grid = Array(25).fill(0);
    expected.forEach((cell, i) => { grid[cell] = i + 1; });
    const card = { grid, layout, status: "active" } as BingoCard;
    const called = new Set(expected.map((_, i) => i + 1));
    assert.equal(isWinningCard(card, called, pattern), true);
    for (const value of called) {
      const missing = new Set(called);
      missing.delete(value);
      assert.equal(isWinningCard(card, missing, pattern), false);
    }
  }
});

test("adicionales y formas resaltan y validan las mismas posiciones en ambos formatos de guardado", () => {
  const pattern = BUILTIN_PATTERNS.find((item) => item.id === "adicional-avion")!;
  const layout = createPatternCardLayout(pattern);
  const compact = layout.cells.map((_, index) => index + 1);
  const canvas = Array<number>(25).fill(0);
  layout.cells.forEach((cell, index) => { canvas[cell.row * 5 + cell.column] = compact[index]; });
  for (const grid of [compact, canvas]) {
    const card = { grid, layout, status: "active" } as BingoCard;
    const resolved = patternForCard(card, pattern);
    assert.deepEqual(resolved.cells, compact.map((_, index) => index));
    assert.equal(cardProgress(card, new Set(compact.slice(0, -1)), pattern).total, compact.length);
    assert.equal(isWinningCard(card, new Set(compact.slice(0, -1)), pattern), false);
    assert.equal(isWinningCard(card, new Set(compact), pattern), true);
  }
  const incomplete = { grid: [...compact.slice(0, -1), 0], layout, status: "active" } as BingoCard;
  assert.equal(isWinningCard(incomplete, new Set(compact), pattern), false);
});

test("todos los adicionales, incluida la forma línea, exigen completar la figura; la línea 5×5 conserva su regla", () => {
  const layout = createCardLayout("linea-5");
  const grid = layout.cells.map((_, index) => index + 1);
  const card = { grid, layout, status: "active" } as BingoCard;
  const row = layout.cells.flatMap((cell, index) => cell.row === 1 ? [grid[index]] : []);
  assert.equal(row.length, 5);
  assert.equal(isWinningCard(card, new Set(row), BUILTIN_PATTERNS[0]), false);
  assert.equal(isWinningCard(card, new Set(grid), BUILTIN_PATTERNS[0]), true);
  const locoLayout = createCardLayout("loco-11");
  const loco = { grid: locoLayout.cells.map((_, index) => index + 1), layout: locoLayout, status: "active" } as BingoCard;
  assert.equal(isWinningCard(loco, new Set(loco.grid.slice(0, -1)), BUILTIN_PATTERNS[0]), false);
  assert.equal(isWinningCard(loco, new Set(loco.grid), BUILTIN_PATTERNS[0]), true);
  const classic = { grid: baseGrid, layout: createCardLayout("classic-5x5"), status: "active" } as BingoCard;
  const horizontal = { id: "linea-prueba", name: "Línea", description: "", color: "#fff", category: "Líneas", difficulty: "Fácil", cells: [10, 11, 12, 13, 14], variants: [[10, 11, 12, 13, 14]] };
  assert.equal(isWinningCard(classic, new Set(horizontal.variants[0].map((cell) => baseGrid[cell])), horizontal), true);
});

test("un adicional personalizado se clasifica como adicional y nunca juega en cartón 5×5", () => {
  const builtin = BUILTIN_PATTERNS.find((pattern) => pattern.id === "adicional-espada");
  assert.ok(builtin);
  const savedCustom = { ...builtin, id: "custom-espada", category: "Personalizado", custom: true };
  assert.equal(normalizePatternCategory(savedCustom), "Juegos adicionales");
  assert.equal(patternsForCard({ grid: baseGrid } as BingoCard, [savedCustom]).length, 0);

  const grid = Array(25).fill(0);
  builtin.cells.forEach((cell, index) => { grid[cell] = index + 1; });
  assert.deepEqual(patternsForCard({ grid } as BingoCard, [savedCustom]).map((pattern) => pattern.id), [savedCustom.id]);
});

test("separa dos cuadrículas escaneadas por sus líneas", () => {
  const width = 1_000;
  const height = 800;
  const pixels = new Uint8ClampedArray(width * height * 4).fill(255);
  const drawPixel = (x: number, y: number) => {
    const offset = (y * width + x) * 4;
    pixels[offset] = 0;
    pixels[offset + 1] = 0;
    pixels[offset + 2] = 0;
    pixels[offset + 3] = 255;
  };
  const drawGrid = (left: number) => {
    for (let line = 0; line <= 5; line += 1) {
      const x = left + line * 80;
      const y = 50 + line * 100;
      for (let thickness = -1; thickness <= 1; thickness += 1) {
        for (let row = 50; row <= 550; row += 1) drawPixel(x + thickness, row);
        for (let column = left; column <= left + 400; column += 1) {
          drawPixel(column, y + thickness);
        }
      }
    }
  };
  drawGrid(50);
  drawGrid(550);

  const rectangles = detectGridRectangles(pixels, width, height);

  assert.equal(rectangles.length, 2);
  assert.deepEqual(rectangles.map((rectangle) => rectangle.x), [50, 550]);
});

test("detecta cuatro cuadrículas 5×5 con pequeñas variaciones y descarta líneas de promoción", () => {
  const width = 778;
  const height = 1_100;
  const pixels = new Uint8ClampedArray(width * height * 4).fill(255);
  const drawPixel = (x: number, y: number) => {
    const offset = (y * width + x) * 4;
    pixels[offset] = 0;
    pixels[offset + 1] = 0;
    pixels[offset + 2] = 0;
    pixels[offset + 3] = 255;
  };
  const drawGrid = (xs: number[], ys: number[]) => {
    for (const x of xs) {
      for (let y = ys[0]; y <= ys.at(-1)!; y += 1) drawPixel(x, y);
    }
    for (const y of ys) {
      for (let x = xs[0]; x <= xs.at(-1)!; x += 1) drawPixel(x, y);
    }
  };
  drawGrid([18, 94, 165, 237, 310, 381], [260, 334, 402, 471, 542, 612]);
  drawGrid([405, 481, 552, 625, 697, 768], [260, 334, 402, 471, 542, 612]);
  drawGrid([18, 94, 165, 237, 310, 381], [700, 775, 843, 912, 983, 1_052]);
  drawGrid([405, 481, 552, 625, 697, 768], [700, 775, 843, 912, 983, 1_052]);
  // A short trace from a card ID/promo is not a full-width grid border.
  for (let x = 18; x < 203; x += 1) drawPixel(x, 625);

  const rectangles = detectGridRectangles(pixels, width, height);

  assert.equal(rectangles.length, 4);
  assert.deepEqual(rectangles.map(({ x, y }) => [x, y]), [
    [18, 260], [405, 260], [18, 700], [405, 700],
  ]);
});

test("detecta los ocho cartones compactos de una hoja escaneada", () => {
  const width = 1_000;
  const height = 1_400;
  const pixels = new Uint8ClampedArray(width * height * 4).fill(255);
  const drawPixel = (x: number, y: number) => {
    const offset = (y * width + x) * 4;
    pixels[offset] = 0;
    pixels[offset + 1] = 0;
    pixels[offset + 2] = 0;
    pixels[offset + 3] = 255;
  };
  for (let row = 0; row < 4; row += 1) {
    for (let column = 0; column < 2; column += 1) {
      const left = 70 + column * 455;
      const top = 260 + row * 260;
      const rectangleWidth = 405;
      const rectangleHeight = 225;
      for (let x = left; x <= left + rectangleWidth; x += 1) {
        drawPixel(x, top);
        drawPixel(x, top + rectangleHeight);
      }
      for (let y = top; y <= top + rectangleHeight; y += 1) {
        drawPixel(left, y);
        drawPixel(left + rectangleWidth, y);
      }
    }
  }

  const rectangles = detectCompactRectangles(pixels, width, height);

  assert.equal(rectangles.length, 8);
});

test("detecta los diez cartones Sabrosito de una hoja completa", () => {
  const width = 1_000;
  const height = 1_650;
  const pixels = new Uint8ClampedArray(width * height * 4).fill(255);
  const drawPixel = (x: number, y: number) => {
    const offset = (y * width + x) * 4;
    pixels[offset] = 0;
    pixels[offset + 1] = 0;
    pixels[offset + 2] = 0;
    pixels[offset + 3] = 255;
  };
  for (let row = 0; row < 5; row += 1) {
    for (let column = 0; column < 2; column += 1) {
      const left = 70 + column * 455;
      const top = 240 + row * 270;
      const rectangleWidth = 405;
      const rectangleHeight = 225;
      for (let x = left; x <= left + rectangleWidth; x += 1) {
        drawPixel(x, top);
        drawPixel(x, top + rectangleHeight);
      }
      for (let y = top; y <= top + rectangleHeight; y += 1) {
        drawPixel(left, y);
        drawPixel(left + rectangleWidth, y);
      }
    }
  }

  const rectangles = detectCompactRectangles(pixels, width, height);

  assert.equal(rectangles.length, 10);
});

test("detecta cartones Sabrosito alargados de una hoja A4", () => {
  const width = 1_000;
  const height = 1_650;
  const pixels = new Uint8ClampedArray(width * height * 4).fill(255);
  const drawPixel = (x: number, y: number) => {
    const offset = (y * width + x) * 4;
    pixels[offset] = 0;
    pixels[offset + 1] = 0;
    pixels[offset + 2] = 0;
    pixels[offset + 3] = 255;
  };
  for (let column = 0; column < 2; column += 1) {
    const left = 70 + column * 455;
    const top = 300;
    const rectangleWidth = 405;
    const rectangleHeight = 165;
    for (let x = left; x <= left + rectangleWidth; x += 1) {
      drawPixel(x, top);
      drawPixel(x, top + rectangleHeight);
    }
    for (let y = top; y <= top + rectangleHeight; y += 1) {
      drawPixel(left, y);
      drawPixel(left + rectangleWidth, y);
    }
  }
  const rectangles = detectCompactRectangles(pixels, width, height);
  assert.equal(rectangles.length, 2);
});

test("reconoce Mini O sin convertir su centro impreso en una casilla libre", () => {
  const items: PdfTextItem[] = [
    { str: "4 61 64", transform: [1, 0, 0, 1, 120, 500], width: 120, height: 20 },
    { str: "41 71", transform: [1, 0, 0, 1, 120, 450], width: 120, height: 20 },
    { str: "53 63 73", transform: [1, 0, 0, 1, 120, 400], width: 120, height: 20 },
  ];
  const cards = extractCardsFromTextItems(items, "adicional.pdf", 16);
  const miniO = cards.find((card) => card.layout?.name === "Mini O");
  assert.ok(miniO);
  assert.equal(miniO.grid.length, 8);
  assert.deepEqual(miniO.grid.filter((value) => value !== 0), [4, 61, 64, 41, 71, 53, 63, 73]);
});

test("reconoce las seis formas adicionales de las páginas 12 a 15", () => {
  const forms: Array<[string, number[][]]> = [
    ["Sonrisa", [[11, 29], [4, 50], [20, 25, 41]]],
    ["Mini O", [[12, 30, 42], [24, 45], [28, 31, 48]]],
    ["Perrito", [[2, 16], [18, 53], [27, 45, 61], [42, 70]]],
    ["Cruz", [[27], [18, 20, 42, 50, 60], [44], [46]]],
    ["Más", [[10], [26], [1, 6, 58, 68], [46], [51]]],
    ["Martillo", [[41], [33], [4, 12, 44], [5, 26], [57]]],
  ];

  for (const [name, rows] of forms) {
    const items: PdfTextItem[] = rows.map((row, index) => ({
      str: row.join(" "),
      transform: [1, 0, 0, 1, 100, 500 - index * 50],
      width: Math.max(40, row.length * 30),
      height: 20,
    }));
    const cards = extractCardsFromTextItems(items, "formas-07-10.pdf", 12);
    const card = cards.find((candidate) => candidate.layout?.name === name);
    assert.ok(card, `No se reconoció la forma ${name}`);
    assert.equal(card.layout?.name, name);
  }
});

test("reconoce los formatos adicionales de la nueva hoja", () => {
  const forms: Array<[string, number[][], number]> = [
    ["Línea de 5 números", [[16, 56], [15, 27, 36, 58, 67], [20, 53], [14, 26, 32, 50, 62], [25, 51]], 16],
    ["Llena el loco", [[36], [12, 25, 44, 55, 73], [31], [17, 42, 59]], 10],
    ["Eche leche (7 números)", [[4, 18, 27, 37], [11, 19, 33]], 7],
    ["Bom bom bum (8 números)", [[1, 26, 36, 69], [15, 35, 61, 73]], 8],
    ["Keke Keke (6 números)", [[28, 57], [44, 49], [27, 69]], 6],
    ["Yapa 3×3", [[28, 39, 68], [32, 47, 72], [33, 49, 74]], 9],
  ];

  for (const [name, rows, count] of forms) {
    const items: PdfTextItem[] = rows.map((row, index) => ({
      str: row.join(" "),
      transform: [1, 0, 0, 1, 100, 700 - index * 55],
      width: Math.max(40, row.length * 30),
      height: 20,
    }));
    const cards = extractCardsFromTextItems(items, "adicional-nueva-hoja.pdf", 1);
    const card = cards.find((candidate) => candidate.layout?.name === name);
    assert.ok(card, `No se reconoció la forma ${name}`);
    assert.equal(card.grid.length, count);
  }
});

test("reconoce Línea y Loco impresos juntos con los rótulos del proveedor", () => {
  const lineRows = [[27, 48], [14, 18, 44, 55, 61], [22, 54], [12, 26, 32, 46, 62], [17, 59]];
  const locoRows = [[43], [2, 22, 31, 53, 68], [38], [19, 37, 51]];
  const items: PdfTextItem[] = [
    { str: "JUGAMOS TODO AL MISMO TIEMPO - HOJAS DE TABLONES YAPA BUM ECHE LINEA LOCO NUMEROS KEKE KEKE", transform: [1, 0, 0, 1, 40, 760], width: 500, height: 16 },
    ...lineRows.map((row, index) => ({ str: row.join(" "), transform: [1, 0, 0, 1, 40, 620 - index * 50], width: Math.max(40, row.length * 30), height: 20 })),
    ...locoRows.map((row, index) => ({ str: row.join(" "), transform: [1, 0, 0, 1, 400, 620 - [0, 1, 3, 4][index] * 50], width: Math.max(40, row.length * 30), height: 20 })),
    { str: "LOCO AQUÍ", transform: [1, 0, 0, 1, 470, 520], width: 70, height: 20 },
  ];
  const cards = extractCardsFromTextItems(items, "formas-linea-loco.pdf", 1);
  const line = cards.find((card) => card.layout?.type === "linea-5");
  const loco = cards.find((card) => card.layout?.type === "loco-10");
  assert.ok(line, "debe aislar la forma de 16 casillas Línea");
  assert.ok(loco, "debe aislar los 10 números de Loco e ignorar el rótulo central");
  assert.equal(line.grid.filter((value) => value > 0).length, 16);
  assert.equal(loco.grid.filter((value) => value > 0).length, 10);
  assert.deepEqual(line.grid.filter((value) => value > 0), [27, 48, 14, 18, 44, 55, 61, 22, 54, 12, 26, 32, 46, 62, 17, 59]);
  assert.deepEqual(loco.grid.filter((value) => value > 0), [43, 2, 22, 31, 53, 68, 38, 19, 37, 51]);
});

test("reconoce la variante completa de Loco con once números", () => {
  const items: PdfTextItem[] = [
    [36],
    [12, 25, 44, 55, 73],
    [31],
    [17],
    [42, 59, 68],
  ].map((row, index) => ({
    str: row.join(" "),
    transform: [1, 0, 0, 1, 100, 700 - index * 55],
    width: Math.max(40, row.length * 30),
    height: 20,
  }));
  const card = extractCardsFromTextItems(items, "loco-11.pdf", 1)
    .find((candidate) => candidate.layout?.type === "loco-11");
  assert.ok(card);
  assert.equal(card.grid.length, 11);
  assert.equal(card.layout?.name, "Llena el loco (11 números)");
});

test("reconoce las seis formas de juego de la hoja de adicionales", () => {
  const forms: Array<[string, number[][], number]> = [
    ["Avión", [[41], [2, 52], [14, 37, 70], [17, 55], [50]], 9],
    ["Flecha", [[9, 20, 44], [15, 28], [19, 54], [63], [67]], 9],
    ["Espada", [[50], [53], [56, 68], [64], [61, 72]], 7],
    ["Pesa", [[21, 49], [13, 41, 54], [36, 51]], 7],
    ["Rombo", [[22], [20, 37], [4, 44], [21, 38], [26]], 8],
    ["Bomba", [[12, 64], [30], [27, 56], [43], [18, 72]], 8],
  ];

  for (const [name, rows, count] of forms) {
    const items: PdfTextItem[] = rows.map((row, index) => ({
      str: row.join(" "),
      transform: [1, 0, 0, 1, 100, 700 - index * 55],
      width: Math.max(40, row.length * 30),
      height: 20,
    }));
    const cards = extractCardsFromTextItems(items, "formas-adicionales.pdf", 1);
    const card = cards.find((candidate) => candidate.layout?.name === name);
    assert.ok(card, `No se reconoció la forma ${name}`);
    assert.equal(card.grid.length, count);
    assert.equal(card.grid.filter((value) => value > 0).length, count);
  }
});

test("recupera las seis formas mezcladas en una sola hoja de adicionales", () => {
  const forms: Array<[string, number[][], number, number]> = [
    ["Avión", [[41], [2, 52], [14, 37, 70], [17, 55], [50]], 80, 730],
    ["Flecha", [[9, 20, 44], [15, 28], [19, 54], [63], [67]], 420, 730],
    ["Espada", [[50], [53], [56, 68], [64], [61, 72]], 80, 470],
    ["Pesa", [[21, 49], [13, 41, 54], [36, 51]], 420, 470],
    ["Rombo", [[22], [20, 37], [4, 44], [21, 38], [26]], 80, 230],
    ["Bomba", [[12, 64], [30], [27, 56], [43], [18, 72]], 420, 230],
  ];
  const items: PdfTextItem[] = forms.flatMap(([, rows, x, y]) =>
    rows.map((row, index) => ({
      str: row.join(" "),
      transform: [1, 0, 0, 1, x, y - index * 28],
      width: Math.max(40, row.length * 30),
      height: 20,
    })),
  );
  const cards = extractCardsFromTextItems(items, "hoja-adicional-mixta.pdf", 1);
  const names = cards.map((card) => card.layout?.name);
  for (const [name] of forms) assert.ok(names.includes(name), `Falta ${name}`);
});

test("recupera diez Sabrositos dispuestos en dos columnas y cinco filas", () => {
  const expected = [
    [24, 38, 50, 21, 73], [28, 44, 56, 18, 62],
    [3, 41, 55, 28, 51], [11, 40, 46, 2, 75],
    [7, 42, 52, 22, 59], [28, 37, 74, 5, 49],
    [19, 34, 74, 3, 57], [18, 31, 51, 26, 61],
    [13, 40, 47, 4, 74], [18, 33, 62, 14, 67],
  ];
  const items: PdfTextItem[] = expected.flatMap((values, index) => {
    const x = index % 2 === 0 ? 80 : 420;
    const y = 760 - Math.floor(index / 2) * 150;
    return [
      { str: values.slice(0, 3).join(" "), transform: [1, 0, 0, 1, x, y], width: 150, height: 22 },
      { str: values.slice(3).join(" "), transform: [1, 0, 0, 1, x, y - 48], width: 100, height: 22 },
    ];
  });
  const allCards = extractCardsFromTextItems(items, "hoja-sabrosito.pdf", 1);
  assert.deepEqual(allCards.map((card) => [card.layout?.type, card.grid]), expected.map((grid) => ["sabrosito-5", grid]));
  assert.deepEqual(allCards.map((card) => card.printedNumber), Array.from({ length: 10 }, () => ""));
});

test("conserva mini-cartones que comparten el identificador impreso", () => {
  const avionRows = [[41], [2, 52], [14, 37, 70], [17, 55], [50]];
  const flechaRows = [[9, 20, 44], [15, 28], [19, 54], [63], [67]];
  const items: PdfTextItem[] = [
    { str: "ADI-1 #015263", transform: [1, 0, 0, 1, 100, 760], width: 120, height: 20 },
    ...avionRows.map((row, index) => ({
      str: row.join(" "),
      transform: [1, 0, 0, 1, 100, 700 - index * 45],
      width: Math.max(40, row.length * 30),
      height: 20,
    })),
    { str: "ADI-2 #015263", transform: [1, 0, 0, 1, 400, 760], width: 120, height: 20 },
    ...flechaRows.map((row, index) => ({
      str: row.join(" "),
      transform: [1, 0, 0, 1, 400, 700 - index * 45],
      width: Math.max(40, row.length * 30),
      height: 20,
    })),
  ];
  const cards = extractCardsFromTextItems(items, "hoja-adicional.pdf", 1)
    .filter((card) => card.layout?.name === "Avión" || card.layout?.name === "Flecha");
  assert.equal(cards.length, 2);
  assert.equal(new Set(cards.map((card) => card.number)).size, 2);
  assert.ok(cards.every((card) => card.number.includes("015263-")));
  assert.deepEqual(cards.map((card) => card.printedNumber), ["#015263", "#015263"]);
});

test("muestra el código marcado en rojo y no el rótulo Tab-3/Tab-4", () => {
  const items: PdfTextItem[] = [];
  ["Tab-3 #042032", "Tab-4 #042032"].forEach((label, cardIndex) => {
    const x = 40 + cardIndex * 300;
    const y = 700;
    const grid = baseGrid.map((value) => {
      if (!value) return 0;
      const column = baseGrid.indexOf(value) % 5;
      const minimum = column * 15 + 1;
      return minimum + ((value - minimum + cardIndex) % 15);
    });
    items.push({ str: label, transform: [1, 0, 0, 1, x, y + 34], width: 110, height: 12 });
    for (let row = 0; row < 5; row += 1) {
      items.push({
        str: rowText(grid, row),
        transform: [1, 0, 0, 1, x, y - row * 28],
        width: 150,
        height: 12,
      });
    }
  });

  const cards = extractCardsFromTextItems(items, "tableros.pdf", 1);
  assert.equal(cards.length, 2);
  assert.deepEqual(cards.map((card) => card.printedNumber), ["#042032", "#042032"]);
  assert.equal(new Set(cards.map((card) => card.number)).size, 2);
});

test("fusiona detecciones repetidas y conserva el formato específico", () => {
  const generic: BingoCard = {
    id: "generic",
    number: "015263",
    grid: [41, 2, 52, 14, 37, 70, 17, 55, 50],
    sourceFile: "hoja.pdf",
    sourcePage: 1,
    status: "active",
  };
  const specific: BingoCard = {
    ...generic,
    id: "specific",
    layout: { type: "avion-9", name: "Avión", rows: 5, columns: 5, cells: [
      { row: 0, column: 2 }, { row: 1, column: 0 }, { row: 1, column: 3 },
      { row: 2, column: 0 }, { row: 2, column: 1 }, { row: 2, column: 4 },
      { row: 3, column: 0 }, { row: 3, column: 3 }, { row: 4, column: 2 },
    ] },
  };
  const merged = mergeDetectedCards([generic], [specific]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].layout?.name, "Avión");
});

test("reconoce Sabrositos en hojas sin recuadros externos", () => {
  const items: PdfTextItem[] = [
    { str: "12 41 75", transform: [1, 0, 0, 1, 120, 500], width: 120, height: 20 },
    { str: "8 63", transform: [1, 0, 0, 1, 120, 450], width: 80, height: 20 },
  ];
  const cards = extractCardsFromTextItems(items, "sabrositos-sin-recuadro.pdf", 18);
  const sabrosito = cards.find((card) => card.layout?.type === "sabrosito-5");
  assert.ok(sabrosito);
  assert.deepEqual(sabrosito.grid, [12, 41, 75, 8, 63]);
});

test("reconstruye una tabla desde símbolos OCR ubicados por celda", () => {
  const words: OcrBlock["paragraphs"][number]["lines"][number]["words"] = [];
  baseGrid.forEach((value, index) => {
    if (!value) return;
    const row = Math.floor(index / 5);
    const column = index % 5;
    const text = String(value);
    const symbols = [...text].map((digit, digitIndex) => ({
      text: digit,
      confidence: 98,
      bbox: {
        x0: column * 100 + 32 + digitIndex * 18,
        y0: row * 100 + 24,
        x1: column * 100 + 47 + digitIndex * 18,
        y1: row * 100 + 78,
      },
    }));
    words.push({
      text,
      confidence: 98,
      bbox: {
        x0: symbols[0].bbox.x0,
        y0: symbols[0].bbox.y0,
        x1: symbols[symbols.length - 1].bbox.x1,
        y1: symbols[0].bbox.y1,
      },
      symbols,
    });
  });
  const blocks: OcrBlock[] = [{ paragraphs: [{ lines: [{ words }] }] }];

  const grid = extractGridFromKnownOcrBlocks(blocks, 500, 500);

  assert.deepEqual(grid, baseGrid);
});
