/** Dialogen för konto: logga in, skapa konto, lösenord och Mina ritningar. */
import { el } from "./cutlist-view.js";
import { cloudError } from "./cloud.js";
import { emptyProject } from "./model.js";

const MIN_PASSWORD = 8;

export function createAccountDialog(cloud, toast) {
  const dialog = document.getElementById("account-dialog");
  const body = document.getElementById("account-body");
  let view = "login";
  let email = "";

  const button = (text, onclick, className = "") => el("button", { type: "button", className, onclick }, text);
  const note = (text) => el("p", { className: "hint" }, text);

  /** Kör något mot servern med knapparna spärrade, och visar fel i dialogen. */
  async function run(task) {
    const error = body.querySelector(".form-error");
    if (error) error.textContent = "";
    body.inert = true;
    try {
      await task();
      return true;
    } catch (err) {
      const text = cloudError(err);
      const place = body.querySelector(".form-error");
      if (place) place.textContent = text;
      else toast(text);
      return false;
    } finally {
      body.inert = false;
    }
  }

  const field = (label, props) => el("label", { className: "account-field" }, label, el("input", { required: true, ...props }));
  const emailField = () => field("E-post", { type: "email", name: "email", autocomplete: "email", value: email });
  const passwordField = (label, autocomplete) =>
    field(label, { type: "password", name: "password", autocomplete, minLength: autocomplete === "new-password" ? MIN_PASSWORD : 1 });

  function form(title, submitText, fields, onSubmit, ...after) {
    const node = el("form", { className: "account-form" },
      el("h2", {}, title), ...fields,
      el("p", { className: "form-error warning", role: "alert" }),
      el("button", { type: "submit", className: "primary" }, submitText), ...after);
    node.addEventListener("submit", (e) => {
      e.preventDefault();
      const data = new FormData(node);
      email = String(data.get("email") ?? email).trim();
      run(() => onSubmit(String(data.get("password") ?? "")));
    });
    return node;
  }

  const views = {
    login: () =>
      form("Logga in", "Logga in", [
        note("Med ett konto sparas dina ritningar så att du når dem från både telefon och dator."),
        emailField(), passwordField("Lösenord", "current-password"),
      ], async (password) => {
        await cloud.signIn(email, password);
        dialog.close();
        toast("Du är inloggad. Ritningen sparas nu i ditt konto.");
      }, button("Skapa konto", () => go("signup")), button("Glömt lösenordet?", () => go("forgot"), "plain")),

    signup: () =>
      form("Skapa konto", "Skapa konto", [
        emailField(), passwordField(`Lösenord (minst ${MIN_PASSWORD} tecken)`, "new-password"),
        note("Vi sparar din e-postadress och dina ritningar hos Supabase för att kontot ska fungera. Du kan ta bort kontot och allt innehåll när du vill."),
      ], async (password) => {
        if (await cloud.signUp(email, password)) {
          dialog.close();
          toast("Kontot är skapat och du är inloggad.");
        } else go("check");
      }, button("Jag har redan ett konto", () => go("login"))),

    check: () =>
      el("div", { className: "account-form" }, el("h2", {}, "Kolla din e-post"),
        el("p", {}, `Vi har skickat en länk till ${email}. Öppna den för att bekräfta adressen, så är kontot klart.`),
        note("Hittar du inget mejl? Titta i skräpposten. Har du redan ett konto med adressen kan du logga in direkt."),
        button("Till inloggningen", () => go("login"), "primary")),

    forgot: () =>
      form("Glömt lösenordet", "Skicka länk", [note("Du får ett mejl med en länk där du väljer ett nytt lösenord."), emailField()], async () => {
        await cloud.sendReset(email);
        go("sent");
      }, button("Tillbaka", () => go("login"))),

    sent: () =>
      el("div", { className: "account-form" }, el("h2", {}, "Kolla din e-post"),
        el("p", {}, `Finns det ett konto med ${email} kommer det strax ett mejl med en länk för att välja nytt lösenord.`),
        button("Till inloggningen", () => go("login"), "primary")),

    password: () =>
      form("Välj nytt lösenord", "Spara lösenordet", [passwordField(`Nytt lösenord (minst ${MIN_PASSWORD} tecken)`, "new-password")], async (password) => {
        await cloud.setPassword(password);
        dialog.close();
        toast("Lösenordet är ändrat.");
      }),

    drawings: () => {
      const list = el("ul", { className: "drawing-list" }, el("li", { className: "hint" }, "Hämtar ritningar …"));
      loadList(list);
      return el("div", { className: "account-form" },
        el("h2", {}, "Mina ritningar"),
        el("p", { className: "form-error warning", role: "alert" }),
        button("Ny ritning", () => run(async () => {
          await cloud.startNew(emptyProject());
          dialog.close();
        }), "primary"),
        list,
        el("h3", {}, "Konto"),
        el("p", { className: "account-email" }, cloud.user?.email ?? ""),
        el("p", { id: "account-status", className: "hint", role: "status" }, cloud.status),
        el("div", { className: "button-grid" },
          button("Logga ut", () => run(async () => {
            const unsaved = !(await cloud.save());
            if (unsaved && !confirm("Ritningen kunde inte sparas i kontot. Logga ut ändå? Den blir kvar i den här webbläsaren.")) return;
            await cloud.signOut(unsaved);
            dialog.close();
            toast("Du är utloggad.");
          })),
          button("Byt lösenord", () => go("password"))),
        button("Ta bort kontot", () => {
          if (!confirm("Ta bort kontot och alla sparade ritningar? Det går inte att ångra.")) return;
          run(async () => {
            await cloud.deleteAccount();
            dialog.close();
            toast("Kontot och alla sparade ritningar är borttagna.");
          });
        }, "danger"));
    },
  };

  async function loadList(list) {
    let rows;
    try {
      rows = await cloud.list();
    } catch (err) {
      list.replaceChildren(el("li", { className: "warning" }, cloudError(err)));
      return;
    }
    const reload = () => loadList(list);
    if (!rows.length) {
      list.replaceChildren(el("li", { className: "hint" }, "Inga sparade ritningar än. Lägg till en del, så sparas ritningen här."));
      return;
    }
    list.replaceChildren(...rows.map((row) => {
      const isOpen = row.id === cloud.openId;
      const date = new Date(row.updated_at).toLocaleString("sv-SE", { dateStyle: "medium", timeStyle: "short" });
      const open = el("button", { type: "button", className: "drawing-open", onclick: () => run(async () => {
        await cloud.open(row.id);
        dialog.close();
      }) }, el("strong", {}, row.name), el("span", {}, isOpen ? "Öppen nu" : date));
      open.setAttribute("aria-pressed", String(isOpen));
      return el("li", {}, open,
        el("div", { className: "drawing-actions" },
          button("Byt namn", async () => {
            const name = prompt("Nytt namn", row.name)?.trim().slice(0, 80);
            if (name && name !== row.name && await run(() => cloud.rename(row.id, name))) reload();
          }),
          button("Kopiera", async () => { if (await run(() => cloud.copy(row.id))) reload(); }),
          button("Ta bort", async () => {
            if (confirm(`Ta bort ${row.name}? Det går inte att ångra.`) && await run(() => cloud.remove(row.id))) reload();
          }, "danger")));
    }));
  }

  function go(next) {
    view = next;
    body.replaceChildren(views[view]());
    body.scrollTop = 0;
    body.querySelector("input")?.focus();
  }

  document.getElementById("account-close").addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); });

  const opener = document.getElementById("account-button");
  return {
    open(next) {
      go(next ?? (cloud.user ? "drawings" : "login"));
      if (!dialog.open) dialog.showModal();
    },
    /** Anropas när inloggning eller sparstatus ändras. */
    refresh() {
      const { user, status, failed } = cloud;
      opener.querySelector("span").textContent = user ? "Mina ritningar" : "Logga in";
      opener.setAttribute("aria-label", user ? `Mina ritningar. ${status}` : "Logga in");
      opener.title = user ? status : "Logga in för att spara i ett konto";
      opener.classList.toggle("signed-in", Boolean(user));
      opener.classList.toggle("save-failed", Boolean(user) && failed);
      const line = document.getElementById("account-status");
      if (line) line.textContent = status;
    },
  };
}
