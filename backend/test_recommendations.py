import unittest
from pathlib import Path

import cv2
import numpy as np

from .extraction import extract
from .processing import Settings
from .recommendations import Report, recommend


class RecommendationTests(unittest.TestCase):
    def setUp(self):
        self.image = np.full((300, 500, 3), 255, np.uint8)
        x = np.arange(15, 480)
        self.line = np.column_stack((x, 140 + 70*np.sin(x/50))).astype(np.int32)

    def check_rank(self, expected):
        report = recommend(self.image)
        self.assertIsNone(report.manual)
        self.assertEqual(report.ranked[0].method, expected)
        self.assertEqual(len(report.ranked), 4)
        scores = [item.score for item in report.ranked]
        self.assertEqual(scores, sorted(scores, reverse=True))
        self.assertEqual(Report.model_validate_json(report.model_dump_json()), report)
        return report

    def test_traces(self):
        cv2.polylines(self.image, [self.line], False, (230, 20, 40), 3)
        color = self.check_rank("color")
        self.assertEqual(color.colors[0], "#e61428")
        self.assertIn(color.colors[0], color.ranked[0].reason)
        self.assertGreater(extract(self.image, color.ranked[0].settings)["count"], 10)
        self.image.fill(255)
        cv2.polylines(self.image, [self.line], False, (0, 0, 0), 1)
        plain = self.check_rank("segment")
        self.assertEqual(plain.ranked[0].settings.grid, 0)
        self.image[::25] = self.image[:, ::25] = 140
        cv2.polylines(self.image, [self.line], False, (0, 0, 0), 1)
        grid = self.check_rank("segment")
        self.assertGreater(grid.ranked[0].settings.grid, 0)
        self.assertGreater(extract(self.image, grid.ranked[0].settings)["count"], 10)

    def test_colored_lines_inside_axes(self):
        ink = (35, 52, 80)
        cv2.line(self.image, (20, 10), (20, 280), ink, 3)
        cv2.line(self.image, (20, 280), (490, 280), ink, 3)
        cv2.putText(self.image, "Graph", (150, 25), cv2.FONT_HERSHEY_SIMPLEX, 1, ink, 2)
        cv2.line(self.image, (40, 230), (460, 50), (21, 101, 192), 3)
        cv2.line(self.image, (40, 50), (460, 230), (196, 67, 40), 3)
        report = recommend(self.image, (24, 30, 490, 276))
        self.assertEqual(report.ranked[0].method, "color")
        self.assertCountEqual(report.colors, ["#1565c0", "#c44328"])
        blue = report.ranked[0].settings.model_copy(update={"color": "#1565c0"})
        paths = extract(self.image, blue)["paths"]
        self.assertEqual(len(paths), 2)
        self.assertTrue(all(35 < x < 465 and 45 < y < 235 for path in paths for x,y in path))

    def test_recommended_trace_matches_studio(self):
        examples = Path(__file__).resolve().parent / "fixtures" / "graphs"
        for name in ("noisy_graph", "clean_graph", "linear", "sensor", "comparison"):
            with self.subTest(image=name):
                data = next(examples.rglob(name + ".png")).read_bytes()
                image = cv2.cvtColor(cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR),
                                     cv2.COLOR_BGR2RGB)
                roi = (122, 110 if name.endswith("_graph") else 109, 1122, 649)
                report = recommend(image, roi)
                self.assertIsNone(report.manual)
                best = report.ranked[0]
                self.assertEqual(best.method, "color")
                self.assertEqual(best.settings.color, report.colors[0])
                self.assertEqual(len(report.colors), 2 if name == "comparison" else 1)
                for target in report.colors:
                    selected = best.settings.model_copy(update={"color": target})
                    default = Settings(color=target, roi=roi)
                    actual = extract(image, selected)["paths"]
                    self.assertEqual(actual, extract(image, default)["paths"])
                    if name.endswith("_graph"):
                        self.assertEqual(list(map(len, actual)), [178])

    def test_tighter_band_preserves_separate_strokes(self):
        self.image[100:103, 20:260] = (21, 101, 192)
        self.image[100:103, 285:475] = (21, 101, 192)
        self.image[40:44, 140:144] = (21, 136, 192)
        default = Settings(color="#1565c0")
        raw = extract(self.image, default)["paths"]
        self.assertEqual(len(raw), 3)
        selected = self.check_rank("color").ranked[0].settings
        self.assertLess(selected.tolerance, default.tolerance)
        self.assertEqual(extract(self.image, selected)["paths"], raw[1:])
        # A weaker second stroke is still part of the target.
        self.image[100:103, 285:475] = (21, 141, 192)
        selected = self.check_rank("color").ranked[0].settings
        self.assertEqual(extract(self.image, selected)["paths"], raw)

    def test_shapes_and_region(self):
        cv2.circle(self.image, (40, 100), 6, (0, 0, 0), -1)
        self.check_rank("contours")
        for x in range(90, 490, 50):
            cv2.circle(self.image, (x, 100+x%80), 6, (0, 0, 0), -1)
        match = self.check_rank("match").ranked[0]
        self.assertIn("marker", match.requires)
        self.assertIsNone(match.settings.reference)
        self.assertTrue(recommend(self.image, (0, 210, 400, 280)).manual)

    def test_manual_review(self):
        self.assertTrue(recommend(self.image).manual)
        cv2.polylines(self.image, [self.line], False, (245, 245, 245), 3)
        self.assertIn("contrast", recommend(self.image).manual)
        noise = np.random.default_rng(9).integers(0, 256, self.image.shape, np.uint8)
        self.assertIn("noise", recommend(noise).manual)
