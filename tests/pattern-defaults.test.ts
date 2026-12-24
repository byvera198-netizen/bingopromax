import assert from "node:assert/strict";
import test from "node:test";
import { normalizePatternDefaults } from "../lib/pattern-defaults";
import { manualAdditionalPatternCatalog } from "../lib/bingo";

test("normaliza patrones globales y conserva activación y destinos por defecto", () => {
  const defaults = normalizePatternDefaults({
    patterns: [
      {
        id: "number-1",
        name: "Número 1",
        category: "Números",
        cells: [0, 2, 4, 2, -1, 25],
        enabled: false,
      },
      {
        id: "custom-plane",
        name: "Avión personalizado",
        category: "Juegos adicionales",
        custom: true,
        cells: [1, 3, 5],
        playOn: ["classic-5x5", "invalid"],
      },
    ],
    deletedPatternIds: ["letter-b", "letter-b", "invalid id"],
  });

  assert.ok(defaults);
  assert.equal(defaults.patterns.length, 2);
  assert.deepEqual(defaults.patterns[0].cells, [0, 2, 4]);
  assert.equal(defaults.patterns[0].enabled, false);
  assert.deepEqual(defaults.patterns[0].playOn, ["numbers"]);
  assert.equal(defaults.patterns[1].custom, true);
  assert.deepEqual(defaults.patterns[1].playOn, ["classic-5x5"]);
  assert.deepEqual(defaults.deletedPatternIds, ["letter-b"]);
});

test("rechaza una configuración sin catálogo y no restaura identificadores eliminados", () => {
  assert.equal(normalizePatternDefaults({ deletedPatternIds: [] }), null);
  const defaults = normalizePatternDefaults({
    patterns: [{ id: "letter-a", name: "A", cells: [0, 1] }],
    deletedPatternIds: ["letter-a"],
  });
  assert.ok(defaults);
  assert.deepEqual(defaults.patterns, []);
  assert.deepEqual(defaults.deletedPatternIds, ["letter-a"]);
});

test("el ingreso manual incluye todo el catálogo adicional, Línea, Loco y patrones personalizados", () => {
  const custom = {
    id: "custom-extra", name: "Estrella nueva", description: "", color: "#fff",
    category: "Juegos adicionales", difficulty: "Alta", cells: [0, 2, 4], variants: [[0, 2, 4]], custom: true,
  };
  const catalog = manualAdditionalPatternCatalog([custom]);
  const names = catalog.map((pattern) => pattern.name);
  assert.ok(names.includes("Línea (16 números)"));
  assert.ok(names.includes("Loco (10 números)"));
  assert.ok(names.includes("Forma 3"));
  assert.ok(names.includes("Forma 5"));
  assert.ok(names.includes("Eche leche (7 números)"));
  assert.ok(names.includes("Keke Keke (6 números)"));
  assert.ok(names.includes("Estrella nueva"));
  assert.equal(catalog.find((pattern) => pattern.name === "Línea (16 números)")?.cells.length, 16);
  assert.equal(catalog.find((pattern) => pattern.name === "Loco (10 números)")?.cells.length, 10);
});
