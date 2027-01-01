import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { zip, unzip } from "../src/office/zip.js";
import { parse } from "../src/office/xml.js";
import { blocks, mark } from "../src/office/text.js";
import { fromText, toText, finish, show, typed, write as sheetOf, read as sheetIn } from "../src/office/sheet.js";
import { work } from "../src/office/sums.js";
import { draw } from "../src/office/html.js";

process.env.MUN_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "mun-office-"));
process.env.MUN_DOC_LIMIT ||= "20000";
const docs = await import("../src/docs.js");
const { runTool, withDocs, tools } = await import("../src/tools.js");

const pic = fs.readFileSync(path.join(import.meta.dirname, "..", "desktop", "icon.png"));
const folder = fs.mkdtempSync(path.join(process.env.MUN_HOME, "work-"));
const ada = { id: "ada1", name: "Ada", folder };
const at = (f) => path.join(folder, f);
const go = (name, input, more) => runTool(ada, name, input, { ask: async () => "deny", signal: new AbortController().signal, ...more });
const says = async (name, input, more) => (await go(name, input, more)).output;
const put = (f, files) => fs.writeFileSync(at(f), zip(files));

test.after(() => fs.rmSync(process.env.MUN_HOME, { recursive: true, force: true, maxRetries: 5 }));

const report = `# Garden club

June was a **good month** for *all* of us, see [the page](https://example.org/a?b=1&c=2). 5 * 3 isn't bold and snake_case_name stays.

## What we sold

| Plant | Sold |
|---|--:|
| Tomato \\| red | 30 |
| Basil | **20** |

- A hose
  - 20 meters
- Soil

1. Ask
2. Print

> See you in July

\`\`\`
a = 1
  b = 2
\`\`\`

![The logo](logo.png)

---

1\\. isn't a list`;

const deck = `# Volcanoes

A short tour

---

# Two kinds

### Quiet

- Runny lava

### Loud

- Thick lava

Notes: Ask who saw one.
Then the map.

---

# Sizes

| Name | Year |
|---|--:|
| Tambora | 1815 |

---

# Questions?`;

test("what a Word file or slides are made from comes back when they're read", async () => {
  fs.writeFileSync(at("logo.png"), pic);
  assert.match(await says("write_file", { path: "report.docx", content: report }), /^Created report\.docx, a Word file \(\d+ words\)\.$/);
  assert.equal(await says("read_file", { path: "report.docx" }), report.replace("logo.png", "word/media/image1.png"));
  assert.equal(await says("write_file", { path: "deck.pptx", content: deck }), "Created deck.pptx, a PowerPoint file (4 slides).");
  assert.equal(await says("read_file", { path: "deck.pptx" }), deck);
});

test("a sheet works out its formulas and keeps what was typed", async () => {
  const text = "# Sales\nitem,count,price,total\nMug,3,$8.50,=B2*C2\n\"Shirt, blue\",2,$20.00,=B3*C3\nZip,007,,\nTotal,,,=SUM(D2:D3)";
  assert.equal(await says("write_file", { path: "sales.xlsx", content: text }), "Created sales.xlsx, an Excel file (5 rows). Its formulas give D2 = $25.50, D3 = $40.00, D5 = $65.50.");
  assert.equal(await says("read_file", { path: "sales.xlsx" }), "# Sales\nitem,count,price,total\nMug,3,$8.50,=B2*C2 → 25.5\n\"Shirt, blue\",2,$20.00,=B3*C3 → 40\nZip,007\nTotal,,,=SUM(D2:D3) → 65.5");
  await go("edit_file", { path: "sales.xlsx", old: "Mug,3", new: "Mug,4" });
  assert.match(await says("read_file", { path: "sales.xlsx" }), /=SUM\(D2:D3\) → 74$/);
});

test("markdown tables, tabs, spaces and commas in a formula all make a sheet", () => {
  const grid = (text) => fromText(text).map((s) => s.rows.map((r) => r.map((c) => c.f ?? c.v)));
  assert.deepEqual(grid("| a | b |\n|---|---|\n| 1 | =SUM(A2,A3) |"), [[["a", "b"], [1, "SUM(A2,A3)"]]]);
  assert.deepEqual(grid("a\tb\n1\t2,5"), [[["a", "b"], [1, "2,5"]]]);
  assert.deepEqual(grid("Item      Cost\nRent      1200"), [[["Item", "Cost"], ["Rent", 1200]]]);
  assert.deepEqual(grid('a,=IF(B1>1,"x, y",2),c'), [[["a", 'IF(B1>1,"x, y",2)', "c"]]]);
  assert.deepEqual(grid('a,"two\nlines"\nb,2'), [[["a", "two\nlines"], ["b", 2]]]);
  assert.deepEqual(fromText("# A/B\nx\n# a?b\ny").map((s) => s.name), ["A B", "a b 2"]);
});

test("numbers keep the way they were written", () => {
  for (const s of ["1200", "1,200", "$1,200.50", "-$5", "($5)", "12%", "0.5%", "2026-05-01", "2026-05-01 14:30", "€3.10", "8.50", "3.14159"]) {
    const { v, fmt } = typed(s);
    assert.equal(typeof v, "number", s);
    assert.equal(show(v, fmt), s);
  }
  for (const s of ["007", "+1 555 0100", "2026-13-01", "1,20", "12345678901234567890", "v1.2.3"]) assert.equal(typed(s).v, s);
  assert.equal(show(46143, "mmm d, yyyy"), "May 1, 2026");
  assert.equal(show(-1234.5, '_($* #,##0.00_);_($* (#,##0.00);_($* "-"??_);_(@_)'), "$(1,234.50)".replace("$(", "$("));
});

test("formulas give what Excel gives", () => {
  const rows = [["a", 1, 10], ["b", 2, 20], ["a", 3, 30]].map((r) => r.map((v) => ({ v })));
  const want = { "SUM(B:B)": 10, "-2^2": 4, "2+3*4-1": 13, "10%*50": 5, '"a"&B1': "a1", "1/0": "#DIV/0!", 'IFERROR(1/0,"n")': "n", 'SUMIF(A1:A3,"a",C1:C3)': 40, 'VLOOKUP("b",A1:C3,3,FALSE)': 20, 'INDEX(C1:C3,MATCH("b",A1:A3,0))': 20, 'SUMPRODUCT((A1:A3="a")*C1:C3)': 40, "ROUND(2.675,2)": 2.68, 'COUNTIFS(A1:A3,"a",B1:B3,">1")': 1, "Z99": 0, "Gone!A1": "#REF!", 'IF(B1>B2,"x","y")': "y", "MEDIAN(B1:B2)": 1.5, "EOMONTH(DATE(2026,1,31),1)": 46081, "$B$2*2": 4, "1<2": true };
  const s = { name: "S", rows: [...rows, Object.keys(want).map((f) => ({ f }))] };
  work([s]);
  assert.deepEqual(Object.fromEntries(s.rows[3].map((c) => [c.f, c.v ?? c.err])), want);
  const loop = [{ name: "L", rows: [[{ f: "B1" }, { f: "A1+1" }]] }];
  work(loop);
  assert.equal(loop[0].rows[0][0].err, "#LOOP!");
});

test("a formula Excel can't read isn't written, and one that fails is told", async () => {
  await assert.rejects(go("write_file", { path: "bad.xlsx", content: "a\n=SUM(A1" }), /can't read this formula, so nothing was written: A2 =SUM\(A1/);
  assert.ok(!fs.existsSync(at("bad.xlsx")));
  assert.match(await says("write_file", { path: "zero.xlsx", content: "a\n=1/0\n=WOBBLE(1)" }), /A2 =1\/0 gives #DIV\/0!.*doesn't know WOBBLE/);
  assert.match(await says("write_file", { path: "names.xlsx", content: "Item,Cost\nRent,1200\nFood,400\nTotal,=SUM(A2:A3)" }), /B4 =SUM\(A2:A3\) adds up words, not numbers\. =SUM\(B2:B3\) has the numbers\./);
  assert.doesNotMatch(await says("write_file", { path: "names.xlsx", content: "Item,Cost\nRent,0\nTotal,=SUM(B2:B2)" }), /adds up/);
});

test("formulas that miss their row or their = are told, with the letter of each column", async () => {
  const rows = (...f) => `Item,Count,Price,Total\n${f.map((x, i) => `Mug,${i + 1},8,${x}`).join("\n")}`;
  assert.match(await says("write_file", { path: "low.xlsx", content: rows("=B4*C4", "=B5*C5", "=B6*C6") }), /D2 uses row 4, not its own row 2, and so do the ones under it\. It needs =B2\*C2\. Row 1 is A Item, B Count, C Price, D Total\./);
  assert.match(await says("write_file", { path: "low.xlsx", content: rows("B2*C2", "B3*C3", "B4*C4") }), /D2 B2\*C2 is only words\. A formula starts with =\./);
  assert.doesNotMatch(await says("write_file", { path: "low.xlsx", content: rows("=B2*C2", "=B3*C3+D2", "=B4*C4+D3") }), /own row|only words|Row 1/);
});

test("what a small model puts around the text stays out of the file", async () => {
  await go("write_file", { path: "talk.pptx", content: "---\n# Slide 1: Title Slide\n# Volcanoes\n\n---\n# Slide 2: How they form\n1. Magma rises" });
  assert.equal(await says("read_file", { path: "talk.pptx" }), "# Volcanoes\n\n---\n\n# How they form\n\n1. Magma rises");
  await go("write_file", { path: "talk.pptx", content: "---\n# Volcanoes\n## Slide 1: Title - What are they?\nOpenings in the crust" });
  assert.equal(await says("read_file", { path: "talk.pptx" }), "# Volcanoes\n\nWhat are they?\n\nOpenings in the crust");
  await go("write_file", { path: "lines.docx", content: "---\n\n# June\n\nHi\n\n---\n\nBye\n\n---" });
  assert.equal(await says("read_file", { path: "lines.docx" }), "# June\n\nHi\n\n---\n\nBye");
});

test("the look comes from the lines at the top and stays through an edit", async () => {
  await go("write_file", { path: "look.pptx", content: "---\ncolor: green\nfont: Georgia\ndark: yes\n---\n# Hi\n\n---\n\n# Two\n\n- x" });
  await go("edit_file", { path: "look.pptx", old: "- x", new: "- y" });
  await go("write_file", { path: "loose.docx", content: "color: navy\nfont: Georgia\n\nDear Ana,\n\nTitle: none" });
  assert.equal(await says("read_file", { path: "loose.docx" }), "---\ncolor: 1e3a8a\nfont: Georgia\n---\n\nDear Ana,\n\nTitle: none");
  await go("write_file", { path: "loose.xlsx", content: "color: navy\n---\n# Plan\n\n| What | Cost |\n|---|---|\n| Rent | 1200 |\n| **Total** | `=SUM(B2:B2)` |\n---\n" });
  assert.match(await says("read_file", { path: "loose.xlsx" }), /# Plan\nWhat,Cost\nRent,1200\nTotal,=SUM\(B2:B2\) → 1200$/);
  assert.equal(await says("read_file", { path: "look.pptx" }), "---\ncolor: 15803d\nfont: Georgia\ndark: yes\n---\n\n# Hi\n\n---\n\n# Two\n\n- y");
});

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const foreign = (body) => ({ "word/document.xml": `<w:document xmlns:w="${W}"><w:body>${body}<w:sectPr w:special="1"/></w:body></w:document>`, "word/comments.xml": "<keep/>" });

test("a file from Word keeps everything but the words that change", async () => {
  put("lease.docx", foreign('<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:t xml:space="preserve">The rent is </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>$1,2</w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>00</w:t></w:r><w:r><w:t xml:space="preserve"> a month.</w:t></w:r></w:p><w:p><w:r><w:t>Bye</w:t></w:r></w:p>'));
  assert.equal(await says("read_file", { path: "lease.docx" }), "The rent is **$1,200** a month.\n\nBye");
  await go("edit_file", { path: "lease.docx", old: "**$1,200** a month", new: "**$1,300** a week" });
  const parts = unzip(fs.readFileSync(at("lease.docx")));
  assert.equal(parts["word/comments.xml"](), "<keep/>");
  const xml = parts["word/document.xml"]();
  assert.match(xml, /<w:jc w:val="center"\/>/);
  assert.match(xml, /<w:sectPr w:special="1"\/>/);
  assert.match(xml, /<w:rPr><w:b\/><\/w:rPr><w:t xml:space="preserve">\$1,3<\/w:t>/);
  assert.equal(await says("read_file", { path: "lease.docx" }), "The rent is **$1,300** a week.\n\nBye");
  await go("edit_file", { path: "lease.docx", old: "Bye", new: "Bye\n\nAna" });
  assert.match(await says("read_file", { path: "lease.docx" }), /Bye\n\nAna$/);
  await assert.rejects(go("edit_file", { path: "lease.docx", old: "week.\n\nBye", new: "x" }), /wasn't made in mun.*one paragraph or cell at a time/);
  const was = fs.readFileSync(at("lease.docx"));
  await assert.rejects(go("write_file", { path: "lease.docx", content: "x" }), /wasn't made in mun/);
  assert.ok(was.equals(fs.readFileSync(at("lease.docx"))));
});

test("a sheet from Excel takes a new cell and a new row, and its total follows", async () => {
  const S = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  put("cost.xlsx", {
    "xl/workbook.xml": `<workbook xmlns="${S}" xmlns:r="r"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets><calcPr calcId="1"/></workbook>`,
    "xl/_rels/workbook.xml.rels": '<Relationships><Relationship Id="rId1" Type="x/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    "xl/worksheets/sheet1.xml": `<worksheet xmlns="${S}"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Pen</t></is></c><c r="B1" s="0"><v>2.5</v></c></row><row r="2"><c r="B2"><f>SUM(B1:B1)</f><v>2.5</v></c></row></sheetData><conditionalFormatting/></worksheet>`,
  });
  await go("edit_file", { path: "cost.xlsx", old: "Pen,2.5", new: "Pen,4" });
  await go("edit_file", { path: "cost.xlsx", old: ",=SUM(B1:B1) → 4", new: ",=SUM(B1:B1)\nTax,=B2/2" });
  assert.equal(await says("read_file", { path: "cost.xlsx" }), "# Data\nPen,4\n,=SUM(B1:B1) → 4\nTax,=B2/2 → 2");
  const parts = unzip(fs.readFileSync(at("cost.xlsx")));
  assert.match(parts["xl/worksheets/sheet1.xml"](), /<conditionalFormatting\/>/);
  assert.match(parts["xl/workbook.xml"](), /fullCalcOnLoad="1"/);
});

test("formulas from real sheets give what Excel gives", () => {
  const rows = [
    [{ v: "a" }, { v: -4 }, { v: 46023 }, { v: "x" }],
    [{ v: "b" }, null, { v: 46054 }, { v: "50%" }],
    [{ v: "a" }, { v: -9 }, { v: 46082 }, { v: "a-b-c" }],
  ];
  const want = {
    "AVERAGE(B1,B2,B3)": -6.5, "MIN(B1,B2)": -4, "SUM(B1,D1)": -4, "PRODUCT(B1,B2)": -4,
    "SUMPRODUCT(--(B1:B3<-1))": 2, 'COUNTIF(C1:C3,">2026-01-31")': 2, 'SUMIF(C1:C3,">=2026-02-01",B1:B3)': -9, 'MAXIFS(B1:B3,A1:A3,"a")': -4,
    'SUBSTITUTE(D3,"-","+",2)': "a-b+c", "WEEKDAY(C1,3)": 3, "WEEKDAY(C1,2)": 4, "WEEKDAY(C1)": 5, "VALUE(D2)": 0.5, 'SEARCH("b?c",D3)': 3,
  };
  const s = { name: "S", rows: [...rows, Object.keys(want).map((f) => ({ f }))] };
  work([s]);
  assert.deepEqual(Object.fromEntries(s.rows[3].map((c) => [c.f, c.v ?? c.err])), want);
});

test("a sum over a changed range is right, and Excel is told to take it", async () => {
  const rows = [["a", 3, "x"], ["bb", 10, "y"], ["a", -4, "x"]].map((r) => r.map((v) => ({ v })));
  const want = {
    "SUM(IF(B1:B3>2,1,0))": 2, "SUM(ABS(B1:B3))": 17, 'MAX(IF(A1:A3="a",B1:B3))': 3, "SUM(B1:B3/2)": 4.5, 'INDEX(C1:C3,MATCH(1,(A1:A3="bb")*(B1:B3=10),0))': "y", "SUM(IFERROR(A1:A3*1,1))": 3,
    "SUMPRODUCT(LEN(A1:A3))": 4, "SUMPRODUCT(1/COUNTIF(A1:A3,A1:A3))": 2, 'SUM(COUNTIF(A1:A3,{"a","bb"}))': 3, "SUM(LARGE(B1:B3,{1,2}))": 13, 'SUMIF(A1:A3,"a",B1)': -1, "0.1+0.2=0.3": true, "RANK(99,B1:B3)": "#N/A",
  };
  const s = { name: "S", rows: [...rows, Object.keys(want).map((f) => ({ f }))] };
  work([s]);
  assert.deepEqual(Object.fromEntries(s.rows[3].map((c) => [c.f, c.v ?? c.err])), want);
  const { asArray } = await import("../src/office/sums.js");
  assert.deepEqual(Object.keys(want).map(asArray), [true, true, true, true, true, true, ...Array(7).fill(false)]);
  await go("write_file", { path: "marks.xlsx", content: "Cost\n3\n10\n=SUM(IF(A2:A3>2,1,0))\n=SUM(A2:A3)" });
  const xml = unzip(fs.readFileSync(at("marks.xlsx")))["xl/worksheets/sheet1.xml"]();
  assert.match(xml, /<f t="array" ref="A4">SUM\(IF/);
  assert.match(xml, /<f>SUM\(A2:A3\)<\/f>/);
});

test("counting every line of a long list against all others doesn't hold mun up", () => {
  const s = { name: "S", rows: Array.from({ length: 20000 }, (_, i) => [{ v: `n${i}` }]) };
  s.rows[0][1] = { f: "SUMPRODUCT(1/COUNTIF(A1:A20000,A1:A20000))" };
  const from = Date.now();
  work([s]);
  assert.ok(Date.now() - from < 3000);
  assert.equal(s.rows[0][1].none, true);
});

test("newer functions get the mark Excel looks for, and lose it again", async () => {
  const { fromFile, toFile } = await import("../src/office/sums.js");
  const f = 'DAYS(B1,A1)+RANK.EQ(A1,A:A)+SUM(A1)&"XOR("';
  assert.equal(toFile(f), '_xlfn.DAYS(B1,A1)+_xlfn.RANK.EQ(A1,A:A)+SUM(A1)&"XOR("');
  assert.equal(fromFile(toFile(f)), f);
  assert.equal(toFile("SORT(FILTER(A1:A9,A1:A9>1))"), "_xlfn._xlws.SORT(_xlfn._xlws.FILTER(A1:A9,A1:A9>1))");
});

const X = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const book = (cells, styles) => ({
  "xl/workbook.xml": `<workbook xmlns="${X}" xmlns:r="r"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets></workbook>`,
  "xl/_rels/workbook.xml.rels": '<Relationships><Relationship Id="rId1" Type="x/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="x/styles" Target="styles.xml"/></Relationships>',
  "xl/styles.xml": `<styleSheet xmlns="${X}"><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="22"/></cellXfs></styleSheet>`,
  "xl/worksheets/sheet1.xml": `<worksheet xmlns="${X}"><sheetData>${cells}</sheetData></worksheet>`,
});

test("a formula with a table's name doesn't stop a change to another one", async () => {
  put("table.xlsx", book('<row r="1"><c r="A1"><v>2</v></c><c r="B1"><f>SUM(Sales[Total])</f><v>7</v></c><c r="C1"><f>A1*2</f><v>4</v></c></row>'));
  await go("edit_file", { path: "table.xlsx", old: "=A1*2 → 4", new: "=A1*3" });
  assert.match(await says("read_file", { path: "table.xlsx" }), /=SUM\(Sales\[Total\]\)[^,]*,=A1\*3 → 6/);
  await assert.rejects(go("edit_file", { path: "table.xlsx", old: "=A1*3 → 6", new: "=A1*(3" }), /nothing was written: C1 =A1\*\(3/);
});

test("a time, an error and far columns in a sheet from Excel are told", async () => {
  put("odd.xlsx", book('<row r="1"><c r="A1" s="1"><v>46056.604166666664</v></c><c r="B1" t="e"><v>#N/A</v></c><c r="ALN1"><v>5</v></c></row>'));
  const text = await says("read_file", { path: "odd.xlsx" });
  assert.match(text, /^2026-02-03 14:30,"#N\/A"$/m);
  assert.match(text, /\(2 more columns\)/);
  await go("edit_file", { path: "odd.xlsx", old: '2026-02-03 14:30,"#N/A"', new: '2026-02-04 14:30,"#N/A"' });
  const xml = unzip(fs.readFileSync(at("odd.xlsx")))["xl/worksheets/sheet1.xml"]();
  assert.match(xml, /<c r="B1" t="e"><v>#N\/A<\/v><\/c><c r="ALN1"><v>5<\/v><\/c>/);
});

test("new text in a Word file keeps its look, and a heading stays the only one", async () => {
  put("plan.docx", { "word/styles.xml": `<w:styles xmlns:w="${W}"><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style></w:styles>`, ...foreign('<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Plan</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>one</w:t></w:r><w:r><w:br/></w:r><w:r><w:t>two</w:t></w:r></w:p></w:tc></w:tr></w:tbl>') });
  await go("edit_file", { path: "plan.docx", old: "Plan", new: "Plan\n\nWe go **now** and *fast*." });
  await go("edit_file", { path: "plan.docx", old: "one", new: "uno" });
  const text = await says("read_file", { path: "plan.docx" });
  assert.match(text, /^# Plan\n\nWe go \*\*now\*\* and \*fast\*\.\n/);
  const xml = unzip(fs.readFileSync(at("plan.docx")))["word/document.xml"]();
  assert.equal(xml.match(/Heading1/g).length, 1);
  assert.match(xml, /<w:t[^>]*>uno<\/w:t>/);
});

test("a file that's open in another program is told", async () => {
  await go("write_file", { path: "open.docx", content: "One.\n\nTwo." });
  for (const mark of ["~$en.docx", "~$open.docx", ".~lock.open.docx#"]) {
    fs.writeFileSync(at(mark), "");
    assert.match(await says("write_file", { path: "open.docx", content: `One ${mark}.\n\nTwo.` }), /open\.docx looks open in another program, .* Tell the user/);
    fs.rmSync(at(mark));
  }
  assert.doesNotMatch(await says("edit_file", { path: "open.docx", old: "Two", new: "Three" }), /looks open/);
});

test("Windows won't change a file that's open, and mun says why", { skip: process.platform !== "win32" && "only Windows locks it" }, async () => {
  await go("write_file", { path: "kept.docx", content: "One." });
  const ps = spawn("powershell.exe", ["-NoProfile", "-Command", `$f = [IO.File]::Open('${at("kept.docx")}', 'Open', 'ReadWrite', 'Read'); 'open'; Start-Sleep 60`]);
  await once(ps.stdout, "data");
  await assert.rejects(go("edit_file", { path: "kept.docx", old: "One", new: "Two" }), /kept\.docx is open in another program, so it can't be changed now/);
  ps.kill();
  await once(ps, "close");
});

test("a file with a password says so", async () => {
  fs.writeFileSync(at("locked.xlsx"), Buffer.concat([Buffer.from("d0cf11e0a1b11ae1", "hex"), Buffer.alloc(600), Buffer.from("EncryptedPackage", "utf16le"), Buffer.alloc(600)]));
  await assert.rejects(go("read_file", { path: "locked.xlsx" }), /This file has a password, so mun can't open it/);
});

test("the notes of slides from elsewhere can't be changed, and mun says it's the notes", async () => {
  await go("write_file", { path: "talk2.pptx", content: "# Plants\n\n- Water them\n\nNotes: Ask who has one." });
  const files = Object.fromEntries(Object.entries(unzip(fs.readFileSync(at("talk2.pptx")))).map(([n, f]) => [n, f()]));
  for (const n of ["docProps/app.xml", "docProps/core.xml"]) files[n] = files[n].toString().replaceAll(/mun/g, "other");
  put("talk2.pptx", files);
  await assert.rejects(go("edit_file", { path: "talk2.pptx", old: "Ask who", new: "Say who" }), /mun can't change the notes of talk2\.pptx/);
  await go("edit_file", { path: "talk2.pptx", old: "Water them", new: "Feed them" });
  assert.match(await says("read_file", { path: "talk2.pptx" }), /- Feed them[^]*Notes: Ask who has one\./);
});

test("a picture only comes from the agent's own folder", async () => {
  fs.writeFileSync(path.join(process.env.MUN_HOME, "out.png"), pic);
  fs.symlinkSync(path.join(process.env.MUN_HOME, "out.png"), at("link.png"));
  fs.writeFileSync(at("fake.png"), "not a picture at all, just some words in a file");
  const bare = async (src, ctx) => {
    const { output } = await go("write_file", { path: "p.docx", content: `Hi\n\n![x](${src})` }, ctx);
    assert.ok(output.includes(`Left out ${src}, since`), output);
    assert.deepEqual(Object.keys(unzip(fs.readFileSync(at("p.docx")))).filter((n) => n.includes("media/")), [], src);
  };
  for (const src of ["../out.png", path.join(process.env.MUN_HOME, "out.png"), "link.png", "fake.png", "https://example.org/a.png", "file:///etc/passwd"]) await bare(src);
  await bare("logo.png", { shut: (f) => f === "logo.png" });
});

test("the old kinds are pointed at the new ones", async () => {
  await assert.rejects(go("write_file", { path: "a.doc", content: "x" }), /mun makes \.docx files, so name it a\.docx/);
  await assert.rejects(go("write_file", { path: "a.pdf", content: "x" }), /only writes text/);
});

test("only the talk about documents costs a local model the extra words", () => {
  const t = withDocs(tools.find((t) => t.name === "write_file"));
  assert.match(t.description, /\.docx, \.pptx or \.xlsx/);
  assert.ok(t.description.length < 760);
  assert.doesNotMatch(withDocs(tools.find((t) => t.name === "write_file"), true).description, /navy/);
  assert.match(withDocs(tools.find((t) => t.name === "run_command"), true).description, /write_file makes them/);
  assert.equal(withDocs(tools.find((t) => t.name === "run_command")).description, tools.find((t) => t.name === "run_command").description);
});

test("plain text with the name of a sheet says so", async () => {
  fs.writeFileSync(at("fake.xlsx"), "a,b\n1,2\n");
  await assert.rejects(go("read_file", { path: "fake.xlsx" }), /fake\.xlsx has plain text in it, so Excel can't open it\. Make it again with write_file\./);
});

test("an attacking file is turned away fast and mun stays up", async () => {
  const doc = (xml) => zip({ "word/document.xml": xml });
  const slow = [`<a>${"<!--".repeat(2e6)}`, `${"<a>".repeat(5e5)}`, `<a ${"b".repeat(3e6)}>`, `<a ${'b="'.repeat(1e6)}>`, "<a", "", "<!DOCTYPE a [<!ENTITY b 'c'>]><a>&b;</a>"];
  for (const xml of slow) {
    const from = Date.now();
    await assert.rejects(docs.draw("x.docx", doc(xml)), /damaged|too big|too long/);
    assert.ok(Date.now() - from < 6000, xml.slice(0, 20));
  }
  await assert.rejects(docs.draw("x.xlsx", Buffer.from("PK nothing")), /damaged/);
  assert.match((await docs.draw("ok.docx", doc(`<w:document xmlns:w="${W}"><w:body><w:p><w:r><w:t>still here</w:t></w:r></w:p></w:body></w:document>`))).html, /still here/);
});

test("nothing from a document gets out of its place in the preview", () => {
  const bad = `"><script>x</script><img src=x onerror=y>`;
  const e = bad.replace(/</g, "&lt;").replace(/"/g, "&quot;");
  const { html } = draw("Word", zip(foreign(`<w:p><w:pPr><w:jc w:val="${e}"/></w:pPr><w:r><w:rPr><w:color w:val="${e}"/></w:rPr><w:t>${e}</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:tcPr><w:shd w:fill="${e}"/></w:tcPr><w:p/></w:tc></w:tr></w:tbl>`)));
  assert.ok(!/<script|<img|onerror=y>/.test(html.replaceAll("&lt;", "")) || !/<(script|img)/.test(html));
  const sheets = fromText(`${"a,b"}\n"${bad.replaceAll('"', '""')}",=1/0`);
  finish(sheets);
  assert.doesNotMatch(draw("Excel", sheetOf(sheets)).html, /<(script|img)/);
});

test("the same text gives the same file, and the stamp notices any change", async () => {
  const a = await docs.make("a.docx", report, () => pic);
  const b = await docs.make("a.docx", report, () => pic);
  assert.ok(a.data.equals(b.data));
  assert.equal(await docs.made(a.data), true);
  const parts = Object.fromEntries(Object.entries(unzip(a.data)).map(([n, p]) => [n, p.bytes()]));
  assert.equal(await docs.made(zip(parts)), true);
  parts["word/styles.xml"] = Buffer.from(String(parts["word/styles.xml"]).replace("Arial", "Times"));
  assert.equal(await docs.made(zip(parts)), false);
});

test("every file opens in LibreOffice", { skip: spawnSync("soffice", ["--version"]).status !== 0 && "no LibreOffice here" }, () => {
  const out = fs.mkdtempSync(path.join(process.env.MUN_HOME, "pdf-"));
  execFileSync("soffice", ["--headless", `-env:UserInstallation=file://${out}/lo`, "--convert-to", "pdf", "--outdir", out, at("report.docx"), at("deck.pptx"), at("sales.xlsx")], { stdio: "ignore", timeout: 90000 });
  for (const f of ["report", "deck", "sales"]) assert.ok(fs.statSync(path.join(out, `${f}.pdf`)).size > 3000, f);
});

test("text turned to blocks and back stays the same", () => {
  for (const s of ["a\nb", "- x\n- y", "# h\n\ntext", "**b** and *i* and ***both***", "2 * 3 * 4", "a_b_c", "\\# not a heading", "x \\*y\\* z"]) assert.equal(mark(blocks(s)), s);
  assert.equal(parse("<a>&lt;&#65;&amp;</a>").kids[0].text, "<A&");
});
