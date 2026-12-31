"""Guarda lo que acaban de medir las estaciones de MeteoGalicia en A Coruña.

MeteoGalicia no permite que una web la consulte directamente (no envía cabeceras CORS),
así que una tarea programada del repositorio ejecuta esto y publica el resultado.

GitHub no lanza esa tarea cada cuarto de hora, sino más o menos cada hora, y la app
descarta las mediciones de más de 40 minutos: por eso cada vez se lee varias veces.
"""
import argparse
import http.client
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

# Coruña-Torre de Hércules y Coruña-Dique
STATIONS = [10157, 14000]
URL = "https://servizos.meteogalicia.gal/mgrss/observacion/ultimos10minEstacionsMeteo.action?idEst={}"
VALID = {0, 1, 5}  # códigos de validación de datos utilizables
RETRY = 120  # tras una lectura fallida no se espera el turno entero
BRANCH = "observaciones"


def read_station(answer):
    """Devuelve {name, time, rain, temp} o None si la estación no da nada aprovechable."""
    entries = answer.get("listUltimos10min") or []
    if not entries:
        return None
    entry = entries[0]
    values = {
        m["codigoParametro"]: m["valor"]
        for m in entry.get("listaMedidas", [])
        if m.get("lnCodigoValidacion") in VALID and m.get("valor") is not None and m["valor"] > -9999
    }
    rain, temp = values.get("PP_SUM_1.5m"), values.get("TA_AVG_1.5m")
    if rain is None and temp is None:
        return None
    return {"name": entry["estacion"], "time": entry["instanteLecturaUTC"] + "Z", "rain": rain, "temp": temp}


def download(station_id):
    request = urllib.request.Request(URL.format(station_id), headers={"User-Agent": "abeiro"})
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.load(response)


def collect(fetch=download):
    stations = []
    for station_id in STATIONS:
        try:
            station = read_station(fetch(station_id))
        except (OSError, http.client.HTTPException, ValueError, KeyError) as error:
            print(f"estación {station_id}: {error}", file=sys.stderr)
            continue
        if station:
            stations.append(station)
    if not stations:
        raise RuntimeError("ninguna estación ha respondido")
    return {"stations": stations}


def publish(path, remote):
    """Deja el fichero en la rama de mediciones como único commit, sin historial."""
    with tempfile.TemporaryDirectory() as folder:
        shutil.copy(path, Path(folder, "obs.json"))
        for args in (
            ["init", "-q", "-b", BRANCH],
            ["add", "obs.json"],
            ["-c", "user.name=github-actions[bot]",
             "-c", "user.email=41898282+github-actions[bot]@users.noreply.github.com",
             "commit", "-q", "-m", "mediciones"],
            ["push", "-q", "-f", str(remote), BRANCH],
        ):
            done = subprocess.run(["git", *args], cwd=folder, capture_output=True, text=True)
            if done.returncode:
                # sin los argumentos: la dirección lleva la llave del repositorio
                raise RuntimeError(f"git {args[0]} ha fallado ({done.returncode})")


def repeat(target, times, every, send, fetch=download, sleep=time.sleep):
    """Lee `times` veces, con `every` segundos entre lecturas, y publica cada una."""
    published = 0
    for turn in range(times):
        try:
            data = collect(fetch)
            Path(target).write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
            send(target)
        except RuntimeError as error:
            print(error, file=sys.stderr, flush=True)
            wait = min(every, RETRY)
        else:
            print(json.dumps(data, ensure_ascii=False), flush=True)
            published += 1
            wait = every
        if turn < times - 1:
            sleep(wait)
    if not published:
        raise RuntimeError("no se ha podido publicar ninguna lectura")


def main():
    parser = argparse.ArgumentParser(description="Lee las estaciones de MeteoGalicia en A Coruña.")
    parser.add_argument("target", nargs="?", default="obs.json")
    parser.add_argument("--veces", type=int, default=1, help="cuántas lecturas seguidas")
    parser.add_argument("--cada", type=int, default=900, help="segundos entre lecturas")
    parser.add_argument("--publicar", action="store_true",
                        help="sube cada lectura a la rama observaciones (usa TOKEN y GITHUB_REPOSITORY)")
    args = parser.parse_args()
    send = lambda path: None
    if args.publicar:
        remote = f"https://x-access-token:{os.environ['TOKEN']}@github.com/{os.environ['GITHUB_REPOSITORY']}.git"
        send = lambda path: publish(path, remote)
    repeat(args.target, args.veces, args.cada, send)


if __name__ == "__main__":
    main()
