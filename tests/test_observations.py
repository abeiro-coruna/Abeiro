import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import observations


def response(name="Coruña-Torre de Hércules", time="2026-12-30T00:00:00", **values):
    measures = [
        {"codigoParametro": code, "valor": value, "lnCodigoValidacion": validation}
        for code, (value, validation) in values.items()
    ]
    return {"listUltimos10min": [{"estacion": name, "idEstacion": 10157, "instanteLecturaUTC": time, "listaMedidas": measures}]}


RAIN, TEMP = "PP_SUM_1.5m", "TA_AVG_1.5m"


class ReadStation(unittest.TestCase):
    def test_takes_rain_temperature_and_the_time_in_utc(self):
        station = observations.read_station(response(**{RAIN: (0.4, 1), TEMP: (12.52, 1)}))
        self.assertEqual(station, {"name": "Coruña-Torre de Hércules", "time": "2026-12-30T00:00:00Z", "rain": 0.4, "temp": 12.52})

    def test_ignores_missing_or_rejected_values(self):
        station = observations.read_station(response(**{RAIN: (-9999, 1), TEMP: (31.0, 3)}))
        self.assertIsNone(station)
        station = observations.read_station(response(**{RAIN: (0.0, 5), TEMP: (-9999, 0)}))
        self.assertEqual((station["rain"], station["temp"]), (0.0, None))

    def test_an_empty_answer_gives_nothing(self):
        self.assertIsNone(observations.read_station({"listUltimos10min": []}))
        self.assertIsNone(observations.read_station({}))


class Collect(unittest.TestCase):
    def test_keeps_the_stations_that_answer(self):
        def fetch(station_id):
            if station_id == observations.STATIONS[0]:
                raise OSError("caída")
            return response(name="Coruña-Dique", **{RAIN: (0.2, 1)})

        self.assertEqual([s["name"] for s in observations.collect(fetch)["stations"]], ["Coruña-Dique"])

    def test_fails_when_no_station_answers_so_the_old_file_stays(self):
        def fetch(station_id):
            raise OSError("caída")

        with self.assertRaises(RuntimeError):
            observations.collect(fetch)


if __name__ == "__main__":
    unittest.main()
