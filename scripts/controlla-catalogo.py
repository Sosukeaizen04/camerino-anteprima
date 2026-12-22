#!/usr/bin/env python3
"""Il catalogo è buono da pubblicare?  controlla-catalogo.py CARTELLA [CARTELLA_DI_IERI]   (esce con errore se no)"""
import json, sys
from collections import Counter
from pathlib import Path

MINIMO = {"v2-donna": 20000, "v2-uomo": 2500}      # il 21/12 erano 31.665 e 4.154; sotto, vuol dire che i negozi non hanno risposto
problemi = []
def leggi(cartella, nome):
    try: return json.loads((Path(cartella) / f"{nome}.json").read_text())
    except Exception: return None
def per_negozio(d): return Counter(d["negozi"][c["n"]]["dominio"] for c in d["capi"])
for nome, minimo in MINIMO.items():
    d = leggi(sys.argv[1], nome)
    if not d or not d.get("capi"): problemi.append(f"{nome}: manca o non si legge"); continue
    n = len(d["capi"]); print(f"{nome}: {n} capi, {len(per_negozio(d))} negozi")
    if n < minimo: problemi.append(f"{nome}: {n} capi, almeno {minimo}")
    prima = leggi(sys.argv[2], nome) if len(sys.argv) > 2 else None
    if prima and prima.get("capi"):
        if n < len(prima["capi"]) * 0.7: problemi.append(f"{nome}: da {len(prima['capi'])} a {n} capi in una notte")
        persi = [k for k in per_negozio(prima) if k not in per_negozio(d)]
        if persi: print(f"  negozi spariti da ieri: {', '.join(persi)}")
        if len(persi) > 8: problemi.append(f"{nome}: {len(persi)} negozi spariti in una notte")
if problemi: sys.exit("NON pubblico. " + "; ".join(problemi))
