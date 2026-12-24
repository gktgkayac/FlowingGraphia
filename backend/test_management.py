import base64
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import cv2
import numpy as np

from . import projects
from .analysis import Analysis, analyze
from .digitization import Curve
from .exports import Export, export_text
from .test_calibration import system


class ManagementTests(unittest.TestCase):
    def setUp(self):
        self.axes = system("bar", [(0, 100), (10, 100, 10)])
        self.curve = Curve(name="Series", system="a", color="#223344",
                           points=[(x, 100 - x*x) for x in range(5)])
        self.dataset = dict(systems={"a": self.axes}, curves=[self.curve])

    def test_methods(self):
        for method in ("cubic", "polynomial"):
            data = analyze(Analysis(**self.dataset, method=method, samples=9))
            x, y = np.array(data["derived"]).T
            np.testing.assert_allclose(y, x**2, atol=1e-12)
        self.curve.points = [(0, 100), (3, 96)]
        result = analyze(Analysis(**self.dataset, method="linear", samples=3))
        self.assertEqual(result["derived"][1], [1.5, 2])
        self.assertEqual(result["stats"]["Polyline length"], "5")
        self.assertEqual(result["stats"]["Signed area (increasing X)"], "6")
        self.assertAlmostEqual(float(result["stats"]["Secant slope"]), 4/3)
        self.assertTrue(analyze(Analysis(**self.dataset, method="polynomial"))["warning"])
        self.curve.points.append((3, 94))
        self.assertTrue(analyze(Analysis(**self.dataset, method="linear"))["warning"])
        mean = analyze(Analysis(**self.dataset, duplicates="mean", order="desc"))
        self.assertEqual(mean["values"][0], [3, 5])
        self.curve.lines = True
        self.curve.points.append((1, 98))
        self.assertTrue(analyze(Analysis(**self.dataset, duplicates="first", method="linear"))["warning"])

    def test_export(self):
        self.curve.points = [(1.234567, 98), (2, 97)]
        for fmt, sep in [("csv", ";"), ("tsv", "\t"), ("txt", "|")]:
            output = export_text(Export(**self.dataset, format=fmt, delimiter=sep, headers=False, precision=4))
            self.assertEqual(output, f"1.235{sep}2\n2{sep}3\n")
        other = self.curve.model_copy(update={"name": "Other", "points": [(2, 96), (3, 95)]})
        self.dataset["curves"].append(other)
        result = json.loads(export_text(Export(**self.dataset, format="json", combined=True)))
        self.assertEqual(result["rows"], [[1.234567, 2, None], [2, 3, 4], [3, None, 5]])
        with self.assertRaises(ValueError):
            export_text(Export(**self.dataset, combined=True, unmatched="error"))
        self.assertEqual(export_text(Export(**self.dataset, combined=True, unmatched="omit", headers=False)), "2,3,4\n")

    def test_export_header_units(self):
        self.axes.xUnit = "s"
        self.axes.yUnit = "mV"
        for combined in (False, True):
            request = Export(**self.dataset, combined=combined)
            plain = export_text(request).splitlines()
            labeled = export_text(request.model_copy(update={"header_units": True})).splitlines()
            self.assertIn("X (s)", labeled[0])
            self.assertIn("Y (mV)", labeled[0])
            self.assertNotIn("(mV)", plain[0])
            self.assertEqual(plain[1:], labeled[1:])

    def test_portable(self):
        raw = cv2.imencode(".png", np.zeros((120, 130, 3), np.uint8))[1].tobytes()
        self.curve.points[1] = (0.12345678901234567, 88.01234567890123)
        axes = self.axes.model_dump()
        axes["id"] = "a"
        for i, ref in enumerate(axes["points"]):
            ref["slot"] = i
        data = dict(name="Example", version=1, source=base64.b64encode(raw).decode(), filename="source.png",
                    number=1, pages={"1": dict(systems=[axes], active=0, filters={"spacing": 13},
                                                drawing={"curves": [self.curve.model_dump()]})})
        project = projects.validate_project(json.dumps(data).encode())
        with tempfile.TemporaryDirectory() as directory, patch.object(projects, "ROOT", Path(directory).resolve()):
            record = projects.write_project(project, "a"*32)
            saved = projects.existing(record["id"]).read_bytes()
            restored = projects.validate_project(saved)
            self.assertEqual(base64.b64decode(restored.source), raw)
            self.assertEqual(restored.pages["1"].drawing.curves[0].points, self.curve.points)
            self.assertEqual(restored.pages["1"].filters.spacing, 13)
            with patch.object(projects.os, "replace", side_effect=OSError):
                with self.assertRaises(OSError):
                    projects.write_project(project, record["id"])
            self.assertEqual(projects.existing(record["id"]).read_bytes(), saved)
        for bad in [{"filename": "../x.png"}, {"filename": "C:\\secret.png"}, {"source": "bad"},
                    {"version": 8}, {"token": "secret"}, {"pages": {"../1": data["pages"]["1"]}}]:
            with self.assertRaises(ValueError):
                projects.validate_project(json.dumps({**data, **bad}).encode())
