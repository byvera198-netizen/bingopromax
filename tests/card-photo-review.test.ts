import assert from "node:assert/strict";
import test from "node:test";
import { asFull5x5ReviewCard, createCardLayout, reviewExternalCard, type BingoCard, type BingoPattern } from "../lib/bingo";

const pattern: BingoPattern = {
  id: "fila-superior",
  name: "Línea superior",
  description: "Completa la fila superior.",
  color: "#d7ff3f",
  category: "Cartones",
  difficulty: "Fácil",
  cells: [0, 1, 2, 3, 4],
  variants: [[0, 1, 2, 3, 4]],
};

function card(overrides: Partial<BingoCard> = {}): BingoCard {
  return {
    id: "foto-carton",
    number: "foto-carton",
    grid: Array.from({ length: 25 }, (_, index) => index + 1),
    sourceFile: "captura.jpg",
    sourcePage: 1,
    status: "active",
    layout: createCardLayout("classic-5x5"),
    ...overrides,
  };
}

test("verifica una captura solo contra los números sorteados y patrones activos", () => {
  const result = reviewExternalCard(card(), new Set([1, 2, 3, 4, 5]), [pattern]);
  assert.equal(result.needsReview, false);
  assert.deepEqual(result.winningPatterns.map((item) => item.id), [pattern.id]);
});

test("no declara ganador cuando el cartón no completa el patrón", () => {
  const result = reviewExternalCard(card(), new Set([1, 2, 3, 4]), [pattern]);
  assert.equal(result.winningPatterns.length, 0);
  assert.equal(result.progress[0]?.progress.completed, 4);
});

test("una lectura OCR dudosa requiere confirmación y nunca se declara ganadora automáticamente", () => {
  const result = reviewExternalCard(card({
    reviewStatus: "needs-review",
    reviewNotes: ["Un número tiene baja confianza."],
  }), new Set([1, 2, 3, 4, 5]), [pattern]);
  assert.equal(result.needsReview, true);
  assert.deepEqual(result.winningPatterns, []);
});

test("expande lecturas incompletas a una cuadrícula 5×5 editable conservando posiciones leídas", () => {
  const sparse = card({ grid: [41, 4, 17, 42, 49, 64, 44, 28, 33, 50], layout: createCardLayout("loco-10") });
  const expanded = asFull5x5ReviewCard(sparse);
  assert.equal(expanded.grid.length, 25);
  assert.equal(expanded.layout?.type, "classic-5x5");
  assert.equal(expanded.grid[2], 41);
  assert.equal(expanded.grid[5], 4);
  assert.equal(expanded.grid[12], 44);
  assert.equal(expanded.grid[24], -1);
});
