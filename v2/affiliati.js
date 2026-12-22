// Camerino — i link verso i negozi. Quando un programma di affiliazione viene approvato si aggiunge qui una riga:
//   "www.negozio.com": u => `https://www.awin1.com/cread.php?awinmid=ID_NEGOZIO&awinaffid=ID_NOSTRO&ued=${encodeURIComponent(u)}`,
// Finché un negozio non è in elenco il link resta quello diretto. La dicitura per chi compra compare da sola.
const PROGRAMMI = {};
const TUTTI = null;            // un servizio che converte ogni link (es. Skimlinks/Sovrn): u => `https://…?url=${encodeURIComponent(u)}`
export const conAffiliazione = (dominio, url) => (PROGRAMMI[dominio] || TUTTI || (u => u))(url);
export const affiliato = dominio => !!(PROGRAMMI[dominio] || TUTTI);
