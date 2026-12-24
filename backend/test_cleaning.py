import base64
import json
import unittest
from pathlib import Path

import cv2
import numpy as np

from .cleaning import clean
from .digitization import Curve
from .extraction import extract
from .processing import Settings, read_preview
from .projects import validate_project
from .recommendations import recommend
from .test_calibration import system
from .test_extraction import graph


class CleaningTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        folder = Path(__file__).resolve().parent / "fixtures" / "graphs"
        cls.raw = (folder / 'noisy_graph.png').read_bytes()
        cls.source = read_preview(cls.raw)
        cls.reference = read_preview((folder / 'clean_graph.png').read_bytes())
        cls.result, cls.report = clean(cls.source)

    def test_wave(self):
        original, report = clean(self.reference)
        np.testing.assert_array_equal(original, self.reference)
        self.assertFalse(report['improvements'])
        self.assertTrue(self.report['settings'].grid)
        self.assertTrue(self.report['candidates'])
        ink = self.reference.min(axis=2) < 255
        np.testing.assert_array_equal(self.source[ink], self.result[ink])
        settings = Settings(color='#1565c0', roi=(122, 110, 1122, 649))
        paths = extract(self.result, settings)['paths']
        for image in (self.source, self.reference):
            self.assertEqual(paths, extract(image, settings)['paths'])

    def test_adjustment(self):
        color = self.report['candidates'][0]
        modified = self.report['settings'].model_copy(update={'exclude': [color], 'grid': False})
        adjusted, report = clean(self.source, modified)
        self.assertIn('Filtered '+color, report['improvements'])
        self.assertFalse(np.array_equal(adjusted, self.result))
        self.assertTrue(self.report['settings'].grid)

    def test_disconnected_scatter_dashes_and_multiple_colors(self):
        image = graph()
        for x in range(30, 550, 30):
            cv2.line(image, (x, 320), (x+12, 320), (30, 140, 60), 2)
        actual, _ = clean(image)
        np.testing.assert_array_equal(actual, image)

    def test_faint_region(self):
        image = np.full((200, 300, 3), 245, np.uint8)
        cv2.line(image, (20, 50), (280, 110), (195,)*3, 3)
        result, report = clean(image, roi=(0, 0, 250, 200))
        self.assertIn('Low contrast', report['issues'])
        self.assertLess(result.min(), image.min())
        np.testing.assert_array_equal(image[:, 250:], result[:, 250:])
        np.testing.assert_array_equal(image < 240, result < 240)

    def test_project_replay(self):
        refs = [(120, 650, 0, 0), (1121, 650, 10, 0), (120, 110, 0, 100)]
        axes = system('cartesian', refs).model_dump()
        axes.update(id='a', width=1200, height=760)
        for i, ref in enumerate(axes['points']):
            ref['slot'] = i
        curve = Curve(name='Old', system='a', color='#223344', points=[(200, 400), (250, 350)])
        page = dict(systems=[axes], active=0, cleaning=self.report['settings'].model_dump(),
                    recommendation=recommend(self.result).model_dump(),
                    drawing={'curves': [curve.model_dump()]})
        data = dict(name='Study', version=1, source=base64.b64encode(self.raw).decode(),
                    filename='graph.png', number=1, pages={'1': page})
        saved = validate_project(json.dumps(data).encode())
        restored = validate_project(saved.model_dump_json().encode()).pages['1']
        self.assertIsNotNone(restored.recommendation)
        self.assertEqual(restored.drawing.curves[0].points, curve.points)
        self.assertEqual([(p.x, p.y, p.a, p.b) for p in restored.systems[0].points], refs)
