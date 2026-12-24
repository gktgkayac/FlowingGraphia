
import unittest
import tempfile
from pathlib import Path

import cv2
import numpy as np

from .analysis import Analysis, analyze
from .cli import main
from .digitization import Curve, Drawing, draw_rows
from .exports import Export, export_text
from .projects import validate_project
from .test_calibration import system
from .workspace import Grid, Overlay, geometry, detect_axes


class WorkspaceTests(unittest.TestCase):
    def test_detection_and_cli(self):
        rgb = np.full((140,200,3),255,np.uint8)
        rgb[110,20:181] = 0
        rgb[10:111,20] = 0
        rgb[60,40:141] = [0,0,255]
        png = cv2.imencode(".png",rgb)[1].tobytes()
        np.testing.assert_allclose(detect_axes(png),[[20,110],[180,110],[20,10]])
        with tempfile.TemporaryDirectory() as temp:
            src, dest, params = [Path(temp)/name for name in ("test.png","test.fgp","options.json")]
            src.write_bytes(png)
            params.write_text('{"method":"color","color":"#ff0000"}')
            main(["digitize",str(src),"--settings",str(params),"--axes","0","16","0","10","-o",str(dest)])
            page = validate_project(dest.read_bytes()).pages["1"]
            self.assertGreater(len(page.drawing.curves[0].points), 2)

    def test_geometry_and_function_order(self):
        s = system("bar",[(0,100),(10,100,10)])
        c = Curve(system="s",name="Measure",color="#333333",points=[(0,100),(3,100),(3,96)])
        data = Analysis(systems={"s":s},curves=[c])
        measures = analyze(data)["measures"]
        self.assertEqual(list(measures.values()),["5","6","90"])
        c.kind = "function"
        c.points = [(3,97),(0,100),(2,98)]
        self.assertEqual(analyze(data)["indices"],[1,2,0])
        self.assertEqual(c.points[0],(3,97))

    def test_sampling(self):
        s = system("cartesian",[(0,100,0,0),(100,100,10,0),(0,0,0,10)])
        grid = Grid(visible=True,x=2,y=2)
        self.assertEqual(geometry(Overlay(system=s,grid=grid))["xs"][:3],[0,2,4])
        curve = Curve(system="s",name="Line",color="#333333",points=[(0,100),(40,20)])
        request = Export(curves=[curve],systems={"s":s},grid=grid,sampling="grid",format="gnuplot")
        self.assertTrue(export_text(request).endswith("0 0\n2 4\n4 8\n"))
        request.sampling = "interval"
        request.stop = 5
        self.assertNotIn("5 10",export_text(request))
        request.extrapolate = True
        self.assertIn("5 10",export_text(request))
        curve.points = [(0,100),(10,80),(30,40),(40,20)]
        curve.breaks = [2]
        self.assertNotIn("2 4",export_text(request))
        curve.kind = "function"
        curve.points.append((40,50))
        self.assertIn("warning",draw_rows(Drawing(curves=[curve]),request.systems))
