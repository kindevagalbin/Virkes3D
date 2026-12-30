/** Utskriftsvänlig ritning: stillbilder, yttermått, kaplista och material. */
import { totalBounds, formatNumber as f } from "./model.js";
import { el, renderCutlist } from "./cutlist-view.js";
import { renderPrintPlan } from "./cutplan-view.js";

export const fileName = (name, ext) =>
  `${name.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "") || "mobel"}.${ext}`;

export function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = el("a", { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/** Data-URL → fil utan fetch, så att det fungerar även med strikt CSP. */
function dataUrlToFile(url, name) {
  const bytes = Uint8Array.from(atob(url.split(",")[1]), (c) => c.charCodeAt(0));
  return new File([bytes], name, { type: "image/png" });
}

export function openPrintView(project, scene, toast) {
  const view = document.getElementById("print-view");
  const app = document.getElementById("app");
  const opener = document.activeElement;
  const bounds = totalBounds(project.parts);
  const name = project.name.trim() || "Min möbel";
  const [w, h, d] = bounds.size;

  const main = scene.snapshot(null, 1800, 1100);
  const small = [["framifran", "Framifrån"], ["sida", "Från sidan"], ["ovanifran", "Ovanifrån"]]
    .map(([key, label]) => [scene.snapshot(key, 900, 800, 1.5), label]);
  const image = dataUrlToFile(main, fileName(name, "png"));

  const close = () => {
    view.hidden = true;
    view.replaceChildren();
    app.inert = false;
    document.body.classList.remove("printing");
    document.removeEventListener("keydown", onKey);
    opener?.focus?.();
  };
  const onKey = (e) => { if (e.key === "Escape") close(); };

  const canShare = Boolean(navigator.canShare?.({ files: [image] }));
  const share = async () => {
    try {
      await navigator.share({ files: [image], title: name });
    } catch (err) {
      if (err.name !== "AbortError") toast("Det gick inte att dela bilden. Använd Spara bild i stället.");
    }
  };
  const button = (text, onclick, className = "") => el("button", { type: "button", className, onclick }, text);
  const closeButton = button("Stäng", close);

  const cutlist = el("div");
  renderCutlist(cutlist, project);
  const plan = el("div", { className: "print-plan" });
  renderPrintPlan(plan, project);

  view.replaceChildren(
    el("div", { className: "print-toolbar" },
      closeButton,
      button("Skriv ut / spara PDF", () => window.print(), "primary"),
      button("Spara bild", () => download(image, image.name)),
      canShare ? button("Dela bild", share) : null),
    el("article", { className: "sheet" },
      el("header", {},
        el("h1", {}, name),
        el("p", {}, `Ritad ${new Date().toLocaleDateString("sv-SE")}. Alla mått i mm.`)),
      el("p", { className: "overall" }, "Yttermått (bredd × djup × höjd): ", el("strong", {}, `${f(w)}\u00a0×\u00a0${f(d)}\u00a0×\u00a0${f(h)}\u00a0mm`)),
      el("img", { className: "main-image", src: main, alt: `3D-bild av ${name}` }),
      el("div", { className: "small-images" },
        ...small.map(([src, label]) => el("figure", {}, el("img", { src, alt: `${name}, ${label.toLowerCase()}` }), el("figcaption", {}, label)))),
      el("h2", {}, "Kaplista"),
      cutlist,
      el("h2", {}, "Kapskiss"),
      plan));
  view.hidden = false;
  view.scrollTop = 0;
  app.inert = true;
  document.body.classList.add("printing");
  document.addEventListener("keydown", onKey);
  closeButton.focus();
}
