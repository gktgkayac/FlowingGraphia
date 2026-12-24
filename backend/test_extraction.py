import json
import unittest
from pathlib import Path

import cv2
import numpy as np

from .digitization import Edit, digitize
from .extraction import color_mask, extract, reject_isolated_ink
from .processing import Settings, foreground, read_preview
from .test_calibration import system


def graph():
    image = np.full((400, 600, 3), 255, np.uint8)
    cv2.line(image, (40, 100), (230, 100), (255, 0, 0), 7)
    cv2.line(image, (300, 100), (490, 100), (255, 0, 0), 7)
    for x in (60, 160, 260, 360):
        cv2.circle(image, (x, 220), 6, (0, 0, 255), -1)
    cv2.rectangle(image, (450, 214), (462, 226), (0, 0, 255), -1)
    return image


class ExtractionTests(unittest.TestCase):
    def test_default_wave_extraction(self):
        folder = Path(__file__).resolve().parent / "fixtures" / "graphs"
        # Color and plot bounds proposed by the browser's automatic detection.
        settings = Settings(color="#1565c0", roi=(122, 110, 1122, 649))

        def wave(name):
            png = np.frombuffer((folder / name).read_bytes(), np.uint8)
            return cv2.cvtColor(cv2.imdecode(png, cv2.IMREAD_COLOR), cv2.COLOR_BGR2RGB)

        noisy = wave("noisy_graph.png")
        clean = extract(wave("clean_graph.png"), settings)
        filtered = extract(noisy, settings)
        self.assertEqual(filtered["paths"], clean["paths"])
        self.assertEqual(len(filtered["paths"]), 1)
        x, y = np.array(filtered["paths"][0]).T
        self.assertGreater(np.ptp(x)/1001, .99)
        signal = 50 + 30*np.sin(np.pi*((x-120)*10/1001-1)/4)
        self.assertLess(np.mean(abs((650-y)*100/540-signal)), .15)
        raw = extract(noisy, settings.model_copy(update={"minimum": 7}))
        self.assertGreater(len(raw["paths"]), 1)
        self.assertEqual(max(raw["paths"], key=len), filtered["paths"][0])

    def test_selective_cleanup(self):
        mask = np.zeros((280, 620), np.uint8)
        cv2.line(mask, (15, 30), (580, 30), 255, 6)
        cv2.line(mask, (20, 80), (115, 125), 255, 2)
        cv2.circle(mask, (240, 125), 25, 255, 2)
        for x in range(40, 240, 25):
            mask[200:202, x:x+15] = 255  # disconnected dashes
            mask[240:242, x:x+5] = 255  # small, widely spaced dashes
        mask[29:31, 589:594] = 255  # a small fragment close to the line end
        mask[140:143, 400:403] = 255
        mask[141, 401] = 0  # even a small closed outline survives
        noisy = mask.copy()
        noisy[245:250, 500:502] = 255
        np.testing.assert_array_equal(reject_isolated_ink(noisy), mask)

    def test_ambiguous_components_are_unchanged(self):
        mask = np.zeros((180, 420), np.uint8)
        for x in range(10, 390, 25):
            mask[40:42, x:x+5] = 255
            cv2.circle(mask, (x, 100+x%17), 3, 255, -1)
        np.testing.assert_array_equal(reject_isolated_ink(mask), mask)
        cv2.line(mask, (5, 10), (410, 10), 255, 5)
        cv2.line(mask, (5, 160), (410, 160), 255, 5)
        np.testing.assert_array_equal(reject_isolated_ink(mask), mask)

    def test_colors_segments_and_history(self):
        image = graph()
        source = image.copy()
        paths = extract(image, Settings(color="#ff0000", spacing=10))["paths"]
        self.assertEqual(len(paths), 2)
        pixels = np.vstack(paths)
        self.assertLessEqual(np.abs(pixels[:, 1] - 100).max(), 1)
        segment = extract(image, Settings(method="segment", seed=(400, 100)))
        self.assertEqual(len(segment["paths"]), 1)
        self.assertGreater(min(p[0] for p in segment["paths"][0]), 290)
        np.testing.assert_array_equal(image, source)
        systems = {"a": system("bar", [(0, 0), (100, 0, 10)])}
        result = digitize(Edit(action="extract", paths=paths, system="a", systems=systems))
        np.testing.assert_allclose(result["rows"][0]["data"], [4, -10])
        self.assertEqual(result["history"].current.curves[0].breaks, [len(paths[0])])
        history = result["history"]
        with self.assertRaises(ValueError):
            digitize(Edit(action="extract", systems=systems, history=history, paths=paths,
                          replace_id=history.current.curves[0].id))
        undone = digitize(Edit(action="undo", systems=systems, history=history))
        self.assertFalse(undone["history"].current.curves)
        restored = digitize(Edit(action="redo", systems=systems, history=undone["history"]))
        self.assertEqual(result["rows"], restored["rows"])

    def test_markers(self):
        image = graph()
        match = Settings(method="match", reference=(49, 209, 72, 232), similarity=.94)
        centers = np.vstack(extract(image, match)["paths"])
        np.testing.assert_allclose(centers, [[x, 220] for x in (60, 160, 260, 360)])
        options = Settings(method="points", color="#0000ff", roi=(90, 180, 300, 300))
        points = np.vstack(extract(image, options)["paths"])
        np.testing.assert_allclose(points[points[:, 0].argsort()], [[160, 220], [260, 220]])
        self.assertFalse(extract(image, Settings(color="#00ff00"))["paths"])

    def test_split_disk_and_nearby_smaller_dots(self):
        ink = (45, 64, 210)
        image = np.full((120, 310, 3), 255, np.uint8)
        expected = [(x, 45) for x in range(30, 280, 40)]
        for center in expected:
            cv2.circle(image, center, 10, ink, -1)
        cv2.line(image, (110, 10), (110, 80), (192, 45, 70), 3)
        for center in [(192, 90), (200, 90), (210, 90)]:
            expected.append(center)
            cv2.circle(image, center, 3, ink, -1)
        options = Settings(method="points", color="#2d40d2")
        centers = np.vstack(extract(image, options)["paths"])
        np.testing.assert_allclose(sorted(map(tuple, centers)), sorted(expected), atol=.6)
        # A white break provides no evidence of a crossing.
        image[:, 108:113] = 255
        self.assertEqual(extract(image, options)["count"], len(expected)+1)

    def test_translucent_and_opaque_crossings(self):
        target, other = (200, 30, 40), (20, 50, 200)
        options = Settings(color="#c81e28")
        for thickness in (1, 2):
            image = np.full((100, 220, 3), 255, np.uint8)
            image[48:53, 20:200] = target
            original = foreground(image, options)
            stripe = slice(100, 100+thickness)
            image[:, stripe] = other
            for ink in (other, (255, 255, 255), (130, 30, 40), (56, 46, 168)):
                image[48:53, stripe] = ink
                result = extract(image, options)
                self.assertEqual(len(result["paths"]), 2)
                self.assertIn("covered", result["warning"])
            image[48:53, stripe] = (146, 36, 88)  # 70% target + 30% crossing
            for view, expected in [(image, original), (np.rot90(image), np.rot90(original))]:
                self.assertEqual(cv2.connectedComponents(foreground(view, options))[0], 3)
                np.testing.assert_array_equal(color_mask(view, options), expected)
                self.assertEqual(len(extract(view, options)["paths"]), 1)
            image[:48, stripe] = 255
            self.assertEqual(len(extract(image, options)["paths"]), 2)

    def test_complex_graph_occlusions(self):
        folder = Path(__file__).resolve().parents[1] / "examples" / "02_Complex_Graph"
        rgb = read_preview((folder / "graph.png").read_bytes())
        curves = json.loads((folder / "project.fgp").read_bytes())["pages"]["1"]["drawing"]["curves"]
        for curve, count in zip(curves, (1, 3, 2, 60, 20, 11), strict=True):
            options = Settings(**curve["extraction"])
            paths = extract(rgb, options)["paths"]
            self.assertEqual(len(paths), count, curve["name"])
            points = np.vstack(paths)
            if options.method == "points":
                t = np.linspace(1.25, 10.75, 20)
                truth = np.rint(np.c_[150+126*(t-1), 834-6.54*(88-5.8*t)])
                errors = np.linalg.norm(points[points[:, 0].argsort()]-truth, axis=1)
                self.assertLess(errors.max(), 1.5)
            else:
                # No sample may land on the opaque crossing ink.
                x, y = points.astype(int).T
                self.assertTrue(foreground(rgb, options)[y, x].all())

    def test_grid_and_loop(self):
        image = np.full((220, 240, 3), 255, np.uint8)
        image[::20] = image[:, ::20] = 100
        self.assertEqual(cv2.countNonZero(foreground(image, Settings(grid=50))), 0)
        cv2.circle(image, (110, 110), 60, (0, 0, 0), 7)
        image[15, 15] = 0
        result = extract(image, Settings(method="segment", grid=50, spacing=5))
        self.assertEqual(len(result["paths"]), 1)
        loop = np.array(result["paths"][0])
        np.testing.assert_array_equal(loop[0], loop[-1])
        self.assertLess(np.abs(np.linalg.norm(loop - [110, 110], axis=1) - 60).max(), 2)
        self.assertTrue(extract(image, Settings(method="contours", grid=50))["count"])
