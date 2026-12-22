// Camerino — le scelte delle persone (tenuto, scambiato, provato, comprato) e quello che lo stylist ne ricava ogni notte.
// Non è un modello addestrato: è un punteggio per capo e per negozio, prudente finché i dati sono pochi, che si somma alle regole di stylist.js.
import { piuUno } from "./conto.js";
const GIORNO = 864e5;
export const TIPI = ["proposto", "scambiato", "tolto", "indossato", "bloccato", "salvato", "salvato-capo", "provato", "comprato", "chiesto"];
const SI = ["indossato", "bloccato", "salvato", "salvato-capo", "provato", "comprato"], NO = ["scambiato", "tolto"];
const giorno = (t = Date.now()) => new Date(t).toISOString().slice(0, 10);

export async function registra(req, env, ip) {
  const t = await req.text();
  if (t.length > 60_000) return 413;
  let c; try { c = JSON.parse(t); } catch { return 400; }
  if (!/^[0-9a-f]{16}$/.test(c?.sessione) || !["d", "u"].includes(c.genere) || !Array.isArray(c.eventi)) return 400;
  const buoni = c.eventi.slice(0, 40).filter(e => TIPI.includes(e?.tipo)).map(e => {
    const capi = (Array.isArray(e.capi) ? e.capi : []).filter(k => typeof k === "string" && k.length <= 300 && k.includes("|")).slice(0, 6);
    const dati = e.dati && typeof e.dati === "object" ? JSON.stringify(e.dati) : null;
    return { tipo: e.tipo, capi: JSON.stringify(capi), dati: dati && dati.length <= 2500 ? dati : null };
  });
  if (!buoni.length) return 204;
  // un tetto per connessione e uno in tutto: il registro non deve poter essere riempito né falsato da uno solo
  if (await piuUno(env, `ev:${giorno()}:${ip}`, 400, 2 * GIORNO) === null || await piuUno(env, `ev:${giorno()}`, 15_000, 2 * GIORNO) === null) return 204;
  const st = env.DB.prepare("INSERT INTO eventi (giorno, sessione, tipo, genere, capi, dati) VALUES (?, ?, ?, ?, ?, ?)");
  await env.DB.batch(buoni.map(e => st.bind(giorno(), c.sessione, e.tipo, c.genere, e.capi, e.dati)));
  return 204;
}

/**
 * Da quante visite un capo è stato tenuto o scartato → punteggio fra -1 e 1 rispetto alla media.
 * 10 "visite medie" di partenza: con pochi dati il punteggio resta vicino a 0.
 */
export function punteggi(righe) {
  const V = righe.reduce((t, r) => t + r.v, 0), media = V ? righe.reduce((t, r) => t + r.s - r.n, 0) / V : 0;
  const o = {};
  for (const r of righe) {
    const v = Math.max(r.v, r.s, r.n), x = ((r.s - r.n + 10 * media) / (v + 10) - media) / 0.4;
    const p = Math.round(Math.max(-1, Math.min(1, x)) * 100) / 100;
    if (Math.abs(p) >= 0.05) o[r.k] = p;
  }
  return o;
}
export async function impara(env) {
  const da = giorno(Date.now() - 60 * GIORNO), lista = l => l.map(x => `'${x}'`).join(",");
  const conta = chiave => env.DB.prepare(`SELECT ${chiave} AS k, COUNT(DISTINCT CASE WHEN tipo = 'proposto' THEN sessione END) AS v,
      COUNT(DISTINCT CASE WHEN tipo IN (${lista(SI)}) THEN sessione END) AS s, COUNT(DISTINCT CASE WHEN tipo IN (${lista(NO)}) THEN sessione END) AS n
    FROM eventi, json_each(eventi.capi) j WHERE giorno >= ? GROUP BY k HAVING v + s + n >= 5 ORDER BY v + s + n DESC LIMIT 4000`).bind(da).all();
  const [capi, negozi] = await Promise.all([conta("j.value"), conta("substr(j.value, 1, instr(j.value, '|') - 1)")]);
  const tendenze = { quando: giorno(), capi: punteggi(capi.results), negozi: punteggi(negozi.results) };
  await env.MEMORIA.put("tendenze", JSON.stringify(tendenze));
  const ieri = giorno(Date.now() - GIORNO);
  await env.DB.prepare(`INSERT OR REPLACE INTO misure (giorno, genere, visite, look, con_scelta, comprati, scambi)
    SELECT giorno, genere, COUNT(DISTINCT sessione), SUM(tipo = 'proposto'), COUNT(DISTINCT CASE WHEN tipo IN ('salvato','provato','comprato') THEN sessione END),
      COUNT(DISTINCT CASE WHEN tipo = 'comprato' THEN sessione END), SUM(tipo = 'scambiato') FROM eventi WHERE giorno IN (?, ?) GROUP BY giorno, genere`).bind(ieri, giorno()).run();
  const ora = Date.now();
  await env.DB.batch([env.DB.prepare("DELETE FROM eventi WHERE giorno < ?").bind(giorno(ora - 365 * GIORNO)), env.DB.prepare("DELETE FROM contatori WHERE scade < ?").bind(ora),
    env.DB.prepare("DELETE FROM codici WHERE scade < ?").bind(ora), env.DB.prepare("DELETE FROM sessioni WHERE scade < ?").bind(ora)]);
  return tendenze;
}
