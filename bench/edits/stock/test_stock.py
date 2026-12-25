import json
import os
import tempfile
import threading
import unittest

from shop.errors import OutOfStock
from shop.stock import Stock


class StockTest(unittest.TestCase):
    def test_add_and_take(self):
        s = Stock({"mug": 3})
        s.add("mug", 2)
        s.take("mug", 4)
        self.assertEqual(s.count("mug"), 1)

    def test_cannot_take_too_many(self):
        s = Stock({"mug": 3})
        with self.assertRaisesRegex(OutOfStock, "mug: wanted 4, 3 left"):
            s.take("mug", 4)
        self.assertEqual(s.count("mug"), 3)
        self.assertEqual(s.history, [])

    def test_an_order_takes_all_or_nothing(self):
        s = Stock({"mug": 3, "pen": 1})
        with self.assertRaises(OutOfStock):
            s.take_all({"mug": 2, "pen": 2})
        self.assertEqual(s.items, {"mug": 3, "pen": 1})
        self.assertEqual(s.take_all({"mug": 2, "pen": 1}), 3)

    def test_threads(self):
        s = Stock({"mug": 0})
        self.assertTrue(hasattr(s, "lock"))
        jobs = [threading.Thread(target=lambda: [s.add("mug") for _ in range(500)]) for _ in range(4)]
        for j in jobs:
            j.start()
        for j in jobs:
            j.join()
        self.assertEqual(s.count("mug"), 2000)

    def test_save_and_load(self):
        path = os.path.join(tempfile.mkdtemp(), "stock.json")
        Stock({"pen": 2, "mug": 3}).save(path)
        with open(path) as f:
            self.assertEqual(json.load(f), {"mug": 3, "pen": 2})
        self.assertEqual(Stock.load(path).count("mug"), 3)
        self.assertEqual(Stock.load(path + ".gone").items, {})


if __name__ == "__main__":
    unittest.main()
