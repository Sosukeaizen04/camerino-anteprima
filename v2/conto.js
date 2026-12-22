// Camerino — ospite e account, dalla parte del telefono.
// Ospite: funziona tutto, i dati stanno solo su questo telefono. Account: gli stessi dati stanno anche sul server e si ritrovano ovunque.
import { unisci } from "./unisci.js";
import { LINGUA } from "./lingua.js";
import { chiedi } from "./umano.js";

const CHIAVE = "camerino-conto";                         // { email, versione, sporco }
const leggi = () => { try { return JSON.parse(localStorage.getItem(CHIAVE)) || null; } catch { return null; } };
const scrivi = s => { try { s ? localStorage.setItem(CHIAVE, JSON.stringify(s)) : localStorage.removeItem(CHIAVE); } catch {} };
let base = "", app = null, stato = leggi(), timer = null, invio = null;

export const conto = { attivo: false, notizie: false, restano: null, get email() { return stato?.email || null; }, get ospite() { return conto.attivo && !stato; } };

async function chiama(via, corpo, opzioni = {}) {
  let r;
  try { r = await chiedi(base, "/api/" + via, corpo === undefined ? { cache: "no-store" } : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ lingua: LINGUA, ...corpo }), ...opzioni }); }
  catch { return { stato: 0, messaggio: "Non riesco a collegarmi. Controlla la connessione e riprova." }; }
  const d = await r.json().catch(() => ({}));
  return { ...d, stato: r.status };
}

/** All'apertura: c'è una sessione? I dati dell'account sono più nuovi di quelli del telefono? `app` = { leggi(), metti(dati), cambiato() } */
export async function avvia(server, collegamento) {
  base = server; app = collegamento;
  const r = await chiama("io");
  if (r.stato === 0) { conto.attivo = !!stato; return; }                 // senza rete si va avanti con quello che c'è
  if (r.stato !== 200) return;                                           // server senza account (vecchia anteprima)
  conto.attivo = true;
  if (r.ospite) { if (stato) { stato = null; scrivi(null); } }           // sessione finita: i dati restano sul telefono, da ospite
  else {
    conto.notizie = r.notizie; conto.restano = r.restano;
    const stessa = stato?.email === r.email;
    if (stessa && stato.sporco) { stato.versione = r.versione; app.metti(unisci(app.leggi(), r.dati)); segna(true); await manda(); }
    else if (!stessa || r.versione > stato.versione) { const d = stessa ? r.dati : unisci(app.leggi(), r.dati); stato = { email: r.email, versione: r.versione, sporco: false }; scrivi(stato); if (d) app.metti(d); }
  }
  app.cambiato();
}
function segna(sporco) { stato.sporco = sporco; scrivi(stato); }
/** Da chiamare quando l'app salva qualcosa sul telefono: se c'è un account, poco dopo si salva anche lì. */
export function salvaPresto() {
  if (!stato || !app) return;
  segna(true); clearTimeout(timer); timer = setTimeout(manda, 1500);
}
function manda() { return invio ??= mandaDavvero().finally(() => { invio = null; if (stato?.sporco && !manda.ferma) { clearTimeout(timer); timer = setTimeout(manda, 4000); } }); }
async function mandaDavvero(tentativi = 3) {
  if (!stato?.sporco) return true;
  clearTimeout(timer);
  segna(false);                                                          // se intanto cambia qualcosa, torna sporco da solo
  const r = await chiama("dati", { versione: stato.versione, dati: app.leggi() });
  if (!stato) return false;
  if (r.stato === 200) { stato.versione = r.versione; scrivi(stato); return true; }
  segna(true);
  if (r.stato === 409 && tentativi) { stato.versione = r.versione; app.metti(unisci(app.leggi(), r.dati)); segna(true); return mandaDavvero(tentativi - 1); }
  if (r.stato === 401) { stato = null; scrivi(null); app.cambiato(); }
  if (r.stato === 400 || r.stato === 413) manda.ferma = true;            // non si salverà mai così: inutile insistere
  return false;
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden" && stato?.sporco) manda(); });
addEventListener("online", () => { if (stato?.sporco) manda(); });

export const chiediCodice = email => chiama("accedi", { email });
/** Codice giusto: i dati dell'ospite entrano nell'account. Restituisce { nuovo, arrivati } o { messaggio }. */
export async function verificaCodice(email, codice, notizie) {
  const r = await chiama("verifica", { email, codice, notizie });
  if (r.stato !== 200) return { errore: true, messaggio: r.messaggio };
  const mio = app.leggi(), prima = mio.salvati.length + mio.capiSalvati.length;
  stato = { email: r.email, versione: r.versione, sporco: true }; scrivi(stato); manda.ferma = false; conto.notizie = r.notizie; conto.restano = r.restano;
  const d = unisci(mio, r.dati);
  if (r.dati) app.metti(d);
  await manda(); app.cambiato();
  return { nuovo: r.nuovo, restano: r.restano, arrivati: d.salvati.length + d.capiSalvati.length - prima, portati: prima };
}
/** Uscendo, i dati dell'account si tolgono da questo telefono (può non essere solo tuo). Se non sono ancora salvati, non si esce. */
export async function esci() {
  if (stato?.sporco && !await manda()) return { messaggio: "Non riesco a salvare le ultime modifiche. Controlla la connessione e riprova." };
  const r = await chiama("esci", {}); if (r.stato !== 200) return { messaggio: r.messaggio || "Non ci sono riuscito. Riprova." };
  stato = null; scrivi(null); return { ok: true };
}
export async function elimina() {
  const r = await chiama("elimina", {}); if (r.stato !== 200) return { messaggio: r.messaggio || "Non ci sono riuscito. Riprova." };
  stato = null; scrivi(null); return { ok: true };
}
export async function notizie(si) { const r = await chiama("notizie", { si }); if (r.stato === 200) conto.notizie = r.notizie; return r.stato === 200; }
export const indirizzoDati = () => base + "/api/scarica";
export const tendenze = () => chiama("tendenze").then(r => r.stato === 200 && r.capi ? r : null);

// ---------- le scelte, per far migliorare lo stylist ----------
// Il numero della visita nasce qui, non si salva sul telefono e non è legato all'account.
const visita = [...crypto.getRandomValues(new Uint8Array(8))].map(b => b.toString(16).padStart(2, "0")).join("");
let coda = [], genere = null;
const svuota = () => {
  if (!coda.length || !genere) return;
  const corpo = JSON.stringify({ sessione: visita, genere, eventi: coda.splice(0, 40) });
  if (!navigator.sendBeacon?.(base + "/api/eventi", new Blob([corpo], { type: "application/json" }))) fetch(base + "/api/eventi", { method: "POST", headers: { "content-type": "application/json" }, body: corpo, keepalive: true }).catch(() => {});
};
export function registra(tipo, capi, dati, g) {
  if (!conto.attivo) return;
  if (g !== genere) { svuota(); genere = g; }
  coda.push({ tipo, capi, ...(dati ? { dati } : {}) });
  if (coda.length >= 20) svuota();
}
setInterval(svuota, 15e3);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") svuota(); });
