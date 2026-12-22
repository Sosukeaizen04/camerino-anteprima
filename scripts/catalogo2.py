#!/usr/bin/env python3
"""Catalogo per il Camerino v2: come catalogo.py, ma ogni capo ha un genere (donna, uomo, unisex) ed entrano le scarpe.

Scrive data/v2-donna.json e data/v2-uomo.json (gli unisex stanno in tutti e due), così il telefono scarica solo il suo.
Riusa lettura dei negozi, colori e taglie di catalogo.py.

Uso: python scripts/catalogo2.py            (rilegge i negozi se la cache ha più di 6 ore)
     python scripts/catalogo2.py --cache    (usa la cache così com'è: per provare in locale senza rete)
"""
import gzip, json, re, sys
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import catalogo as C

# Negozi a prevalenza maschile o unisex: un capo senza segni di genere vale "unisex" invece di essere scartato.
SENZA_SEGNO_UNISEX = {"eu.stussy.com", "eu.kith.com", "rains.com", "pangaia.com", "kotn.com", "organicbasics.com"}

RX_UOMO = re.compile(r"(?<![a-z])(men|mens|men's|man|homme|hommes|uomo|herren|hombre|him|menswear|male)(?![a-z])")
RX_DONNA = re.compile(r"wom[ae]n|femme|donna|mujer|damen|(?<![a-z])(dame|ladies|girls?|her|female)(?![a-z])")
RX_UNISEX = re.compile(r"unisex|genderless|all gender")

RX_SCARPE = re.compile(r"\b(shoes?|sneakers?|trainers?|boots?|booties?|bottes?|bottines?|sandals?|sandales?|sandal[io]|mules?|loafers?|"
                       r"heels?|pumps?|ballet flats?|ballerin[ae]s?|chaussures?|scarp[ae]|stival[ei]|stivalett[io]|mocassin[io]?|"
                       r"derby|derbies|espadrill\w*|clogs?|slingbacks?|flats|baskets|zapat\w+|botas?)\b")
# capi da bambini venduti come "Girls …" da negozi per adulti (Andrea 24/11: top da bambina nel look)
RX_ANIMALI = re.compile(r"^\s*pet\b|\bpet (?:shirt|t[- ]?shirt|top|sweater|hoodie)|\bdog (?:sweater|coat|jacket|jumper|hoodie)", re.I)   # 21/12: maglioni per cani tra i capi da donna
RX_NON_CAPI = re.compile(r"\w*mütze\b|\w*strickschal\b|\bschal\b|\bstirnband\b", re.I)   # 21/12: berretti e sciarpe in tedesco finivano tra le maglie
RX_BAMBINI = re.compile(r"^\s*(?:girls?|kids?|toddlers?)\b", re.I)   # "Boy Henley" è un modello da donna: boy non conta
# tutto ciò che resta fuori (accessori, intimo, casa…): le parole delle scarpe sono tolte dalla lista di catalogo.py
# 28/11: parole intere dove serve: "card" toglieva 1.454 cardigan, "lace" i capi in pizzo, "cap" cappotti/capri/cape, "belt" i capi con cintura, "baby" le baby tee
RX_FUORI = re.compile(r"\b(bags?\b(?! ?waist)|borsa|sacs?\b|bolso|tote|clutch|pouch|belts?\b|ceinture|cintura|earring|necklace|bracelet|rings?\b|jewel|bijou|"
                      r"scarf|sciarpa|foulard|echarpe|hats?\b|caps?\b(?![- ]?sleeve)|beanie|bonnet|sock|socks|chaussette|calz|gift|cards?\b|candle|sunglass|lunette|"
                      r"keyring|charm|hair|swim|bikini|maillot|underwear|lingerie|bra\b|brief|culotte|perfume|parfum|towel|mask|glove|gant|"
                      r"blanket|leg ?warmers?|arm ?warmers?|scaldamuscoli|gaiters?|snood|scaldacollo|neck ?warmer|\bcombs?\b|hairbrush|spazzola|skullcap|balaclava|patron de couture|sewing pattern|knitting pattern|crochet pattern|\bclasp\b|\bpdf\b|cartamodell|guantes?|gloves?|mittens?|keychain|key ?ring|headband|head ?scarf|bandana|beret|scrunchie|hair ?clip|bucket hat|llavero|\bthrow\b|kids?\b|baby\b(?! ?(?:tee|doll|rib|alpaca|cashmere|mohair|blue|pink))|bebe|enfant|toddler|infant|pj\b|pyjama|pajama|pijama|pigiama|loungewear|sleep|robe de chambre|little (?:girls?|boys?)|bath ?robe|bathrobe|peignoir|accappatoio|albornoz|bademantel|cushion|pillow ?cases?|pillowcase|throw pillow|coussin|kissen|cuscin|coj[ií]n|m[üu]tze|strickm[üu]tze|gorro|dog coat|dog sweater|pet \w+ sweater|\bpet\b|\bdog\b|per cani|cappellin|(?:silk|knit|knitted|wool|satin|cashmere) ties?\b|necktie|krawatte|cravatt|corbata|\d ?-?pack\b|pack of \d|set of \d|confezione da|big girls?|mini ?me\b|mommy and me|pant(?:y|ies)\b|\bslip\b(?! ?(?:dress|skirt|abito|gonna|robe))|\bhipster\b(?! ?(?:jeans?|trousers?|pants?|skirt|flare|denim))|knickers|boxers?\b|boxer shorts?|gift card|final sale item|shoe ?laces?|bootlaces?|insoles?|shoe care)")

NUMERI_SCARPE = list(range(35, 48))  # taglie europee 35–47


def testo(p):
    tags = " ".join(p["tags"]) if isinstance(p["tags"], list) else p["tags"]
    return f"{p['product_type']} {tags} {p['title']} {p['handle'].replace('-', ' ')}".lower()


def genere(p, dominio, misto):
    """'d', 'u', 'x' (unisex) oppure None se non si capisce (negozio misto senza segni)."""
    if not misto:
        return "d"
    t = testo(p)
    u, d = bool(RX_UOMO.search(t)), bool(RX_DONNA.search(t))
    if RX_UNISEX.search(t) or (u and d):
        return "x"
    if u:
        return "u"
    if d:
        return "d"
    return "x" if dominio in SENZA_SEGNO_UNISEX else None


# casi che le regole di catalogo.py sbagliano: prima queste, poi le sue
PRIMA = [
    ("abito", r"\bdress(es)?\b|(mini|midi|maxi)dress|shirt ?dress|\bjumpsuit|\bplaysuit|\bgown\b"),
    ("top", r"\bvest top|\btank top|\bcami top"),
    ("maglia", r"sweater ?vest|knit(ted)? vest|jersey vest|pointelle vest|pullunder|strickpullunder|slipover"),
    # la parola del capo vince sul tessuto ("pantalone in gabardina" non è un trench) e su "knit"
    ("gonna", r"\bskirts?\b|\bskorts?\b|\bjupe\b|\bgonna\b|\bfalda\b|\bminigonna"),
    ("pantaloni", r"\bpantal[oó]n|\bpantalone|\btrousers?\b"),
    ("pantaloni", r"sweat ?pants?|track ?pants?|\bjoggers?\b|\bleggings?\b|\bchándal\b"),
    ("capospalla", r"waistcoat|overshirt|shacket|\bcazadora|\bgabardina|\babrigo|\bchaleco|\bparka"),
    ("maglia", r"\bsudadera|\bjers[eé]is?\b|\bc[aá]rdigan|\bsu[eé]ter|\bstrick|\bpulli"),
    ("top", r"\bcamiseta|\bt-?shirts?\b|\bt shirts?\b|\btshirts?\b|long ?sleeve tee|baby tee"),
    ("jeans", r"\bvaqueros?\b"),
    # "knit skirt", "knit pants": la parola del capo vince su "knit" (prima finivano tra le maglie, quindi nel sopra)
    ("gonna", r"\bskirts?\b|\bskorts?\b|\bjupe\b|\bgonna\b|\bfalda\b|\bminigonna"),
    ("pantaloni", r"\bpants?\b|\btrousers?\b|\bpantal[oó]n|\bpantalone|\bjoggers?\b"),
]


def categoria(p):
    """Posto del capo: le categorie di catalogo.py più 'scarpe'. Vale il titolo, poi il tipo prodotto.
    I tag non si usano: sono rumorosi e mettevano felpe tra i pantaloni."""
    titolo, tipo = p["title"].lower(), p["product_type"].lower()
    if "lesfillesenrouje" in p.get("handle", ""):      # i trucchi di Rouje: "Le Rouge Jeanne" è un rossetto, non un jeans
        return None
    if RX_NON_CAPI.search(titolo) or RX_FUORI.search(f"{tipo} {titolo}") or RX_ANIMALI.search(titolo) or RX_BAMBINI.search(titolo) or RX_BAMBINI.search(tipo):
        return None
    # "thong" è intimo, ma anche il sandalo infradito (Staud, St. Agni, Aje): fuori solo se non è una scarpa
    if re.search(r"\bthong\b", titolo) and not (RX_SCARPE.search(tipo) or re.search(r"wedge|sandal|heel|platform|flip", titolo)):
        return None
    if RX_SCARPE.search(titolo) or RX_SCARPE.search(tipo):
        return "scarpe"
    for campo in (titolo, tipo):
        for cat, rx in PRIMA + C.CATEGORIE[1:]:
            if re.search(rx, campo):
                return cat
    return None


# ---------- materiale, lunghezza, maniche (filtri chiesti da Andrea il 14/11) ----------
# Si leggono da titolo, tipo, tag e descrizione del negozio. Se il negozio non lo dice, il capo resta senza: niente indovinare.
MATERIALI = [  # (nome nell'app, parole in en/fr/it/es/de)
    ("cashmere", r"cashmere|cachemire|kaschmir"),
    ("lana", r"wool|merino|laine|lana|wolle|alpaca|mohair"),
    ("seta", r"silk|soie|seta|seide"),
    ("lino", r"linen|\blin\b|lino|leinen"),
    ("pelle", r"leather|cuir|pelle|leder|suede|daim|scamosciat|shearling"),
    ("denim", r"denim"),
    ("velluto", r"velvet|velours|velluto|corduroy|samt"),
    ("cotone", r"cotton|coton|cotone|algod[oó]n|baumwolle|poplin|jersey"),
    ("viscosa", r"viscose|viscosa|rayon|lyocell|tencel|modal|cupro"),
    ("sintetico", r"polyester|poliestere|polyamide|nylon|acrylic|acrilico|elastane|spandex|recycled poly"),
]
RX_PERC = re.compile(r"(\d{1,3})\s*%\s*([a-zà-ü ]{3,30})")


def materiale(p):
    """Il materiale principale: dalla composizione in percentuale se c'è (quello con la quota più alta), altrimenti la prima
    parola di materiale nel titolo o nei tag."""
    corpo = re.sub(r"<[^>]+>", " ", p.get("body_html") or "").lower()
    migliore = None
    for perc, parola in RX_PERC.findall(corpo):
        for nome, rx in MATERIALI:
            if re.search(rx, parola):
                if not migliore or int(perc) > migliore[0]:
                    migliore = (int(perc), nome)
                break
    if migliore:
        return migliore[1]
    t = testo(p)
    for nome, rx in MATERIALI:
        if re.search(rx, t):
            return nome
    return None


def lunghezza(p, cat):
    """'corta' | 'media' | 'lunga' | None. Detto dal negozio (mini, cropped, midi, maxi…)."""
    if cat == "scarpe":
        return None
    t = f"{p['title']} {p['handle'].replace('-', ' ')}".lower()   # solo il nome: nei tag "short" e "long" sono rumore
    if cat in ("pantaloni", "jeans") and re.search(r"\bshorts?\b|bermuda|pantaloncin", t):
        return "corta"
    if re.search(r"\b(maxi|floor[- ]length|full[- ]length|long (coat|dress|skirt|cardigan)|longline|ankle[- ]length|lungo|lunga|longue)\b", t):
        return "lunga"
    if re.search(r"\b(midi|knee[- ]length|mid[- ]length|calf)\b", t):
        return "media"
    if re.search(r"\b(mini|cropped|crop|short (dress|skirt|coat|jacket)|corta|corto|courte|shorts?)\b", t):
        return "corta"
    return None


def maniche(p, cat):
    """'senza' | 'corte' | '3/4' | 'lunghe' | None, solo per sopra, abiti e giacche."""
    if cat not in ("maglia", "camicia", "top", "abito", "capospalla"):
        return None
    titolo = f"{p['title']} {p['handle'].replace('-', ' ')}".lower()
    corpo = re.sub(r"<[^>]+>", " ", p.get("body_html") or "").lower()
    for t in (titolo, corpo):
        if re.search(r"sleeveless|strapless|halter|\btank\b|\bcami\b|camisole|spaghetti|smanicat|senza maniche|sans manches|sin mangas|[äa]rmellos|d[ée]bardeur|canott|\bvest top", t):
            return "senza"
        if re.search(r"3/4|three[- ]quarter|elbow[- ]length|manches? 3/4", t):
            return "3/4"
        if re.search(r"short[- ]sleeve|\bs/s\b|manches? courtes|maniche corte|manica corta|manga corta|mangas cortas|kurzarm|cap sleeve|t-?shirt|\btee\b|polo", t):
            return "corte"
        if re.search(r"long[- ]sleeve|\bl/s\b|manches? longues|maniche lunghe|manica lunga|manga larga|mangas largas|langarm|long sleeves", t):
            return "lunghe"
    if cat in ("maglia", "capospalla"):
        return "lunghe"     # maglioni, cardigan e giacche: quando le maniche sono corte il negozio lo scrive
    return None


def _nome(p):
    """Titolo e handle, più i soli tag strutturati (neckline:…, fit:…, print-group:…): dove il negozio dice fantasia,
    vestibilità e scollo. Gli altri tag sono rumore (collezioni, "print:Solid", "fit-liberty"), la descrizione parla d'altro."""
    tag = p.get("tags") or []
    tag = tag if isinstance(tag, list) else str(tag).split(",")
    buoni = [t for t in tag if re.match(r"\s*((neckline|fit[ _]?type|fit|print[-_ ]group|pattern)\s*:|fitfilter-)", t, re.I) and not re.search(r"solid|s[óo]lido", t, re.I)]
    return f"{p['title']} {p['handle'].replace('-', ' ')} {' '.join(buoni)}".lower()


FANTASIE = [
    ("righe", r"strip(e|ed|es)\b|pinstripe|breton|mariniere|marinière|ray[ée]|rayure|a righe|rigat|gestreift|\braya"),
    ("quadri", r"\bcheck(ed|s)?\b|plaid|tartan|gingham|houndstooth|pied[- ]de[- ]poule|carreaux|\bquadri|vichy|cuadros|kariert|\bmadras"),
    ("fiori", r"floral|flower|fleur|fleuri|\bfiori|florea|\bflores\b|blumen|\bliberty\b|botanical"),
    ("pois", r"polka|\bdots?\b|dotted|\bpois\b|lunares|tupfen"),
    ("animalier", r"leopard|léopard|zebra|snake|python|cheetah|tiger|animal[- ]?print|animalier|\bleo\b|croc[- ]print|giraffe"),
    ("stampa", r"\bprint(ed)?\b|imprim[ée]|paisley|tie[- ]dye|camo(uflage)?\b|\bstampa|estampad|graphic|jacquard|motif"),
]
VESTIBILITA = [
    ("oversize", r"oversi[sz]ed?|boyfriend|\bbaggy\b"),
    ("ampia", r"wide[- ]leg|\bwide\b|palazzo|\bloose\b|relaxed|\bflare[ds]?\b|balloon|barrel|culotte"),
    ("aderente", r"\bslim\b|skinny|fitted|bodycon|\bajust[ée]|moulant|aderent|second skin|\bcigarette"),
    ("regolare", r"regular fit|\bstraight\b|\bdroit\b|\bdritt|classic fit"),
]
SCOLLI = [
    ("v", r"v[- ]?neck|\bcol v\b|scollo a v|v[- ]neckline|\bwrap\b|cache[- ]coeur|portafoglio"),
    ("alto", r"turtle ?neck|roll[- ]?neck|mock[- ]?neck|high[- ]neck|funnel|col roul[ée]|dolcevita|collo alto|rollkragen|cuello alto"),
    ("spalle", r"off[- ]the[- ]shoulder|off[- ]shoulder|one[- ]shoulder|bardot|asymmetric neck|[ée]paules? d[ée]nud|monospalla"),
    ("quadrato", r"square[- ]neck|col carr[ée]|scollo quadrato"),
    ("americana", r"halter|all'americana|dos nu|neckholder"),
    ("giro", r"crew ?neck|round[- ]neck|\bcol rond\b|girocollo"),
]


def fantasia(p):
    t = _nome(p)
    return next((nome for nome, rx in FANTASIE if re.search(rx, t)), None)


def vestibilita(p, cat):
    if cat in ("scarpe",):
        return None
    t = _nome(p)
    return next((nome for nome, rx in VESTIBILITA if re.search(rx, t)), None)


def scollo(p, cat):
    if cat not in ("maglia", "camicia", "top", "abito"):
        return None
    t = _nome(p)
    return next((nome for nome, rx in SCOLLI if re.search(rx, t)), None)


# ---------- filtri per tipo di capo nel reparto Sopra (Andrea 28/11: tabelle per blazer, bluse, camicie, top, t-shirt,
# maglieria, felpe, gilet). Una lista "D" di codici "<filtro>-<valore>"; i campi di prima (f, q, a, l, w, z) restano com'erano
# perché li usa lo stylist. Fonti: nome del capo (titolo, handle, tipo); la descrizione solo per frasi che parlano del capo
# stesso ("kangaroo pocket", "balloon sleeves", "concealed placket"), la composizione per le fibre. Se il negozio non lo dice, niente.
_N, _B, _NB = "n", "b", "nb"   # dove si cerca: nome, descrizione, tutti e due
DETTAGLI = [
    # materiali e tessuti in più rispetto a f (f resta la fibra principale)
    ("m-tweed", _N, r"tweed"), ("m-boucle", _N, r"boucl"), ("m-raso", _N, r"satin|\braso\b"), ("m-chiffon", _N, r"chiffon|georgette"),
    ("m-pizzo", _N, r"\blace\b(?![- ]?up)|dentelle|pizzo|encaje"), ("m-organza", _N, r"organza"), ("m-popeline", _N, r"poplin|popeline|popelin"),
    ("m-flanella", _N, r"flannel|flanell"), ("m-jersey", _N, r"jersey"), ("m-pile", _N, r"fleece|polaire|\bpile\b|sherpa"),
    ("m-spugna", _N, r"french terry|terry|loopback|éponge"), ("m-scamosciato", _N, r"suede|daim|scamosciat|wildleder"),
    ("m-piuma", _NB, r"\bdown[- ](filled|vest|gilet|jacket|puffer)|goose down|duck down|piumino|doudoune|plumas|daunen"),
    ("m-maglia", _N, r"\bknit|\bstrick|tricot"),
    ("m-merino", _N, r"merino"), ("m-alpaca", _N, r"alpaca"), ("m-mohair", _N, r"mohair"), ("m-cotonebio", _N, r"organic cotton|coton bio|cotone bio"),
    ("m-poliestere", _N, r"polyester|poliestere"), ("m-modal", _N, r"\bmodal\b"),
    # fantasie in più rispetto a q
    ("q-pieddepoule", _N, r"houndstooth|pied[- ]de[- ]poule|dogtooth"), ("q-gessato", _N, r"pinstripe|pin[- ]stripe|chalk[- ]?stripe|gessat"),
    ("q-paisley", _N, r"paisley"), ("q-logo", _N, r"\blogo"), ("q-grafica", _N, r"graphic|slogan|print(ed)? tee"),
    ("q-fairisle", _N, r"fair ?isle"), ("q-jacquard", _N, r"jacquard"), ("q-astratta", _N, r"abstract"),
    # vestibilità, lunghezza, maniche, scollo in più
    ("a-slim", _N, r"\bslim\b"), ("a-slim", _B, r"\bslim (fit|silhouette|cut)"),
    # la vestibilità la dice quasi sempre la descrizione ("relaxed fit"), non il titolo
    ("a-oversize", _B, r"oversi[sz]ed? (fit|silhouette|cut|shape)"), ("a-ampia", _B, r"(relaxed|loose|boxy) (fit|silhouette|cut|shape)"),
    ("a-regolare", _B, r"regular (fit|cut)|classic fit|straight fit"), ("a-aderente", _B, r"fitted (silhouette|fit|cut)|close[- ]fitting|figure[- ]hugging|bodycon|form[- ]fitting|body[- ]skimming"), ("l-tunica", _N, r"tunic|tunica|tunique"), ("w-aletta", _N, r"cap[- ]sleeve|flutter sleeve"),
    ("z-barchetta", _N, r"boat ?neck|bateau|slash[- ]neck|barchetta"), ("z-cuore", _N, r"sweetheart|a cuore"),
    ("z-dolcevita", _N, r"turtle ?neck|roll[- ]?neck|col roul|dolcevita|rollkragen|polo neck"), ("z-cappuccio", _N, r"hoodie|hooded|hoody|\bhood\b|capucha|capuche|kapuze"),
    ("z-revers", _NB, r"lapel|notch(ed)? collar|revers"),
    # collo (camicie e bluse)
    ("col-fiocco", _NB, r"pussy ?bow|bow[- ](collar|neck|tie)|tie[- ]neck|neck tie|lavalli[eè]re|fiocco al collo"),
    ("col-volant", _NB, r"ruffle(d)? (collar|neck)|frill(ed|y)? (collar|neck)|jabot"),
    ("col-coreana", _NB, r"stand(-| up |-up |)collar|mandarin|grandad|band collar|collo alla coreana|col mao"),
    ("col-buttondown", _NB, r"button[- ]?down collar|\bbd collar|oxford button[- ]?down"),   # "button-down shirt" in americano vuol dire solo "con bottoni"
    ("col-francese", _NB, r"spread collar|cutaway collar|french collar|col italien"),
    ("col-punta", _NB, r"point(ed)? collar"), ("col-classico", _NB, r"classic collar|shirt collar|camp collar|cuban collar|revere collar"),
    ("col-senza", _NB, r"collarless|no collar|without collar|sans col|senza collo"),
    # forma della manica (bluse)
    ("man-palloncino", _NB, r"balloon[- ]sleeve|ballon"), ("man-sbuffo", _NB, r"puff(ed|y)?[- ]sleeve|puff shoulder|manches? bouffantes|maniche a sbuffo"),
    ("man-vescovo", _NB, r"bishop[- ]sleeve"), ("man-campana", _NB, r"bell[- ]sleeve|flared[- ]sleeve|flare sleeve|trumpet sleeve|kimono sleeve"),
    # chiusura (camicie, maglieria, gilet; sul blazer no, Andrea 28/11)
    ("chi-nascosti", _NB, r"(hidden|concealed) (button|placket)|fly[- ]front|bottoni nascosti"),
    ("chi-mezza", _NB, r"half[- ](button|placket)|popover|henley"),
    ("chi-zip", _NB, r"full[- ]zip|zip[- ]?(up|through|front|fastening|closure)|front zip|zipped front|two[- ]way zip"),
    ("chi-bottoni", _NB, r"button[- ](up|through|front|fastening|closure)|buttoned front|front buttons|buttons? down the front|button[- ]?(up )?cardigan|buttoned cardigan"),
    ("chi-aperta", _NB, r"open[- ]front|edge[- ]to[- ]edge|no fastening"),
    ("chi-laccio", _NB, r"tie[- ]front|self[- ]tie|tie fastening|wrap (top|cardigan|blouse|shirt)"),
    ("chi-cintura", _NB, r"belted|self[- ]belt|with (a |matching )?belt|tie[- ]waist"),
    # struttura (blazer)
    ("str-destrutturato", _NB, r"unstructured|deconstructed|destrutturat|unlined"),
    ("str-morbido", _NB, r"soft[- ]tailor|relaxed tailor|soft (blazer|shoulder)|softly tailored"),
    ("str-strutturato", _NB, r"\bstructured (shoulder|fit|silhouette|blazer|jacket|tailoring)|padded shoulder|shoulder pad|sharp shoulder"),
    # modello (cambia per tipo di capo: i codici che non servono a quel tipo non si vedono)
    ("mod-bandeau", _N, r"bandeau"), ("mod-tubo", _N, r"tube top|boob tube"), ("mod-camisole", _N, r"camisole|\bcami\b|slip top"),
    ("mod-canotta", _N, r"\btank\b|vest top|singlet|canott|d[ée]bardeur"), ("mod-americana", _N, r"halter|neckholder|all'americana"),
    ("mod-asimmetrico", _N, r"asymmetr"), ("mod-spalle", _N, r"off[- ](the[- ])?shoulder|bardot"), ("mod-monospalla", _N, r"one[- ]shoulder|monospalla"),
    ("mod-corsetto", _N, r"corset|bustier|corsetto"), ("mod-basic", _N, r"\bbasic|essential"),
    ("mod-grafica", _N, r"graphic|slogan|print(ed)? (tee|t-?shirt)"), ("mod-logo", _N, r"\blogo"), ("mod-babytee", _N, r"baby ?tee"),
    ("mod-coste", _N, r"\bribbed|\brib\b"), ("mod-boxy", _N, r"boxy"),
    ("mod-cardigan", _N, r"cardigan|cardi\b"), ("mod-gilet", _N, r"sweater vest|knit(ted)? vest|slipover|pullunder|sweater tank"),
    ("mod-knittop", _N, r"knit(ted)? (top|tank|cami|tee|polo|shirt)"), ("mod-knitjacket", _N, r"knit(ted)? (jacket|blazer|coat)"),
    ("mod-pullover", _N, r"sweater|jumper|pullover|\bpull\b|maglione"),
    ("mod-mezzazip", _N, r"half[- ]zip|quarter[- ]zip|1/4[- ]zip|troyer"), ("mod-zip", _N, r"zip[- ]?(up|through|hood)|full[- ]zip"),
    ("mod-hoodie", _N, r"hoodie|hooded|hoody"), ("mod-girocollo", _N, r"crew ?neck|crew sweat|girocollo"), ("mod-cropped", _N, r"\bcrop"),
    ("mod-sartoriale", _N, r"waistcoat|tailored vest|suit vest|gilet tailleur|panciotto"), ("mod-imbottito", _N, r"padded|puffer|quilted|trapuntat"),
    ("mod-piuma", _NB, r"\bdown[- ](vest|gilet)|down[- ]filled (vest|gilet)"), ("mod-lungo", _N, r"long(line)? (vest|gilet)"),
    # punto della maglia
    ("pun-fine", _N, r"fine[- ]knit|fine[- ]gauge|lightweight knit|thin knit|feinstrick"), ("pun-grossa", _N, r"chunky|grobstrick|heavy knit"),
    ("pun-coste", _N, r"\bribbed|\brib[- ]knit"), ("pun-trecce", _N, r"\bcable"), ("pun-traforata", _N, r"open[- ]knit|crochet|open[- ]weave|mesh knit|ajour"),
    ("pun-pointelle", _N, r"pointelle"),
    # schiena (top)
    ("sch-scoperta", _NB, r"open[- ]back|backless|low[- ]back|dos nu"), ("sch-incrociata", _NB, r"cross[- ]?back|criss[- ]?cross (back|straps)|strappy back"),
    ("sch-laccetto", _NB, r"tie[- ]back|lace[- ]up back|bow (at the )?back|ties? at the back"),
    # dettagli
    ("det-pizzo", _N, r"\blace\b(?![- ]?up)|dentelle|pizzo"), ("det-volant", _N, r"ruffle|frill|flounce|volant"), ("det-drappeggio", _N, r"drape|ruched|ruching|gathered"),
    ("det-cutout", _N, r"cut[- ]?out"), ("det-fiocco", _N, r"\bbows?\b"), ("det-ricamo", _N, r"embroider|brod[ée]|ricamat"), ("det-paillettes", _N, r"sequin|paillett|beaded|embellish"),
    ("det-taschino", _NB, r"chest pocket|breast pocket|patch pocket|pocket tee|taschino"), ("det-marsupio", _NB, r"kangaroo|pouch pocket|marsupio"),
    ("det-coulisse", _NB, r"drawstring|draw cord|coulisse"), ("det-logo", _N, r"\blogo"), ("det-stampa", _N, r"\bprint(ed)?\b|graphic"),
]
DETTAGLI = [(cod, dove, re.compile(rx)) for cod, dove, rx in DETTAGLI]
RX_CONSIGLIO = re.compile(r"pair (it )?with|style (it )?with|wear (it )?with|looks great with|team (it )?with|perfect with|abbinal|da abbinare")


def dettagli(p, cat):
    """I codici dei filtri per tipo di capo del reparto Sopra (con blazer e gilet, che nel look sono giacche)."""
    if cat not in ("maglia", "camicia", "top", "capospalla"):
        return None
    nome = f"{p['title']} {p['handle'].replace('-', ' ')}".lower()     # il tipo prodotto no: "Vests & Waistcoats" anche per i top
    corpo = re.sub(r"<[^>]+>", " ", p.get("body_html") or "").lower()
    # la descrizione spesso consiglia altri capi ("pair it with a structured blazer"): si tiene solo la parte prima, che descrive il capo
    corpo = RX_CONSIGLIO.split(corpo)[0][:1500]
    out = list(dict.fromkeys(cod for cod, dove, rx in DETTAGLI if ("n" in dove and rx.search(nome)) or ("b" in dove and rx.search(corpo))))
    # le fibre dalla composizione (quelle dal 30% in su)
    for perc, parola in RX_PERC.findall(corpo):
        if int(perc) >= 30:
            for cod, rx in (("m-merino", "merino"), ("m-alpaca", "alpaca"), ("m-mohair", "mohair"), ("m-poliestere", "polyester|poliestere"),
                            ("m-modal", "modal"), ("m-cotonebio", "organic cotton|coton bio")):
                if re.search(rx, parola) and cod not in out:
                    out.append(cod)
    # modelli che si escludono: una felpa con cappuccio o zip non è anche girocollo, un cardigan non è un pullover
    if "mod-hoodie" in out or "mod-zip" in out or "mod-mezzazip" in out:
        out = [c for c in out if c != "mod-girocollo"]
    if "mod-mezzazip" in out:
        out = [c for c in out if c != "mod-zip"]
    if "mod-cardigan" in out or "mod-gilet" in out or "mod-knitjacket" in out:
        out = [c for c in out if c != "mod-pullover"]
    return out or None


# ---------- quanto è elegante un capo (Andrea 20/11: "se scelgo elegante non deve uscire una maglietta sportiva") ----------
# 0 sportivo · 1 casual · 2 curato · 3 elegante. Dal titolo e dal tipo prodotto, poi materiale e categoria; lo stile del
# negozio limita solo i casi estremi (un negozio sportivo non fa capi da sera). Regole, non indovinare: nel dubbio "curato".
RX_SPORT = re.compile(r"legging|sweat ?pants?|track ?(pants?|suit|jacket|top)|jogger|hoodie|hoody|sweatshirt|sweat\b|zip[- ]?up|"
                      r"sports? bra|activewear|\bactive\b|bike short|biker short|running|\bgym\b|yoga|tennis|fleece|"
                      r"\bsudadera|chándal|felpa|unitard|onesie|windbreaker|anorak|\bteddy\b")
RX_CASUAL = re.compile(r"zapatilla|deportiv|\bt-?shirts?\b|\bt shirts?\b|\btshirt|\btees?\b|tee-shirt|tank|graphic|\blogo|varsity|collegiate|"
                       r"\bcrop|baby tee|\bshorts?\b|cargo|overall|dungaree|\bcamo\b|distressed|ripped|\bdenim\b|\bjeans?\b|"
                       r"sneakers?|baskets|slides?|flip|clogs?|espadrill|\bpolo\b|rugby|henley|thermal|waffle|jersey dress|"
                       r"\bbucket\b|puffer|bomber|parka|rain|camiseta|vaquer|\bfun\b|slogan|print tee|souvenir")
RX_ELEGANTE = re.compile(r"\bgown|evening|cocktail|sequin|paillette|satin|silk|\bsoie\b|\bseta\b|velvet|velours|velluto|lace\b|dentelle|"
                         r"pizzo|tailored|tuxedo|smoking|blazer|\btrousers?\b|pleated|plissé|pumps?\b|stiletto|slingback|heels?\b|"
                         r"escarpin|d[ée]collet|corset|bustier|draped|drapé|organza|chiffon|tulle|crepe|crêpe|cady|brocade|jacquard|"
                         r"cashmere|cachemire|camel coat|wrap coat|wool coat|cappotto|manteau|\bcoat\b|trench|mary jane|kitten")
STILI_SPORT = {"Sportivo"}
STILI_STRADA = {"Streetwear", "Rock"}


def registro(p, cat, stile):
    """0 sportivo, 1 casual, 2 curato, 3 elegante."""
    t = f"{p['title']} {p['product_type']}".lower()
    if RX_SPORT.search(t):
        r = 0
    elif RX_ELEGANTE.search(t) and not RX_CASUAL.search(t):
        r = 3
    elif RX_CASUAL.search(t):
        r = 1
    else:
        r = {"top": 1, "jeans": 1, "scarpe": 2}.get(cat, 2)
    if stile in STILI_SPORT:
        r = min(r, 1)
    elif stile in STILI_STRADA:
        r = min(r, 2)
    return r


TIPI_SCARPE = [  # (nome nell'app, parole) — vince la prima che si trova
    ("stivaletti", r"ankle[\w -]{0,20}boot|bootie|bottine|stivalett|chelsea|botín"),
    ("stivali", r"\bboots?\b|bottes?\b|stival|botas?\b"),
    ("sneakers", r"sneaker|trainer|baskets?\b|running|tennis|zapatilla"),
    ("décolleté", r"\bpumps?\b|escarpin|d[ée]collet|stiletto|slingback|\bheels?\b"),
    ("sandali", r"sandal|espadrill"),
    ("mocassini", r"loafer|mocassin|moccasin|derby|derbies|oxford|brogue"),
    ("ballerine", r"ballet|ballerin|mary jane|\bflats?\b"),
    ("mules", r"\bmules?\b|\bclogs?\b|sabot|slides?\b"),
]


def tipo_scarpa(p):
    t = f"{p['title']} {p['product_type']} {p['handle'].replace('-', ' ')}".lower()
    return next((n for n, rx in TIPI_SCARPE if re.search(rx, t)), None)


def tacco(p):
    """'basso' (< 3 cm), 'medio' (3–7), 'alto' (> 7) dall'altezza scritta dal negozio, o dalle parole; None se non si sa."""
    corpo = re.sub(r"<[^>]+>", " ", p.get("body_html") or "").lower()
    t = f"{p['title']} {corpo}".lower()
    m = re.search(r"(?:heel|tacco|talon|absatz)[^.]{0,40}?(\d{1,2}(?:[.,]\d)?)\s*cm", t) or \
        re.search(r"(\d{1,2}(?:[.,]\d)?)\s*cm\s*(?:heel|tacco|talon|absatz)", t)
    if m:
        cm = float(m.group(1).replace(",", "."))
        if 0 < cm < 20:
            return "basso" if cm < 3 else "medio" if cm <= 7 else "alto"
    m = re.search(r"(\d(?:\.\d)?)\s*(?:\"|”|inch|in\b)\s*heel|heel[^.]{0,30}?(\d(?:\.\d)?)\s*(?:\"|”|inch)", t)
    if m:
        cm = float(m.group(1) or m.group(2)) * 2.54
        return "basso" if cm < 3 else "medio" if cm <= 7 else "alto"
    if re.search(r"stiletto|high heel|tacco alto|talon haut", t):
        return "alto"
    if re.search(r"kitten heel|block heel|mid heel|low heel", t):
        return "medio"
    if re.search(r"\bflat\b|\bflats\b|sneaker|trainer|ballet|ballerin|loafer|mocassin|slide", t):
        return "basso"
    return None


def numero_scarpa(etichetta, sistema, gen):
    """Taglia europea (35–47) di una variante di scarpa, o None. Le conversioni da US/UK sono indicative."""
    e = etichetta.upper().replace(",", ".")
    m = re.search(r"(?:EU|IT|FR)\s*(\d{2}(?:\.5)?)", e) or re.fullmatch(r"\s*(\d{2}(?:\.5)?)\s*(?:EU|IT|FR)?\s*", e)
    if m and 35 <= float(m.group(1)) <= 47.5:
        return int(float(m.group(1)))
    m = re.search(r"(US|UK|AU)\s*(\d{1,2}(?:\.5)?)", e) or re.search(r"(\d{1,2}(?:\.5)?)\s*(US|UK|AU)", e)
    if m:
        a, b = m.groups()
        sis, n = (a, float(b)) if a in ("US", "UK", "AU") else (b, float(a))
    elif re.fullmatch(r"\s*\d{1,2}(?:\.5)?\s*", e) and float(e) < 16:
        sis, n = sistema, float(e)
    else:
        return None
    if sis in ("FR", "IT"):
        return None
    uomo = gen == "u"
    eu = n + (33.5 if uomo else 33) if sis == "UK" else n + (33 if uomo else 30.5)
    eu = int(eu + 0.5)
    return eu if 35 <= eu <= 47 else None


def main():
    radice = Path(__file__).resolve().parent.parent
    cache = radice / ".cache"
    solo_cache = "--cache" in sys.argv
    negozi, out = [], []
    # verifiche fatte da catalogo.py nelle ultime 6 ore (stesso giro notturno): niente doppi controlli sui negozi
    try:
        v = json.loads((cache / "verifiche.json").read_text())
        verificati = v["negozi"] if __import__("time").time() - v["quando"] < 6 * 3600 else {}
    except Exception:
        verificati = {}
    verificati_ok = bool(verificati)
    for dominio, nome, sistema, stile, misto in C.NEGOZI:
        try:
            if solo_cache:
                dati = json.loads(gzip.decompress((cache / f"{dominio}.json.gz").read_bytes()))
            else:
                dati = C.leggi_negozio(dominio, cache)
        except Exception as e:
            print(f"!! {dominio}: {e}", file=sys.stderr)
            continue
        gia = verificati.get(dominio)          # catalogo.py ha appena controllato questo negozio: si riusa
        if gia:
            dati["host"] = gia["host"]
        elif verificati_ok:
            print(f"!! {dominio}: escluso da catalogo.py (non leggibile dal browser)", file=sys.stderr)
            continue
        elif not solo_cache:
            prova = [p["handle"] for p in dati["prodotti"] if any(v["available"] for v in p["variants"])][:3]
            host = next((h for h in (C.dal_vivo(dati["host"], x) for x in prova) if h), None)
            if not host:
                print(f"!! {dominio}: non leggibile dal browser, escluso", file=sys.stderr)
                continue
            dati["host"] = host
        n = len(negozi)
        negozi.append({"nome": nome, "dominio": dati["host"], "valuta": dati["valuta"], "sistema": sistema, "stile": stile,
                       "ue": dati["paese"] in C.UE})
        cambio = C.EURO.get(dati["valuta"], 1)
        primo = len(out)
        for p in dati["prodotti"]:
            if not p["images"]:
                continue
            gen = genere(p, dominio, misto)
            cat = gen and categoria(p)
            if not cat:
                continue
            it = C.opzione(p, r"size|taille|taglia|talla|grösse|storlek|str|pointure|numero")
            it = 0 if it is None else it
            immagini = {im["id"]: im["src"] for im in p["images"]}
            for valore, varianti in C.capi(p, sistema, cat):
                prodotte, disponibili = set(), set()
                for v in varianti:
                    et = v.get(f"option{it + 1}") or ""
                    if cat == "scarpe":
                        num = numero_scarpa(et, sistema, gen)
                        tt = [num] if num else []
                    else:
                        let = C.lettera(et, sistema, cat)
                        tt = [] if let is None else (C.TAGLIE if let == "*" else let.split("/"))
                    prodotte.update(tt)
                    if v["available"]:
                        disponibili.update(tt)
                if not disponibili:
                    continue
                scala = NUMERI_SCARPE if cat == "scarpe" else C.TAGLIE
                maschera = lambda ins: sum(1 << scala.index(t) for t in ins)
                col = C.colore(([valore] if valore else []) + [p["title"], p["handle"].replace("-", " ")])
                fi = varianti[0].get("featured_image") or {}
                img = (fi.get("src") or immagini.get(varianti[0].get("image_id")) or p["images"][0]["src"]).split("?")[0]
                prezzo = min(float(v["price"]) for v in varianti)
                out.append({
                    "n": n, "h": p["handle"], "t": re.sub(r"\s*[-–|]+\s*final sale\s*$", "", p["title"], flags=re.I), "c": cat, "g": gen,
                    "k": col[0] if col else None, "x": col[1] if col else None, "v": valore,
                    "p": prezzo, "e": round(prezzo * cambio),
                    "i": img.replace("https://cdn.shopify.com/s/files/", "~"),
                    "s": maschera(prodotte), "d": maschera(disponibili),
                })
                pieno = max((float(v.get("compare_at_price") or 0) for v in varianti), default=0)
                if pieno > prezzo * 1.04:          # in saldo: il negozio mostra il prezzo pieno barrato
                    out[-1]["o"] = round(pieno * cambio)
                out[-1]["r"] = registro(p, cat, stile)
                ts = tipo_scarpa(p) if cat == "scarpe" else None
                tc = tacco(p) if cat == "scarpe" else None
                if cat == "scarpe" and not tc and ts in ("sneakers", "ballerine", "mocassini"):
                    tc = "basso"
                extra = (("y", ts), ("u", tc)) if cat == "scarpe" else ()
                for chiave, val in (("f", materiale(p)), ("l", lunghezza(p, cat)), ("w", maniche(p, cat)),
                                    ("q", fantasia(p)), ("a", vestibilita(p, cat)), ("z", scollo(p, cat)), ("D", dettagli(p, cat))) + extra:
                    if val:
                        out[-1][chiave] = val
        if gia:
            nascosti = set(gia["nascosti"])
            out[primo:] = [c for c in out[primo:] if c["h"] not in nascosti]
        elif not solo_cache and len(out) > primo:
            out[primo:] = C.togli_nascosti(dati["host"], out[primo:])[0]
        mio = out[primo:]
        conta = lambda g: sum(1 for c in mio if c["g"] == g)
        print(f"{nome:24} donna {conta('d'):5}  uomo {conta('u'):5}  unisex {conta('x'):4}  scarpe {sum(1 for c in mio if c['c'] == 'scarpe'):4}", file=sys.stderr)

    # colore dalla foto per chi non ce l'ha nel nome (stessa cache di catalogo.py)
    try:
        from colore_foto import misura_tutti
        senza = [c for c in out if c["k"] is None]
        url = lambda c: "https://cdn.shopify.com/s/files/" + c["i"][1:] if c["i"].startswith("~") else c["i"]
        if solo_cache:
            f = cache / "colori.json"
            misure = json.loads(f.read_text()) if f.exists() else {}
        else:
            misure = misura_tutti([url(c) for c in senza], cache / "colori.json")
        for c in senza:
            m = misure.get(url(c))
            if m:
                c["k"], c["x"], c["m"] = m[0], m[1], 1
    except ImportError:
        print("!! Pillow assente: colore dalla foto saltato", file=sys.stderr)

    base = {"aggiornato": datetime.now().strftime("%Y-%m-%d %H:%M"), "taglie": C.TAGLIE, "scarpe": NUMERI_SCARPE, "negozi": negozi}
    for nome, generi in (("donna", "dx"), ("uomo", "ux")):
        capi = [c for c in out if c["g"] in generi]
        dest = radice / "data" / f"v2-{nome}.json"
        dest.write_text(json.dumps({**base, "capi": capi}, ensure_ascii=False, separators=(",", ":")))
        per = {}
        for c in capi:
            per[c["c"]] = per.get(c["c"], 0) + 1
        print(f"\n{nome}: {len(capi)} capi → {dest.name} ({dest.stat().st_size // 1024} KB)  {per}", file=sys.stderr)


if __name__ == "__main__":
    main()
