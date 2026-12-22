// Camerino — quello che lo stylist impara da una persona: cosa tiene, cosa scambia, cosa compra.
// Sono semplici conteggi { si, no } per marchio, tipo di capo, colore e materiale. Pesano sulla scelta, ma restano sotto le regole
// che la persona ha dichiarato (taglia, budget, stile, palette): un gusto non fa mai uscire da lì.
import { sottoDi } from "./stylist.js";

export const PESI = { proposto: 0, scambiato: -1, tolto: -1, indossato: 0.6, bloccato: 1, salvato: 1, "salvato-capo": 1.5, provato: 0.6, comprato: 2.5 };
const QUANTO = { n: 1.0, s: 0.8, k: 0.7, f: 0.5 };       // marchio, tipo, colore, materiale
const chiavi = c => ({ n: c.dom, s: sottoDi(c), k: c.m ? null : (c.k || "").toLowerCase().slice(0, 30) || null, f: c.f || null });

/** Aggiorna i gusti con una scelta. I ricordi vecchi pesano un po' meno a ogni scelta nuova: i gusti cambiano. */
export function impara(gusti, capi, tipo) {
  const p = PESI[tipo]; if (!p || !capi.length) return gusti;
  const g = { n: {}, s: {}, k: {}, f: {}, ...gusti, tot: (gusti?.tot || 0) + 1 };
  for (const d of Object.keys(QUANTO)) {
    const o = {}; for (const [k, [si, no]] of Object.entries(g[d])) if (si + no > 0.15) o[k] = [+(si * 0.99).toFixed(3), +(no * 0.99).toFixed(3)];
    for (const c of capi) { const k = chiavi(c)[d]; if (!k) continue; const [si, no] = o[k] || [0, 0]; o[k] = p > 0 ? [si + p, no] : [si, no - p]; }
    g[d] = o;
  }
  return g;
}
/** Da -2 a +2: quanto un capo somiglia a ciò che la persona ha tenuto. Con poche scelte resta vicino a 0. */
export function gusto(capo, gusti) {
  if (!gusti?.tot) return 0;
  const ch = chiavi(capo); let p = 0;
  for (const [d, q] of Object.entries(QUANTO)) { const v = ch[d] && gusti[d]?.[ch[d]]; if (v) p += q * (v[0] - v[1]) / (v[0] + v[1] + 3); }
  return Math.max(-2, Math.min(2, p));
}
/** Da -1,5 a +1,5: come è andato lo stesso capo (e il suo negozio) con tutti gli altri. Lo calcola il server ogni notte. */
export function tendenza(capo, chiave, t) {
  if (!t?.capi) return 0;
  return Math.max(-1.5, Math.min(1.5, (t.capi[chiave] || 0) + 0.5 * (t.negozi?.[capo.dom] || 0)));
}
/** I preferiti da mostrare nell'account, con almeno qualche scelta alle spalle. */
export function preferiti(gusti, d, quanti = 3) {
  return Object.entries(gusti?.[d] || {}).filter(([, [si, no]]) => si - no >= 2).sort((a, b) => (b[1][0] - b[1][1]) - (a[1][0] - a[1][1])).slice(0, quanti).map(([k]) => k);
}
