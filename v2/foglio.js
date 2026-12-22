// Camerino — il foglio a quattro viste (22/12). Il server genera in una sola immagine la figura davanti, dal lato destro, da dietro
// e dal lato sinistro; qui la si taglia in quattro immagini con la stessa scala e lo stesso fondo bianco, così girare l'avatar è immediato.
// Niente rete e niente spesa: lavora sui pixel nel telefono, in qualche decina di millisecondi.

const ANALISI = 800;          // larghezza di lavoro per trovare le figure
const tagliati = new Map();   // indirizzo del foglio → Promise del risultato (uno per foglio, finché la pagina è aperta)

/** Un foglio è più largo che alto; un'immagine sola (prove vecchie, immagini finte) resta una vista sola. */
export function tagliaFoglio(src) {
  if (!tagliati.has(src)) tagliati.set(src, taglia(src).catch(() => ({ ok: false, viste: [src], larghe: [0] })));
  return tagliati.get(src);
}

async function carica(src) {
  const im = new Image(); im.crossOrigin = "anonymous"; im.decoding = "async"; im.src = src; await im.decode(); return im;
}

async function taglia(src) {
  const im = await carica(src), W = im.naturalWidth, H = im.naturalHeight;
  if (W < H * 1.3) return { ok: true, singola: true, viste: [src], larghe: [0] };
  // 1) dove sono le figure: maschera dei pixel che non sono fondo, su una copia piccola
  const w = ANALISI, h = Math.round(ANALISI * H / W), cv = document.createElement("canvas"); cv.width = w; cv.height = h;
  const cx = cv.getContext("2d", { willReadFrequently: true }); cx.fillStyle = "#fff"; cx.fillRect(0, 0, w, h); cx.drawImage(im, 0, 0, w, h);   // fondo trasparente (foglio scontornato) = bianco
  const px = cx.getImageData(0, 0, w, h).data;
  const fondo = Math.max(...[[2, 2], [w - 3, 2], [w >> 1, 2], [2, h - 3], [w - 3, h - 3]].map(([x, y]) => { const i = (y * w + x) * 4; return (px[i] + px[i + 1] + px[i + 2]) / 3; }));
  const soglia = fondo - 26, pieno = new Uint8Array(w * h), col = new Float32Array(w);
  for (let i = 0; i < w * h; i++) {
    const r = px[i * 4], g = px[i * 4 + 1], b = px[i * 4 + 2], mn = Math.min(r, g, b);
    if (mn < soglia || Math.max(r, g, b) - mn > 30) { pieno[i] = 1; col[i % w]++; }
  }
  // 2) i tre tagli: nella zona attorno a 1/4, 2/4, 3/4 la colonna con meno figura (al centro del vuoto)
  const tagli = [1, 2, 3].map(k => {
    const c = Math.round(w * k / 4), r = Math.round(w * 0.1);
    let min = Infinity; for (let x = c - r; x <= c + r; x++) min = Math.min(min, col[x]);
    const vuote = []; for (let x = c - r; x <= c + r; x++) if (col[x] <= min) vuote.push(x);
    // tra le colonne più vuote, quella più vicina al centro del vuoto più lungo
    let best = vuote[0], lung = 0, ini = vuote[0];
    for (let i = 1; i <= vuote.length; i++) if (i === vuote.length || vuote[i] !== vuote[i - 1] + 1) { if (vuote[i - 1] - ini + 1 > lung) { lung = vuote[i - 1] - ini + 1; best = Math.round((ini + vuote[i - 1]) / 2); } ini = vuote[i]; }
    return { x: best, vuoto: min };
  });
  const bordi = [0, ...tagli.map(t => t.x), w];
  // 3) ogni figura: riquadro e larghezza del busto (serve a vedere se vestendola il modello l'ha dimagrita)
  const figure = [0, 1, 2, 3].map(n => {
    const x0 = bordi[n], x1 = bordi[n + 1];
    let a = 0, sx = w, dx = -1, sy = h, dy = -1, mx = 0;
    const da = new Int32Array(h).fill(w), al = new Int32Array(h).fill(-1);
    for (let y = 0; y < h; y++) for (let x = x0; x < x1; x++) if (pieno[y * w + x]) {
      a++; mx += x; if (x < sx) sx = x; if (x > dx) dx = x; if (y < sy) sy = y; if (y > dy) dy = y;
      if (x < da[y]) da[y] = x; if (x > al[y]) al[y] = x;
    }
    const alta = dy - sy + 1;
    let somma = 0, righe = 0;
    for (let y = Math.round(sy + alta * 0.25); y <= sy + alta * 0.6; y++) if (al[y] >= 0) { somma += al[y] - da[y] + 1; righe++; }
    return { area: a, cx: a ? mx / a : (x0 + x1) / 2, x0: sx, x1: dx, y0: sy, y1: dy, alta, larga: righe && alta > 0 ? somma / righe / alta : 0 };
  });
  // un foglio buono: quattro figure, ognuna alta almeno metà immagine, separate da fondo
  const ok = figure.every(f => f.area > w * h * 0.008 && f.alta > h * 0.5) && tagli.every(t => t.vuoto <= Math.max(2, h * 0.004));
  // 4) le quattro immagini: stessa altezza e stessa scala per tutte, larghe un quarto del foglio, centrate sulla figura
  const cima = Math.max(0, Math.min(...figure.map(f => f.y0)) - h * 0.05), piede = Math.min(h, Math.max(...figure.map(f => f.y1)) + h * 0.04);
  const s = W / w, ch = Math.round((piede - cima) * s), cw = Math.round(Math.max(W / 4, ch * 0.48));
  const viste = await Promise.all(figure.map(async f => {
    const out = document.createElement("canvas"); out.width = cw; out.height = ch;
    const o = out.getContext("2d", { willReadFrequently: true }); o.fillStyle = "#fff"; o.fillRect(0, 0, cw, ch);
    // si copia solo la colonna della figura: niente pezzi delle figure accanto
    const n = figure.indexOf(f), sx0 = bordi[n] * s, sx1 = bordi[n + 1] * s, left = f.cx * s - cw / 2;
    o.drawImage(im, sx0, cima * s, sx1 - sx0, ch, sx0 - left, 0, sx1 - sx0, ch);
    return await new Promise(ok_ => out.toBlob(b => ok_(URL.createObjectURL(b)), "image/jpeg", 0.92));
  }));
  // le immagini sono pronte da mostrare: decodificate prima, così il primo giro non lampeggia
  await Promise.all(viste.map(u => carica(u).catch(() => {})));
  return { ok, viste, larghe: figure.map(f => f.larga), sorgente: src };
}
