/** Bygger tabellerna för kaplista och materialåtgång (panel + utskrift). */
import { TYPES, formatNumber as f } from "./model.js";
import { buildCutlist, cutText } from "./cutlist.js";

/** Liten hjälpare: el("td", { className: "num" }, "text", nod …). Text blir aldrig HTML. */
export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c !== null && c !== undefined));
  return node;
}

const table = (className, head, rows) =>
  el("table", { className },
    el("thead", {}, el("tr", {}, ...head.map((h) => el("th", { scope: "col" }, h)))),
    el("tbody", {}, ...rows.map((r) => el("tr", {}, ...r.map((c) => el("td", {}, c))))));

/** Delnamn med eventuella kapvinklar på raden under. */
function nameCell(row) {
  const cuts = cutText(row.cuts, f);
  return el("span", {}, row.names.join(", "), cuts ? el("small", {}, cuts) : null);
}

export const materialTitle = (g) =>
  g.type === "regel" ? `${TYPES.regel} ${f(g.thickness)} × ${f(g.width)} mm` : `${TYPES.skiva} ${f(g.thickness)} mm`;

export function renderCutlist(container, project) {
  const { parts, settings } = project;
  if (!parts.length) {
    container.replaceChildren(el("p", { className: "hint" }, "Kaplistan fylls i när du lägger till delar."));
    return;
  }
  const groups = buildCutlist(parts, settings);
  const nodes = groups.map((g) =>
    el("div", { className: "cut-group" },
      el("h3", {}, materialTitle(g)),
      table("cut-table", ["Antal", "Delnamn", "L × B × T (mm)"],
        g.rows.map((r) => [`${r.count} st`, nameCell(r), `${f(r.length)} × ${f(r.width)} × ${f(r.thickness)}`])),
      g.tooBig?.length
        ? el("p", { className: "warning" },
            `Får inte plats på en skiva ${f(settings.sheetLength)} × ${f(settings.sheetWidth)} mm: ${g.tooBig.join(", ")}.`)
        : null));

  if (groups.some((g) => g.rows.some((r) => r.cuts.some(Boolean)))) {
    nodes.push(el("p", { className: "hint" },
      "Kapvinklar anges för delens två ändar och räknas från ett rakt kap (0°). Speglade = som en tavelram, parallella = åt samma håll. L är längsta måttet, spets till spets."));
  }

  const unit = (g) => (g.type === "regel" ? "m" : "m²");
  nodes.push(
    el("div", { className: "cut-group" },
      el("h3", {}, "Materialåtgång"),
      table("material-table", ["Material", "Netto", "Med spill", "Skivor"],
        groups.map((g) => [
          materialTitle(g),
          `${f(g.net, 2, 2)}\u00a0${unit(g)}`,
          `${f(g.gross, 2, 2)}\u00a0${unit(g)} (+${f(g.waste)}\u00a0%)`,
          g.type === "skiva" ? `ca ${g.sheets} st` : "–",
        ])),
      el("p", { className: "hint" },
        groups.some((g) => g.type === "skiva")
          ? `Antal skivor räknas på ytan med skivformatet ${f(settings.sheetLength)} × ${f(settings.sheetWidth)} mm. Se om det räcker i fliken Kapskiss.`
          : "Löpmeter räknas på delarnas längd. Se om det räcker i fliken Kapskiss.")));
  container.replaceChildren(...nodes);
}
