/** Kaplista och materialåtgång. Rena beräkningar utan DOM. */
import { round } from "./model.js";

/**
 * Grupperar delarna: skivor per tjocklek, virke per dimension.
 * Lika stora delar i samma grupp slås ihop till en rad med antal.
 */
export function buildCutlist(parts, settings) {
  const groups = new Map();
  for (const p of parts) {
    const isWood = p.type === "regel";
    // 45×70 och 70×45 är samma regel, bara vänd.
    const thin = isWood ? Math.min(p.width, p.thickness) : p.thickness;
    const wide = isWood ? Math.max(p.width, p.thickness) : p.width;
    const key = isWood ? `regel:${thin}x${wide}` : `skiva:${thin}`;
    if (!groups.has(key)) groups.set(key, { type: p.type, thickness: thin, width: isWood ? wide : null, rows: new Map() });
    const rows = groups.get(key).rows;
    // Skivor vänds inte (längd/bredd styr fiberriktningen).
    const rowKey = `${p.length}x${wide}`;
    if (!rows.has(rowKey)) rows.set(rowKey, { count: 0, names: [], length: p.length, width: wide, thickness: thin });
    const row = rows.get(rowKey);
    row.count++;
    const name = p.name.trim() || "Namnlös del";
    if (!row.names.includes(name)) row.names.push(name);
  }

  return [...groups.values()]
    .map((g) => {
      const rows = [...g.rows.values()].sort((a, b) => b.length - a.length || b.width - a.width);
      const group = { ...g, rows, count: rows.reduce((n, r) => n + r.count, 0) };
      return g.type === "regel" ? withWoodTotals(group, settings) : withSheetTotals(group, settings);
    })
    .sort((a, b) => b.type.localeCompare(a.type) || a.thickness - b.thickness || a.width - b.width);
}

function withWoodTotals(group, { woodWaste }) {
  const meters = group.rows.reduce((sum, r) => sum + r.count * r.length, 0) / 1000;
  return { ...group, waste: woodWaste, net: meters, gross: meters * (1 + woodWaste / 100) };
}

function withSheetTotals(group, { sheetWaste, sheetLength, sheetWidth }) {
  const area = group.rows.reduce((sum, r) => sum + r.count * r.length * r.width, 0) / 1e6;
  const gross = area * (1 + sheetWaste / 100);
  const sheetArea = (sheetLength * sheetWidth) / 1e6;
  const long = Math.max(sheetLength, sheetWidth);
  const short = Math.min(sheetLength, sheetWidth);
  return {
    ...group,
    waste: sheetWaste,
    net: area,
    gross,
    // round() skyddar mot att 1,0000000001 blir två skivor.
    sheets: Math.max(1, Math.ceil(round(gross / sheetArea))),
    tooBig: group.rows
      .filter((r) => Math.max(r.length, r.width) > long || Math.min(r.length, r.width) > short)
      .flatMap((r) => r.names),
  };
}
