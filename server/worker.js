// Camerino — server della prova addosso e del creatore di avatar (Cloudflare Worker).
// Tiene nascosta la chiave di fal.ai, accetta solo ciò che serve all'app (avatar del Camerino o creati qui, foto dei negozi),
// conserva le immagini generate nella propria memoria (KV: i link di fal non si sa quanto durano) e limita la spesa.
// Il saldo prepagato su fal è il tetto finale.
//
//   POST /prova   { avatar, capi: [{posto, url}] }                       → { url }   l'avatar con il look addosso
//   POST /avatar  { modo: "foto", genere, foto: "data:image/jpeg;base64,…" } → { url }   avatar dalla foto della persona
//   POST /avatar  { modo: "personaggio", genere, scelte: {…} }            → { url }   personaggio inventato
//   POST /avatar  { modo: "foto", …, foto2?, su?: {capelli, tinta, ricci, corpo, altezza, taglia} }  → foto del viso + figura intera + "su di te" (come Alta)
//   POST /avatar  { modo: "ritocco", genere, immagine, ritocco: "capelli-corti"|… }  → { url }   corregge un avatar già creato
//   POST /foglio  { immagine }                                             → { url }   foglio del corpo: l'avatar davanti, destra, dietro, sinistra (una volta per avatar)
//   POST /giudica { avatar, capi, immagine }                                → { ok, differenze }   il controllo del look, dopo che l'app l'ha già mostrato
//   POST /prova restituisce anch'esso un foglio a quattro viste: l'app lo taglia (v2/foglio.js) e girare l'avatar è immediato
//   POST /chiedi  { testo, genere, budget, lingua, storia? }               → { risposta, richiesta }   lo stylist: capisce cosa si cerca
//   GET  /img/<id>.jpg                                                     immagini conservate
// Tutte le richieste accettano `lingua` ("it" | "en"): i messaggi per l'utente tornano in quella lingua.
//
// La foto della persona NON viene conservata: passa a fal solo per generare l'avatar (privacy da sistemare prima di aprire a tutti).
// Variabili: FAL_KEY (segreto), MODELLO (modifica), MODELLO_TESTO (da testo), LIMITE_PERSONA, LIMITE_AVATAR, LIMITE_GIORNO, ORIGINI, BASE_AVATAR; KV: MEMORIA.

import { avatarDaFoto, chiediModello, confrontaLook, testoLookFoglio, testoFoglioCorpo, FOGLIO } from "./figura.js";
import { oggi, limiteDi, chiaveConto, chiaveOspite, seSiIscrive, messaggioLimite } from "./limiti.js";
import { daControllare, messaggioUmano, verificaUmano } from "./umano.js";
import { conto, chiEntra, biscotto, mettiBiscotto, piuUno, menoUno } from "./conto.js";
import { registra, impara } from "./impara.js";

const VERSIONE = 4;   // 4 (22/12): la prova è un foglio a quattro viste
//   // cambia quando cambia l'istruzione delle prove: le immagini vecchie non vengono più restituite
const GIORNO = 86400;
const POSTI = { capospalla: 1, abito: 1, sopra: 1, sotto: 1, scarpe: 1 };
const BASE = "wearing a plain white crew-neck t-shirt, light grey trousers and plain white sneakers";
const POSA = "standing straight and facing the camera, arms relaxed at the sides, neutral expression, the whole body visible from head to toe, centred, " +
  "on a plain white seamless background, soft even studio light";

// --- scelte del personaggio: solo valori conosciuti, il testo per il modello lo scrive il server
const SCELTE = {
  tipo: { umano: "human", alieno: "friendly humanoid alien", animale: "anthropomorphic animal", robot: "humanoid robot", elfo: "fantasy elf with pointed ears" },
  animale: { gatto: "cat", volpe: "fox", orso: "bear", coniglio: "rabbit", lupo: "wolf", panda: "panda", leone: "lion", cane: "dog" },
  corpo: { esile: "slim", media: "average build", robusta: "broad and strong", morbida: "curvy, full-figured", abbondante: "obese, very large", molto_abbondante: "extremely large, severely obese" },
  colore: { c1: "very fair", c2: "fair", c3: "light olive", c4: "medium tan", c5: "brown", c6: "deep brown",
    verde: "mint green", azzurro: "light blue", viola: "lavender purple", rosa: "pink", argento: "silver", oro: "gold", nero: "matte black", bianco: "white" },
  capelli: { corti: "short hair", lunghi: "long hair", ricci: "curly hair", raccolti: "hair tied up in a bun", rasati: "a shaved head", nessuno: "no hair" },
  tinta: { nero: "black", castano: "brown", biondo: "blonde", rosso: "copper red", grigio: "silver grey", pastello: "pastel pink" },
  stile: { realistico: "photorealistic fashion catalogue photo", cartone: "3D animated film character render, soft and friendly", fumetto: "flat illustration with clean outlines, comic style" },
};
function testoPersonaggio(genere, s) {
  const chi = genere === "u" ? "male" : "female";
  const pelle = SCELTE.colore[s.colore];
  let figura;
  if (s.tipo === "animale") figura = `a ${chi} ${SCELTE.tipo.animale}: a human body with the head, fur and tail of a ${SCELTE.animale[s.animale]}, fur colour ${pelle}`;
  else if (s.tipo === "robot") figura = `a ${chi}-looking ${SCELTE.tipo.robot} with a smooth ${pelle} body`;
  else if (s.tipo === "alieno") figura = `a ${chi} ${SCELTE.tipo.alieno} with ${pelle} skin and large expressive eyes`;
  else figura = `a ${chi} ${SCELTE.tipo[s.tipo]} with ${pelle} skin`;
  const capelli = s.tipo === "animale" || s.tipo === "robot" || s.capelli === "nessuno" ? "" : `, ${s.capelli === "rasati" ? SCELTE.capelli.rasati : `${SCELTE.tinta[s.tinta]} ${SCELTE.capelli[s.capelli]}`}`;
  return `A single character: ${figura}${capelli}, ${SCELTE.corpo[s.corpo]} body, adult proportions, ${BASE}, ${POSA}. Style: ${SCELTE.stile[s.stile]}. One character only, no text, no props.`;
}
// --- avatar dalla foto: come Alta (Andrea, 18/11), la foto dice il viso, "su di te" dice ciò che la foto può nascondere
// (capelli raccolti o in controluce, corpo coperto o tagliato). Ciò che la persona dichiara vince sulla foto.
const SU_DI_TE = {
  capelli: { cortissimi: "very short cropped hair (buzz cut or pixie), well above the ears", corti: "short hair, ending between the ears and the jaw",
    medi: "medium-length hair, ending between the chin and the shoulders", lunghi: "long hair, falling below the shoulders", rasati: "a shaved head", raccolti: "hair tied back in a bun or ponytail" },
  tinta: { nero: "black", castano_scuro: "dark brown", castano: "brown", biondo_scuro: "dark blonde", biondo: "blonde", platino: "platinum blonde",
    rosso: "red", grigio: "grey or silver", bianco: "white" },
  ricci: { lisci: "straight", mossi: "wavy", ricci: "curly", afro: "afro-textured, coily" },
  corpo: { esile: "slim, slender build", media: "average build", atletica: "athletic, toned build", robusta: "broad, sturdy build", morbida: "curvy", abbondante: "large", molto_abbondante: "very large" },
};
const TAGLIE_OK = ["XXS", "XS", "S", "M", "L", "XL", "XXL", "3XL", "4XL"];
const capelliDetti = d => SU_DI_TE.capelli[d.capelli] ? [SU_DI_TE.ricci[d.ricci], SU_DI_TE.tinta[d.tinta]].filter(Boolean).join(", ") + " " + SU_DI_TE.capelli[d.capelli] : "";
// --- ritocco di un avatar già creato: si cambia una cosa sola, il resto identico
const RITOCCHI = {
  "capelli-corti": "Make the hair clearly shorter (shorten the existing haircut by a lot), same colour and texture.",
  "capelli-lunghi": "Make the hair clearly longer, same colour and texture.",
  "piu-snella": "Make the whole body visibly slimmer, by about one clothing size, realistic.", "piu-robusta": "Make the whole body visibly larger and heavier, by about one or two clothing sizes: wider belly, hips, chest, arms, thighs, fuller face and neck. The outline must be clearly wider than in image 1.",
  "piu-alta": "Make the person look a little taller with longer legs.", "piu-bassa": "Make the person look a little shorter.",
};
// i ritocchi del corpo: a parole il modello non li fa. L'app deforma la figura (v2/sagoma.js) e il modello la ridisegna pulita dentro quella sagoma
const CORPO_NUOVO = { "piu-snella": "slimmer", "piu-robusta": "larger and heavier", "piu-alta": "taller, with longer legs", "piu-bassa": "shorter, with shorter legs" };
const testoSagoma = k => `Image 2 is a full-body photo of a person. Image 1 is the same photo after its outline was changed on a computer to make the body ${CORPO_NUOVO[k]}, so fabric, hands and arms may look stretched. ` +
  `Repaint image 1 as a natural, sharp, realistic photograph, keeping its OUTLINE exactly at every height: same width of torso, belly, hips, arms and legs and same leg length as image 1. Correct only what looks artificial: fabric folds, hands, fingers, forearms, shoes; neck and face as full as this body requires. ` +
  `Same person, face features, hair, skin, glasses or head covering, clothes, pose, white background and light as image 2. Whole body with both shoes complete. One person only, no text.`;
const testoRitocco = k => `Image 1 is a full-body photo of a person. ${RITOCCHI[k]} Keep everything else identical: face, identity, skin, clothes, pose, ` +
  `framing, the plain white background and the light. One person only, no text.`;
// --- messaggi per l'utente, in italiano e inglese
const MSG = {
  limiteAvatar: ["Per oggi hai creato abbastanza avatar. Domani si riparte.", "You've made enough avatars for today. Try again tomorrow."],
  limiteProva: ["Per oggi hai provato abbastanza look. Domani si riparte.", "You've tried on enough looks for today. Try again tomorrow."],
  pieno: ["Oggi il camerino è pieno. Riprova domani.", "The fitting room is full today. Try again tomorrow."],
  nonRisponde: ["Il servizio non risponde. Riprova tra poco.", "The service isn't responding. Try again shortly."],
  credito: ["Il credito è finito.", "The credit has run out."],
  immagine: ["Questa immagine non si può usare. Prova con un'altra.", "This image can't be used. Try another one."],
  riprova: ["Non ci sono riuscito. Riprova.", "That didn't work. Please try again."],
  vestire: ["Non sono riuscito a vestire l'avatar. Riprova.", "I couldn't dress the avatar. Please try again."],
  girare: ["Non sono riuscito a preparare i lati dell'avatar. Riprova.", "I couldn't prepare the other views of the avatar. Please try again."],
  nessunViso: ["Qui non vedo bene un viso. Prova con una foto di fronte, in buona luce.", "I can't see a face clearly here. Try a front-facing photo in good light."],
  piuPersone: ["Nella foto c'è più di una persona. Usane una in cui ci sei solo tu.", "There's more than one person in the photo. Use one with only you in it."],
  minore: ["Per creare un avatar da una foto servono almeno 16 anni. Puoi scegliere un modello pronto.", "You must be at least 16 to create an avatar from a photo. You can pick a ready-made model."],
  capire: ["Non ho capito. Prova a dirlo in un altro modo.", "I didn't get that. Try saying it another way."],
};
const msg = (k, lingua) => MSG[k][lingua === "en" ? 1 : 0];

// --- utilità
const intestazioni = origine => ({ "cache-control": "no-store", "access-control-allow-origin": origine || "null", "access-control-allow-methods": "GET, POST, OPTIONS", "access-control-allow-headers": "content-type", vary: "origin" });
const risposta = (corpo, stato, origine) => new Response(JSON.stringify(corpo), { status: stato, headers: { "content-type": "application/json", ...intestazioni(origine) } });
async function impronta(testo) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(testo));
  return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
}
const nuovoId = () => [...crypto.getRandomValues(new Uint8Array(12))].map(b => b.toString(16).padStart(2, "0")).join("");

/**
 * Sul sito (c'è il database): limiti diversi per ospite e per chi ha l'account, contati in modo esatto.
 * L'ospite si riconosce da un biscotto tecnico; se lo cancella resta il tetto della sua connessione (largo: i telefoni di uno stesso operatore la condividono).
 */
async function contaSito(env, chi, tipo) {
  const g = oggi(), DUE = 2 * GIORNO * 1000, limite = limiteDi(env, tipo, !!chi.utente);
  const passi = [[chi.utente ? await chiaveConto(env, tipo, chi.utente.email) : chiaveOspite(tipo, chi.ospite), limite]];
  if (!chi.utente) passi.push([`${tipo}:${g}:ip:${chi.ip}`, limite * (+env.OSPITI_PER_CONNESSIONE || 10)]);
  passi.push([tipo === "chat" ? `tutti-chat:${g}` : `tutti:${g}`, +env.LIMITE_GIORNO * (tipo === "chat" ? 10 : 1)]);
  const fatti = [], annulla = () => Promise.all(fatti.map(k => menoUno(env, k)));
  let n = 0;
  for (const [i, [k, max]] of passi.entries()) {
    const v = await piuUno(env, k, max, DUE);
    if (v === null) { await annulla(); return i === passi.length - 1 ? { no: "pieno" } : { no: "limite", tipo, ...(chi.utente ? {} : { ospite: true, altre: await seSiIscrive(env, tipo, chi.ospite) }) }; }
    if (!i) n = v;
    fatti.push(k);
  }
  return { restano: Math.max(0, limite - n), annulla };
}
/** Conta una generazione per la persona e per il giorno; restituisce un messaggio se si è oltre il limite. */
async function conta(env, req, tipo, limite, chi) {
  if (env.DB) return contaSito(env, chi, tipo);
  if (tipo === "vista") tipo = "prova";
  const giorno = new Date().toISOString().slice(0, 10);
  const persona = await impronta((req.headers.get("cf-connecting-ip") || "?") + giorno);
  const kP = `conta:${tipo}:${giorno}:${persona}`, kG = tipo === "chat" ? `conta:chat:${giorno}` : `conta:${giorno}`;   // i messaggi allo stylist costano ~100 volte meno: contatore a parte
  const [nP, nG] = (await Promise.all([env.MEMORIA.get(kP), env.MEMORIA.get(kG)])).map(v => +v || 0);
  if (nP >= limite) return { no: tipo === "avatar" ? "limiteAvatar" : "limiteProva" };
  if (nG >= +env.LIMITE_GIORNO * (tipo === "chat" ? 10 : 1)) return { no: "pieno" };
  await Promise.all([env.MEMORIA.put(kP, String(nP + 1), { expirationTtl: 2 * GIORNO }), env.MEMORIA.put(kG, String(nG + 1), { expirationTtl: 2 * GIORNO })]);
  return { restano: Math.max(0, limite - nP - 1), annulla: () => env.MEMORIA.put(kP, String(nP), { expirationTtl: 2 * GIORNO }) };
}
/** Chiama fal; restituisce l'URL dell'immagine o un messaggio d'errore. */
async function genera(env, modello, corpo) {
  if (env.PROVA === "1" && env.FINTA && +env.RITARDO) await new Promise(ok => setTimeout(ok, +env.RITARDO));      // in locale: attesa simile a quella vera, per vedere le schermate d'attesa
  if (env.PROVA === "1" && env.FINTA) return { url: corpo.aspect_ratio === FOGLIO.aspect_ratio ? env.FINTA_FOGLIO || env.FINTA : env.FINTA };      // prove in locale: nessuna spesa
  let r;
  // il conto fal regge 10 immagini insieme (21/12): se è pieno si aspetta il turno invece di dare errore
  for (let giro = 0; ; giro++) {
  try {
    r = await fetch(`https://fal.run/${modello}`, { method: "POST", signal: AbortSignal.timeout(90_000), headers: { authorization: `Key ${env.FAL_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({ num_images: 1, aspect_ratio: "3:4", resolution: "1K", output_format: "jpeg", ...corpo }) });
  } catch { return { errore: "nonRisponde", nonPagato: true }; }
  if (r.status !== 429 || giro >= 5) break;
  await new Promise(ok => setTimeout(ok, 2000 + giro * 1500 + Math.random() * 1000));
  }
  if (!r.ok) {
    const testo = (await r.text()).slice(0, 300);
    console.log("fal", r.status, testo);
    return { errore: r.status === 403 || /balance|credit|locked/i.test(testo) ? "credito" : /safety|content|policy/i.test(testo) ? "immagine" : "riprova", nonPagato: r.status >= 500 || r.status === 429 };
  }
  const out = await r.json();
  return out?.images?.[0]?.url ? { url: out.images[0].url } : { errore: "riprova" };
}
/** Copia l'immagine nella memoria del server e restituisce il suo indirizzo stabile. */
async function conserva(env, sede, url, tipo, giorni) {
  const r = await fetch(url);
  if (!r.ok) throw new Error("download " + r.status);
  const id = nuovoId(), ct = r.headers.get("content-type") || "";
  await env.MEMORIA.put(`file:${id}`, await r.arrayBuffer(), { ...(giorni ? { expirationTtl: giorni * GIORNO } : {}), metadata: { tipo, ...(/image\/(png|webp)/.test(ct) ? { ct } : {}) } });
  return `${sede}/img/${id}.jpg`;
}

// --- controllo automatico di ogni immagine generata (Emanuele, 19/11: "non basta correggere il singolo caso").
// Un modello che vede le immagini cerca i difetti tipici della generazione; se ne trova uno l'immagine si rifà da sola.
const CONTROLLO = `You are the quality checker of a fashion app. The image was generated by AI: one figure standing on a plain white background, full body.
Your job is to catch GENERATION ERRORS, not to judge style. Reply ONLY with JSON: {"ok": boolean, "difetto": string}.
Set "ok": false ONLY for clear errors like these:
- a piece of hair, skin, clothing or any object that is SEPARATED from the figure by white background (an island floating in the air, not touching the figure);
- a second person, a partial second figure, or a faint ghost silhouette or doubled outline next to the figure;
- extra or missing arms, legs, hands or feet;
- the head or the feet cut off by the frame;
- any object, patch, picture or mark on the white background, away from the figure.
These are NORMAL, not errors: natural flyaway hairs or wavy strands that are still attached to the hairstyle, hair falling over the shoulders or back,
messy or textured hair, slightly imperfect fabric or hands. When unsure, answer ok: true.
"difetto": empty if ok, else a few words in English saying what and where.`;
async function controlla(env, url) {
  if (env.PROVA === "1" && env.FINTA) return { ok: true };
  const r = await chiediModello(env, env.MODELLI_VISTA, { system_prompt: CONTROLLO, prompt: "Check this image.", temperature: 0, max_tokens: 160 }, [url]);
  try { const j = JSON.parse(r.testo.slice(r.testo.indexOf("{"), r.testo.lastIndexOf("}") + 1)); return { ok: j.ok !== false, difetto: String(j.difetto || "").slice(0, 200) }; }
  catch { return { ok: true, saltato: true }; }        // se il controllo non risponde non si blocca l'utente
}
/** Genera e controlla; se il controllo trova un difetto rifà l'immagine (al massimo 2 volte in più) dicendo al modello cosa evitare. */
async function generaControllata(env, modello, corpo) {
  let g = await genera(env, modello, corpo), tentativi = 0;
  while (!g.errore && tentativi < 2) {
    const c = await controlla(env, g.url);
    if (c.ok) return { ...g, controllo: c.saltato ? "saltato" : "ok", tentativi };
    console.log("difetto", c.difetto, "→ rifaccio");
    // ogni rifacimento è un'altra immagine pagata: conta nel tetto del giorno, e se il tetto è raggiunto ci si ferma
    if (env.DB && await piuUno(env, `tutti:${oggi()}`, +env.LIMITE_GIORNO, 2 * GIORNO * 1000) === null) return { ...g, controllo: "difetto", difetto: c.difetto, tentativi };
    tentativi++;
    const g2 = await genera(env, modello, { ...corpo, prompt: `${corpo.prompt} Avoid this defect seen in a previous attempt: ${c.difetto}.` });
    if (g2.errore) return { ...g, controllo: "difetto", difetto: c.difetto, tentativi };
    g = g2;
  }
  if (g.errore) return g;
  const c = await controlla(env, g.url);
  return { ...g, controllo: c.ok ? "ok" : "difetto", difetto: c.difetto, tentativi };
}

// --- lo stylist: dal testo libero a una richiesta che l'app sa comporre col catalogo vero (l'AI non inventa capi)
const STILI = ["Minimal", "Classico", "Chic", "Ufficio", "Elegante", "Lusso", "Sera", "Romantico", "Boho", "Vintage", "Preppy", "Casual", "Mare", "Colorato", "Sportivo", "Streetwear", "Rock"];
const COLORI = ["nero", "bianco", "panna", "beige", "cammello", "marrone", "grigio", "blu", "navy", "azzurro", "verde", "oliva", "rosso", "bordeaux", "rosa", "arancione", "giallo", "viola", "lilla"];
const MATERIALI = ["cashmere", "lana", "seta", "lino", "pelle", "denim", "velluto", "cotone", "viscosa"];
const SISTEMA_STYLIST = `You are the stylist of Camerino, a fashion app that builds complete outfits from real products of online shops.
The user writes what they want. Turn it into a request the app can search. You never name products or shops: the app picks real ones.
Answer ONLY with JSON, no markdown:
{"tipo": "look"|"chiacchiera"|"domanda", "risposta": string, "lingua": "it"|"en"|"de"|"fr"|"es"|string, "budget": number|null, "stili": string[], "elegante": boolean, "giacca": boolean|null, "caldo": boolean|null, "abito": boolean|null,
 "sopra": {"tipo": "maglia"|"camicia"|"top"|null, "colori": string[], "materiale": string|null, "maniche": "senza"|"corte"|"3/4"|"lunghe"|null} | null,
 "sotto": {"tipo": "pantaloni"|"jeans"|"gonna"|null, "colori": string[], "materiale": string|null, "lunghezza": "corta"|"normale"|"lunga"|null} | null,
 "abito_dettagli": {"colori": string[], "materiale": string|null, "lunghezza": "corta"|"normale"|"lunga"|null, "maniche": "senza"|"corte"|"3/4"|"lunghe"|null} | null,
 "scarpe": {"tipo": "stivali"|"sneakers"|"tacchi"|"sandali"|"mocassini"|"ballerine"|null, "colori": string[]} | null,
 "giacca_dettagli": {"tipo": "cappotto"|"giacca"|"blazer"|"piumino"|"trench"|null, "colori": string[], "materiale": string|null} | null}
Rules:
- "tipo": "look" when the user asks for an outfit or wants to change the current one (also short follow-ups like "più elegante", "cheaper", "altro colore");
  "chiacchiera" for thanks, greetings, ok, compliments (then "risposta" is one short friendly sentence and no outfit is built);
  also "chiacchiera" when the request cannot be done with real clothes from shops: a total budget under 30 euro, costumes or non-clothing ("tuta spaziale per Marte"), things that aren't fashion: then "risposta" says kindly why and suggests what you can do;
  "domanda" for a style question that needs no new outfit ("what shoes go with burgundy?", "si può mettere il nero col blu?"): then "risposta" answers it in 2–3 plain sentences, general advice only, no product names, no invented facts.
- "risposta": for "look", one or two short friendly sentences in the language required below, saying what you are putting together (no product names, no prices you can't know). If the request is not about clothes, say kindly what you can do.
- The app has only jackets, tops, bottoms, dresses and shoes: never promise bags, jewellery, belts or other accessories.
- "lingua": the language the user wrote this message in (ISO code). "risposta" is in that language.
- "budget": total euros for the whole outfit only if the user writes an amount or says cheap/expensive in THIS or the previous request; otherwise null (do not copy the current budget).
- "stili": zero to two of ${JSON.stringify(STILI)} that fit the request (office → Ufficio/Classico, dinner/ceremony → Elegante, evening/party → Sera, Parisian/chic → Chic, beach/holiday → Mare, sport → Sportivo, everyday → Casual, etc.).
- "elegante": true for dinners, evenings, ceremonies, office/work, dates, theatre: then also choose a fitting "tipo" for each piece (e.g. camicia or maglia, pantaloni or gonna, tacchi or stivali or mocassini).
- colours only from ${JSON.stringify(COLORI)}; materials only from ${JSON.stringify(MATERIALI)}. Leave a field null or [] if the user doesn't ask; do not over-constrain.
- "caldo": true if the user asks for summer/hot weather/beach/holiday in a warm place, false if winter/snow/cold, else null.
- A "completo"/suit means "giacca": true with "giacca_dettagli.tipo": "blazer" and matching trousers (or skirt).
- "giacca": true if a coat/jacket is wanted or the weather is cold, false if explicitly not, else null. "abito": true if a dress is wanted (women only), false if trousers/skirt are wanted, else null.
- If the user talks about their body (belly, hips, bust, height, "look slimmer/taller", pregnancy, "I don't know what suits me"): be warm and concrete, never judge, never name weight or promise to hide flaws. Pick pieces that help: an open blazer or coat ("giacca": true) makes a long vertical line; for the belly a "camicia" or "maglia" with straight trousers, or a dress; for height one straight line and "lunghezza" normal; in pregnancy a dress or soft knits. "risposta" says in a few words why it works. Sizes are already known to the app: never ask for them.
- Colours: only the colours the user actually writes (in this message or, for a short follow-up, in the previous request). Never add colours of your own.
- Use the previous request ONLY when this message is a short follow-up that changes one thing ("make it cheaper", "darker shoes", "più elegante"). A new full request (a new occasion or a new list of pieces) starts from scratch: do not carry over pieces, colours or budget.`;

/** Italiano o inglese dal testo (parole frequenti): decide la lingua della risposta, non il modello (giro 1: lingue mescolate). */
const PAROLE_IT = /\b(il|lo|la|le|gli|un|una|uno|per|con|che|di|da|sotto|voglio|vorrei|cerco|qualcosa|più|meno|nero|nera|bianco|scarpe|camicia|pantaloni|giacca|cappotto|abito|vestito|grazie|ciao|elegante|cena|ufficio|matrimonio)\b/gi;
const PAROLE_EN = /\b(the|a|an|for|with|under|i|want|need|something|more|less|black|white|shoes|shirt|trousers|pants|jacket|coat|dress|thanks|thank|hi|elegant|dinner|office|wedding|outfit|look)\b/gi;
function linguaDi(t) {
  const it = (t.match(PAROLE_IT) || []).length, en = (t.match(PAROLE_EN) || []).length;
  return it > en ? "it" : en > it ? "en" : null;
}

async function chiediStylist(env, testo, genere, budget, lingua, storia) {
  const lingTesto = linguaDi(testo) || lingua;
  const contesto = `User: ${genere === "u" ? "man" : "woman"}. Current outfit budget: ${budget} euro. Write "risposta" in ${lingTesto === "en" ? "English" : lingTesto === "it" ? "Italian" : "the language of the user's message"} and set "lingua" accordingly.` +
    (storia ? `\nPrevious request (JSON): ${JSON.stringify(storia).slice(0, 1500)}` : "");
  const r = await chiediModello(env, env.MODELLO_CHAT, { system_prompt: SISTEMA_STYLIST, prompt: `${contesto}\n\nUser message: ${testo}`, temperature: 0.3, max_tokens: 700 });
  if (r.errore) return { errore: r.stato === 403 ? "credito" : "nonRisponde" };
  const testoOut = r.testo.replace(/^```(?:json)?\s*|\s*```$/g, "");
  let j;
  try { j = JSON.parse(testoOut.slice(testoOut.indexOf("{"), testoOut.lastIndexOf("}") + 1)); } catch { return { errore: "capire" }; }
  // si tiene solo ciò che l'app conosce
  const lista = (v, ammessi) => Array.isArray(v) ? v.filter(x => ammessi.includes(x)).slice(0, 3) : [];
  // i colori valgono solo se la persona li ha scritti (il modello ne aggiungeva di suoi: collaudo 25/11)
  const detti = (testo + " " + (storia ? JSON.stringify(storia) : "")).toLowerCase();
  const PAROLE_COLORE = { nero: /ner[oaie]|black/, bianco: /bianc|white/, panna: /panna|cream|ivory|avorio/, beige: /beige/, cammello: /cammello|camel/, marrone: /marron|brown|cioccolat/, grigio: /grig|gr[ae]y/,
    blu: /\bblu\b|blue/, navy: /navy|blu scuro/, azzurro: /azzurr|light blue|celeste/, verde: /verd|green/, oliva: /oliva|olive/, rosso: /ross|red\b/, bordeaux: /bordeaux|burgundy|vinaccia/, rosa: /\brosa\b|pink/,
    arancione: /arancion|orange/, giallo: /giall|yellow/, viola: /viola|purple/, lilla: /lilla|lilac/ };
  const scuro = /scur|dark/.test(testo.toLowerCase());
  const coloriDetti = v => lista(v, COLORI).filter(c => PAROLE_COLORE[c]?.test(detti) || (scuro && ["nero", "navy", "marrone", "grigio", "bordeaux"].includes(c)));
  const una = (v, ammessi) => ammessi.includes(v) ? v : null;
  // tessuto, maniche e lunghezza valgono solo se la persona ne ha parlato: messi dal modello restringono la scelta senza motivo (21/12)
  const SCRITTO = { materiale: /cashmere|cachemire|lana|wool|merino|seta|silk|lino\b|linen|pelle|leather|denim|jeans|velluto|velvet|corduroy|cotone|cotton|viscosa|viscose|"materiale":"/, maniche: /manic|sleeve|"maniche":"/, lunghezza: /lung|cort[aei]|midi|mini|maxi|ginocchio|cavigl|long|short|knee|ankle|"lunghezza":"/ };
  const menoSpesa = /econom|cheap|risparm|meno car|costi? meno|spend(ere|o)? (di )?meno|less expensive|budget (più )?(basso|ridotto|contenuto)/i.test(testo) && !/\d/.test(testo);
  const caldoDetto = /cald|estat|estiv|spiagg|mare\b|giugno|luglio|agosto|tropic|hot|summer|beach|warm weather|june|july|august|fredd|inver|neve|cold|winter|snow|"caldo":(true|false)/i;
  const pezzo = (o, campi) => o && typeof o === "object" ? Object.fromEntries(Object.entries(campi).map(([k, amm]) => [k, k === "colori" ? coloriDetti(o[k]) : k in SCRITTO && !SCRITTO[k].test(detti) ? null : una(o[k], amm)])) : null;
  const MAN = ["senza", "corte", "3/4", "lunghe"], LUN = ["corta", "normale", "lunga"];
  return {
    tipo: ["look", "chiacchiera", "domanda"].includes(j.tipo) ? j.tipo : "look",
    tuta: /\btuta\b|jumpsuit|playsuit|romper|salopette|overall|combinaison/i.test(testo),
    risposta: String(j.risposta || "").slice(0, 600),
    lingua: linguaDi(testo) || (/^[a-z]{2}$/.test(j.lingua) ? j.lingua : lingua),
    richiesta: {
      // il modello a volte copia il budget del profilo anche se non lo si è chiesto (24/11): vale solo con una cifra nel testo o nella richiesta precedente
      budget: menoSpesa ? Math.max(40, Math.round((+storia?.budget || budget) * 0.75 / 10) * 10) : Number.isFinite(+j.budget) && +j.budget >= 30 && +j.budget <= 20000 && (/\d|econom|cheap|costos|car[oa]|expensive|risparm|budget|spend|spender/i.test(testo) || storia?.budget) ? Math.round(+j.budget) : null,
      stili: lista(j.stili, STILI).slice(0, 2), elegante: j.elegante === true, giacca: typeof j.giacca === "boolean" ? j.giacca : null, caldo: typeof j.caldo === "boolean" && caldoDetto.test(detti) ? j.caldo : null, // un vestito vale se la persona l'ha nominato; se ha nominato pantaloni o gonna, niente vestito (prima questo valore andava perso)
      abito: genere === "u" ? false : typeof j.abito === "boolean" && (j.abito ? /\babit[oi]\b|vestit[oi]\b|dress|gown/ : /pantalon|jeans|gonna|trouser|pants|skirt|niente (abit|vestit)|no dress/).test(detti) ? j.abito : null,
      sopra: pezzo(j.sopra, { tipo: ["maglia", "camicia", "top"], colori: 0, materiale: MATERIALI, maniche: MAN }),
      sotto: pezzo(j.sotto, { tipo: ["pantaloni", "jeans", "gonna"], colori: 0, materiale: MATERIALI, lunghezza: LUN }),
      abito_dettagli: genere === "d" ? pezzo(j.abito_dettagli, { colori: 0, materiale: MATERIALI, lunghezza: LUN, maniche: MAN }) : null,
      scarpe: pezzo(j.scarpe, { tipo: ["stivali", "sneakers", "tacchi", "sandali", "mocassini", "ballerine"], colori: 0 }),
      giacca_dettagli: pezzo(j.giacca_dettagli, { tipo: ["cappotto", "giacca", "blazer", "piumino", "trench"], colori: 0, materiale: MATERIALI }),
    },
  };
}

/** L'immagine è nostra? Base del Camerino, oppure un avatar o una prova conservati qui. */
async function immagineNostra(env, sede, url, tipi) {
  if (typeof url !== "string") return false;
  if (/\/img\/avatar_[a-z0-9_]+\.jpg$/.test(url) && [env.BASE_AVATAR, sede + "/img/avatar_"].some(b => b && url.startsWith(b))) return true;
  const mio = url.match(new RegExp(`^${sede.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}/img/([0-9a-f]{24})\\.jpg$`));
  if (!mio) return false;
  return tipi.includes((await env.MEMORIA.getWithMetadata(`file:${mio[1]}`, { type: "stream" })).metadata?.tipo);
}

/** La figura senza fondo (BiRefNet su fal, ~2–3 s): webp trasparente. Se non riesce si tiene l'originale. */
async function scontorna(env, url) {
  if (env.PROVA === "1" && env.FINTA) return url;
  try {
    const r = await fetch("https://fal.run/fal-ai/birefnet/v2", { method: "POST", signal: AbortSignal.timeout(30_000), headers: { authorization: `Key ${env.FAL_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({ image_url: url, model: "General Use (Heavy)", operating_resolution: "2048x2048", output_format: "webp" }) });
    if (!r.ok) { console.log("scontorno", r.status, (await r.text()).slice(0, 160)); return url; }
    return (await r.json())?.image?.url || url;
  } catch (e) { console.log("scontorno", String(e).slice(0, 80)); return url; }
}
/** Il foglio del corpo già pronto: per gli avatar pronti un file del sito, per quelli creati quello fatto la prima volta. */
async function foglioPronto(env, sede, avatar) {
  if (/\/img\/avatar_[a-z0-9_]+\.jpg$/.test(avatar)) return avatar.replace(/\/(avatar_[a-z0-9_]+)\.jpg$/, "/foglio_$1.jpg");   // accanto all'avatar, nella stessa cartella
  const id = idDi(sede, avatar);
  return id ? await env.MEMORIA.get(`foglio-di:${id}`) : null;
}
const idDi = (sede, u) => u.startsWith(sede + "/img/") ? u.slice(sede.length).match(/^\/img\/([0-9a-f]{24})\.jpg$/)?.[1] : null;
/** Genera il foglio del corpo di un avatar creato, lo conserva quanto l'avatar e lo lega a lui (si cancella con lui: server/conto.js). */
async function faiFoglio(env, sede, avatar, chi) {
  // niente controllo del modello: quello generico considera un errore più figure; il telefono controlla che siano quattro e separate (v2/foglio.js)
  const g = await genera(env, env.MODELLO, { prompt: testoFoglioCorpo(), image_urls: [avatar], ...FOGLIO });
  if (g.errore) return g;
  // il fondo generato è grigio e sfumato: scontornato una volta qui, il corpo sta su bianco vero e i look che lo vestono escono su bianco (22/12)
  g.url = await scontorna(env, g.url);
  const giorni = !env.DB ? 365 : chi.utente ? 0 : 30;
  try {
    const url = await conserva(env, sede, g.url, "foglio", giorni);
    await env.MEMORIA.put(`foglio-di:${idDi(sede, avatar)}`, url, giorni ? { expirationTtl: giorni * GIORNO } : {});
    return { url };
  } catch { return { errore: "riprova" }; }
}

export default {
  /** Ogni notte lo stylist impara dalle scelte raccolte (solo sul sito). */
  async scheduled(_, env, ctx) { if (env.DB) ctx.waitUntil(impara(env)); },

  async fetch(req, env) {
    const url = new URL(req.url), ip = await impronta((req.headers.get("cf-connecting-ip") || "?") + oggi());
    const chi = { ip, utente: null, ospite: null }, biscotti = [];
    const api = env.DB && url.pathname.startsWith("/api/");
    if (api && req.method === "POST" && req.headers.get("origin") !== url.origin) return risposta({ errore: "origine non ammessa" }, 403, null);
    if (api) {
      if (url.pathname === "/api/eventi" && req.method === "POST") return new Response(null, { status: await registra(req, env, ip) });
      if (url.pathname === "/api/tendenze" && req.method === "GET") return new Response(await env.MEMORIA.get("tendenze") || "{}", { headers: { "content-type": "application/json", "cache-control": "public, max-age=3600" } });
      const ospite = biscotto(req, "cam_o");
      if (url.pathname === "/api/umano" && req.method === "POST") {
        const o = ospite || nuovoId(), c = await req.json().catch(() => null);
        if (await piuUno(env, `umano-ip:${ip}`, 200, 2 * GIORNO * 1000) === null || !await verificaUmano(req, env, url, o, c?.gettone)) return risposta({ errore: "umano" }, 400, null);
        const out = risposta({ ok: true }, 200, null);
        if (!ospite) out.headers.append("set-cookie", mettiBiscotto(url, "cam_o", o, 30 * GIORNO * 1000));
        return out;
      }
      if (url.pathname === "/api/accedi" && req.method === "POST" && await daControllare(env, ospite)) return this.fermo(req, env, null);     // ogni codice è un'email
      const r = await conto(req, env, url, ip);
      if (!r) return risposta({ errore: "non trovato" }, 404, null);
      const out = risposta(r.corpo, r.stato || 200, null);
      if (r.scarica) out.headers.set("content-disposition", `attachment; filename="${r.scarica}"`);
      for (const b of r.biscotti || []) out.headers.append("set-cookie", b);
      return out;
    }
    if (env.DB && req.method === "POST") {
      chi.utente = await chiEntra(req, env);
      if (!chi.utente && !(chi.ospite = biscotto(req, "cam_o"))) { chi.ospite = nuovoId(); biscotti.push(mettiBiscotto(url, "cam_o", chi.ospite, 30 * GIORNO * 1000)); }
    }
    const costa = env.DB && !chi.utente && req.method === "POST" && ["/prova", "/avatar", "/foglio", "/giudica", "/chiedi", "/controlla"].includes(url.pathname) && req.headers.get("origin") === url.origin;
    const out = costa && await daControllare(env, chi.ospite) ? await this.fermo(req, env, url.origin) : await this.servi(req, env, chi);
    for (const b of biscotti) out.headers.append("set-cookie", b);
    return out;
  },

  /** "Prima dimostra di essere una persona": l'app fa il controllo e riprova da sola (v2/umano.js). */
  async fermo(req, env, origine) {
    const lingua = (await req.json().catch(() => null))?.lingua;
    return risposta({ errore: "umano", chiave: env.TURNSTILE_CHIAVE, messaggio: messaggioUmano(lingua === "en") }, 403, origine);
  },

  async servi(req, env, chi) {
    const origini = (env.ORIGINI || "").split(",").map(s => s.trim()).filter(Boolean);
    const url = new URL(req.url), sede = url.origin, origine = req.headers.get("origin") || "", ok = origini.includes(origine) || origine === sede;
    if (req.method === "OPTIONS") return new Response(null, { status: ok ? 204 : 403, headers: ok ? { ...intestazioni(origine), "access-control-max-age": "86400" } : {} });

    // --- immagini conservate (le legge anche fal, quindi senza controllo d'origine)
    const m = url.pathname.match(/^\/img\/([0-9a-f]{24})\.jpg$/);
    if (m && req.method === "GET") {
      const { value, metadata } = await env.MEMORIA.getWithMetadata(`file:${m[1]}`, { type: "arrayBuffer" });
      if (!value) return new Response("non trovata", { status: 404 });
      return new Response(value, { headers: { "content-type": metadata?.ct || "image/jpeg", "cache-control": "public, max-age=2592000, immutable", "access-control-allow-origin": "*", "x-tipo": metadata?.tipo || "" } });
    }
    if (env.ASSETS && req.method === "GET" && url.pathname !== "/salute") return env.ASSETS.fetch(req);      // pagina che non c'è: la 404 del sito
    if (url.pathname === "/salute") return risposta({ ok: true }, 200, ok ? origine : null);
    if (req.method !== "POST" || !["/prova", "/avatar", "/foglio", "/giudica", "/chiedi", "/controlla"].includes(url.pathname)) return risposta({ errore: "non trovato" }, 404, ok ? origine : null);
    if (!ok) return risposta({ errore: "origine non ammessa" }, 403, null);
    let dati;
    try { dati = await req.json(); } catch { return risposta({ errore: "richiesta non valida" }, 400, origine); }
    const lingua = dati?.lingua === "en" ? "en" : "it";
    const errore = (k, stato) => risposta({ errore: k, messaggio: msg(k, lingua), }, stato, origine);
    const finite = c => c.no !== "limite" ? errore(c.no, 429) : risposta({ errore: "limite", tipo: c.tipo, messaggio: messaggioLimite(c.tipo, lingua === "en"), ...(c.ospite ? { ospite: true, altre: c.altre } : {}) }, 429, origine);

    // ================= CONTROLLO (solo per collaudo: dice se un'immagine ha difetti) =================
    if (url.pathname === "/controlla") {
      if (typeof dati?.immagine !== "string" || dati.immagine.length > 3_000_000) return risposta({ errore: "immagine non valida" }, 400, origine);
      const c = await conta(env, req, "chat", +env.LIMITE_CHAT, chi);
      if (c.no) return finite(c);
      return risposta(await controlla(env, dati.immagine), 200, origine);
    }

    // ================= STYLIST =================
    if (url.pathname === "/chiedi") {
      const { testo, genere, budget, storia } = dati || {};
      if (typeof testo !== "string" || !testo.trim() || testo.length > 500) return risposta({ errore: "testo non valido" }, 400, origine);
      if (!["d", "u"].includes(genere)) return risposta({ errore: "genere non valido" }, 400, origine);
      const c = await conta(env, req, "chat", +env.LIMITE_CHAT, chi);
      if (c.no) return finite(c);
      const r = await chiediStylist(env, testo.trim(), genere, Math.round(+budget) || 400, lingua, storia);
      if (r.errore) { await c.annulla(); return errore(r.errore, 502); }
      return risposta(r, 200, origine);
    }

    // ================= AVATAR =================
    if (url.pathname === "/avatar") {
      const { modo, genere, foto, scelte } = dati || {};
      if (!["d", "u"].includes(genere)) return risposta({ errore: "genere non valido" }, 400, origine);
      let corpo, modello, daFoto = null;
      const sagoma = m => m >= 7 ? `${env.BASE_CORPO || sede + "/img/corpo_"}${genere}${m}.jpg` : null;
      if (modo === "foto") {
        const foto2 = dati.foto2, buona = f => typeof f === "string" && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(f) && f.length <= 3_000_000;
        if (!buona(foto) || (foto2 != null && !buona(foto2))) return risposta({ errore: "foto non valida" }, 400, origine);
        // "su di te": solo valori conosciuti
        const d = dati.su || {}, su = {};
        for (const k of ["capelli", "tinta", "ricci", "corpo"]) if (SU_DI_TE[k][d[k]]) su[k] = d[k];
        if (Number.isInteger(+d.altezza) && +d.altezza >= 130 && +d.altezza <= 215) su.altezza = +d.altezza;
        if (TAGLIE_OK.includes(d.taglia)) su.taglia = d.taglia;
        const foto_ = foto2 ? [foto, foto2] : [foto];
        daFoto = { foto: foto_, su, capelli: capelliDetti(su), sagoma };
      } else if (modo === "ritocco") {
        if (!RITOCCHI[dati.ritocco]) return risposta({ errore: "ritocco non valido" }, 400, origine);
        if (!await immagineNostra(env, sede, dati.immagine, ["avatar"])) return risposta({ errore: "immagine non ammessa" }, 400, origine);
        const nuova = CORPO_NUOVO[dati.ritocco] && typeof dati.sagoma === "string" && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(dati.sagoma) && dati.sagoma.length <= 3_000_000 ? dati.sagoma : null;
        corpo = nuova ? { prompt: testoSagoma(dati.ritocco), image_urls: [nuova, dati.immagine] } : { prompt: testoRitocco(dati.ritocco), image_urls: [dati.immagine] }; modello = env.MODELLO;
      } else if (modo === "personaggio") {
        const s = scelte || {};
        for (const k of ["tipo", "corpo", "colore", "stile"]) if (!SCELTE[k][s[k]]) return risposta({ errore: `scelta non valida: ${k}` }, 400, origine);
        if (s.tipo === "animale" && !SCELTE.animale[s.animale]) return risposta({ errore: "scelta non valida: animale" }, 400, origine);
        if (!["animale", "robot"].includes(s.tipo) && (!SCELTE.capelli[s.capelli] || (!["rasati", "nessuno"].includes(s.capelli) && !SCELTE.tinta[s.tinta]))) return risposta({ errore: "scelta non valida: capelli" }, 400, origine);
        corpo = { prompt: testoPersonaggio(genere, s) }; modello = env.MODELLO_TESTO;
        const grande = { abbondante: 8, molto_abbondante: 9 }[s.corpo];        // a parole il modello non disegna corpi grandi: gli si mostra
        if (grande) { corpo = { prompt: `Image 1 is a body reference only: the new character has exactly that body size, outline and pose. Take nothing else from it. ${corpo.prompt}`, image_urls: [sagoma(grande)] }; modello = env.MODELLO; }
      } else return risposta({ errore: "modo non valido" }, 400, origine);

      const c = await conta(env, req, "avatar", +env.LIMITE_AVATAR, chi);
      if (c.no) return finite(c);
      const ancora = async () => !env.DB || await piuUno(env, `tutti:${oggi()}`, +env.LIMITE_GIORNO, 2 * GIORNO * 1000) !== null;
      const g = daFoto ? await avatarDaFoto(env, { ...daFoto, ancora, genera: (prompt, image_urls) => genera(env, env.MODELLO, { prompt, image_urls }) }) : await generaControllata(env, modello, corpo);
      if (g.errore) { if (g.nonPagato) await c.annulla(); return errore(g.errore, ["nessunViso", "piuPersone", "minore"].includes(g.errore) ? 422 : 502); }
      try {
        const indirizzo = await conserva(env, sede, g.url, "avatar", !env.DB ? 365 : chi.utente ? 0 : 30);     // sul sito: ospite 30 giorni, account finché c'è
        if (chi.utente) await env.DB.prepare("INSERT OR IGNORE INTO avatari (file, utente, creato) VALUES (?, ?, ?)").bind(indirizzo.match(/([0-9a-f]{24})\.jpg$/)[1], chi.utente.id, Date.now()).run();
        return risposta({ url: indirizzo, restano: c.restano, controllo: g.controllo, tentativi: g.tentativi }, 200, origine);
      } catch { return errore("riprova", 502); }
    }

    // ================= FOGLIO DEL CORPO: l'avatar da quattro lati, una volta per avatar =================
    if (url.pathname === "/foglio") {
      if (!await immagineNostra(env, sede, dati?.immagine, ["avatar"])) return risposta({ errore: "immagine non ammessa" }, 400, origine);
      const gia = await foglioPronto(env, sede, dati.immagine);
      if (gia) return risposta({ url: gia, memoria: true }, 200, origine);
      const c = await conta(env, req, "vista", +env.LIMITE_PERSONA, chi);
      if (c.no) return finite(c);
      const f = await faiFoglio(env, sede, dati.immagine, chi);
      if (f.errore) { if (f.nonPagato) await c.annulla(); return errore(f.errore === "riprova" ? "girare" : f.errore, 502); }
      return risposta({ url: f.url, restano: c.restano }, 200, origine);
    }

    // ================= GIUDICA: il controllo del look già mostrato; se trova un difetto l'app lo fa correggere =================
    if (url.pathname === "/giudica") {
      const { avatar, capi, immagine } = dati || {};
      if (!await immagineNostra(env, sede, avatar, ["avatar"]) || !await immagineNostra(env, sede, immagine, ["prova"])) return risposta({ errore: "immagine non ammessa" }, 400, origine);
      if (!Array.isArray(capi) || !capi.length || capi.length > 4 || capi.some(c => !POSTI[c?.posto] || typeof c.url !== "string" || !/^https:\/\/cdn\.shopify\.com\/s\/files\/[^\s"]+$/.test(c.url))) return risposta({ errore: "capo non ammesso" }, 400, origine);
      const chiaveG = "giudizio:" + await impronta(immagine), gia = await env.MEMORIA.get(chiaveG);
      if (gia) return risposta(JSON.parse(gia), 200, origine);
      const corpo = await foglioPronto(env, sede, avatar);
      if (!corpo) return risposta({ ok: true, saltato: true }, 200, origine);
      const c = await conta(env, req, "chat", +env.LIMITE_CHAT, chi);
      if (c.no) return risposta({ ok: true, saltato: true }, 200, origine);
      const g = await confrontaLook(env, corpo, capi, immagine, true);
      const esito = { ok: !!g.ok, differenze: [g.errore, g.differenze].filter(Boolean).join(". ").slice(0, 300), ...(g.saltato ? { saltato: true } : {}) };
      if (!g.saltato) await env.MEMORIA.put(chiaveG, JSON.stringify(esito), { expirationTtl: 30 * GIORNO });
      return risposta(esito, 200, origine);
    }

    // ================= PROVA ADDOSSO =================
    const { avatar, capi, rifai } = dati || {}, stretta = +dati?.stretta;
    if (!await immagineNostra(env, sede, avatar, ["avatar"])) return risposta({ errore: "avatar non ammesso" }, 400, origine);
    if (!Array.isArray(capi) || !capi.length || capi.length > 4) return risposta({ errore: "servono da 1 a 4 capi" }, 400, origine);
    for (const c of capi) if (!POSTI[c?.posto] || typeof c.url !== "string" || !/^https:\/\/cdn\.shopify\.com\/s\/files\/[^\s"]+$/.test(c.url)) return risposta({ errore: "capo non ammesso" }, 400, origine);

    const chiave = "img:" + await impronta(JSON.stringify([env.MODELLO, VERSIONE, avatar, capi.map(c => [c.posto, c.url])]));
    const gia = rifai ? null : await env.MEMORIA.get(chiave);
    if (gia) return risposta({ url: gia, memoria: true }, 200, origine);

    const c = await conta(env, req, env.DB && dati.auto === true ? "rifatta" : "prova", +env.LIMITE_PERSONA, chi);
    if (c.no) return finite(c);
    const ancora = async () => !env.DB || await piuUno(env, `tutti:${oggi()}`, +env.LIMITE_GIORNO, 2 * GIORNO * 1000) !== null;
    // il corpo da quattro lati: per gli avatar pronti è un file del sito, per gli altri si fa una volta (di solito l'app l'ha già chiesto appena creato l'avatar)
    let corpo = await foglioPronto(env, sede, avatar);
    if (!corpo) {
      if (!await ancora()) { await c.annulla(); return errore("pieno", 429); }
      const f = await faiFoglio(env, sede, avatar, chi);
      if (f.errore) { if (f.nonPagato) await c.annulla(); return errore(f.errore === "riprova" ? "vestire" : f.errore, 502); }
      corpo = f.url;
    }
    const testoStretta = stretta > 0.3 && stretta < 1 ? `\nA previous attempt was rejected because the front view came out only ${Math.round(stretta * 100)}% as wide as in image 1. Measure the outline of each view of image 1 (torso, belly, hips, arms, thighs) and keep the new outline at least as wide.` : "";
    const difetto = typeof dati.difetto === "string" ? dati.difetto.replace(/[\r\n"`]+/g, " ").slice(0, 300) : "";
    // niente controllo qui: l'app mostra subito il look e chiede /giudica dopo (22/12: il controllo aggiungeva ~10 s a ogni prova)
    const g = await genera(env, env.MODELLO, { prompt: testoLookFoglio(capi) + testoStretta + (difetto ? `\nA previous attempt was rejected. Correct this: ${difetto}` : ""), image_urls: [corpo, ...capi.map(x => x.url + "?width=1024")], ...FOGLIO });
    if (g.errore) { if (g.nonPagato) await c.annulla(); return errore(g.errore === "riprova" ? "vestire" : g.errore, 502); }
    let indirizzo = g.url;
    try { indirizzo = await conserva(env, sede, g.url, "prova", 30); } catch {}
    await env.MEMORIA.put(chiave, indirizzo, { expirationTtl: 30 * GIORNO });
    return risposta({ url: indirizzo, restano: c.restano }, 200, origine);
  },
};
