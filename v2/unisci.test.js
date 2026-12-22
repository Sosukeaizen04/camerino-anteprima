import test from "node:test"; import assert from "node:assert";
import { unisci } from "./unisci.js"; import { impara, gusto } from "./gusti.js";
const look = (k, quando, nome) => ({ capi: [k], quando, nome });
test("ospite che crea l'account: non perde niente", () => { const t = { profilo: { pronto: true, budget: 200 }, salvati: [look("a", 1)], capiSalvati: ["x"] }; assert.equal(unisci(t, null), t); });
test("ospite che entra in un account esistente: look sommati senza doppi, profilo dell'account", () => {
  const u = unisci({ profilo: { pronto: true, budget: 200, avatari: [{ url: "1" }] }, salvati: [look("a", 3), look("b", 2)], capiSalvati: ["x", "y"] },
    { profilo: { pronto: true, budget: 500, avatari: [{ url: "2" }] }, salvati: [look("a", 1, "Cena")], capiSalvati: ["y"] });
  assert.equal(u.profilo.budget, 500); assert.equal(u.profilo.avatari.length, 2); assert.equal(u.salvati.length, 2); assert.equal(u.salvati.find(s => s.capi[0] === "a").nome, "Cena"); assert.equal(u.capiSalvati.length, 2);
});
test("gusti: ciò che si tiene sale, ciò che si scambia scende, entro ±2", () => {
  const c = { dom: "n", c: "jeans", t: "Jeans", k: "blu" }; let g;
  for (let i = 0; i < 30; i++) g = impara(g, [c], "salvato"); assert.ok(gusto(c, g) > 1 && gusto(c, g) <= 2);
  let h; for (let i = 0; i < 30; i++) h = impara(h, [c], "scambiato"); assert.ok(gusto(c, h) < -1 && gusto(c, h) >= -2); assert.equal(gusto(c, undefined), 0);
});
