"""Guarda lo que acaban de medir las estaciones de MeteoGalicia en A Coruña.

MeteoGalicia no permite que una web la consulte directamente (no envía cabeceras CORS),
así que una tarea programada del repositorio ejecuta esto y publica el resultado.
"""
import json
import sys
import urllib.request

# Coruña-Torre de Hércules y Coruña-Dique
STATIONS = [10157, 14000]
URL = "https://servizos.meteogalicia.gal/mgrss/observacion/ultimos10minEstacionsMeteo.action?idEst={}"
VALID = {0, 1, 5}  # códigos de validación de datos utilizables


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
        except (OSError, ValueError, KeyError) as error:
            print(f"estación {station_id}: {error}", file=sys.stderr)
            continue
        if station:
            stations.append(station)
    if not stations:
        raise RuntimeError("ninguna estación ha respondido")
    return {"stations": stations}


if __name__ == "__main__":
    target = sys.argv[1] if len(sys.argv) > 1 else "obs.json"
    data = collect()
    with open(target, "w", encoding="utf-8") as out:
        json.dump(data, out, ensure_ascii=False)
    print(json.dumps(data, ensure_ascii=False))
