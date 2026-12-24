"""Run with python -m unittest backend.test_calibration."""
import math
import unittest

import numpy as np

from .calibration import Calibration, calibrate, evaluate, QueryCalibration


def system(mode, points, **options):
    return Calibration(name="Graph", width=600, height=400, mode=mode, **options,
                       points=[dict(zip(("x", "y", "a", "b"), p)) for p in points])


class CalibrationTests(unittest.TestCase):
    def check_mapping(self, config, pixel, data):
        transform = calibrate(Calibration.model_validate_json(config.model_dump_json()))
        np.testing.assert_allclose(transform.pixel_to_data(pixel), data, atol=1e-10, rtol=1e-12)
        np.testing.assert_allclose(transform.data_to_pixel(data), pixel, atol=1e-10, rtol=1e-12)

    def test_cartesian(self):
        refs = [(100, 100, 0, 0), (200, 150, 10, 0), (120, 50, 0, 20)]
        self.check_mapping(system("cartesian", refs), (160, 100), (5, 10))
        logs = [(0, 0, 1, 1000), (100, 0, 100, 1000), (0, 100, 1, 10)]
        self.check_mapping(system("cartesian", logs, sx="log", sy="log"), (50, 50), (10, 100))
        self.check_mapping(system("cartesian", logs, sx="log"), (50, 50), (10, 505))

    def test_floating(self):
        refs = [(120, 50, 0), (220, 100, 10), (200, 150, "", 0), (240, 50, "", 20)]
        self.check_mapping(system("floating", refs), (160, 100), (5, 5))

    def test_polar_and_bar(self):
        self.check_mapping(system("polar", [(50, 50), (60, 50, 5, 30)]), (50, 30), (10, 120))
        self.check_mapping(system("polar", [(50, 50), (60, 50, 5, 0)], unit="rad", clockwise=True),
                           (50, 70), (10, math.pi / 2))
        self.check_mapping(system("bar", [(50, 50), (50, 30, 4)]), (40, 40), (2, 2))

    def test_formats(self):
        refs = [(0, 0, "1970-01-01", "-0:30:00"), (100, 0, "1970-01-02", "-0:30:00"),
                (0, 100, "1970-01-01", "1:30:00")]
        config = system("cartesian", refs, sx="date", sy="dms")
        self.check_mapping(config, (50, 50), (43200, 0.5))
        result = evaluate(QueryCalibration(system=config, data=("1970-01-01T12:00Z", "0:30:00")))
        np.testing.assert_allclose(result["pixel"], [50, 50])

    def test_rejections(self):
        refs = [(0, 0, 0, 0), (10, 10, 1, 0)]
        for config in [system("cartesian", refs), system("cartesian", refs + [(20, 20, 0, 1)]),
                       system("cartesian", refs + [(20, 0, 0, 1)], sx="log"),
                       system("cartesian", refs + [(20, 0, 2, 0)]),
                       system("polar", [(1, 1), (1, 1, 5, 0)]),
                       system("bar", [(1, 1), (2, 2, -1)])]:
            with self.assertRaises(ValueError):
                calibrate(config)
