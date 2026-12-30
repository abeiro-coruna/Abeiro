import sys
import unittest
from pathlib import Path

from shapely.geometry import LineString, box

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "pipeline"))
import build_data  # noqa: E402


class CoverClasses(unittest.TestCase):
    def test_marca_soportal_voladizo_y_nada(self):
        with_arcade, with_balcony, plain = box(0, 0, 20, 12), box(40, 0, 60, 12), box(80, 0, 100, 12)
        arcades = [box(0, 0, 20, 4)]
        overhangs = [box(40, -1, 60, 0)]  # sobresale de la fachada, sin solaparse con la huella
        got = build_data.cover_classes([with_arcade, with_balcony, plain], arcades, overhangs)
        self.assertEqual(got, [2, 1, 0])

    def test_un_soportal_que_solo_roza_no_marca_al_vecino(self):
        neighbour = box(20, 0, 40, 12)
        got = build_data.cover_classes([neighbour], [box(0, 0, 20, 4)], [])
        self.assertEqual(got, [0])


class SearchPlaces(unittest.TestCase):
    def test_quita_duplicados_que_llevarian_a_otro_sitio(self):
        landmarks = [["Praza de María Pita", "Plaza", 100, 100], ["Praia de Riazor", "Playa", 500, 500]]
        places = [
            ["Plaza Maria De Pita En La Coruña", "Plaza", 100, 34000],
            ["Torre de Hercules, A Coruna, Espana", "Monumento", 9000, 9000],
            ["Torre de Hércules", "Monumento", 2000, 2000],
            ["Praia De Riazor", "Playa", 9000, 9000],
            ["Estación de tren de A Coruña", "Estación", 50, 50],
        ]
        got = [p[0] for p in build_data.merge_places(landmarks, places)]
        self.assertEqual(got, ["Praza de María Pita", "Praia de Riazor", "Torre de Hércules", "Estación de tren de A Coruña"])

    def test_los_sitios_principales_van_marcados(self):
        got = build_data.merge_places([["Praia de Riazor", "Playa", 1, 1]], [["Bar Pepe", "Bar", 2, 2]])
        self.assertEqual([p[4] for p in got], [1, 0])


class Passages(unittest.TestCase):
    def test_un_paso_cubierto_lejos_de_los_soportales_no_es_un_soportal(self):
        def edge(y, fixed=False, arcade=False):
            return dict(line=LineString([(0, y), (20, y)]), fixed=fixed, arcade=arcade, kind=1)

        tunnel, under_arcade, arcade, street = edge(50, fixed=True), edge(2, fixed=True), edge(2, arcade=True), edge(90)
        build_data.measure_cover([tunnel, under_arcade, arcade, street], [box(0, 0, 20, 4)], [])
        self.assertEqual([e["passage"] for e in [tunnel, under_arcade, arcade, street]], [True, False, False, False])
        self.assertEqual(tunnel["cover"], 1.0)


if __name__ == "__main__":
    unittest.main()
