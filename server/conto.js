// Camerino — account: si entra con un codice via email (niente password), i dati seguono la persona da un telefono all'altro.
// L'ospite non è mai qui dentro: i suoi dati restano sul telefono finché non crea l'account.
import { porta, lascia, restano, oggi } from "./limiti.js";
const ORA = 3600e3, GIORNO = 24 * ORA, DURATA_SESSIONE = 180 * GIORNO, DURATA_CODICE = 10 * 60e3;
const MAX_DATI = 200_000, MAX_AVATARI = 8;

const esa = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");
const casuale = n => esa(crypto.getRandomValues(new Uint8Array(n)));
const hash = async t => esa(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)));
export function biscotto(req, nome) {
  const m = (req.headers.get("cookie") || "").match(new RegExp(`(?:^|;\\s*)${nome}=([0-9a-f]{16,64})(?:;|$)`));
  return m ? m[1] : null;
}
export const mettiBiscotto = (url, nome, valore, ms) =>
  `${nome}=${valore}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.round(ms / 1000)}${url.protocol === "https:" ? "; Secure" : ""}`;

/** +1 a un contatore se è sotto il limite, in un colpo solo (due richieste insieme non lo superano). null = limite raggiunto. */
export async function piuUno(env, chiave, limite, ms) {
  if (!(limite > 0)) return null;
  const r = await env.DB.prepare(`INSERT INTO contatori (chiave, n, scade) VALUES (?1, 1, ?2)
    ON CONFLICT (chiave) DO UPDATE SET n = n + 1 WHERE n < ?3 RETURNING n`).bind(chiave, Date.now() + ms, limite).first();
  return r ? r.n : null;
}
export const menoUno = (env, chiave) => env.DB.prepare("UPDATE contatori SET n = n - 1 WHERE chiave = ? AND n > 0").bind(chiave).run();

/** L'utente della sessione, o null se è un ospite. */
export async function chiEntra(req, env) {
  const s = env.DB && biscotto(req, "cam_s");
  if (!s) return null;
  return env.DB.prepare(`SELECT u.id, u.email, u.notizie, u.dati, u.versione FROM sessioni s JOIN utenti u ON u.id = s.utente WHERE s.hash = ? AND s.scade > ?`)
    .bind(await hash(s), Date.now()).first();
}

async function mandaCodice(env, email, codice, en) {
  const oggetto = en ? `${codice} is your Camerino code` : `${codice} è il tuo codice per Camerino`;
  const testo = en ? `Your code to sign in to Camerino is ${codice}.\nIt is valid for 10 minutes. If you didn't ask for it, ignore this email.`
    : `Il tuo codice per entrare in Camerino è ${codice}.\nVale 10 minuti. Se non l'hai chiesto tu, ignora questa email.`;
  if (env.PROVA === "1") { console.log(`codice per ${email}: ${codice}`); return true; }     // solo in locale (.dev.vars)
  if (!env.BREVO_KEY || !env.MITTENTE) return false;
  const r = await fetch("https://api.brevo.com/v3/smtp/email", { method: "POST", headers: { "api-key": env.BREVO_KEY, "content-type": "application/json" },
    body: JSON.stringify({ sender: { name: "Camerino", email: env.MITTENTE }, to: [{ email }], subject: oggetto, textContent: testo }) }).catch(() => null);
  if (!r?.ok) console.log("email non partita", r?.status);
  return !!r?.ok;
}

/** Solo i campi che l'app usa davvero, entro una misura: il resto non si salva. */
function pulisci(dati) {
  if (!dati || typeof dati !== "object" || Array.isArray(dati)) return null;
  const o = {};
  for (const k of ["profilo", "salvati", "capiSalvati", "outfit", "gusti"]) if (dati[k] !== undefined) o[k] = dati[k];
  const t = JSON.stringify(o);
  return t.length <= MAX_DATI ? t : null;
}
const idAvatari = (testo, sede) => {
  let p; try { p = JSON.parse(testo).profilo; } catch { return []; }
  const urls = [p?.avatar?.url, ...(Array.isArray(p?.avatari) ? p.avatari.map(a => a?.url) : [])];
  return [...new Set(urls.map(u => typeof u === "string" && u.startsWith(sede + "/img/") && u.slice(sede.length).match(/^\/img\/([0-9a-f]{24})\.jpg$/)?.[1]).filter(Boolean))].slice(0, MAX_AVATARI + 1);
};
/** Un avatar creato da ospite scade dopo 30 giorni: chi ha l'account lo tiene finché ha l'account. Quelli tolti dall'elenco si cancellano. */
async function sistemaAvatari(env, utente, testo, sede) {
  const voluti = idAvatari(testo, sede);
  const { results: miei } = await env.DB.prepare("SELECT file, creato FROM avatari WHERE utente = ?").bind(utente).all();
  for (const f of voluti.filter(f => !miei.some(m => m.file === f))) {
    const { value, metadata } = await env.MEMORIA.getWithMetadata(`file:${f}`, { type: "arrayBuffer" });
    if (!value || metadata?.tipo !== "avatar") continue;
    const preso = await env.DB.prepare("INSERT OR IGNORE INTO avatari (file, utente, creato) VALUES (?, ?, ?)").bind(f, utente, Date.now()).run();
    if (!preso.meta.changes) continue;
    await env.MEMORIA.put(`file:${f}`, value, { metadata });       // senza scadenza
    // il suo foglio (l'avatar da quattro lati) vive quanto lui
    const foglio = await env.MEMORIA.get(`foglio-di:${f}`), idF = foglio?.match(/\/img\/([0-9a-f]{24})\.jpg$/)?.[1];
    if (idF) { const v = await env.MEMORIA.getWithMetadata(`file:${idF}`, { type: "arrayBuffer" }); if (v.value) await env.MEMORIA.put(`file:${idF}`, v.value, { metadata: v.metadata }); await env.MEMORIA.put(`foglio-di:${f}`, foglio); }
  }
  // un giorno di tolleranza: un altro telefono può non sapere ancora di un avatar appena creato
  for (const m of miei.filter(m => !voluti.includes(m.file) && m.creato < Date.now() - GIORNO)) await togliAvatar(env, m.file);
}
async function togliAvatar(env, file) {
  const idF = (await env.MEMORIA.get(`foglio-di:${file}`))?.match(/\/img\/([0-9a-f]{24})\.jpg$/)?.[1];
  if (idF) await env.MEMORIA.delete(`file:${idF}`);
  await env.MEMORIA.delete(`foglio-di:${file}`);
  await env.MEMORIA.delete(`file:${file}`);
  await env.DB.prepare("DELETE FROM avatari WHERE file = ?").bind(file).run();
}

const MSG = {
  email: ["Controlla l'indirizzo email.", "Check the email address."],
  aspetta: ["Ti abbiamo appena mandato un codice. Aspetta un minuto prima di chiederne un altro.", "We've just sent you a code. Wait a minute before asking for another."],
  troppi: ["Troppe richieste. Riprova più tardi.", "Too many requests. Try again later."],
  nonParte: ["L'email non è partita. Riprova tra poco.", "The email couldn't be sent. Try again shortly."],
  codice: ["Codice sbagliato o scaduto.", "Wrong or expired code."],
  entra: ["Accedi di nuovo per continuare.", "Sign in again to continue."],
  dati: ["Non riesco a salvare questi dati.", "I can't save this data."],
};

/** Tutte le strade /api/… dell'account. Restituisce { corpo, stato?, biscotti? } oppure null se la strada non è sua. */
export async function conto(req, env, url, ip) {
  const via = req.method + " " + url.pathname, ora = Date.now();
  const strade = ["GET /api/io", "GET /api/scarica", "POST /api/accedi", "POST /api/verifica", "POST /api/dati", "POST /api/notizie", "POST /api/esci", "POST /api/elimina"];
  if (!strade.includes(via)) return null;
  let c = {};
  if (req.method === "POST") {
    const t = await req.text();
    if (t.length > MAX_DATI + 2000) return { corpo: { errore: "troppo grande" }, stato: 413 };
    try { c = JSON.parse(t || "{}") || {}; } catch { return { corpo: { errore: "richiesta non valida" }, stato: 400 }; }
  }
  const en = c.lingua === "en", no = (k, stato) => ({ corpo: { errore: k, messaggio: MSG[k][en ? 1 : 0] }, stato });

  if (via === "POST /api/accedi") {
    const email = typeof c.email === "string" ? c.email.trim().toLowerCase() : "";
    if (email.length > 200 || !/^[^\s@<>"(),;:\\]+@[^\s@<>"(),;:\\]+\.[a-z]{2,}$/.test(email)) return no("email", 400);
    const vecchio = await env.DB.prepare("SELECT inviato FROM codici WHERE email = ?").bind(email).first();
    if (vecchio && ora - vecchio.inviato < 60e3) return no("aspetta", 429);
    const o = Math.floor(ora / ORA);
    if (await piuUno(env, `codice-ip:${o}:${ip}`, 20, 2 * ORA) === null || await piuUno(env, `codice:${o}:${await hash(email)}`, 5, 2 * ORA) === null) return no("troppi", 429);
    if (await piuUno(env, `email:${oggi()}`, +env.LIMITE_EMAIL || 280, 2 * GIORNO) === null) return no("troppi", 429);
    const codice = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1e6).padStart(6, "0");
    await env.DB.prepare("INSERT OR REPLACE INTO codici (email, hash, scade, inviato, tentativi) VALUES (?, ?, ?, ?, 0)")
      .bind(email, await hash(`${env.SEGRETO}|${email}|${codice}`), ora + DURATA_CODICE, ora).run();
    if (!await mandaCodice(env, email, codice, en)) { await env.DB.prepare("DELETE FROM codici WHERE email = ?").bind(email).run(); return no("nonParte", 502); }
    return { corpo: { ok: true } };          // stessa risposta se l'account c'è già o no
  }

  if (via === "POST /api/verifica") {
    const email = String(c.email || "").trim().toLowerCase(), codice = String(c.codice || "").replace(/\D/g, "");
    const r = await env.DB.prepare("UPDATE codici SET tentativi = tentativi + 1 WHERE email = ? AND scade > ? AND tentativi < 5 RETURNING hash").bind(email, ora).first();
    if (!r || r.hash !== await hash(`${env.SEGRETO}|${email}|${codice}`)) return no("codice", 400);
    const usato = await env.DB.prepare("DELETE FROM codici WHERE email = ? AND hash = ?").bind(email, r.hash).run();
    if (!usato.meta.changes) return no("codice", 400);       // il codice vale una volta sola
    const nuovo = (await env.DB.prepare("INSERT OR IGNORE INTO utenti (id, email, creato, ultimo) VALUES (?, ?, ?, ?)").bind(casuale(12), email, ora, ora).run()).meta.changes > 0;
    const u = await env.DB.prepare("UPDATE utenti SET ultimo = ? WHERE email = ? RETURNING id, email, notizie, dati, versione").bind(ora, email).first();
    if (c.notizie === true && !u.notizie) { await env.DB.prepare("UPDATE utenti SET notizie = 1, notizie_quando = ? WHERE id = ?").bind(ora, u.id).run(); u.notizie = 1; }
    const s = casuale(32);
    await env.DB.prepare("INSERT INTO sessioni (hash, utente, scade) VALUES (?, ?, ?)").bind(await hash(s), u.id, ora + DURATA_SESSIONE).run();
    await porta(env, u.email, biscotto(req, "cam_o"));
    return { corpo: { nuovo, ...vista(u), restano: await restano(env, u.email) }, biscotti: [mettiBiscotto(url, "cam_s", s, DURATA_SESSIONE)] };
  }

  const u = await chiEntra(req, env);
  const tornaOspite = async x => { const o = biscotto(req, "cam_o") || casuale(12); await lascia(env, x.email, o); return [mettiBiscotto(url, "cam_o", o, 30 * GIORNO)]; };
  if (via === "GET /api/io") return { corpo: u ? { ...vista(u), restano: await restano(env, u.email) } : { ospite: true } };
  if (via === "POST /api/esci") {
    const s = biscotto(req, "cam_s"); if (s) await env.DB.prepare("DELETE FROM sessioni WHERE hash = ?").bind(await hash(s)).run();
    return { corpo: { ok: true }, biscotti: [mettiBiscotto(url, "cam_s", "0", 0), ...(u ? await tornaOspite(u) : [])] };
  }
  if (!u) return no("entra", 401);

  if (via === "POST /api/dati") {
    const testo = pulisci(c.dati);
    if (!testo) return no("dati", 400);
    // si salva solo sopra la versione che il telefono conosce: se un altro telefono ha scritto nel frattempo, l'app unisce e riprova
    const r = await env.DB.prepare("UPDATE utenti SET dati = ?, versione = versione + 1, ultimo = ? WHERE id = ? AND versione = ? RETURNING versione").bind(testo, ora, u.id, Math.round(+c.versione) || 0).first();
    if (!r) return { corpo: { errore: "versione", ...vista(u) }, stato: 409 };
    await sistemaAvatari(env, u.id, testo, url.origin);
    return { corpo: { versione: r.versione } };
  }
  if (via === "POST /api/notizie") {
    await env.DB.prepare("UPDATE utenti SET notizie = ?, notizie_quando = ? WHERE id = ?").bind(c.si === true ? 1 : 0, ora, u.id).run();
    return { corpo: { notizie: c.si === true } };
  }
  if (via === "GET /api/scarica") return { corpo: { email: u.email, notizie: !!u.notizie, ...(JSON.parse(u.dati || "{}")) }, scarica: "camerino-i-miei-dati.json" };
  if (via === "POST /api/elimina") {
    const { results } = await env.DB.prepare("SELECT file FROM avatari WHERE utente = ?").bind(u.id).all();
    for (const x of results) await togliAvatar(env, x.file);
    await env.DB.batch([env.DB.prepare("DELETE FROM sessioni WHERE utente = ?").bind(u.id), env.DB.prepare("DELETE FROM codici WHERE email = ?").bind(u.email), env.DB.prepare("DELETE FROM utenti WHERE id = ?").bind(u.id)]);
    return { corpo: { ok: true }, biscotti: [mettiBiscotto(url, "cam_s", "0", 0), ...await tornaOspite(u)] };
  }
}
const vista = u => ({ email: u.email, notizie: !!u.notizie, versione: u.versione, dati: u.dati ? JSON.parse(u.dati) : null });
