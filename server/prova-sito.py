"""Collaudo di account, limiti e registro contro il sito in locale (./scripts/sito.sh > /tmp/sito.log). Nessuna spesa."""
import json, re, time, threading, urllib.request, urllib.error, http.cookiejar, random
import os
B = os.environ.get("CAMERINO_B", "http://localhost:8787"); LOG = os.environ.get("CAMERINO_LOG", "/tmp/sito.log"); ok = ko = 0
def dico(nome, x):
    global ok, ko; ok += bool(x); ko += not x; print(("ok  " if x else "NO  ") + nome)
class Tel:
    def __init__(s): s.c = http.cookiejar.CookieJar(); s.o = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(s.c))
    def __call__(s, via, corpo=None, origine=B):
        r = urllib.request.Request(B + via, None if corpo is None else json.dumps(corpo).encode(), {"content-type": "application/json", **({"origin": origine} if origine else {})})
        try: x = s.o.open(r, timeout=30)
        except urllib.error.HTTPError as e: x = e
        t = x.read()
        try: return x.status, json.loads(t or b"{}")
        except Exception: return x.status, t
def codice(mail):
    for _ in range(20):
        m = re.findall(r"codice per " + re.escape(mail) + r": (\d{6})", open(LOG).read())
        if m: return m[-1]
        time.sleep(.2)
mail = f"prova{random.randrange(10**8)}@example.com"; a, b, o = Tel(), Tel(), Tel()
dico("ospite riconosciuto", a("/api/io") == (200, {"ospite": True}))
dico("altra origine rifiutata", a("/api/accedi", {"email": mail}, "https://altro.example")[0] == 403)
dico("senza controllo anti-bot niente email", a("/api/accedi", {"email": mail})[1].get("errore") == "umano")
dico("senza controllo anti-bot niente immagini", o("/avatar", {"modo": "personaggio"})[1].get("errore") == "umano")
dico("gettone vuoto rifiutato", a("/api/umano", {"gettone": ""})[0] == 400)
dico("controllo superato", all(t("/api/umano", {"gettone": "XXXX.DUMMY.TOKEN.XXXX"})[0] == 200 for t in (a, o)))
dico("email sbagliata rifiutata", a("/api/accedi", {"email": "ciao"})[0] == 400)
dico("codice richiesto", a("/api/accedi", {"email": mail})[0] == 200); c = codice(mail)
dico("secondo codice subito: aspetta", a("/api/accedi", {"email": mail})[0] == 429)
dico("codice sbagliato", a("/api/verifica", {"email": mail, "codice": "000000" if c != "000000" else "111111"})[0] == 400)
st, r = a("/api/verifica", {"email": mail, "codice": c}); dico("codice giusto: account nuovo", st == 200 and r["nuovo"] and r["dati"] is None)
dico("lo stesso codice non vale due volte", b("/api/verifica", {"email": mail, "codice": c})[0] == 400)
av = "https://sosukeaizen04.github.io/camerino-anteprima/img/avatar_mod_d1.jpg"
st, g = o("/avatar", {"modo": "personaggio", "genere": "d", "scelte": {"tipo": "umano", "corpo": "media", "colore": "c3", "capelli": "corti", "tinta": "castano", "stile": "realistico"}})
dico("avatar da ospite", st == 200 and g["url"].startswith(B + "/img/"))
st, f = o("/foglio", {"immagine": g["url"]}); dico("foglio del corpo (quattro viste) di un avatar creato", st == 200 and f.get("url", "").startswith(B + "/img/"))
dico("foglio già fatto: gratis, lo stesso", o("/foglio", {"immagine": g["url"]})[1] == {"url": f.get("url"), "memoria": True})
dico("foglio di un'immagine non nostra rifiutato", o("/foglio", {"immagine": "https://example.com/a.jpg"})[0] == 400)
d = {"profilo": {"pronto": True, "budget": 300, "avatari": [{"url": g["url"]}]}, "salvati": [{"capi": ["x|y|z"]}], "altro": "da scartare"}
st, r = a("/api/dati", {"versione": 0, "dati": d}); dico("dati salvati", st == 200 and r["versione"] == 1)
st, r = a("/api/dati", {"versione": 0, "dati": d}); dico("versione vecchia: conflitto con i dati attuali", st == 409 and r["dati"]["profilo"]["budget"] == 300 and "altro" not in r["dati"])
dico("ospite non può salvare", b("/api/dati", {"versione": 0, "dati": d})[0] == 401)
dico("scarica i miei dati", a("/api/scarica")[1].get("email") == mail)
capi = lambda n: {"avatar": av, "capi": [{"posto": "sopra", "url": f"https://cdn.shopify.com/s/files/{mail}{n}.jpg".replace("@", "")}]}
e = [o("/prova", capi(i)) for i in range(4)]; dico("ospite: 3 prove, la quarta no e invita all'account", [x[0] for x in e] == [200, 200, 200, 429] and e[3][1].get("ospite"))
dico("prova già vista: gratis anche a limite raggiunto", o("/prova", capi(0))[1].get("memoria"))
st, gz = o("/giudica", {"avatar": av, "capi": capi(0)["capi"], "immagine": e[0][1]["url"]}); dico("controllo del look dopo la prova: risponde e non blocca", st == 200 and gz.get("ok") is True)
dico("controllo di un'immagine non nostra rifiutato", o("/giudica", {"avatar": av, "capi": capi(0)["capi"], "immagine": "https://example.com/a.jpg"})[0] == 400)
e = [a("/prova", capi(10 + i)) for i in range(11)]; dico("account: 10 prove", [x[0] for x in e] == [200] * 10 + [429] and not e[-1][1].get("ospite"))
for i in range(3):
    t = Tel(); ev = [{"tipo": "proposto", "capi": ["n.com|buono|", "n.com|brutto|"]}, {"tipo": "salvato", "capi": ["n.com|buono|"]}, {"tipo": "scambiato", "capi": ["n.com|brutto|"]}, {"tipo": "inventato", "capi": []}]
    for j in range(4): st, _ = t("/api/eventi", {"sessione": f"{random.randrange(16**16):016x}", "genere": "d", "eventi": ev})
dico("scelte registrate", st == 204)
urllib.request.urlopen(B + "/cdn-cgi/handler/scheduled").read(); time.sleep(2)
t = o("/api/tendenze")[1]; print("   ", t); dico("la notte impara: tenuto su, scambiato giù", t["capi"].get("n.com|buono|", 0) > 0 > t["capi"].get("n.com|brutto|", 0))
dico("esci", a("/api/esci", {})[0] == 200 and a("/api/io")[1] == {"ospite": True})
dico("pagina che non c'è: 404", o("/non-esiste", origine=None)[0] == 404)
# --- limiti: l'ospite che si iscrive tiene il conto di ciò che ha già usato
def entra(tel, m): tel("/api/accedi", {"email": m}); return tel("/api/verifica", {"email": m, "codice": codice_nuovo(m)})[1]
visti = {}
def codice_nuovo(m):
    for _ in range(40):
        l = re.findall(r"codice per " + re.escape(m) + r": (\d{6})", open(LOG).read())
        if len(l) > visti.get(m, 0): visti[m] = len(l); return l[-1]
        time.sleep(.2)
n = 1000
def prova(tel): global n; n += 1; return tel("/prova", capi(n))
umano = lambda t: t("/api/umano", {"gettone": "XXXX.DUMMY.TOKEN.XXXX"})
z, m2 = Tel(), "limiti" + mail; umano(z); e = [prova(z) for _ in range(4)]
dico("ospite alla quarta: gli si dice che iscritto ne avrebbe 7", e[3][0] == 429 and e[3][1].get("ospite") and e[3][1].get("altre") == 7 and e[3][1].get("tipo") == "prova")
r = entra(z, m2); dico("iscritto: ne restano 7, non 10", r["nuovo"] and r["restano"]["prova"] == 7 and r["restano"]["avatar"] == 4)
e = [prova(z) for _ in range(8)]; dico("ne fa altre 7, poi basta", [x[0] for x in e] == [200] * 7 + [429])
dico("messaggio per chi è iscritto", e[7][1]["messaggio"] == "Hai esaurito le tue generazioni per oggi, si azzereranno domani." and "ospite" not in e[7][1])
z("/api/esci", {}); dico("uscire non regala prove da ospite", prova(z)[0] == 403 or prova(z)[0] == 429)
r = entra(z, m2); dico("rientrare non conta due volte né azzera", r["restano"]["prova"] == 0 and r["restano"]["avatar"] == 4)
z("/api/elimina", {}); w = Tel(); umano(w); r = entra(w, m2); dico("eliminare e rifare l'account non azzera", r["nuovo"] and r["restano"]["prova"] == 0); w("/api/elimina", {})
x = Tel(); umano(x); fatti = []
th = [threading.Thread(target=lambda i=i: fatti.append(x("/prova", capi(5000 + i))[0])) for i in range(8)]; [t.start() for t in th]; [t.join() for t in th]
dico("otto richieste insieme: ne passano solo 3", sorted(fatti) == [200] * 3 + [429] * 5)
print(f"\n{ok} giusti, {ko} sbagliati"); open("/tmp/prova-sito.json", "w").write(json.dumps({"mail": mail, "avatar": g.get("url")}))
