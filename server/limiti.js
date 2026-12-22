// Camerino — quante generazioni al giorno. L'ospite ne ha poche, chi ha l'account di più; si azzerano a mezzanotte, ora italiana.
// Chi si iscrive non riparte da zero: quello che ha già usato oggi da ospite conta, come se fosse stato iscritto dal mattino.
const ORE_24 = 24 * 3600e3, DUE = 2 * ORE_24;
export const TIPI = ["prova", "avatar", "vista", "rifatta", "chat"];
export const oggi = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Rome", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

const esa = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");
/** Il contatore segue l'email (in forma illeggibile), non l'account: eliminarlo e rifarlo non dà altre generazioni. */
async function persona(env, email) { return esa(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${env.SEGRETO}|limiti|${email}`))).slice(0, 32); }
export const limiteDi = (env, tipo, conto) => +env[`${conto ? "CONTO" : "OSPITE"}_${tipo.toUpperCase()}`] || 0;
export const chiaveConto = async (env, tipo, email) => `${tipo}:${oggi()}:u:${await persona(env, email)}`;
export const chiaveOspite = (tipo, ospite) => `${tipo}:${oggi()}:o:${ospite}`;

async function leggi(env, chiavi) {
  const { results } = await env.DB.prepare(`SELECT chiave, n FROM contatori WHERE chiave IN (${chiavi.map(() => "?").join(",")})`).bind(...chiavi).all();
  return chiavi.map(k => results.find(r => r.chiave === k)?.n || 0);
}
const aggiungi = (env, k, n) => env.DB.prepare("INSERT INTO contatori (chiave, n, scade) VALUES (?1, ?2, ?3) ON CONFLICT (chiave) DO UPDATE SET n = n + ?2").bind(k, n, Date.now() + DUE);
const metti = (env, k, n) => env.DB.prepare("INSERT OR REPLACE INTO contatori (chiave, n, scade) VALUES (?, ?, ?)").bind(k, n, Date.now() + DUE);
const chiavi = async (env, email, ospite) => { const p = await persona(env, email), g = oggi();
  return { conto: TIPI.map(t => `${t}:${g}:u:${p}`), ospite: TIPI.map(t => `${t}:${g}:o:${ospite}`), portati: TIPI.map(t => `portati:${t}:${g}:${ospite}:${p}`) }; };

/** Quante ne restano oggi a chi ha l'account: { prova: 7, avatar: 4, … } */
export async function restano(env, email) {
  const n = await leggi(env, (await chiavi(env, email, "")).conto);
  return { giorno: oggi(), ...Object.fromEntries(TIPI.map((t, i) => [t, Math.max(0, limiteDi(env, t, true) - n[i])])) };
}
/** Quante ne avrebbe ancora oggi un ospite se si iscrivesse adesso. */
export async function seSiIscrive(env, tipo, ospite) { return Math.max(0, limiteDi(env, tipo, true) - (await leggi(env, [chiaveOspite(tipo, ospite)]))[0]); }
/** All'ingresso nell'account: ciò che si è usato da ospite passa sull'account, una volta sola. */
export async function porta(env, email, ospite) {
  if (!ospite) return;
  const k = await chiavi(env, email, ospite), [o, p] = await Promise.all([leggi(env, k.ospite), leggi(env, k.portati)]);
  const st = TIPI.flatMap((_, i) => o[i] > p[i] ? [aggiungi(env, k.conto[i], o[i] - p[i]), metti(env, k.portati[i], o[i])] : []);
  if (st.length) await env.DB.batch(st);
}
/** All'uscita: tornare ospite non regala altre generazioni, e rientrando non si contano due volte. */
export async function lascia(env, email, ospite) {
  const k = await chiavi(env, email, ospite), [c, o] = await Promise.all([leggi(env, k.conto), leggi(env, k.ospite)]);
  const st = TIPI.flatMap((t, i) => { const n = Math.max(o[i], Math.min(c[i], limiteDi(env, t, false))); return n ? [metti(env, k.ospite[i], n), metti(env, k.portati[i], n)] : []; });
  if (st.length) await env.DB.batch(st);
}

const COSE = { prova: ["le tue generazioni", "generations"], avatar: ["i tuoi avatar", "avatars"], vista: ["le viste dell'avatar", "avatar views"], rifatta: ["le tue generazioni", "generations"], chat: ["le domande allo stylist", "stylist questions"] };
export const messaggioLimite = (tipo, en) => en ? `You've used up your ${COSE[tipo][1]} for today, they reset tomorrow.` : `Hai esaurito ${COSE[tipo][0]} per oggi, si azzereranno domani.`;
