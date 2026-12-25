class Table:
    def __init__(self, header, rows):
        self.header = header
        self.rows = rows

    def column(self, name):
        if name not in self.header:
            raise KeyError(name)
        i = self.header.index(name)
        return [row[i] for row in self.rows]

    def where(self, name, value):
        i = self.header.index(name)
        return Table(self.header, [row for row in self.rows if row[i] == value])


def split_line(line, sep=","):
    out = []
    cell = ""
    for char in line:
        if char == sep:
            out.append(cell)
            cell = ""
        else:
            cell += char
    out.append(cell)
    return out


def parse(text, sep=","):
    rows = []
    for line in text.split("\n"):
        if line.strip() == "":
            continue
        rows.append(split_line(line, sep))
    if not rows:
        return Table([], [])
    return Table(rows[0], rows[1:])


def dump(table, sep=","):
    lines = [sep.join(table.header)]
    for row in table.rows:
        lines.append(sep.join(row))
    return "\n".join(lines) + "\n"
