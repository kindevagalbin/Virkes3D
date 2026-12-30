/** Startpunkt: kopplar ihop lager, 3D-vy, paneler och knappar. */
import { Store, loadSaved, normalizeProject, emptyProject, resizePart, snapMove, moveGroup, formatNumber } from "./model.js";
import { createScene } from "./scene.js";
import { initUI, isMobile, setDrawer, setTab, toast } from "./ui.js";
import { initCutPlan } from "./cutplan-view.js";
import { exampleProject } from "./example.js";
import { openPrintView, download, fileName } from "./print.js";

import { createCloud } from "./cloud.js";
import { createAccountDialog } from "./account.js";

const $ = (selector) => document.querySelector(selector);

let storage = null;
try { storage = window.localStorage; } catch { /* blockerad av webbläsaren */ }

const store = new Store(loadSaved(storage) ?? emptyProject(), storage);
initUI(store, pick);
initCutPlan(store);

/* ---------- Markering ---------- */
let multi = false; // "Markera flera": varje tryck lägger till eller tar bort
function pick(id, additive = false) {
  if (id === null) {
    if (!multi && !additive) store.select(null);
  } else if (multi || additive) store.toggle(id);
  else store.select(id);
}
function setMulti(on) {
  multi = on;
  for (const b of document.querySelectorAll("[data-action=multi]")) b.setAttribute("aria-pressed", String(on));
}

/* ---------- 3D-vy ---------- */
let scene = null;
try {
  scene = createScene($("#viewport"), {
    onSelect: pick,
    onResize: (key, size, end) => {
      const { step } = store.project.settings;
      const snapped = Math.max(step, Math.round(size / step) * step);
      if (store.selected && snapped !== store.selected[key]) {
        store.update(() => resizePart(store.selected, key, snapped, end), false);
      }
    },
    onMove: (target, threshold) => {
      const moving = store.selection;
      if (!moving.length) return;
      const others = store.project.parts.filter((p) => !moving.includes(p));
      const [x, y, z] = snapMove(moving, others, target, { step: store.project.settings.step, threshold });
      store.update(() => moveGroup(moving, [x, y, z]), false);
      // Visa läget medan man drar; måtten kommer tillbaka när man släpper.
      $("#chip-dims").textContent = `X ${formatNumber(x)}  Y ${formatNumber(y)}  Z ${formatNumber(z)} mm`;
    },
    onPlace: (place) => {
      if (!place) return toast("Tryck på en kant, ett hörn eller en yta på en del.");
      const result = store.addPlace(place);
      if (!result) {
        const name = store.project.parts.find((p) => p.id === place.id)?.name.trim() || "delen";
        return toast(`Mäter från ${name}. Tryck nu på delen du vill mäta till.`);
      }
      if (isMobile.matches && document.body.dataset.drawer !== "closed") {
        setTab("redigera"); // där syns avståndet, så inget meddelande får täcka fältet
        $("#toast").classList.remove("show");
      } else toast(`Avstånd ${formatNumber(result.distance, 1)} mm. Ändra det exakt under Linjaler${isMobile.matches ? " i Redigera" : ""}.`);
    },
    onDragEnd: () => { store.commit(); store.emit(); },
    // Så många pixlar av vyn täcks av knapparna (se style.css).
    getInsets: () => {
      if (!isMobile.matches) return { top: 64, bottom: 72 };
      return document.body.dataset.drawer === "tall" ? { top: 56, bottom: 0 } : { top: 104, bottom: 62 };
    },
    onCamera: (camera) => {
      drawAxes(camera);
      $("#chip-hint").hidden = !scene?.lengthIsEndOn;
    },
  });
  store.subscribe(() => scene.sync(store));
  scene.sync(store);
  scene.fit();
} catch (err) {
  console.error(err);
  $("#fatal").hidden = false;
  $("#fatal").textContent = `3D-vyn kunde inte startas (${err.message}). Kontrollera att WebGL är påslaget i webbläsaren. Mått och kaplista fungerar ändå.`;
}

/** Axelindikatorn i hörnet följer kamerans vinkel. */
function drawAxes(camera) {
  const m = camera.matrixWorldInverse.elements; // kolumn i = världsaxel i sedd från kameran
  const axes = [["X", "#b93524"], ["Y", "#2f7a33"], ["Z", "#1f5bbd"]]
    .map(([label, color], i) => ({ label, color, x: m[i * 4] * 25, y: -m[i * 4 + 1] * 25, depth: m[i * 4 + 2] }))
    .sort((a, b) => a.depth - b.depth);
  $("#axis-gizmo").innerHTML = axes.map((a) =>
    `<line x2="${a.x.toFixed(1)}" y2="${a.y.toFixed(1)}" stroke="${a.color}"/>` +
    `<text x="${(a.x * 1.34).toFixed(1)}" y="${(a.y * 1.34).toFixed(1)}" fill="${a.color}">${a.label}</text>`).join("");
}

/* ---------- Vyer, dra-läge och kameralås ---------- */
for (const b of document.querySelectorAll("[data-view]")) {
  b.addEventListener("click", () => {
    scene?.setView(b.dataset.view);
    for (const other of document.querySelectorAll("[data-view]")) other.setAttribute("aria-pressed", String(other === b));
  });
}
// Pekskärm: inget läge är valt från början, så att ett finger vrider kameran.
let dragMode = window.matchMedia("(pointer: coarse)").matches ? null : "flytta";
let locked = false;
const applyModes = () => {
  scene?.setDragMode(dragMode);
  scene?.setLocked(locked);
  for (const b of document.querySelectorAll("[data-mode]")) b.setAttribute("aria-pressed", String(b.dataset.mode === dragMode));
  const lock = $("[data-action=lock]");
  lock.setAttribute("aria-pressed", String(locked));
  lock.querySelector("b").textContent = locked ? "På" : "Av";
};
const MODE_HELP = {
  flytta: "Dra i pilarna eller i själva delen för att flytta den.",
  storlek: "Dra i pilarna för att ändra måtten.",
  mat: "Tryck på den första kanten du vill mäta från.",
};
for (const b of document.querySelectorAll("[data-mode]")) {
  b.addEventListener("click", () => {
    dragMode = b.dataset.mode === dragMode ? null : b.dataset.mode; // samma knapp igen stänger av
    applyModes();
    if (store.pendingPlace) { store.pendingPlace = null; store.emit(); }
    if (!dragMode) return;
    if (dragMode === "mat") return toast(MODE_HELP.mat);
    const count = store.selection.length;
    if (!count) toast("Markera en del så visas pilarna.");
    else if (count > 1) toast(dragMode === "flytta" ? "Dra i pilarna eller i någon av delarna för att flytta alla." : "Storlek ändras på en del i taget. Markera bara en del.");
    else toast(MODE_HELP[dragMode]);
  });
}
applyModes();

/* ---------- Knappar ---------- */
const add = (type) => () => {
  store.addPart(type);
  scene?.reveal();
  if (isMobile.matches) setTab("redigera");
};
const actions = {
  undo: () => store.undo(),
  redo: () => store.redo(),
  "add-regel": add("regel"),
  "add-skiva": add("skiva"),
  duplicate: () => {
    if (!store.selection.length) return toast("Markera den del du vill kopiera först.");
    store.duplicateSelected();
    scene?.reveal();
    toast(store.selected
      ? `${store.selected.name} ligger till höger om möbeln. Välj Flytta för att dra den på plats.`
      : `${store.selection.length} kopior ligger till höger om möbeln. Välj Flytta för att dra dem på plats.`);
  },
  remove: () => {
    const { selection } = store;
    if (!selection.length) return toast("Markera den del du vill ta bort först.");
    store.removeSelected();
    toast(selection.length > 1
      ? `${selection.length} delar togs bort. Ångra tar tillbaka dem.`
      : `${selection[0].name || "Delen"} togs bort. Ångra tar tillbaka den.`);
  },
  "mirror-x": () => mirror(0),
  "mirror-z": () => mirror(2),
  "clear-rulers": () => store.removeRuler(),
  multi: () => {
    setMulti(!multi);
    if (multi) toast("Tryck på delarna du vill markera, i listan eller i 3D-vyn.");
  },
  "select-all": () => store.select(store.project.parts.map((p) => p.id)),
  deselect: () => { setMulti(false); store.select(null); },
  "edit-selected": () => setTab("redigera"),
  "drawer-size": () => setDrawer(document.body.dataset.drawer === "tall" ? "half" : "tall"),
  lock: () => { locked = !locked; applyModes(); },
  fit: () => scene?.fit(),
  example: () => replaceProject(exampleProject(), "Exempelmöbeln är laddad."),
  new: () => replaceProject(emptyProject(), "Ny tom ritning."),
  export: () => {
    const json = JSON.stringify(store.project, null, 2);
    download(new Blob([json], { type: "application/json" }), fileName(store.project.name, "json"));
  },
  import: () => $("#import-file").click(),
  print: () => {
    if (!scene) return toast("Utskriften behöver 3D-vyn, som inte kunde startas.");
    openPrintView(store.project, scene, toast);
  },
};
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-action]");
  if (b && !b.disabled) actions[b.dataset.action]();
});

function mirror(axis) {
  if (!store.selection.length) return toast("Markera den del du vill spegla först.");
  const problem = store.mirrorSelected(axis);
  if (problem === "ensam") return toast("Det finns inget att spegla mot. Lämna minst en del omarkerad.");
  if (problem === "mitten") return toast("Delen ligger redan mitt i möbeln, så spegelkopian hade hamnat på samma ställe.");
  scene?.reveal();
  toast(`${store.selected?.name ?? `${store.selection.length} kopior`} ligger på andra sidan med samma avstånd.`);
}

async function replaceProject(project, message) {
  if (cloud.user) {
    // Med konto blir det en ny ritning; den öppna ligger kvar under Mina ritningar.
    try {
      await cloud.startNew(project);
    } catch (err) {
      return toast(err.message);
    }
    setMulti(false);
    scene?.fit();
    return toast(`${message} Den förra ligger kvar under Mina ritningar.`);
  }
  const hadParts = store.project.parts.length > 0;
  setMulti(false);
  store.replace(project);
  scene?.fit();
  toast(hadParts ? `${message} Ångra tar tillbaka den förra ritningen.` : message);
}

$("#import-file").addEventListener("change", async (e) => {
  const [file] = e.target.files;
  e.target.value = ""; // samma fil ska kunna väljas igen
  if (!file) return;
  try {
    replaceProject(normalizeProject(JSON.parse(await file.text())), "Ritningen är importerad.");
  } catch (err) {
    toast(err instanceof SyntaxError ? "Filen kunde inte läsas. Välj en JSON-fil som exporterats härifrån." : err.message);
  }
});

/* ---------- Konto ---------- */
const cloud = createCloud(store, storage, {
  onChange: () => account.refresh(),
  onRecovery: () => account.open("password"),
  onMessage: toast,
});
const account = createAccountDialog(cloud, toast);
actions.account = () => account.open();
cloud.start().then(
  () => { $("#account-button").disabled = false; },
  (err) => console.error("Kontodelen kunde inte laddas", err), // resten av appen fungerar ändå
);

/* ---------- Kortkommandon ---------- */
document.addEventListener("keydown", (e) => {
  if (!$("#print-view").hidden || $("#account-dialog").open || e.target.closest("input, select, textarea")) return;
  const mod = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();
  if (mod && key === "z") { e.preventDefault(); e.shiftKey ? store.redo() : store.undo(); }
  else if (mod && key === "y") { e.preventDefault(); store.redo(); }
  else if (document.body.dataset.tab === "kapskiss") return; // delarna syns inte i 3D just nu
  else if (mod && key === "d" && store.selection.length) { e.preventDefault(); actions.duplicate(); }
  else if ((e.key === "Delete" || e.key === "Backspace") && store.selection.length) { e.preventDefault(); actions.remove(); }
  else if (mod && key === "a") { e.preventDefault(); actions["select-all"](); }
  else if (e.key === "Escape") actions.deselect();
});

window.virkes3d = { store, scene }; // för felsökning och webbläsartester
