import { parse, attr, kid, kids, all, has, esc } from "./xml.js";
import { join, plain } from "./text.js";
import { look, fit } from "./pics.js";
import { top, NS, rels, pack, links, theme, pale, deep, COLOR, FONT } from "./parts.js";

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const INK = "1F2328";
const letter = ["US", "CA", "MX", "PH", "CO", "CL", "VE"];
const inch = 914400;

function paper() {
  const lang = Intl.DateTimeFormat().resolvedOptions().locale;
  return letter.includes(new Intl.Locale(lang).maximize().region) ? [12240, 15840] : [11906, 16838];
}

const props = (r) => {
  const p = [r.code && '<w:rStyle w:val="Code"/>', r.link && '<w:rStyle w:val="Hyperlink"/>', r.b && "<w:b/>", r.i && "<w:i/>", r.x && "<w:strike/>", r.u && '<w:u w:val="single"/>'].filter(Boolean).join("");
  return p && `<w:rPr>${p}</w:rPr>`;
};
const words = (s) => s.split("\n").map((l) => l.split("\t").map((t) => t && `<w:t xml:space="preserve">${esc(t)}</w:t>`).join("<w:tab/>")).join("<w:br/>");

export function write(blocks, { color = COLOR, font = FONT, pics = {} } = {}) {
  const [wide, tall] = paper();
  const room = wide - 2880;
  const files = {};
  const list = [["rId1", "styles", "styles.xml"], ["rId2", "numbering", "numbering.xml"], ["rId3", "settings", "settings.xml"], ["rId4", "theme", "theme/theme1.xml"]];
  const add = (type, to, out) => {
    const old = list.find((l) => l[1] === type && l[2] === to);
    if (old) return old[0];
    list.push([`rId${list.length + 1}`, type, to, out]);
    return list.at(-1)[0];
  };
  const run = (r) => {
    const body = `<w:r>${props(r)}${words(r.s)}</w:r>`;
    return r.link ? `<w:hyperlink r:id="${add("hyperlink", r.link, true)}">${body}</w:hyperlink>` : body;
  };
  const para = (runs, style, more = "") => `<w:p>${style || more ? `<w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ""}${more}</w:pPr>` : ""}${runs.map(run).join("")}</w:p>`;
  const heads = blocks.filter((b) => b.t === "h" && b.n === 1);
  const titled = heads.length === 1 && blocks[0] === heads[0];
  const nums = [];
  const counts = [];
  let n = 0;
  let last;
  const body = blocks.map((b, i) => {
    const was = last;
    last = b;
    if (b.t === "h") return para(b.runs, titled ? (b === heads[0] ? "Title" : `Heading${Math.min(b.n - 1, 4)}`) : `Heading${Math.min(b.n, 4)}`);
    if (b.t === "quote") return para(b.runs, "Quote");
    if (b.t === "code") return b.text.split("\n").map((l) => para([{ s: l || " " }], "CodeBlock")).join("");
    if (b.t === "hr") return '<w:p><w:pPr><w:pStyle w:val="Rule"/></w:pPr></w:p>';
    if (b.t === "page") return '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
    if (b.t === "li") {
      if (was?.t !== "li") counts.length = 0;
      counts.length = Math.min(counts.length, b.n + 1);
      if (b.num && (counts[b.n] === undefined || b.num === 1)) {
        nums.push({ deep: b.n, from: b.num });
        counts[b.n] = nums.length + 1;
      }
      return para(b.runs, "ListParagraph", `<w:numPr><w:ilvl w:val="${b.n}"/><w:numId w:val="${b.num ? counts[b.n] : 1}"/></w:numPr>${blocks[i + 1]?.t === "li" ? "" : '<w:spacing w:after="180"/>'}`);
    }
    if (b.t === "img") {
      const data = pics[b.src];
      const pic = look(data);
      const name = `media/image${Object.keys(pics).indexOf(b.src) + 1}.${pic.ext}`;
      files[`word/${name}`] = data;
      const box = fit(pic, Math.min((room / 1440) * inch, (pic.turned % 180 ? pic.h : pic.w) * 9525), 7 * inch);
      const [w, h] = [Math.round(pic.w * box.k), Math.round(pic.h * box.k)];
      n++;
      return `<w:p><w:pPr><w:pStyle w:val="Picture"/></w:pPr><w:r><w:drawing><wp:inline><wp:extent cx="${w}" cy="${h}"/><wp:docPr id="${n}" name="Picture ${n}" descr="${esc(b.alt)}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${n}" name="${esc(b.src.split(/[\\/]/).pop())}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${add("image", name)}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm${pic.turned ? ` rot="${pic.turned * 60000}"` : ""}><a:off x="0" y="0"/><a:ext cx="${w}" cy="${h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
    }
    if (b.t === "table") {
      const cols = spread(b.rows, room);
      const side = (i) => (b.align?.[i] ? `<w:jc w:val="${b.align[i] === "right" ? "right" : "center"}"/>` : "");
      const row = (r, k) => `<w:tr><w:trPr><w:cantSplit/>${k ? "" : "<w:tblHeader/>"}</w:trPr>${r.map((c, i) => `<w:tc><w:tcPr><w:tcW w:w="${cols[i]}" w:type="dxa"/></w:tcPr>${para(c, "TableText", side(i))}</w:tc>`).join("")}</w:tr>`;
      return `<w:tbl><w:tblPr><w:tblStyle w:val="Grid"/><w:tblW w:w="${cols.reduce((x, y) => x + y, 0)}" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblLook w:val="0420" w:firstRow="1" w:lastRow="0" w:firstColumn="0" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/></w:tblPr><w:tblGrid>${cols.map((c) => `<w:gridCol w:w="${c}"/>`).join("")}</w:tblGrid>${b.rows.map(row).join("")}</w:tbl>${blocks[i + 1] && blocks[i + 1].t !== "table" ? "" : "<w:p/>"}${blocks[i + 1] ? '<w:p><w:pPr><w:pStyle w:val="Gap"/></w:pPr></w:p>' : ""}`;
    }
    return para(b.runs);
  }).join("");
  const long = blocks.reduce((k, b) => k + (b.rows ? b.rows.length * 90 : plain(b.runs || [{ s: b.text || "" }]).length + 60), 0) > 3500 || blocks.some((b) => b.t === "page");
  const foot = long && add("footer", "footer1.xml");
  const ns = `xmlns:w="${W}" xmlns:r="${NS.r}" xmlns:a="${NS.a}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"`;
  const level = (i, fmt, text, face) => `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${(i + 1) * 360 + 72}" w:hanging="360"/></w:pPr>${face ? `<w:rPr><w:rFonts w:ascii="${face}" w:hAnsi="${face}" w:hint="default"/></w:rPr>` : ""}</w:lvl>`;
  const five = [0, 1, 2, 3, 4];
  Object.assign(files, {
    "word/document.xml": `${top}<w:document ${ns}><w:body>${body}<w:sectPr>${foot ? `<w:footerReference w:type="default" r:id="${foot}"/>` : ""}<w:pgSz w:w="${wide}" w:h="${tall}"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1300" w:left="1440" w:header="720" w:footer="600" w:gutter="0"/></w:sectPr></w:body></w:document>`,
    "word/styles.xml": styles(color, font),
    "word/numbering.xml": `${top}<w:numbering xmlns:w="${W}"><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${five.map((i) => level(i, "bullet", i % 2 ? "–" : "•", FONT)).join("")}</w:abstractNum><w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="multilevel"/>${five.map((i) => level(i, ["decimal", "lowerLetter", "lowerRoman"][i % 3], `%${i + 1}.`)).join("")}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>${nums.map((x, i) => `<w:num w:numId="${i + 2}"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="${x.deep}"><w:startOverride w:val="${x.from}"/></w:lvlOverride></w:num>`).join("")}</w:numbering>`,
    "word/settings.xml": `${top}<w:settings xmlns:w="${W}"><w:zoom w:percent="100"/><w:defaultTabStop w:val="720"/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`,
    "word/theme/theme1.xml": theme(color, font),
  });
  if (foot) files["word/footer1.xml"] = `${top}<w:ftr ${ns}><w:p><w:pPr><w:pStyle w:val="Footer"/></w:pPr><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p></w:ftr>`;
  files["word/_rels/document.xml.rels"] = rels(list);
  return pack("word/document.xml", files, blocks.find((b) => b.t === "h") ? plain(blocks.find((b) => b.t === "h").runs) : "");
}

function spread(rows, room) {
  const wide = rows[0].map((_, i) => rows.slice(0, 60).map((r) => plain(r[i])));
  const need = wide.map((c) => Math.max(4, ...c.map((s) => Math.max(...s.split(/\s+/).map((w) => Math.min(w.length, 18))))) * 120 + 220);
  const want = wide.map((c, i) => Math.max(need[i], Math.min(45, Math.max(...c.map((s) => s.length))) * 115 + 220));
  const sum = (l) => l.reduce((a, b) => a + b, 0);
  const k = sum(want) <= room ? room / sum(want) : 0;
  if (k) return want.map((w) => Math.floor(w * Math.min(k, 1.6)));
  const free = Math.max(0, room - sum(need));
  const more = sum(want) - sum(need) || 1;
  const cut = Math.min(1, room / sum(need));
  return need.map((n, i) => Math.floor(n * cut + ((want[i] - n) / more) * free));
}

function styles(color, font) {
  const p = (id, name, ppr, rpr, more = "") => `<w:style w:type="paragraph" w:styleId="${id}"${/^(CodeBlock|Rule|Picture|TableText|Gap)$/.test(id) ? ' w:customStyle="1"' : ""}><w:name w:val="${name}"/><w:basedOn w:val="Normal"/>${/^(Title|Heading)/.test(id) ? '<w:next w:val="Normal"/>' : ""}${more}<w:qFormat/><w:pPr>${ppr}</w:pPr>${rpr ? `<w:rPr>${rpr}</w:rPr>` : ""}</w:style>`;
  const gap = (a, b, l = "") => `<w:spacing w:before="${a}" w:after="${b}"${l}/>`;
  const size = (n) => `<w:sz w:val="${n}"/><w:szCs w:val="${n}"/>`;
  const ink = deep(color, 0.25);
  const h = (n, a, b, sz, c) => p(`Heading${n}`, `heading ${n}`, `<w:keepNext/><w:keepLines/>${gap(a, b, ' w:line="252" w:lineRule="auto"')}<w:outlineLvl w:val="${n - 1}"/>`, `<w:b/><w:color w:val="${c}"/>${size(sz)}`);
  const edge = (k, c = "D0D7DE") => `<w:${k} w:val="single" w:sz="4" w:space="0" w:color="${c}"/>`;
  const code = '<w:rFonts w:ascii="Courier New" w:hAnsi="Courier New" w:cs="Courier New"/>';
  return `${top}<w:styles xmlns:w="${W}"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${esc(font)}" w:hAnsi="${esc(font)}" w:cs="${esc(font)}" w:eastAsia="${esc(font)}"/><w:color w:val="${INK}"/>${size(22)}</w:rPr></w:rPrDefault><w:pPrDefault><w:pPr>${gap(0, 160, ' w:line="283" w:lineRule="auto"')}</w:pPr></w:pPrDefault></w:docDefaults>`
    + '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style><w:style w:type="character" w:default="1" w:styleId="DefaultParagraphFont"><w:name w:val="Default Paragraph Font"/></w:style><w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>'
    + p("Title", "Title", `<w:keepNext/>${gap(0, 240, ' w:line="240" w:lineRule="auto"')}`, `<w:b/><w:color w:val="${INK}"/><w:spacing w:val="-8"/>${size(52)}`)
    + h(1, 360, 120, 32, ink) + h(2, 280, 80, 26, INK) + h(3, 220, 60, 23, INK) + h(4, 200, 40, 22, "57606A")
    + p("ListParagraph", "List Paragraph", '<w:spacing w:after="80"/>')
    + p("Quote", "Quote", `<w:pBdr><w:left w:val="single" w:sz="18" w:space="12" w:color="${pale(color, 0.45)}"/></w:pBdr>${gap(80, 200)}<w:ind w:left="300"/>`, '<w:color w:val="57606A"/>')
    + p("CodeBlock", "Code Block", `<w:shd w:val="clear" w:color="auto" w:fill="F3F4F6"/>${gap(0, 0, ' w:line="250" w:lineRule="auto"')}<w:ind w:left="120" w:right="120"/>`, `${code}${size(19)}`)
    + p("Rule", "Rule", `<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="D0D7DE"/></w:pBdr>${gap(0, 240)}`)
    + p("Picture", "Picture", `<w:keepLines/>${gap(120, 200, ' w:line="240" w:lineRule="auto"')}`)
    + p("TableText", "Table Text", gap(50, 50, ' w:line="250" w:lineRule="auto"'), size(20))
    + p("Gap", "Gap", gap(0, 0, ' w:line="200" w:lineRule="exact"'), size(8))
    + p("Footer", "footer", '<w:spacing w:after="0"/><w:jc w:val="center"/>', `<w:color w:val="57606A"/>${size(18)}`)
    + `<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="${ink}"/><w:u w:val="single"/></w:rPr></w:style><w:style w:type="character" w:customStyle="1" w:styleId="Code"><w:name w:val="Code"/><w:rPr>${code}<w:shd w:val="clear" w:color="auto" w:fill="F3F4F6"/></w:rPr></w:style>`
    + `<w:style w:type="table" w:customStyle="1" w:styleId="Grid"><w:name w:val="Grid"/><w:basedOn w:val="TableNormal"/><w:tblPr><w:tblStyleRowBandSize w:val="1"/><w:tblBorders>${edge("top")}${edge("bottom")}${edge("insideH")}</w:tblBorders><w:tblCellMar><w:left w:w="110" w:type="dxa"/><w:right w:w="110" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblStylePr w:type="firstRow"><w:rPr><w:b/><w:color w:val="${ink}"/></w:rPr><w:tcPr><w:tcBorders>${edge("bottom", pale(color, 0.3)).replace('sz="4"', 'sz="8"')}</w:tcBorders><w:shd w:val="clear" w:color="auto" w:fill="${pale(color)}"/></w:tcPr></w:tblStylePr></w:style></w:styles>`;
}

// reading
function known(parts) {
  const out = { styles: {}, nums: {} };
  for (const s of parts["word/styles.xml"] ? kids(kid(parse(parts["word/styles.xml"]()), "styles"), "style") : []) {
    const name = attr(kid(s, "name"), "val") || "";
    // Google Docs leaves the level out, and Word goes by the name then
    const deep = Number(attr(kid(s, "pPr", "outlineLvl"), "val") ?? /^heading ([1-9])$/i.exec(name)?.[1] - 1);
    out.styles[attr(s, "styleId")] = { name: name.toLowerCase(), on: attr(kid(s, "basedOn"), "val"), deep: Number.isNaN(deep) ? undefined : deep, num: kid(s, "pPr", "numPr"), look: look2(kid(s, "rPr")), side: attr(kid(s, "pPr", "jc"), "val") };
  }
  const num = parts["word/numbering.xml"] && kid(parse(parts["word/numbering.xml"]()), "numbering");
  const forms = Object.fromEntries(kids(num, "abstractNum").map((a) => [attr(a, "abstractNumId"), kids(a, "lvl").map((l) => ({ fmt: attr(kid(l, "numFmt"), "val"), from: Number(attr(kid(l, "start"), "val")) || 1 }))]));
  for (const x of kids(num, "num")) {
    const own = Object.fromEntries(kids(x, "lvlOverride").map((o) => [attr(o, "ilvl"), Number(attr(kid(o, "startOverride"), "val")) || 0]));
    out.nums[attr(x, "numId")] = (forms[attr(kid(x, "abstractNumId"), "val")] || []).map((l, i) => ({ ...l, from: own[i] || l.from }));
  }
  return out;
}

const hex = (v) => (/^[\da-f]{6}$/i.test(v || "") ? v : undefined);
const look2 = (p) => ({ color: hex(attr(kid(p, "color"), "val")), size: Number(attr(kid(p, "sz"), "val")) / 2 || undefined, b: has(p, "b") ? 1 : undefined });

function chain(know, id) {
  const out = [];
  for (let s = know.styles[id]; s && out.length < 12; s = know.styles[s.on]) out.push(s);
  return out;
}

export function read(parts) {
  const name = "word/document.xml";
  if (!parts[name]) throw new Error("This file is damaged.");
  const xml = parts[name]();
  const know = known(parts);
  const rel = links(parts, name);
  const counts = {};
  const pics = {};
  const out = [];

  const runsIn = (el, on, list, pics) => {
    for (const k of el.kids) {
      if (k.name === "r") {
        const p = kid(k, "rPr");
        const style = attr(kid(p, "rStyle"), "val");
        const l = look2(p);
        const u = attr(kid(p, "u"), "val");
        const now = { ...on, b: has(p, "b") ? 1 : 0, i: has(p, "i") ? 1 : 0, x: has(p, "strike") ? 1 : 0, u: u && u !== "none" ? 1 : 0, code: /^code$/i.test(style || "") ? 1 : 0, color: l.color, size: l.size };
        for (const t of k.kids) {
          if (t.name === "t") list.push({ s: t.text, ...now, node: t });
          else if (t.name === "tab") list.push({ s: "\t", ...now });
          else if (t.name === "br" && attr(t, "type") === "page") list.push({ s: "", page: 1 });
          else if (["br", "cr"].includes(t.name)) list.push({ s: "\n", ...now });
          else if (t.name === "noBreakHyphen") list.push({ s: "-", ...now });
          else if (["drawing", "pict", "object", "AlternateContent"].includes(t.name)) pics.push(t);
        }
      } else if (k.name === "hyperlink") {
        const to = rel[attr(k, "id")];
        runsIn(k, { ...on, link: to?.out && /^(https?:|mailto:)/i.test(to.to) ? to.to : undefined }, list, pics);
      } else if (["ins", "smartTag", "sdt", "sdtContent", "fldSimple", "moveTo"].includes(k.name)) runsIn(k, on, list, pics);
    }
    return list;
  };

  const para = (p) => {
    const pp = kid(p, "pPr");
    const id = attr(kid(pp, "pStyle"), "val");
    const line = chain(know, id);
    const drawn = [];
    const raw = runsIn(p, {}, [], drawn);
    const runs = raw.filter((r) => r.s);
    const side = attr(kid(pp, "jc"), "val") || line.find((s) => s.side)?.side;
    const b = { t: "p", runs, el: p, side: { center: "center", right: "right", end: "right" }[side], look: { size: line.find((s) => s.look.size)?.look.size, color: line.find((s) => s.look.color)?.look.color, b: line.find((s) => s.look.b)?.look.b } };
    const names = line.map((s) => s.name);
    const own = Number(attr(kid(pp, "outlineLvl"), "val") ?? NaN);
    const deep = Number.isNaN(own) ? line.find((s) => s.deep !== undefined)?.deep : own;
    const numPr = kid(pp, "numPr") || line.find((s) => s.num)?.num;
    const numId = attr(kid(numPr, "numId"), "val");
    if (names.includes("title")) Object.assign(b, { t: "h", n: 0 });
    else if (deep >= 0 && deep < 6) Object.assign(b, { t: "h", n: deep + 1 });
    else if (numId && numId !== "0") {
      const n = Math.min(8, Number(attr(kid(numPr, "ilvl"), "val")) || 0);
      const lvl = know.nums[numId]?.[n];
      const c = (counts[numId] ||= []);
      c.length = Math.min(c.length, n + 1);
      c[n] = c[n] === undefined ? (lvl?.from ?? 1) : c[n] + 1;
      Object.assign(b, { t: "li", n: Math.min(n, 4), num: !lvl || ["bullet", "none"].includes(lvl.fmt) ? 0 : c[n] });
    } else if (names.some((n) => n.endsWith("quote"))) b.t = "quote";
    else if (names.includes("code block")) b.t = "code";
    else if (names[0] === "rule") b.t = "hr";
    else if (names[0] === "gap") b.t = "gap";
    return { b, page: raw.some((r) => r.page), drawn };
  };

  const walk = (el, out) => {
    for (const k of el.kids) {
      if (k.name === "p") {
        const { b, page, drawn } = para(k);
        if (page) out.push({ t: "page" });
        if (b.t === "code" && out.at(-1)?.t === "code") {
          out.at(-1).text += `\n${plain(b.runs)}`;
          continue;
        }
        if (b.t === "code") b.text = plain(b.runs);
        const shown = drawn.flatMap((d) => [...all(d, "blip")].map((x) => {
          const to = rel[attr(x, "embed")];
          const src = to && !to.out && parts[to.to] ? to.to : "";
          if (src) pics[src] ||= parts[src];
          const size = [...all(d, "extent")][0];
          return { t: "img", src, alt: attr([...all(d, "docPr")][0], "descr") || attr([...all(d, "docPr")][0], "name") || "", w: Number(attr(size, "cx")) / 9525 || 0 };
        }));
        if (b.t === "hr" || (b.t !== "gap" && (b.runs.length || !(shown.length || page)))) out.push(b);
        out.push(...shown);
      } else if (k.name === "tbl") {
        const rows = [];
        const lines = kids(k, "tr").slice(0, 5000);
        for (const tr of lines) {
          const row = [];
          for (const tc of kids(tr, "tc")) {
            const inner = [];
            walk(tc, inner);
            const runs = inner.flatMap((b, i) => [...(i && b.runs ? [{ s: "\n" }] : []), ...(b.runs || (b.rows || []).flat().flat())]);
            const fill = hex(attr(kid(tc, "tcPr", "shd"), "fill"));
            row.push(Object.assign(runs, { side: inner[0]?.side, fill, el: inner.length === 1 && inner[0].el }));
            for (let n = Math.min(60, Number(attr(kid(tc, "tcPr", "gridSpan"), "val")) || 1); n > 1; n--) row.push([]);
          }
          rows.push(row);
        }
        const wide = Math.max(1, ...rows.map((r) => r.length));
        for (const r of rows) while (r.length < wide) r.push([]);
        const made = attr(kid(k, "tblPr", "tblStyle"), "val");
        if (rows.length) out.push({ t: "table", rows, align: rows[0].map((_, i) => (rows.at(-1)[i].side === "right" ? "right" : rows.at(-1)[i].side === "center" ? "center" : "")), head: made === "Grid" || !!kid(k, "tblPr", "tblLook") });
      } else if (["sdt", "sdtContent", "ins", "customXml"].includes(k.name)) walk(k, out);
    }
    return out;
  };
  const body = kid(parse(xml), "document", "body");
  if (!body) throw new Error("This file is damaged.");
  walk(body, out);
  while (out.length && out.at(-1).t === "p" && !out.at(-1).runs.length) out.pop();
  const titled = out.some((b) => b.t === "h" && b.n === 0);
  for (const b of out) if (b.t === "h" && titled) b.n = Math.min(6, b.n + 1);
  return { kind: "word", blocks: out, pics, xml, name };
}
