import unittest

from table import parse, dump, Table


class TableTest(unittest.TestCase):
    def test_plain(self):
        t = parse("a,b\n1,2\n\n3,4\n")
        self.assertEqual(t.header, ["a", "b"])
        self.assertEqual(t.column("b"), ["2", "4"])
        self.assertEqual(t.where("a", "3").rows, [["3", "4"]])

    def test_quotes(self):
        t = parse('name,note\n"Lee, Ann","said ""hi"""\n')
        self.assertEqual(t.rows, [["Lee, Ann", 'said "hi"']])

    def test_line_break_in_quotes(self):
        t = parse('a,b\n"one\ntwo",2\nx,y\n')
        self.assertEqual(t.rows, [["one\ntwo", "2"], ["x", "y"]])

    def test_open_quote(self):
        with self.assertRaisesRegex(ValueError, "line 2"):
            parse('a,b\n"one,2\n')

    def test_windows_line_ends(self):
        self.assertEqual(parse("a;b\r\n1;2\r\n", ";").rows, [["1", "2"]])

    def test_dump_round_trip(self):
        t = Table(["a", "b"], [["x,y", 'q"q'], ["1", "two\nlines"]])
        text = dump(t)
        self.assertEqual(text, 'a,b\n"x,y","q""q"\n1,"two\nlines"\n')
        self.assertEqual(parse(text).rows, t.rows)


if __name__ == "__main__":
    unittest.main()
