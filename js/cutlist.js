/** Kaplista och materialåtgång. Rena beräkningar utan DOM. */
import { round } from "./model.js";

/**
 * Kapvinklar [A bredd, A tjocklek, B bredd, B tjocklek] skrivna på samma sätt
 * för delar som är lika men vända eller vridna. Spegelvända delar skiljs åt,
 * eftersom de måste kapas var för sig.
 */
function canonicalCuts(p, swapped) {
  // En regel på högkant vrids 90° så att "bredd" alltid är det bredare måttet.
  const [aw, at, bw, bt] = swapped
    ? [p.cutAT, -p.cutAW, p.cutBT, -p.cutBW]
    : [p.cutAW, p.cutAT, p.cutBW, p.cutBT];
  return [[aw, at, bw, bt], [-aw, -at, -bw, -bt], [-bw, bt, -aw, at], [bw, -bt, aw, -at]]
    .map((c) => c.map((v) => v + 0))
    .sort((a, b) => { const i = a.findIndex((v, j) => v !== b[j]); return i < 0 ? 0 : b[i] - a[i]; })[0];
}

/** Kapvinklarna i klartext, eller "" för raka kap. */
export function cutText([aw, at, bw, bt], format) {
  const describe = (a, b, across) => {
    if (!a && !b) return null;
    const relation = a && b ? (a * b > 0 ? ", speglade" : ", parallella") : "";
    return `${format(Math.abs(a))}° / ${format(Math.abs(b))}° över ${across}${relation}`;
  };
  const text = [describe(aw, bw, "bredden"), describe(at, bt, "tjockleken")].filter(Boolean).join("; ");
  return text && `Kapas ${text}`;
}

/** Materialet en del sågas ur. 45×70 och 70×45 är samma regel, bara vänd. */
export function materialOf(p) {
  if (p.type !== "regel") return { key: `skiva:${p.thickness}`, type: p.type, thickness: p.thickness, width: null, wide: p.width };
  const thin = Math.min(p.width, p.thickness), wide = Math.max(p.width, p.thickness);
  return { key: `regel:${thin}x${wide}`, type: p.type, thickness: thin, width: wide, wide };
}
export const compareMaterials = (a, b) => b.type.localeCompare(a.type) || a.thickness - b.thickness || a.width - b.width;

/**
 * Grupperar delarna: skivor per tjocklek, virke per dimension.
 * Lika stora delar i samma grupp slås ihop till en rad med antal.
 */
export function buildCutlist(parts, settings) {
  const groups = new Map();
  for (const p of parts) {
    const isWood = p.type === "regel";
    const { key, type, thickness: thin, width, wide } = materialOf(p);
    if (!groups.has(key)) groups.set(key, { type, thickness: thin, width, rows: new Map() });
    const rows = groups.get(key).rows;
    // Skivor vänds inte (längd/bredd styr fiberriktningen).
    const cuts = canonicalCuts(p, isWood && p.thickness > p.width);
    const rowKey = `${p.length}x${wide}:${cuts}`;
    if (!rows.has(rowKey)) rows.set(rowKey, { count: 0, names: [], length: p.length, width: wide, thickness: thin, cuts });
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
    .sort(compareMaterials);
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
