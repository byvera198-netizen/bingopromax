import {
  defaultPatternPlayTargets,
  normalizeBingoPattern,
  type BingoPattern,
  type PatternPlayTarget,
} from "@/lib/bingo";

export interface PatternDefaultEntry extends BingoPattern {
  enabled: boolean;
}

export interface PatternDefaultsConfig {
  patterns: PatternDefaultEntry[];
  deletedPatternIds: string[];
}

const validPatternId = /^[a-z0-9][a-z0-9_-]{0,127}$/i;

export function normalizePatternDefaults(value: unknown): PatternDefaultsConfig | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const source = value as Record<string, unknown>;
  if (!Array.isArray(source.patterns)) return null;

  const patterns = new Map<string, PatternDefaultEntry>();
  for (const candidate of source.patterns.slice(0, 500)) {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) continue;
    const entry = candidate as Record<string, unknown>;
    const id = String(entry.id ?? "").trim();
    const name = String(entry.name ?? "").trim().slice(0, 120);
    const cells = Array.isArray(entry.cells)
      ? [...new Set(entry.cells.filter((cell): cell is number =>
          typeof cell === "number" && Number.isInteger(cell) && cell >= 0 && cell < 25,
        ))]
      : [];
    if (!validPatternId.test(id) || !name || !cells.length) continue;

    const normalized = normalizeBingoPattern({
      id,
      name,
      description: String(entry.description ?? "").trim().slice(0, 500),
      color: /^#[0-9a-f]{6}$/i.test(String(entry.color ?? "")) ? String(entry.color) : "#d7ff3f",
      category: String(entry.category ?? "Personalizado").trim().slice(0, 80) || "Personalizado",
      difficulty: String(entry.difficulty ?? "Media").trim().slice(0, 24) || "Media",
      cells,
      variants: [cells],
      custom: entry.custom === true,
    });
    const playOn: PatternPlayTarget[] = Array.isArray(entry.playOn)
      ? [...new Set(entry.playOn.filter((target): target is PatternPlayTarget =>
          target === "numbers" || target === "classic-5x5",
        ))]
      : defaultPatternPlayTargets(normalized);
    patterns.set(id, {
      ...normalized,
      playOn,
      enabled: entry.enabled !== false,
    });
  }

  const deletedPatternIds = Array.isArray(source.deletedPatternIds)
    ? [...new Set(source.deletedPatternIds
        .map((id) => String(id).trim())
        .filter((id) => validPatternId.test(id)))].slice(0, 500)
    : [];
  const deleted = new Set(deletedPatternIds);
  return {
    patterns: [...patterns.values()].filter((pattern) => !deleted.has(pattern.id)),
    deletedPatternIds,
  };
}
