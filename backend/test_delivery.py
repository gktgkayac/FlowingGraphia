import base64
import json
import unittest

import cv2
import numpy as np
from fastapi import HTTPException

from .dig import convert_dig, write_dig
from .projects import Replacement, remap, validate_project
from .test_calibration import system
from .workspace import LayerRequest, Measurement, detect_axes, layer, measurement_value


class DeliveryTests(unittest.TestCase):
    def setUp(self):
        self.system = system("cartesian", [(0,100,0,0),(100,100,10,0),(0,0,0,10)],
                             xUnit="mm",yUnit="mm")
        config = self.system.model_dump()
        config["id"] = "s"
        for i,p in enumerate(config["points"]):
            p["slot"] = i
        self.page = dict(systems=[config],active=0,drawing=dict(curves=[
            dict(name="A & B",system="s",color="#338844",points=[[10,90],[20,80]])]))

    def test_rotated(self):
        image = np.full((240,320,3),255,np.uint8)
        for end in [(262,210),(102,30)]:
            cv2.line(image,(62,160),end,(0,0,0),2)
        result = detect_axes(cv2.imencode(".png",image)[1].tobytes())
        np.testing.assert_allclose(result,[[62,160],[262,210],[102,30]],atol=6)

    def test_measurement(self):
        item = Measurement(system="s",kind="distance",points=[(0,100),(30,60)])
        self.assertEqual(measurement_value(self.system,item),"5 mm")
        item.points = [(0,100),(30,100),(30,60)]
        item.kind = "area"
        self.assertEqual(measurement_value(self.system,item),"6 mm²")
        item.kind = "angle"
        self.assertEqual(measurement_value(self.system,item),"90 degrees")
        self.system.yUnit = "in"
        with self.assertRaises(ValueError):
            measurement_value(self.system,item)

    def test_snapping(self):
        req = LayerRequest(system=self.system,pixel=(10,12),tolerance=3,
                           guides=[dict(axis="angle",position=0,angle=45)])
        np.testing.assert_allclose(layer(req),[11,11])
        req.grid.visible = True
        np.testing.assert_allclose(layer(req),[10,12])
        req.pixel = (10.2,12)
        np.testing.assert_allclose(layer(req),[10,12])

    def test_replacement(self):
        self.page.update(measurements=[dict(system="s",kind="distance",points=[[0,0],[30,40]])])
        request = Replacement(page=self.page,before=[600,400],after=[1200,800])
        result = remap(request)
        self.assertEqual(result.drawing.curves[0].points[0],(20,180))
        self.assertEqual(result.measurements[0].points[1],(60,80))
        self.assertEqual(request.page.systems[0].points[0].y,100)
        request.after = (400,400)
        with self.assertRaises(HTTPException):
            remap(request)

    def test_dig_and_invalid_inputs(self):
        png = cv2.imencode(".png",np.zeros((400,600,3),np.uint8))[1]
        data = dict(version=1,number=1,pages={"1":self.page},name="Graph",filename="graph.png",
                    source=base64.b64encode(png).decode())
        project = validate_project(json.dumps(data).encode())
        restored = validate_project(convert_dig(write_dig(project)))
        self.assertEqual(restored.pages["1"].drawing.curves[0].name,"A & B")
        for bad in [b"<!DOCTYPE x [<!ENTITY a 'x'>]><x/>",b"<Document/>",b"invalid"]:
            with self.assertRaises(ValueError):
                convert_dig(bad)
        with self.assertRaises(ValueError):
            validate_project(b"{}")
