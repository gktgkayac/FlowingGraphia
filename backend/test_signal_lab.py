import io
import json
import math
import unittest
import xml.etree.ElementTree as ET
import zipfile

from backend.signal_lab import (
    DataAuditRequest,
    ResearchBundleRequest,
    SignalLabRequest,
    UncertaintyRequest,
    WhatIfRequest,
    compute_uncertainty,
    compute_visual_confidence_sync,
    dewarp_image_bytes,
    download_desktop_launcher,
    export_research_bundle,
    export_xlsx_workbook,
    extract_vector_pdf_sync,
    get_live_qr,
    run_data_audit,
    run_signal_lab,
    run_what_if,
    verify_live_qr,
)


class SignalLabTests(unittest.TestCase):
    def test_signal_lab_fft_smooth_deriv_auc_baseline(self):
        # Pure 2 Hz sine + linear ramp over [0, 5] seconds
        xs = [i * 0.025 for i in range(201)]
        ys = [math.sin(2.0 * math.pi * 2.0 * x) + 0.2 * x for x in xs]
        data = run_signal_lab(SignalLabRequest(
            x=xs,
            y=ys,
            window=11,
            polyorder=3,
            baseline_deg=1,
            curve_name="Test Sine",
        ))
        self.assertAlmostEqual(data["fft"]["dominant_freq"], 2.0, delta=0.15)
        self.assertEqual(data["count"], 201)
        self.assertGreater(data["integral"]["total_auc"], 2.0)
        self.assertTrue(len(data["smoothed"]["y"]) > 10)
        self.assertTrue(len(data["derivative1"]["y"]) > 10)
        self.assertTrue(len(data["baseline"]["corrected_y"]) > 10)

    def test_uncertainty_propagation_linear_cartesian(self):
        # 100 px = 10 units on X and Y => 0.1 unit/px; sigma=0.5 px => dx=0.05, dy=0.05
        system = {
            "id": "s1",
            "name": "Linear",
            "mode": "cartesian",
            "sx": "linear",
            "sy": "linear",
            "points": [
                {"x": 100.0, "y": 200.0, "a": "0", "b": "0"},
                {"x": 200.0, "y": 200.0, "a": "10", "b": "0"},
                {"x": 100.0, "y": 100.0, "a": "0", "b": "10"},
            ],
        }
        data = compute_uncertainty(UncertaintyRequest(
            points=[(150.0, 150.0), (175.0, 125.0)],
            system=system,
            pixel_sigma=0.5,
        ))
        self.assertEqual(data["count"], 2)
        self.assertAlmostEqual(data["mean_dx"], 0.05, places=4)
        self.assertAlmostEqual(data["mean_dy"], 0.05, places=4)

    def test_research_bundle_zip_contents(self):
        res = export_research_bundle(ResearchBundleRequest(
            title="Thermal Ramp Study",
            filename="ramp.png",
            curves=[{"name": "Channel A", "points": [[0.0, 1.0], [1.0, 3.0], [2.0, 5.0]]}],
            x_unit="s",
            y_unit="mV",
        ))
        self.assertEqual(res.media_type, "application/zip")
        with zipfile.ZipFile(io.BytesIO(res.body)) as zf:
            names = set(zf.namelist())
            self.assertEqual(names, {"data.csv", "analysis.ipynb", "citation.bib", "README.txt"})
            nb = json.loads(zf.read("analysis.ipynb").decode("utf-8"))
            self.assertEqual(nb["nbformat"], 4)
            self.assertGreaterEqual(len(nb["cells"]), 3)
            bib = zf.read("citation.bib").decode("utf-8")
            self.assertIn("@misc{", bib)
            self.assertIn("Thermal Ramp Study", bib)

    def test_xlsx_workbook_with_embedded_chart(self):
        res = export_xlsx_workbook(ResearchBundleRequest(
            title="Stress-Strain Curve",
            filename="stress.png",
            curves=[{"name": "Sample 1", "points": [[0.0, 0.0], [1.0, 25.5], [2.0, 48.0]]}],
            x_unit="%",
            y_unit="MPa",
        ))
        self.assertEqual(res.media_type, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
        with zipfile.ZipFile(io.BytesIO(res.body)) as zf:
            names = set(zf.namelist())
            self.assertIn("xl/worksheets/sheet1.xml", names)
            self.assertIn("xl/charts/chart1.xml", names)
            self.assertIn("xl/drawings/drawing1.xml", names)
            # Validate both XMLs parse cleanly
            ET.fromstring(zf.read("xl/worksheets/sheet1.xml"))
            chart_root = ET.fromstring(zf.read("xl/charts/chart1.xml"))
            self.assertTrue(chart_root.tag.endswith("chartSpace"))

    def test_vector_pdf_direct_extraction(self):
        import pymupdf

        doc = pymupdf.open()
        page = doc.new_page(width=400, height=300)
        shape = page.new_shape()
        pts = [pymupdf.Point(40 + i * 25, 220 - 60 * math.sin(i * 0.5)) for i in range(12)]
        shape.draw_polyline(pts)
        shape.finish(color=(0.15, 0.35, 0.85), width=2.0)
        shape.commit()
        pdf_bytes = doc.tobytes()
        doc.close()

        out = extract_vector_pdf_sync(pdf_bytes, page_num=1)
        self.assertTrue(out["vector"])
        self.assertEqual(len(out["curves"]), 1)
        self.assertGreaterEqual(len(out["curves"][0]["points"]), 10)

    def test_download_desktop_launchers(self):
        for plat, ext in [("windows", ".bat"), ("macos", ".command"), ("linux", ".sh")]:
            res = download_desktop_launcher(plat)
            self.assertIn(ext, res.headers["content-disposition"])
            self.assertIn(b"127.0.0.1:5173", res.body)

    def test_perspective_dewarp_and_visual_confidence(self):
        import cv2
        import numpy as np

        img = np.full((200, 300, 3), 255, dtype=np.uint8)
        cv2.line(img, (40, 100), (260, 100), (30, 30, 180), 3)
        ok, buf = cv2.imencode(".png", img)
        self.assertTrue(ok)
        raw = buf.tobytes()

        # Visual confidence on exact line points should be ~100%
        conf = compute_visual_confidence_sync(raw, [[60, 100], [150, 100], [240, 100]])
        self.assertGreaterEqual(conf["confidence_pct"], 95.0)
        self.assertEqual(conf["good"], 3)

        # Perspective dewarp on 4 corners returns valid PNG
        warped = dewarp_image_bytes(raw, [[20, 20], [280, 25], [275, 180], [25, 175]])
        self.assertTrue(warped.startswith(b"\x89PNG"))

    def test_data_audit_and_what_if(self):
        # 1. Peer-review Data Auditor
        xs = [float(i) for i in range(30)]
        ys = [2.0 * x + 5.0 for x in xs]
        audit = run_data_audit(DataAuditRequest(x=xs, y=ys))
        self.assertEqual(audit["grade"], "A+")
        self.assertGreaterEqual(audit["score"], 95)

        # 2. What-If Forward & Inverse Solver (y = 2x + 5)
        fwd = run_what_if(WhatIfRequest(x=xs, y=ys, mode="forward", target=10.5))
        self.assertAlmostEqual(fwd["y"], 26.0, places=4)
        inv = run_what_if(WhatIfRequest(x=xs, y=ys, mode="inverse", target=25.0))
        self.assertEqual(inv["roots"], [10.0])

    def test_dynamic_5s_totp_qr_and_anti_screenshot(self):
        live = get_live_qr()
        self.assertTrue(live["qr_svg"].startswith("<svg"))
        self.assertIn("https://flowing-graphia.onrender.com/?qr=", live["url"])
        ET.fromstring(live["qr_svg"])
        # Active token must pass
        ok = verify_live_qr(live["token"])
        self.assertTrue(ok["valid"])
        # Old / fake screenshot token must fail
        expired = verify_live_qr("000000000000")
        self.assertFalse(expired["valid"])
        self.assertEqual(expired["reason"], "expired")


if __name__ == "__main__":
    unittest.main()
