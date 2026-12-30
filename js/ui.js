/** Paneler, formulär och flikar. Läser från och skriver till Store. */
import {
  TYPES, LIMITS, rotationMatrix, turn, levelCut, cutsFit, endName, CUT_MAX, moveGroup, measure, totalBounds,
  parseNumber, formatInput, formatNumber as f, round,
} from "./model.js";
import { FINISHES, finishKey } from "./finishes.js";
import { el, renderCutlist } from "./cutlist-view.js";

const $ = (selector) => document.querySelector(selector);
export const isMobile = window.matchMedia("(max-width: 767px)");

/* ---------- Meddelanden ---------- */
let toastTimer;
export function toast(text) {
  const node = $("#toast");
  node.textContent = text;
  node.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.remove("show"), 4500);
}

/* ---------- Flikar och bottenpanel ---------- */
export function setTab(tab) {
  document.body.dataset.tab = tab;
  if (document.body.dataset.drawer === "closed") setDrawer("half");
  syncTabs();
  $(".panel-body").scrollTop = 0;
}
export function setDrawer(state) {
  document.body.dataset.drawer = state;
  $(".drawer-size").setAttribute("aria-label", state === "tall" ? "Mindre panel" : "Större panel");
  syncTabs();
}
function syncTabs() {
  const { tab, drawer } = document.body.dataset;
  for (const b of document.querySelectorAll(".tabs [data-tab]")) {
    // På desktop visas Delar och Redigera tillsammans under fliken Delar.
    const current = b.dataset.tab === tab || (!isMobile.matches && tab === "redigera" && b.dataset.tab === "delar");
    b.setAttribute("aria-expanded", String(current && (!isMobile.matches || drawer !== "closed")));
  }
}
function initTabs() {
  for (const b of document.querySelectorAll(".tabs [data-tab]")) {
    b.addEventListener("click", () => {
      const open = document.body.dataset.drawer !== "closed";
      if (isMobile.matches && open && b.dataset.tab === document.body.dataset.tab) setDrawer("closed");
      else setTab(b.dataset.tab);
    });
  }
  isMobile.addEventListener("change", syncTabs);
  syncTabs();
}

/* ---------- Sifferfält med minus/plus ---------- */
let fieldId = 0;
/**
 * get() läser värdet, set(v, commit) skriver det. commit är false medan man
 * skriver, så att hela inmatningen blir ett enda ångra-steg.
 */
export function numberField({ label, unit = "mm", min, max, signed = false, getStep, get, set, commit }) {
  const id = `falt-${++fieldId}`;
  const input = el("input", { id, type: "text", autocomplete: "off", enterKeyHint: "done" });
  input.inputMode = "decimal";
  const valid = (v) => Number.isFinite(v) && v >= min && v <= max;
  const sync = () => {
    // Skriv inte över det användaren håller på att skriva.
    const typed = parseNumber(input.value);
    if (document.activeElement === input && round(typed) === round(get())) return;
    if (document.activeElement === input && !valid(typed)) return;
    input.value = formatInput(get());
    input.removeAttribute("aria-invalid");
  };
  input.addEventListener("focus", () => input.select());
  input.addEventListener("input", () => {
    const v = parseNumber(input.value);
    input.toggleAttribute("aria-invalid", !valid(v));
    if (valid(v)) set(round(v), false);
  });
  input.addEventListener("change", () => {
    const v = parseNumber(input.value);
    if (!valid(v)) toast(`${label}: ange ett tal mellan ${f(min)} och ${f(max)}.`);
    commit();
    input.value = formatInput(get());
    input.removeAttribute("aria-invalid");
  });
  const nudge = (direction) => {
    set(round(Math.min(max, Math.max(min, get() + direction * getStep()))), true);
    input.value = formatInput(get());
  };
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); input.blur(); }
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      nudge(e.key === "ArrowUp" ? 1 : -1);
    }
  });
  const button = (text, aria, onclick) => el("button", { type: "button", ariaLabel: aria, onclick }, text);
  const node = el("div", { className: "row number-row" },
    el("label", { htmlFor: id }, label),
    el("div", { className: "stepper" },
      // Mobilernas siffertangentbord saknar ofta minustecken.
      signed ? button("±", `Byt tecken på ${label}`, () => { set(round(-get()), true); input.value = formatInput(get()); }) : null,
      button("−", `Minska ${label}`, () => nudge(-1)),
      input,
      button("+", `Öka ${label}`, () => nudge(1)),
      el("span", { className: "unit" }, unit)));
  return { node, sync };
}

/* ---------- Vanliga lägen ---------- */
const ORIENTATIONS = [
  ["Liggande", { rx: 0, ry: 0, rz: 0 }],
  ["Liggande på djupet", { rx: 0, ry: 90, rz: 0 }],
  ["Stående sida", { rx: 0, ry: 0, rz: 90 }],
  ["Front, liggande", { rx: 90, ry: 0, rz: 0 }],
  ["Front, stående", { rx: 0, ry: 90, rz: 90 }],
];
/** Samma läge kan skrivas med olika vinklar; jämför hur måtten ligger. */
const footprint = (r) => rotationMatrix(r).map((row) => row.map(Math.abs)).join();

const REGEL_PRESETS = [[45, 45], [45, 70], [45, 95], [28, 120], [22, 95], [34, 45]];
const SKIVA_PRESETS = [12, 16, 18, 22];

/* ---------- Redigera del ---------- */
function initEditForm(store) {
  const form = $("#edit-form");
  form.addEventListener("submit", (e) => e.preventDefault());
  const change = (fn, commit = true) => {
    if (store.selected) store.update(() => fn(store.selected), commit);
  };
  const commit = () => { store.commit(); store.emit(); };
  const getStep = () => store.project.settings.step;

  const name = el("input", { id: "del-namn", type: "text", maxLength: 80, enterKeyHint: "done" });
  name.addEventListener("input", () => change((p) => (p.name = name.value), false));
  name.addEventListener("change", commit);
  name.addEventListener("keydown", (e) => { if (e.key === "Enter") name.blur(); });

  const type = el("select", { id: "del-typ" }, ...Object.entries(TYPES).map(([value, text]) => el("option", { value }, text)));
  type.addEventListener("change", () => change((p) => (p.type = type.value)));

  const field = (key, label, extra) =>
    numberField({
      label, getStep, commit,
      get: () => store.selected?.[key] ?? 0,
      set: (v, c) => change((p) => (p[key] = v), c),
      ...extra,
    });
  const dim = { min: LIMITS.dimMin, max: LIMITS.dimMax };
  const pos = { min: -LIMITS.posMax, max: LIMITS.posMax, signed: true };
  const dims = [field("length", "Längd", dim), field("width", "Bredd", dim), field("thickness", "Tjocklek", dim)];
  const position = [field("x", "X, från vänster", pos), field("y", "Y, från golvet", pos), field("z", "Z, från baksidan", pos)];

  const presets = el("div", { className: "chips", role: "group", ariaLabel: "Snabbval för mått" });
  const orientation = el("div", { className: "chips", role: "group", ariaLabel: "Snabbval för läge" },
    ...ORIENTATIONS.map(([label, r]) =>
      el("button", { type: "button", onclick: () => change((p) => Object.assign(p, r)) }, label)));

  const rotations = ["rx", "ry", "rz"].map((key) => {
    const buttons = [0, 90, 180, 270].map((deg) =>
      el("button", { type: "button", onclick: () => change((p) => (p[key] = deg)) }, `${deg}°`));
    const axis = key[1].toUpperCase();
    return {
      key, buttons,
      node: el("div", { className: "row" }, el("span", {}, `Runt ${axis}`),
        el("div", { className: "button-row", role: "group", ariaLabel: `Rotation runt ${axis}` }, ...buttons)),
      field: field(key, `Vinkel ${axis}`, { min: -360, max: 360, signed: true, unit: "°", getStep: () => 1 }),
    };
  });

  // Kapvinklar: en grupp per ände. Rubriken följer hur delen ligger just nu.
  const ends = [["A", -1], ["B", 1]].map(([letter, end]) => {
    const heading = el("h4");
    const cutField = (key, label) => field(key, label, { min: -CUT_MAX, max: CUT_MAX, signed: true, unit: "°", getStep: () => 1 });
    const fields = [cutField(`cut${letter}W`, "Över bredden"), cutField(`cut${letter}T`, "Över tjockleken")];
    const setCut = (w) => change((p) => { p[`cut${letter}W`] = w; p[`cut${letter}T`] = 0; });
    const level = (kind) => {
      const trial = { ...store.selected };
      if (!levelCut(trial, end, kind)) return toast(`Det går inte att kapa ${kind} med delens lutning.`);
      change((p) => levelCut(p, end, kind));
    };
    const chip = (text, onclick) => el("button", { type: "button", onclick }, text);
    const node = el("div", { className: "cut-end", role: "group" }, heading,
      el("div", { className: "chips" }, chip("Rakt", () => setCut(0)), chip("45°", () => setCut(45)),
        chip("Vågrätt", () => level("vågrätt")), chip("Lodrätt", () => level("lodrätt"))),
      ...fields.map((x) => x.node));
    return { end, heading, fields, node };
  });
  const cutWarning = el("p", { className: "warning" }, "Kapen korsar varandra. Gör delen längre eller minska vinklarna.");

  const finish = el("select", { id: "del-yta" }, el("option", { value: "" }, "Som möbeln"),
    ...Object.entries(FINISHES).map(([value, x]) => el("option", { value }, x.label)));
  finish.addEventListener("change", () => change((p) => (p.finish = finish.value || null)));

  form.append(
    el("div", { className: "row" }, el("label", { htmlFor: "del-namn" }, "Namn"), name),
    el("div", { className: "row" }, el("label", { htmlFor: "del-typ" }, "Materialtyp"), type),
    el("h3", {}, "Mått"),
    presets, ...dims.map((x) => x.node),
    el("p", { className: "hint" }, "Snabbvalen är vanliga hyvlade mått. Mät ditt material och skriv in det verkliga måttet."),
    el("h3", {}, "Läge"),
    orientation, ...rotations.flatMap((r) => [r.node, r.field.node]),
    el("p", { className: "hint" }, "Z lutar delen i sidled, X lutar den framåt eller bakåt och Y vrider den på golvet."),
    el("h3", {}, "Kapvinklar"),
    ...ends.map((x) => x.node), cutWarning,
    el("p", { className: "hint" }, "0° är ett rakt kap. Vågrätt och Lodrätt räknar ut vinkeln från delens lutning, tryck igen om du ändrar lutningen. ± vänder kapet. Längden mäts från spets till spets."),
    el("h3", {}, "Position"),
    ...position.map((x) => x.node),
    el("button", { type: "button", onclick: () => change((p) => (p.y = 0)) }, "Ställ på golvet (Y = 0)"),
    el("p", { className: "hint" }, "Du kan också välja Flytta i 3D-vyn och dra i pilarna eller i delen. Delen följer ytan du tar tag i: ovansidan längs golvet, framsidan i sidled och höjd. Positionen är delens hörn längst till vänster, längst ned och längst bak. Nollpunkten är där de färgade axlarna möts."),
    el("h3", {}, "Yta"),
    el("div", { className: "row" }, el("label", { htmlFor: "del-yta" }, "Ytbehandling"), finish));

  let presetType = null;
  return () => {
    const part = store.selected;
    form.hidden = !part;
    $("#edit-empty").hidden = store.selection.length > 0;
    if (!part) return;
    if (document.activeElement !== name || name.dataset.id !== part.id) name.value = part.name;
    name.dataset.id = part.id;
    type.value = part.type;
    finish.value = part.finish ?? "";

    if (presetType !== part.type) {
      presetType = part.type;
      const list = part.type === "regel"
        ? REGEL_PRESETS.map(([t, w]) => ({ text: `${t}×${w}`, thickness: t, width: w }))
        : SKIVA_PRESETS.map((t) => ({ text: `${t} mm`, thickness: t }));
      presets.replaceChildren(...list.map(({ text, ...values }) => {
        const b = el("button", { type: "button", onclick: () => change((p) => Object.assign(p, values)) }, text);
        b.presetValues = values;
        return b;
      }));
    }
    for (const b of presets.children) {
      b.setAttribute("aria-pressed", String(Object.entries(b.presetValues).every(([k, v]) => part[k] === v)));
    }
    [...orientation.children].forEach((b, i) =>
      b.setAttribute("aria-pressed", String(footprint(ORIENTATIONS[i][1]) === footprint(part))));
    for (const r of rotations) {
      r.buttons.forEach((b, i) => b.setAttribute("aria-pressed", String(turn(part[r.key]) === i * 90)));
    }
    for (const x of ends) {
      x.heading.textContent = `Kap i ${endName(part, x.end)} änden`;
      x.node.setAttribute("aria-label", x.heading.textContent);
    }
    cutWarning.hidden = cutsFit(part);
    for (const x of [...dims, ...position, ...rotations.map((r) => r.field), ...ends.flatMap((e) => e.fields)]) x.sync();
  };
}

/* ---------- Flera markerade delar ---------- */
function initGroupForm(store) {
  const form = $("#group-form");
  const title = el("h3");
  const field = (i, label) =>
    numberField({
      label, min: -LIMITS.posMax, max: LIMITS.posMax, signed: true,
      getStep: () => store.project.settings.step,
      get: () => totalBounds(store.selection)?.min[i] ?? 0,
      set: (v, c) => {
        if (!store.selection.length) return;
        const target = [...totalBounds(store.selection).min];
        target[i] = v;
        store.update(() => moveGroup(store.selection, target), c);
      },
      commit: () => { store.commit(); store.emit(); },
    });
  const fields = [field(0, "X, från vänster"), field(1, "Y, från golvet"), field(2, "Z, från baksidan")];
  form.append(title, ...fields.map((x) => x.node),
    el("p", { className: "hint" }, "Positionen gäller gruppens ytterhörn, och delarna behåller sina lägen inbördes. Markera en ensam del för att ändra mått och vinklar."));
  return () => {
    const count = store.selection.length;
    form.hidden = count < 2;
    if (count < 2) return;
    title.textContent = `Flytta ${count} delar`;
    for (const x of fields) x.sync();
  };
}

/* ---------- Linjaler ---------- */
function initRulers(store) {
  const box = $("#ruler-tools");
  const list = $("#ruler-list");
  let shown = null;
  let fields = [];
  const nameOf = (id) => store.project.parts.find((p) => p.id === id)?.name.trim() || "Namnlös del";
  const distance = (ruler) => measure(store.project.parts, ruler)?.distance ?? 0;
  const row = (ruler) => {
    const caption = el("p", { className: "ruler-name" });
    const own = ruler.a.id === ruler.b.id;
    const field = own ? null : numberField({
      label: "Avstånd", min: 0, max: LIMITS.posMax,
      getStep: () => store.project.settings.step,
      get: () => distance(ruler),
      set: (v, c) => {
        if (!store.setRulerDistance(ruler, v, c)) toast("Delarna ligger kant i kant. Flytta isär dem lite först.");
      },
      commit: () => { store.commit(); store.emit(); },
    });
    const value = el("p");
    const ways = [["Sidled", 0], ["Höjd", 1], ["Djup", 2], ["Snett", null]].map(([text, along]) =>
      ({ along, button: el("button", { type: "button", onclick: () => store.setRulerAlong(ruler, along) }, text) }));
    fields.push(() => {
      caption.textContent = own ? nameOf(ruler.a.id) : `${nameOf(ruler.a.id)} → ${nameOf(ruler.b.id)}`;
      for (const w of ways) w.button.setAttribute("aria-pressed", String(w.along === ruler.along));
      if (field) field.sync();
      else value.textContent = `${f(distance(ruler))} mm`;
    });
    return el("div", { className: "ruler" },
      el("div", { className: "ruler-head" }, caption,
        el("button", { type: "button", onclick: () => store.removeRuler(ruler) }, "Ta bort linjal")),
      el("div", { className: "button-row", role: "group", ariaLabel: "Mät i riktning" }, ...ways.map((w) => w.button)),
      field ? field.node : value);
  };
  return () => {
    const rulers = store.rulers.filter((r) => measure(store.project.parts, r));
    box.hidden = !rulers.length;
    const key = rulers.map((r) => r.id).join();
    if (key !== shown) {
      shown = key;
      fields = [];
      list.replaceChildren(...[...rulers].reverse().map(row)); // senaste överst
    }
    for (const sync of fields) sync();
  };
}

/* ---------- Dellista ---------- */
function initPartList(store, pick) {
  const list = $("#part-list");
  let lastSelected = null;
  return () => {
    const { parts } = store.project;
    if (!parts.length) {
      list.replaceChildren(el("li", { className: "hint" }, "Inga delar än."));
      return;
    }
    // Återanvänd rader så att fokus och scrollposition ligger kvar.
    while (list.children.length > parts.length || (list.firstChild && !list.firstChild.partButton)) list.lastChild.remove();
    parts.forEach((part, i) => {
      let row = list.children[i];
      if (!row) {
        row = el("li");
        row.partButton = el("button", { type: "button" }, el("strong"), el("span"));
        row.partButton.addEventListener("click", (e) => pick(row.partId, e.ctrlKey || e.metaKey || e.shiftKey));
        row.append(row.partButton);
        list.append(row);
      }
      row.partId = part.id;
      row.partButton.setAttribute("aria-pressed", String(store.selectedIds.includes(part.id)));
      row.partButton.children[0].textContent = part.name.trim() || "Namnlös del";
      row.partButton.children[1].textContent = dimsText(part);
    });
    if (store.selectedIds.at(-1) !== lastSelected) {
      lastSelected = store.selectedIds.at(-1);
      const row = [...list.children].find((r) => r.partId === lastSelected);
      row?.scrollIntoView({ block: "nearest" });
    }
  };
}
const dimsText = (p) => `${f(p.length)} × ${f(p.width)} × ${f(p.thickness)}`;

/* ---------- Kaplista ---------- */
function initCutlist(store) {
  const commit = () => { store.commit(); store.emit(); };
  const setting = (key, label, unit, min, max, step) =>
    numberField({
      label, unit, min, max, commit,
      getStep: () => step,
      get: () => store.project.settings[key],
      set: (v, c) => store.update((p) => (p.settings[key] = v), c),
    });
  const fields = [
    setting("woodWaste", "Spill, virke", "%", 0, 200, 1),
    setting("sheetWaste", "Spill, skivor", "%", 0, 200, 1),
    setting("sheetLength", "Skivans längd", "mm", 100, LIMITS.dimMax, 10),
    setting("sheetWidth", "Skivans bredd", "mm", 100, LIMITS.dimMax, 10),
  ];
  $("#cut-settings").append(...fields.map((x) => x.node));
  return () => {
    renderCutlist($("#cutlist"), store.project);
    for (const x of fields) x.sync();
  };
}

/* ---------- Ytbehandling och inställningar ---------- */
/** Ytan på de markerade delarna om alla har samma, annars null. */
function commonFinish(store) {
  const keys = new Set(store.selection.map((p) => finishKey(p, store.project)));
  return keys.size === 1 ? [...keys][0] : null;
}
function initMore(store) {
  const target = () => $("input[name=finish-target]:checked").value;
  const buttons = Object.entries(FINISHES).map(([key, x]) => {
    const swatch = el("i");
    swatch.style.background = x.grain
      ? `repeating-linear-gradient(94deg, ${x.base} 0 5px, color-mix(in srgb, ${x.base}, ${x.grain} 45%) 6px 7px, ${x.base} 9px 13px)`
      : x.base;
    const b = el("button", { type: "button" }, swatch, x.label);
    b.addEventListener("click", () => {
      if (target() === "part") {
        if (!store.selection.length) return toast("Markera en del först.");
        store.update(() => { for (const part of store.selection) part.finish = key; });
      } else {
        store.update((p) => {
          p.finish = key;
          for (const part of p.parts) part.finish = null; // hela möbeln får samma yta
        });
      }
    });
    b.finishKey = key;
    return b;
  });
  $("#finish-swatches").append(...buttons);
  const step = $("#step"), showDims = $("#show-dims");
  step.addEventListener("change", () => store.update((p) => (p.settings.step = Number(step.value))));
  showDims.addEventListener("change", () => store.update((p) => (p.settings.showDims = showDims.checked)));

  const refresh = () => {
    const current = target() === "part" ? commonFinish(store) : store.project.finish;
    for (const b of buttons) b.setAttribute("aria-pressed", String(b.finishKey === current));
    step.value = String(store.project.settings.step);
    showDims.checked = store.project.settings.showDims;
  };
  for (const r of document.querySelectorAll("input[name=finish-target]")) r.addEventListener("change", refresh);
  return refresh;
}

/* ---------- Allt tillsammans ---------- */
export function initUI(store, pick) {
  initTabs();
  const refreshers = [initPartList(store, pick), initEditForm(store), initGroupForm(store), initRulers(store), initCutlist(store), initMore(store)];
  const projectName = $("#project-name");
  projectName.addEventListener("input", () => store.update((p) => (p.name = projectName.value), false));
  projectName.addEventListener("change", () => { store.commit(); store.emit(); });
  projectName.addEventListener("keydown", (e) => { if (e.key === "Enter") projectName.blur(); });

  let warned = false;
  const refresh = () => {
    for (const fn of refreshers) fn();
    if (document.activeElement !== projectName) projectName.value = store.project.name;
    const { selected, selection } = store;
    const has = store.project.parts.length > 0;
    for (const [action, enabled] of [
      ["undo", store.canUndo], ["redo", store.canRedo],
      ["print", has],
    ]) {
      for (const b of document.querySelectorAll(`[data-action=${action}]`)) b.disabled = !enabled;
    }
    // Går att trycka på även utan markerad del: då förklarar appen vad som saknas.
    for (const b of document.querySelectorAll("[data-action=duplicate], [data-action=remove]")) {
      b.classList.toggle("dimmed", !selection.length);
    }
    $("#mirror-tools").hidden = !selection.length;
    $("#empty-state").hidden = has;
    $("#selection-chip").hidden = !selection.length;
    $("#selection-chip [data-action=deselect]").hidden = selection.length < 2;
    if (selection.length > 1) {
      const [w, h, d] = totalBounds(selection).size;
      $("#chip-name").textContent = `${selection.length} delar markerade`;
      $("#chip-dims").textContent = `${f(w)} × ${f(d)} × ${f(h)} mm`;
    }
    if (selected) {
      $("#chip-name").textContent = selected.name.trim() || "Namnlös del";
      $("#chip-dims").textContent = `${dimsText(selected)} mm`;
    }
    if (store.saveFailed && !warned) {
      warned = true;
      toast("Webbläsaren kan inte spara ritningen. Exportera JSON innan du stänger.");
    }
  };
  store.subscribe(refresh);
  refresh();
}
