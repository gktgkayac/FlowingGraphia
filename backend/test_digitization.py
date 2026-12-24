import unittest

from .digitization import Edit, History, LIMIT, digitize
from .test_calibration import system


class DigitizationTests(unittest.TestCase):
    def setUp(self):
        self.systems = {
            "a": system("cartesian", [(0, 0, 0, 0), (100, 0, 10, 0), (0, 100, 0, 20)]),
            "b": system("bar", [(0, 0), (100, 0, 50)]),
        }
        self.history = History()
        self.run_edit("create", system="a")

    def run_edit(self, action, **options):
        result = digitize(Edit(action=action, systems=self.systems, history=self.history, **options))
        self.history = History.model_validate_json(result["history"].model_dump_json())
        return result

    def test_systems_and_recalibration(self):
        self.assertEqual(self.run_edit("add", pixel=[50, 20])["rows"][0]["data"], [5, 4])
        self.run_edit("duplicate")
        self.assertEqual(self.run_edit("update", changes={"system": "b"})["rows"][0]["data"], [25, -10])
        self.run_edit("edit", selected=[0], axis=0, value="40")
        self.assertEqual(self.history.current.curves[1].points, [(80, 20)])
        self.systems["a"].points[1].a = 20
        self.assertEqual(self.run_edit("select", index=0)["rows"][0]["data"], [10, 4])
        self.systems.pop("a")
        self.assertIn("warning", self.run_edit("refresh"))
        with self.assertRaises(ValueError):
            self.run_edit("add", pixel=[30, 20])
        self.assertEqual(self.run_edit("undo")["rows"][0]["data"], [25, -10])

    def test_batch_and_history(self):
        for x in range(1, LIMIT + 4):
            self.run_edit("add", pixel=[x, 10])
        self.assertEqual(len(self.history.past), LIMIT)
        with self.assertRaises(ValueError):
            self.run_edit("move", selected=[1, 0], pixel=[-2, 0])
        self.run_edit("edit", selected=[0, 1], axis=1, value=5)
        self.run_edit("down", selected=[0, 1])
        self.assertEqual(self.history.current.curves[0].points[:3], [(3, 10), (1, 25), (2, 25)])
        self.run_edit("delete", selected=[1, 2])
        self.run_edit("undo")
        self.assertEqual(self.history.current.curves[0].points[1], (1, 25))
        self.run_edit("redo")
        self.assertEqual(self.history.current.curves[0].points[1], (4, 10))
        self.run_edit("undo")
        self.run_edit("clear")
        self.assertFalse(self.history.future)
