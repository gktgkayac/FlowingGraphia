import base64
import json
import unittest
from pathlib import Path

import cv2

import numpy as np
import pymupdf

from .curve_comparison import compare
from .extraction import extract
from .model_fitting import MODELS, discover
from .processing import read_preview
from .projects import validate_project
from .recommendations import recommend
from .reporting import ReportOptions
from .science import Science, fingerprint, run
from .test_reporting import example, render
from .workspace import detect_axes


class ScienceTests(unittest.TestCase):
    def test_models(self):
        x = np.arange(1., 10.)
        cases = dict(linear=2*x+1, quadratic=x*x+1, cubic=x**3+1, exponential=3*np.exp(.2*x),
                     logarithmic=2*np.log(x), power=2*x**1.3)
        for name, y in cases.items():
            result = discover(np.column_stack((x, y)), list(cases))
            self.assertEqual(result["recommendation"], name)
            self.assertLess(result["ranked"][0]["metrics"]["RMSE"], 1e-10)
        self.assertEqual(discover(np.column_stack((x, x*x)), list(cases))["recommendation"], "power")
        invalid = discover(np.column_stack((-x, x)), ["power", "logarithmic"])
        self.assertEqual(set(invalid["unavailable"]), {"power", "logarithmic"})
        self.assertTrue(all("X > 0" in reason for reason in invalid["unavailable"].values()))
        self.assertFalse(invalid["ranked"])
        mixed = discover(np.c_[x, -x], ["linear", "exponential"])
        self.assertEqual(mixed["recommendation"], "linear")
        self.assertIn("Y > 0", mixed["unavailable"]["exponential"])
        self.assertIsNone(discover(np.column_stack((x, x*0)), ["linear"])["recommendation"])

    def test_selected_models_only(self):
        from unittest.mock import patch
        from .model_fitting import fit

        x = np.arange(1., 31.)
        with patch("backend.model_fitting.fit", wraps=fit) as calls:
            result = discover(np.c_[x, 3*x+5], ["linear", "cubic"])
        self.assertEqual({call.args[0] for call in calls.call_args_list}, {"linear", "cubic"})
        self.assertEqual(result["recommendation"], "linear")
        self.assertEqual([m["name"] for m in result["ranked"]], ["linear", "cubic"])
        self.assertIn("overfitting", result["ranked"][1]["warnings"][0])
        with patch("backend.model_fitting.validates", side_effect=ValueError("unstable fold")):
            result = discover(np.c_[x, 3*x+5], ["linear"])
        self.assertIsNone(result["recommendation"])
        self.assertIn("unstable fold", result["ranked"][0]["warnings"][0])
        self.assertFalse(result["unavailable"])

    def test_unsuitable(self):
        x = np.arange(1., 61.)
        for y in (np.full_like(x, 4.), np.tile([1., -1.], 30),
                  np.random.default_rng(10).normal(size=len(x)), np.r_[np.zeros(59), 1000],
                  x + np.sin(x/2)):  # high R? but systematic residuals
            result = discover(np.column_stack((x, y)))
            self.assertIsNone(result["recommendation"])
            self.assertTrue(result["ranked"])
            self.assertTrue(all(m["warnings"] for m in result["ranked"]))
            self.assertCountEqual([m["name"] for m in result["ranked"]] + list(result["unavailable"]), MODELS)
        self.assertIn("five", discover(np.column_stack((x, x))[:4])["note"])
        self.assertIn("Repeated", discover(np.column_stack((x//2, x)))["note"])

    def test_periodic_support(self):
        x = np.arange(1., 61.)
        result = discover(np.c_[x, np.sin(x/2)])
        self.assertEqual(result["recommendation"], "sinusoidal")
        self.assertAlmostEqual(result["ranked"][0]["sinusoidal"]["period"], 4*np.pi)
        rng = np.random.default_rng(24)
        x = np.sort(rng.uniform(-5, 16, 90))[::-1]
        y = -11 + 2.4*np.sin(1.3*x-.4)
        model = discover(np.c_[x, y])["ranked"][0]
        np.testing.assert_allclose(model["coefficients"], [-11, 2.4, 1.3, -.4], atol=1e-10)
        self.assertEqual(model["parameters"], 4)
        for data in (np.c_[x, y][:10], np.c_[x, np.sin(.1*x)], np.c_[x, rng.normal(size=len(x))]):
            result = discover(data, ["sinusoidal"])
            self.assertIsNone(result["recommendation"])
            if result["ranked"]:
                self.assertTrue(result["ranked"][0]["warnings"])
            else:
                self.assertIn("sinusoidal", result["unavailable"])

    def test_extracted_examples_and_wave_report(self):
        examples = Path(__file__).resolve().parent / "fixtures" / "graphs"
        results = {}
        for name, family in [("linear", "linear"), ("sensor", "quadratic"),
                             ("noisy_graph", "sinusoidal"), ("clean_graph", "sinusoidal")]:
            raw = next(examples.rglob(name + ".png")).read_bytes()
            image = read_preview(raw)
            ticks = detect_axes(raw)
            (left, bottom), (right, _), (_, top) = ticks
            roi = (int(left)+2, int(top), int(right)+1, int(bottom)-1)
            settings = recommend(image, roi).ranked[0].settings
            paths = extract(image, settings)["paths"]
            self.assertEqual(len(paths), 1)
            refs = [dict(x=x, y=y, a=a, b=b, slot=i) for i, ((x, y), (a, b)) in
                    enumerate(zip(ticks, [(0, 0), (10, 0), (0, 100)]))]
            axes = dict(id="axes", name="Axes", mode="cartesian", points=refs, xUnit="s", yUnit="mV",
                        width=image.shape[1], height=image.shape[0])
            curve = dict(id="signal", name="Signal", system="axes", color=settings.color,
                         points=paths[0], extraction=settings.model_dump(), lines=True)
            study = run(Science(ids=["signal"], systems={"axes": axes}, curves=[curve]))
            self.assertEqual(study.result["recommendation"], family, name)
            self.assertEqual(study.models, list(MODELS))
            self.assertCountEqual([m["name"] for m in study.result["ranked"]] +
                                  list(study.result["unavailable"]), MODELS)
            results[name] = json.loads(study.model_dump_json())["result"]["ranked"][0]
        model = results["clean_graph"]
        self.assertEqual(model, results["noisy_graph"])
        self.assertEqual(len(model["residuals"]), 178)
        self.assertIsNotNone(model["metrics"]["AICc"])
        self.assertLess(model["metrics"]["RMSE"], .1)
        wave = model["sinusoidal"]
        for key, expected in dict(offset=50, amplitude=30, angular_frequency=np.pi/4,
                                  phase=-np.pi/4, phase_shift=1, period=8, frequency=.125).items():
            self.assertAlmostEqual(wave[key], expected, delta=.01)
        page = dict(systems=[axes], active=0, drawing=dict(curves=[curve], active=0),
                    discovery=study.model_dump(mode="json"))
        project = dict(version=1, name="Wave", number=1, filename="clean_graph.png",
                       source=base64.b64encode(raw).decode(), pages={"1": page})
        reopened = validate_project(json.dumps(project).encode())
        self.assertEqual(reopened.pages["1"].discovery.result["ranked"][0], model)
        options = ReportOptions(title="Wave", sections=["discovery"], pages={"1": ["signal"]})
        with pymupdf.open(stream=render(project, options), filetype="pdf") as doc:
            text = " ".join(p.get_text() for p in doc)
            for label in ("sinusoidal", "sin(", "Amplitude", "Phase shift", "Period", "cycles/s"):
                self.assertIn(label, text)
            self.assertTrue(any(p.get_images() for p in doc))

    def test_scale_and_order(self):
        x = np.arange(1., 41.)
        y = 10 + 2*x + np.random.default_rng(7).normal(size=len(x))
        for scale, offset in [(1e-12, 0), (1e6, 0), (1, 1e12)]:
            result = discover(np.column_stack((x, offset+scale*y))[::-1])
            self.assertEqual(result["recommendation"], "linear")
            self.assertFalse(result["ranked"][0]["exact"])
            self.assertIsNotNone(result["ranked"][0]["metrics"]["AICc"])

    def test_graph_examples(self):
        examples = Path(__file__).resolve().parent / "fixtures" / "graphs"
        page = validate_project((examples / "sensor_extracted.fgp").read_bytes()).pages["1"]
        system = page.systems[0]
        curve = page.drawing.curves[0]
        # Both examples use the same tick coordinates and scale.
        image = cv2.imdecode(np.frombuffer((examples / "linear.png").read_bytes(),
                                           dtype=np.uint8), cv2.IMREAD_COLOR)
        system.height, system.width = image.shape[:2]
        request = Science(ids=[curve.id], systems={system.id: system}, curves=[curve], models=["linear"])
        study = run(request)
        self.assertEqual(study.models, ["linear"])
        self.assertEqual([m["name"] for m in study.result["ranked"]], ["linear"])
        self.assertTrue(study.result["ranked"][0]["warnings"])
        self.assertIsNone(study.result["recommendation"])
        self.assertFalse(study.result["unavailable"])
        with self.assertRaisesRegex(ValueError, "Select at least one"):
            run(request.model_copy(update={"models": []}))
        subset = ["linear", "quadratic", "cubic"]
        study = run(request.model_copy(update={"models": subset}))
        self.assertEqual(study.models, subset)
        self.assertEqual(study.result["recommendation"], "quadratic")
        ranked = study.result["ranked"]
        self.assertAlmostEqual(ranked[0]["coefficients"][2], .7, places=2)
        self.assertCountEqual([m["name"] for m in ranked], subset)
        for model in ranked:
            self.assertEqual(len(model["residuals"]), len(curve.points))
            self.assertTrue(model["line"])
        # Isolate the eight blue dots from the thinner connecting line.
        blue, _, red = cv2.split(image)
        dots = cv2.morphologyEx((blue.astype(float)-red > 70).astype("uint8"),
                                cv2.MORPH_OPEN, np.ones((9, 9), np.uint8))
        curve.points = sorted(map(tuple, cv2.connectedComponentsWithStats(dots)[3][1:].tolist()))
        self.assertEqual(len(curve.points), 8)
        line = run(request).result
        self.assertEqual(line["recommendation"], "linear")
        self.assertAlmostEqual(line["ranked"][0]["coefficients"][1], 10, places=2)
        curve.lines = True
        curve.kind = "relation"
        curve.points[1:3] = reversed(curve.points[1:3])
        with self.assertRaisesRegex(ValueError, "reverses"):
            run(request)

    def test_comparison(self):
        a = np.array([[0., 0.], [2., 2.]])
        self.assertEqual(compare([a], [a])["overlaps"], [[0, 2]])
        offset = compare([a], [a+[0, 3]])["metrics"]
        self.assertEqual(offset["RMSE"], 3)
        self.assertEqual(offset["Signed area"], 6)
        cross = compare([a], [np.array([[0., 2.], [2., 0.]])])
        self.assertEqual(cross["intersections"], [[1, 1]])
        self.assertEqual(cross["metrics"]["Absolute area"], 2)
        segments = [a, a+[4, 0]]
        self.assertEqual(compare(segments, segments)["ranges"], [[0, 2], [4, 6]])

    def test_project_and_report(self):
        project, options = example()
        page = project["pages"]["1"]
        a, b = page["drawing"]["curves"]
        a.update(points=[[x, 290-x] for x in range(0, 41, 10)], breaks=[])
        systems = {"a": page["systems"][0]}
        from .images import import_image
        _, meta = import_image(base64.b64decode(project["source"]), project["filename"], 1)
        systems["a"].update(width=meta["width"], height=meta["height"])
        request = Science(systems=systems, curves=[a, b], ids=[a["id"], "b"])
        page["comparison"] = run(request).model_dump(mode="json")
        request.curves[0].system = "other"
        with self.assertRaises(ValueError):
            run(request)
        legacy = Science(systems=systems, curves=[b], ids=["b"], models=["linear", "quadratic"])
        page["modelSelection"] = legacy.models
        page["discovery"] = dict(ids=["b"], models=legacy.models,
                                 fingerprint=fingerprint(legacy, legacy.models), result={})
        options.sections = ["discovery", "comparison"]
        saved = validate_project(json.dumps(project).encode())
        reopened = validate_project(saved.model_dump_json().encode())
        self.assertIsNotNone(reopened.pages["1"].comparison)
        discovery = reopened.pages["1"].discovery
        self.assertEqual(discovery.models, legacy.models)
        self.assertEqual(reopened.pages["1"].modelSelection, legacy.models)
        self.assertCountEqual([m["name"] for m in discovery.result["ranked"]], legacy.models)
        page["modelSelection"] = []
        self.assertIsNone(validate_project(json.dumps(project).encode()).pages["1"].discovery)
        page["modelSelection"] = legacy.models
        self.assertEqual(discovery.result["recommendation"], "quadratic")
        with pymupdf.open(stream=render(project, options), filetype="pdf") as doc:
            text = " ".join(p.get_text() for p in doc)
            self.assertIn("quadratic", text)
            self.assertNotIn("unavailable", text)
            self.assertIn("Pearson", text)
            self.assertGreaterEqual(sum(len(p.get_images()) for p in doc), 2)
        b["points"][0][1] -= 1
        changed = validate_project(json.dumps(project).encode()).pages["1"]
        self.assertIsNone(changed.discovery)
        self.assertIsNone(changed.comparison)
