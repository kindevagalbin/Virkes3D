/**
 * Konto och molnsparning, utan gränssnitt.
 *
 * Den öppna ritningen kan vara kopplad till en rad i kontot (link). Den sparas
 * då automatiskt strax efter varje ändring. Varje rad har ett versionsnummer:
 * har en annan enhet hunnit spara något nyare skrivs det aldrig över, utan
 * ändringarna här sparas som en egen kopia.
 */
import { normalizeProject, emptyProject } from "./model.js";
import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";

const LINK_KEY = "virkes3d.konto.v1";
const SAVE_DELAY = 1500;

const MESSAGES = {
  invalid_credentials: "Fel e-postadress eller lösenord.",
  email_not_confirmed: "Bekräfta din e-postadress först. Länken finns i mejlet du fick när du skapade kontot.",
  user_already_exists: "Det finns redan ett konto med den adressen. Logga in i stället.",
  email_exists: "Det finns redan ett konto med den adressen. Logga in i stället.",
  weak_password: "Lösenordet är för svagt. Välj ett längre.",
  same_password: "Det nya lösenordet måste skilja sig från det gamla.",
  signup_disabled: "Det går inte att skapa nya konton just nu.",
  email_address_invalid: "E-postadressen verkar inte stämma.",
  email_address_not_authorized: "Mejl kan inte skickas till den adressen ännu. Kontakta den som driver sidan.",
  over_email_send_rate_limit: "För många mejl har skickats. Vänta en stund och försök igen.",
  over_request_rate_limit: "För många försök. Vänta en stund och försök igen.",
  otp_expired: "Länken har gått ut eller redan använts. Begär en ny.",
  PGRST205: "Kontodelen är inte färdiginställd: databasskriptet har inte körts ännu.",
};
/** Gör om tekniska fel till svenska. Okända fel visas som de är, så att de går att felsöka. */
export function cloudError(err) {
  const text = err?.message ?? String(err);
  if (MESSAGES[err?.code]) return MESSAGES[err.code];
  if (err?.name === "AuthRetryableFetchError" || /failed to fetch|load failed|networkerror/i.test(text)) return "Ingen kontakt med servern. Kontrollera internetanslutningen.";
  return text;
}
const check = ({ data, error }) => {
  if (error) throw error;
  return data;
};

export function createCloud(store, storage, { onChange, onRecovery, onMessage }) {
  let client = null;
  let user = null;
  let link = readLink(); // { userId, id, version, dirty } för den öppna ritningen
  let saved = null; // senast sparad JSON för den öppna ritningen
  let status = ""; // visas i gränssnittet
  let failed = false;
  let timer = 0;
  let queue = Promise.resolve();
  let switching = false;

  function readLink() {
    try { return JSON.parse(storage?.getItem(LINK_KEY)) ?? null; } catch { return null; }
  }
  function setLink(next) {
    link = next;
    try {
      if (link) storage?.setItem(LINK_KEY, JSON.stringify(link));
      else storage?.removeItem(LINK_KEY);
    } catch { /* fullt eller blockerat: länken gäller tills sidan stängs */ }
  }
  const current = () => JSON.stringify(store.project);
  const isDirty = () => Boolean(user) && (link !== null || store.project.parts.length > 0) && current() !== saved;
  function setStatus(text, isError = false) {
    if (text === status && failed === isError) return;
    status = text;
    failed = isError;
    onChange();
  }

  /* ---------- Sparning ---------- */

  store.subscribe(() => {
    if (switching || !isDirty()) return;
    if (link && !link.dirty) setLink({ ...link, dirty: true });
    setStatus("Sparar …");
    clearTimeout(timer);
    timer = setTimeout(save, SAVE_DELAY);
  });

  /** Sparar nu. Ger true när allt är sparat. Sparningar körs alltid en i taget. */
  function save() {
    clearTimeout(timer);
    queue = queue.then(async () => {
      try {
        while (isDirty()) await saveOnce();
        if (user && link) setStatus("Sparat i kontot");
        return true;
      } catch (err) {
        setStatus(`Inte sparat i kontot: ${cloudError(err)}`, true);
        return false;
      }
    });
    return queue;
  }

  async function saveOnce() {
    const json = current();
    const project = JSON.parse(json);
    const row = { name: project.name.trim() || "Min möbel", data: project };
    const table = client.from("drawings");
    if (link) {
      const [updated] = check(await table.update(row).eq("id", link.id).eq("version", link.version).select("version"));
      if (updated) {
        saved = json;
        setLink({ ...link, version: updated.version, dirty: current() !== json });
        return;
      }
      // Raden är ändrad eller borttagen någon annanstans: spara det här som en egen ritning.
      const newer = check(await client.from("drawings").select("id").eq("id", link.id));
      if (newer.length) {
        row.name = `${row.name.slice(0, 72)} (kopia)`;
        row.data.name = row.name;
        onMessage("Ritningen har ändrats på en annan enhet. Dina ändringar sparades som en kopia, så inget är borta.");
      }
    }
    const created = check(await client.from("drawings").insert(row).select("id, version").single());
    if (row.data.name !== store.project.name && row.name.endsWith("(kopia)")) {
      switching = true; // namnbytet ska inte räknas som en ny ändring
      store.update((p) => (p.name = row.name));
      switching = false;
      const renamed = JSON.parse(json);
      renamed.name = row.name;
      saved = JSON.stringify(renamed);
    } else saved = json;
    setLink({ userId: user.id, ...created, dirty: current() !== saved });
  }

  /** Byter ritning utan att den gamla kan ångras in i den nya. */
  function show(project, nextLink) {
    switching = true;
    store.reset(project);
    switching = false;
    saved = nextLink ? current() : null;
    setLink(nextLink);
    setStatus(nextLink ? "Sparat i kontot" : "");
  }
  async function saveBeforeSwitch() {
    if (!(await save())) throw new Error("Den öppna ritningen kunde inte sparas i kontot, så den ligger kvar. Försök igen när du har kontakt.");
  }

  /* ---------- Inloggning ---------- */

  async function onUser(next) {
    if (next?.id === user?.id) return;
    user = next;
    saved = null;
    if (!user) return onChange();
    if (link && link.userId !== user.id) {
      // Någon annans ritning ligger kvar på enheten: visa den inte och kopiera den inte hit.
      show(emptyProject(), null);
    } else if (link) {
      saved = link.dirty ? null : current();
      await refreshOpen();
    }
    onChange();
    await save(); // en ritning gjord utan konto läggs in som ny
  }

  /** Hämtar nyare version av den öppna ritningen om den ändrats på en annan enhet. */
  async function refreshOpen() {
    if (!user || !link || isDirty()) return;
    const { id, version } = link;
    try {
      const [row] = check(await client.from("drawings").select("id, name, data, version").eq("id", id));
      if (!row || row.version === version || link?.id !== id || isDirty()) return;
      show(normalizeProject({ ...row.data, name: row.name }), { userId: user.id, id, version: row.version, dirty: false });
    } catch (err) {
      setStatus(`Kunde inte hämta från kontot: ${cloudError(err)}`, true);
    }
  }

  const redirectTo = () => location.origin + location.pathname;

  const api = {
    get user() { return user; },
    get status() { return status; },
    get failed() { return failed; },
    get openId() { return link?.id ?? null; },

    async start() {
      const linkError = new URLSearchParams(location.hash.slice(1));
      const { createClient } = await import("../vendor/supabase/supabase.js");
      client = createClient(SUPABASE_URL, SUPABASE_KEY, {
        // implicit: länkarna i mejlen fungerar även om de öppnas på en annan enhet
        auth: { flowType: "implicit", storageKey: "virkes3d.inloggning", storage: storage ?? undefined },
      });
      client.auth.onAuthStateChange((event, session) => {
        // Supabase får inte anropas inifrån den här funktionen, därför setTimeout.
        setTimeout(async () => {
          await onUser(session?.user ?? null);
          if (event === "PASSWORD_RECOVERY") onRecovery();
        });
      });
      if (linkError.has("error_code")) {
        history.replaceState(null, "", location.pathname);
        onMessage(cloudError({ code: linkError.get("error_code"), message: linkError.get("error_description") ?? "Länken fungerade inte." }));
      }
      addEventListener("online", save);
      document.addEventListener("visibilitychange", () => (document.hidden ? save() : refreshOpen()));
    },

    signIn: async (email, password) => check(await client.auth.signInWithPassword({ email, password })),
    /** Ger true om man är inloggad direkt, false om adressen måste bekräftas först. */
    signUp: async (email, password) =>
      Boolean(check(await client.auth.signUp({ email, password, options: { emailRedirectTo: redirectTo() } })).session),
    sendReset: async (email) => check(await client.auth.resetPasswordForEmail(email, { redirectTo: redirectTo() })),
    setPassword: async (password) => check(await client.auth.updateUser({ password })),
    /** Med keepDrawing loggas man ut utan att spara, och ritningen blir kvar på enheten. */
    async signOut(keepDrawing = false) {
      if (!keepDrawing) await saveBeforeSwitch();
      check(await client.auth.signOut({ scope: "local" }));
      user = null;
      if (keepDrawing) setLink(null);
      else show(emptyProject(), null); // lämna inget kvar på en delad dator
      setStatus("");
      onChange();
    },
    async deleteAccount() {
      check(await client.rpc("delete_own_account"));
      await client.auth.signOut({ scope: "local" });
      user = null;
      setLink(null); // ritningen på skärmen blir kvar på enheten
      setStatus("");
      onChange();
    },

    /* ---------- Ritningar ---------- */
    save,
    async list() {
      await save();
      return check(await client.from("drawings").select("id, name, updated_at").order("updated_at", { ascending: false }));
    },
    async open(id) {
      if (id === link?.id) return;
      await saveBeforeSwitch();
      const row = check(await client.from("drawings").select("id, name, data, version").eq("id", id).single());
      show(normalizeProject({ ...row.data, name: row.name }), { userId: user.id, id, version: row.version, dirty: false });
    },
    /** Börjar på en ny ritning. Den gamla ligger kvar i kontot. */
    async startNew(project) {
      await saveBeforeSwitch();
      show(project, null);
      await save();
    },
    async copy(id) {
      if (id === link?.id) await saveBeforeSwitch();
      const row = check(await client.from("drawings").select("name, data").eq("id", id).single());
      const name = `${row.name.slice(0, 72)} (kopia)`;
      check(await client.from("drawings").insert({ name, data: { ...row.data, name } }));
    },
    async rename(id, name) {
      if (id === link?.id) {
        store.update((p) => (p.name = name));
        await saveBeforeSwitch();
      } else check(await client.from("drawings").update({ name }).eq("id", id));
    },
    async remove(id) {
      if (id === link?.id) await saveBeforeSwitch();
      check(await client.from("drawings").delete().eq("id", id));
      if (id === link?.id) show(emptyProject(), null);
    },
  };
  return api;
}
