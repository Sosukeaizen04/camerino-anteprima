// Camerino — se il server chiede "sei una persona?", il controllo si fa qui e la richiesta riparte da sola.
import { LINGUA } from "./lingua.js";
let corso = null;
const carica = () => window.turnstile ? Promise.resolve() : new Promise((ok, ko) => {
  const s = document.createElement("script"); s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
  s.onload = ok; s.onerror = () => { s.remove(); ko(new Error("controllo non caricato")); }; document.head.append(s);
});
async function dimostra(base, chiave) {
  await carica();
  const box = document.createElement("div"); box.className = "umano"; document.body.append(box);   // resta vuoto, tranne quando serve un tocco
  let id;
  try {
    const gettone = await new Promise((ok, ko) => {
      setTimeout(() => ko(new Error("tempo scaduto")), 120e3);
      id = window.turnstile.render(box, { sitekey: chiave, language: LINGUA, theme: "light", appearance: "interaction-only", callback: ok, "error-callback": () => { ko(new Error("controllo fallito")); return true; } });
    });
    const r = await fetch(base + "/api/umano", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ gettone }) });
    return r.ok;
  } finally { if (id) window.turnstile.remove(id); box.remove(); }
}
/** Come fetch. Se il controllo non riesce torna la risposta del server, che ha già il messaggio da mostrare. */
export async function chiedi(base, via, opzioni) {
  const r = await fetch(base + via, opzioni);
  if (r.status !== 403) return r;
  const d = await r.clone().json().catch(() => ({}));
  if (d.errore !== "umano") return r;
  corso ??= dimostra(base, d.chiave).catch(e => { console.log(e.message); return false; }).finally(() => { corso = null; });    // più richieste insieme: un controllo solo
  return await corso ? fetch(base + via, opzioni) : r;
}
