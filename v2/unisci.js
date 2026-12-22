// Camerino — quando un ospite entra nel suo account (o due telefoni hanno scritto insieme) non si perde niente:
// look, capi e avatar si sommano; il profilo è quello dell'account se c'è già, se no quello appena compilato.
const senzaDoppi = (lista, chiave) => { const visti = new Set(); return lista.filter(x => { const k = chiave(x); if (visti.has(k)) return false; visti.add(k); return true; }); };
export function unisci(telefono, account) {
  if (!account) return telefono;
  if (!telefono) return account;
  const pt = telefono.profilo || {}, pa = account.profilo || {}, base = pa.pronto ? pa : pt, altro = pa.pronto ? pt : pa;
  const avatari = senzaDoppi([...(base.avatari || []), ...(altro.avatari || [])], a => a.url).slice(0, 8);
  const gusti = {};
  for (const g of [telefono.gusti, account.gusti]) for (const [d, v] of Object.entries(g || {})) {
    if (d === "tot") { gusti.tot = Math.max(gusti.tot || 0, v); continue; }
    gusti[d] ??= {}; for (const [k, [si, no]] of Object.entries(v)) { const x = gusti[d][k] || [0, 0]; gusti[d][k] = [Math.max(x[0], si), Math.max(x[1], no)]; }
  }
  return {
    profilo: { ...base, avatari, avatar: base.avatar || (altro.genere === base.genere ? altro.avatar : null) || null },
    // stesso look salvato in tutti e due: si tiene quello con il nome
    salvati: senzaDoppi([...(account.salvati || []), ...(telefono.salvati || [])].sort((a, b) => !!b.nome - !!a.nome), s => s.capi.join()).sort((a, b) => (b.quando || 0) - (a.quando || 0)).slice(0, 200),
    capiSalvati: [...new Set([...(telefono.capiSalvati || []), ...(account.capiSalvati || [])])].slice(0, 500),
    outfit: Object.values(telefono.outfit || {}).some(Boolean) && (!pa.pronto || pt.genere === pa.genere) ? telefono.outfit : account.outfit,
    gusti,
  };
}
