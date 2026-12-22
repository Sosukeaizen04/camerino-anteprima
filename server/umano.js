// Camerino — fermare i programmi automatici: ogni immagine costa, quindi un ospite dimostra una volta di essere una persona
// (Cloudflare Turnstile, gratuito, quasi sempre invisibile). Vale 7 giorni. Chi ha l'account l'ha già dimostrato con il codice via email.
// Si accende da solo quando ci sono TURNSTILE_CHIAVE (pubblica) e TURNSTILE_SEGRETO.
const DURATA = 7 * 24 * 3600e3;
const MSG = ["Non siamo riusciti a controllare che sei una persona. Ricarica la pagina e riprova.", "We couldn't check that you're a person. Reload the page and try again."];
const chiave = ospite => `umano:${ospite}`;

export const messaggioUmano = en => MSG[en ? 1 : 0];
/** true = prima di spendere bisogna fare il controllo. */
export async function daControllare(env, ospite) {
  if (!env.TURNSTILE_SEGRETO || !env.TURNSTILE_CHIAVE) return false;
  if (!ospite) return true;
  return !await env.DB.prepare("SELECT 1 FROM contatori WHERE chiave = ? AND scade > ?").bind(chiave(ospite), Date.now()).first();
}
/** Il gettone ricevuto dal telefono si verifica con Cloudflare: vale una volta sola e solo per questo indirizzo. */
export async function verificaUmano(req, env, url, ospite, gettone) {
  if (typeof gettone !== "string" || !gettone || gettone.length > 2048) return false;
  const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ secret: env.TURNSTILE_SEGRETO, response: gettone, remoteip: req.headers.get("cf-connecting-ip") || undefined }) }).then(x => x.json()).catch(() => null);
  if (!r?.success || (env.PROVA !== "1" && r.hostname !== url.hostname)) return false;      // le chiavi di prova rispondono con un altro nome
  await env.DB.prepare("INSERT OR REPLACE INTO contatori (chiave, n, scade) VALUES (?, 1, ?)").bind(chiave(ospite), Date.now() + DURATA).run();
  return true;
}
