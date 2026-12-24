import base64
import json
import unittest

import cv2
import pymupdf

from .digitization import Edit, digitize
from .extraction import extract
from .processing import Settings
from .recommendations import recommend
from .reporting import ReportOptions, generate_pdf
from .test_calibration import system
from .test_extraction import graph


def example():
    image = graph()
    raw = cv2.imencode(".png", image[:, :, ::-1])[1]
    axes = system("bar", [(0, 300), (100, 300, 10)])
    config = axes.model_dump()
    config["id"] = "a"
    for i, p in enumerate(config["points"]):
        p["slot"] = i
    settings = Settings(color="#ff0000", spacing=10)
    paths = extract(image, settings)["paths"]
    result = digitize(Edit(systems={"a": axes}, system="a", action="extract",
                           extraction=settings, paths=paths))
    drawing = result["history"].current.model_dump()
    drawing["curves"].append(dict(id="b", name="Quadratic", system="a", color="#3455aa",
                                   points=[[10*x, 300-10*x*x] for x in range(5)]))
    drawing["active"] = 1
    page = dict(systems=[config], active=0, drawing=drawing, recommendation=recommend(image).model_dump(),
                fit={"method": "polynomial", "degree": 2, "samples": 41})
    project = dict(name="Lab example", version=1, number=1, filename="private-source.png",
                   source=base64.b64encode(raw).decode(), pages={"1": page})
    options = ReportOptions(title="Curve study", author="Team", full=True,
                            sections=["overview", "image", "calibration", "methods", "smart", "graphs",
                                      "stats", "analysis", "data", "history", "limitations"],
                            pages={"1": [c["id"] for c in drawing["curves"]]})
    return project, options


def render(project, options):
    return generate_pdf(json.dumps(project).encode(), options)


class ReportTests(unittest.TestCase):
    def test_report_filename(self):
        from .main import report_filename
        for title, expected in [
            ("Curve study", "Curve study.pdf"),
            ("Trial.PDF .pdf.. ", "Trial.pdf"),
            ("A:B/C?", "A_B_C_.pdf"),
            ("CON", "_CON.pdf"),
            ("  ", "Untitled PDF.pdf"),
            (".pdf", "Untitled PDF.pdf"),
        ]:
            with self.subTest(title=title):
                self.assertEqual(report_filename(title), expected)
        self.assertLessEqual(len(report_filename("測" * 160).encode()), 255)

    def test_complete(self):
        project, options = example()
        with pymupdf.open(stream=render(project, options), filetype="pdf") as doc:
            text = " ".join(" ".join(page.get_text() for page in doc).split())
            for expected in ["Curve study", "Color-based extraction", "Heuristic suitability",
                             "Polynomial fit", "Y mean 6 5.4", "Automatic extraction", "Method not recorded"]:
                self.assertIn(expected, text)
            self.assertNotIn("private-source", text + str(doc.metadata))
            self.assertGreaterEqual(sum(len(p.get_images()) for p in doc), 2)
            for i, page in enumerate(doc):
                self.assertIn(f"Page {i+1}", page.get_text())
                self.assertTrue(page.get_pixmap(matrix=pymupdf.Matrix(.4,.4)).samples)

    def test_long_and_incomplete(self):
        project, options = example()
        page = project["pages"]["1"]
        page["drawing"]["curves"][1]["points"] = [[i % 500, 50] for i in range(1000)]
        options.pages = {"1": ["b"]}
        options.sections = ["data"]
        with pymupdf.open(stream=render(project, options), filetype="pdf") as doc:
            self.assertGreater(len(doc), 20)
            self.assertTrue(all("Pixel X" in p.get_text() for p in doc))
            indices = [int(w[4]) for p in doc for w in p.get_text("words") if w[0] < 65 and w[4].isdigit()]
            self.assertEqual(indices, list(range(1, 1001)))
            self.assertNotIn("Curve 1", doc[0].get_text())
        page["systems"][0]["points"] = []
        page["recommendation"] = None
        options.full = False
        options.sections = ["graphs", "data", "smart", "stats"]
        with pymupdf.open(stream=render(project, options), filetype="pdf") as doc:
            text = " ".join(p.get_text() for p in doc)
            self.assertIn("No recommendation", text)
            self.assertIn("Place 2 references", text)
            self.assertNotIn("Project overview", text)
        page["drawing"]["curves"][1]["points"] = []
        with pymupdf.open(stream=render(project, options), filetype="pdf") as doc:
            self.assertIn("Empty curve", doc[0].get_text())
