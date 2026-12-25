import unittest

import report

LINES = [
    "2026-03-02 ann 8",
    "2026-03-03 ann 9.5",
    "2026-03-03 bo 4",
    "2026-03-09 ann 7",
    "2026-03-10 bo 8.25",
]


class ReportTest(unittest.TestCase):
    def test_total(self):
        self.assertEqual(report.total(report.read(LINES)), 36.75)

    def test_skips_notes_and_empty_lines(self):
        got = report.read(["# march", "", *LINES[:1]])
        self.assertEqual(len(got), 1)

    def test_bad_line_says_where(self):
        with self.assertRaisesRegex(ValueError, "line 2: bad date"):
            report.read([LINES[0], "2026-13-40 bo 3"])

    def test_by_week(self):
        got = report.by_week(report.read(LINES))
        self.assertEqual(list(got.items()), [("2026-03-02", 21.5), ("2026-03-09", 15.25)])

    def test_overtime(self):
        self.assertEqual(report.overtime(report.read(LINES)), {"ann": 1.5, "bo": 0.25})

    def test_summary(self):
        self.assertEqual(
            report.summary(report.read(LINES)),
            "ann: 24.50 (1.50 over)\nbo: 12.25 (0.25 over)\nTotal: 36.75\nLongest day: 2026-03-03, 13.50",
        )


if __name__ == "__main__":
    unittest.main()
