import subprocess
import sys
import tempfile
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


class Repeat(unittest.TestCase):
    """GitHub lanza la tarea cada hora, no cada cuarto: cada vez tiene que leer varias veces."""

    def run_it(self, answers, times):
        published, waits = [], []
        answers = iter(answers)
        round_ok = [True]

        def fetch(station_id):
            if station_id == observations.STATIONS[0]:
                round_ok[0] = next(answers)
            if not round_ok[0]:
                raise OSError("caída")
            return response(**{RAIN: (0.0, 1)})

        with tempfile.TemporaryDirectory() as folder:
            observations.repeat(Path(folder, "obs.json"), times, 900, published.append, fetch, waits.append)
        return len(published), waits

    def test_publishes_every_reading_and_waits_in_between(self):
        self.assertEqual(self.run_it([True, True, True], 3), (3, [900, 900]))

    def test_after_a_failed_reading_it_tries_again_soon(self):
        self.assertEqual(self.run_it([False, True, True], 3), (2, [120, 900]))

    def test_fails_only_when_every_reading_fails(self):
        with self.assertRaises(RuntimeError):
            self.run_it([False, False], 2)


class Publish(unittest.TestCase):
    def test_the_branch_keeps_a_single_commit_with_the_latest_file(self):
        def git(*args):
            return subprocess.run(["git", *args], cwd=remote, check=True, capture_output=True, text=True).stdout

        with tempfile.TemporaryDirectory() as remote, tempfile.TemporaryDirectory() as folder:
            git("init", "-q", "--bare")
            target = Path(folder, "obs.json")
            for text in ('{"n": 1}', '{"n": 2}'):
                target.write_text(text, encoding="utf-8")
                observations.publish(target, remote)
            self.assertEqual(git("rev-list", "--count", "observaciones").strip(), "1")
            self.assertEqual(git("show", "observaciones:obs.json"), '{"n": 2}')
            self.assertEqual(git("ls-tree", "--name-only", "observaciones").split(), ["obs.json"])


if __name__ == "__main__":
    unittest.main()
