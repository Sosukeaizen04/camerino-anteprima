// Camerino — cambia la sagoma dell'avatar per geometria (più robusta, più snella, più alta, più bassa).
// I modelli di immagini a parole non cambiano il corpo: qui si deforma la foto riga per riga, poi il server la fa ridisegnare pulita (21/12).
import { isole } from "./isole.js";
const liscia = (y, punti) => { for (let i = 1; i < punti.length; i++) { const [a, p] = punti[i - 1], [b, q] = punti[i]; if (y <= b) { let k = Math.max(0, (y - a) / (b - a)); k = k * k * (3 - 2 * k); return p + (q - p) * k; } } return punti.at(-1)[1]; };
// quanto si allarga ogni altezza della figura: [0 = cima dei capelli … 1 = suole, fattore]
const LARGO = f => [[0, 1], [.1, 1 + (f - 1) * .15], [.2, 1 + (f - 1) * .6], [.42, f], [.62, f], [.85, 1 + (f - 1) * .55], [.96, 1], [1, 1]];
const MODI = { "piu-robusta": { largo: 1.16 }, "piu-snella": { largo: .87 }, "piu-alta": { anca: -.055, largo: .93 }, "piu-bassa": { anca: .055, largo: 1.07 } };
/** L'immagine deformata come data:image/jpeg, o null se non si riesce (allora si chiede a parole). */
export async function nuovaSagoma(src, ritocco) {
  const m = MODI[ritocco]; if (!m) return null;
  try {
    const { box } = await isole(src); if (!box) return null;
    const im = new Image(); im.crossOrigin = "anonymous"; im.src = src; await im.decode();
    const W = im.naturalWidth, H = im.naturalHeight, cv = document.createElement("canvas"); cv.width = W; cv.height = H;
    const cx = cv.getContext("2d"), su = box.y * H, alta = box.h * H, mezzo = (box.x + box.w / 2) * W, punti = LARGO(m.largo), anca = .5, nuova = anca + (m.anca || 0);
    cx.drawImage(im, 0, 0);
    for (let y = Math.floor(su); y < su + alta; y++) {
      const v = (y - su) / alta, da = m.anca ? (v < nuova ? v * anca / nuova : anca + (v - nuova) * (1 - anca) / (1 - nuova)) : v;      // bacino più in alto = gambe più lunghe
      const f = liscia(da, punti); cx.drawImage(im, 0, Math.min(H - 1, su + da * alta), W, 1, mezzo - mezzo * f, y, W * f, 1);
      if (f < 1) { const l = mezzo - mezzo * f + 1, r = mezzo + (W - mezzo) * f - 1; cx.drawImage(im, 0, y, 4, 1, 0, y, l, 1); cx.drawImage(im, W - 4, y, 4, 1, r, y, W - r, 1); }
    }
    return cv.toDataURL("image/jpeg", .9);
  } catch (e) { console.log("sagoma", e.message); return null; }
}
