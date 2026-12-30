import { parse, attr, kid, kids, all, esc } from "./xml.js";
import { blocks as split, mark, plain } from "./text.js";
import { look, fit } from "./pics.js";
import { top, NS, rels, pack, links, theme, pale, deep, light, COLOR, FONT } from "./parts.js";

const P = "http://schemas.openxmlformats.org/presentationml/2006/main";
const NSS = `xmlns:a="${NS.a}" xmlns:r="${NS.r}" xmlns:p="${P}"`;
const emu = (n) => Math.round(n * 914400);
const [W, H] = [13.333, 7.5];
const M = 0.8;
const ROOM = W - M * 2;
const HEAD = { x: M, y: 0.6, w: ROOM, h: 1 };
const BODY = { x: M, y: 1.95, w: ROOM, h: 4.75 };
const MONO = "Courier New";

// text
const number = /^\s*slide\s*\d+\s*(?:[:.–—-]\s*|$)(?:title(?: slide)?\s*[:–—-]\s*)?/i;
const clean = (runs) => {
  const m = number.exec(plain(runs));
  return m && plain(runs).length > m[0].length && runs[0].s.length >= m[0].length ? [{ ...runs[0], s: runs[0].s.slice(m[0].length) }, ...runs.slice(1)].filter((r) => r.s) : runs;
};
const label = /^\s*(?:slide\s*\d+\s*[:.–—-]?\s*)?title(?: slide)?\s*$/i;
const notes = /^\s*(?:[*_]{0,2})(?:speaker )?notes?(?:[*_]{0,2}):(?:[*_]{0,2})\s*/i;

export function fromText(text) {
  const list = split(text);
  const cut = list.some((b) => b.t === "hr");
  const out = [];
  let at = null;
  for (const b of list) {
    if (b.t === "hr" || b.t === "page") at = null;
    else if (!at || (!cut && b.t === "h" && b.n < 3)) out.push((at = { blocks: [b] }));
    else at.blocks.push(b);
  }
  return out.map((s, i) => {
    if (!i && s.blocks.filter((b) => b.t === "h").length > 1) s.blocks = s.blocks.filter((b) => b.t !== "h" || !label.test(plain(b.runs)));
    const h = s.blocks.findIndex((b) => b.t === "h");
    if (h === 0 || (h > 0 && s.blocks.slice(0, h).every((b) => b.t === "p" && number.test(plain(b.runs))))) {
      s.title = clean(s.blocks[h].runs);
      s.blocks.splice(0, h + 1);
    }
    for (const b of s.blocks) if (b.t === "h") b.runs = clean(b.runs);
    const n = s.blocks.findIndex((b) => ["p", "quote"].includes(b.t) && notes.test(plain(b.runs)));
    if (n >= 0) s.notes = s.blocks.splice(n).map((b) => (b.runs ? `${b.t === "li" ? "- " : ""}${plain(b.runs)}` : b.text || "")).join("\n").replace(notes, "").trim();
    const { blocks: l } = s;
    const words = l.every((b) => ["p", "h", "quote"].includes(b.t)) && l.reduce((k, b) => k + plain(b.runs).length, 0) < 220 && l.length < 4;
    const groups = [];
    for (const b of l) b.t === "h" ? groups.push([b]) : groups.at(-1)?.push(b);
    const text = (g) => g.length > 1 && g.every((b) => ["h", "p", "li"].includes(b.t));
    if (i === 0 && s.title && words) s.kind = "title";
    else if (s.title && !l.length) s.kind = "section";
    else if (l.length === 1 && l[0].t === "quote") s.kind = "quote";
    else if (l[0]?.t === "h" && groups.length > 1 && groups.length < 5 && groups.every(text)) Object.assign(s, { kind: "columns", groups });
    else s.kind = "text";
    return s;
  });
}

// size
const narrow = /[iljtfr.,:;'!|()[\] ]/;
const wide = (s, bold) => [...s].reduce((n, c) => n + (narrow.test(c) ? 0.3 : /[A-Zmw@%]/.test(c) ? 0.74 : c.charCodeAt(0) > 0x2e80 ? 1 : 0.54), 0) * (bold ? 1.06 : 1);

function tall(paras, size, w) {
  return paras.reduce((h, p, i) => {
    const pt = (p.size || 1) * size;
    const room = ((w - (p.li ? 0.32 * ((p.n || 0) + 1) : 0)) * 72) / pt;
    const lines = plain(p.runs).split("\n").reduce((n, l) => {
      let [k, at] = [1, 0];
      for (const word of l.split(/(?<= )/)) {
        const x = wide(word, p.bold);
        if (at && at + x > room) [k, at] = [k + 1, 0];
        k += Math.floor(x / room);
        at += x % room;
      }
      return n + k;
    }, 0);
    return h + (lines * pt * 1.22 + (i ? gapOf(p, size) : 0)) / 72;
  }, 0);
}
const gapOf = (p, size) => (p.li ? (p.n ? 0.25 : 0.5) : p.bold ? 0.9 : 0.6) * size;

function sized(paras, box, most, least = 12) {
  for (let s = most; s > least; s--) if (tall(paras, s, box.w) <= box.h) return s;
  return least;
}

const flow = (list) => list.flatMap((b) => (b.t === "code" ? b.text.split("\n").map((l) => ({ runs: [{ s: l || " ", code: 1 }], size: 0.8, tight: 1 })) : b.runs ? [{ runs: b.runs, li: b.t === "li", n: b.n && b.t === "li" ? b.n : 0, num: b.num, bold: b.t === "h", quote: b.t === "quote" }] : []));

// each slide as boxes in inches
function plan(s, pics, say) {
  const out = [];
  const title = s.title && { name: "Title", ph: "title", paras: [{ runs: s.title }] };
  if (s.kind === "title") {
    const paras = [{ runs: s.title }];
    const size = sized(paras, { w: ROOM - 1.2, h: 2.6 }, 54, 30);
    out.push({ ...title, ph: "ctrTitle", x: M, y: 1.5, w: ROOM - 1.2, h: 2.7, size });
    if (s.blocks.length) out.push({ name: "Subtitle", ph: "subTitle", x: M, y: 4.45, w: ROOM - 1.2, h: 1.6, paras: s.blocks.map((b) => ({ runs: b.runs })), size: 22 });
    return out;
  }
  if (s.kind === "section") return [{ ...title, x: M, y: 2.4, w: ROOM - 1.2, h: 2.4, size: sized([{ runs: s.title }], { w: ROOM - 1.2, h: 2.3 }, 44, 28), mid: 1 }];
  const box = { ...BODY };
  if (title) out.push({ ...title, ...HEAD, size: sized([{ runs: s.title, bold: 1 }], HEAD, 32, 20) });
  else Object.assign(box, { y: M, h: H - M * 2 });
  if (s.kind === "quote") return [...out, { name: "Quote", x: M + 0.4, y: box.y + 0.3, w: ROOM - 1.8, h: box.h - 1, paras: flow(s.blocks), size: sized(flow(s.blocks), { w: ROOM - 1.8, h: box.h - 1 }, 36, 18), mid: 1 }];
  if (s.kind === "columns") {
    const n = s.groups.length === 4 ? 2 : s.groups.length;
    const rows = Math.ceil(s.groups.length / n);
    const gap = 0.55;
    const w = (box.w - gap * (n - 1)) / n;
    const h = (box.h - 0.3 * (rows - 1)) / rows;
    const all = s.groups.map(flow);
    const size = Math.min(...all.map((p) => sized(p, { w, h }, rows > 1 ? 18 : 24)));
    if (all.some((p) => tall(p, size, w) > h * 1.03)) say("has more text than fits");
    return [...out, ...all.map((paras, i) => ({ name: `Column ${i + 1}`, x: box.x + (i % n) * (w + gap), y: box.y + Math.floor(i / n) * (h + 0.3), w, h, paras, size }))];
  }
  const shots = s.blocks.filter((b) => b.t === "img" && pics[b.src]);
  const tables = s.blocks.filter((b) => b.t === "table");
  const paras = flow(s.blocks);
  const text = { ...box };
  if (shots.length) {
    const own = { ...box };
    if (paras.length || tables.length) {
      text.w = box.w * 0.46;
      Object.assign(own, { x: box.x + box.w * 0.52, w: box.w * 0.48 });
    }
    const each = (own.h - 0.2 * (shots.length - 1)) / shots.length;
    shots.forEach((b, i) => {
      const { w, h } = fit(look(pics[b.src]), own.w, each);
      const k = fit(look(pics[b.src]), own.w * 1000, each * 1000);
      const [pw, ph] = w && h ? [k.w / 1000, k.h / 1000] : [w, h];
      out.push({ name: "Picture", pic: b.src, alt: b.alt, x: own.x + (own.w - pw) / 2, y: own.y + i * (each + 0.2) + (each - ph) / 2, w: pw, h: ph });
    });
  }
  if (tables.length) {
    const least = tables.reduce((n, t) => n + t.rows.length * 0.36, 0);
    const need = paras.length ? Math.min(Math.max(0.5, tall(paras, 18, text.w) + 0.15), Math.max(0.5, box.h - least)) : 0;
    let y = box.y + need;
    const room = (box.h - need - 0.2 * (tables.length - 1)) / tables.length;
    for (const t of tables) {
      const cols = widths(t.rows, text.w);
      const lines = (pt) => t.rows.map((r) => Math.max(...r.map((c, i) => tall([{ runs: c }], pt, cols[i] - 0.22))) + 0.16);
      let size = 18;
      while (size > 10 && lines(size).reduce((a, b) => a + b, 0) > room) size--;
      const h = lines(size);
      const sum = h.reduce((a, b) => a + b, 0);
      if (sum > room * 1.03) say(`has a table with ${t.rows.length} rows, more than fits`);
      const more = Math.min(1.35, Math.max(1, room / sum));
      out.push({ name: "Table", rows: t.rows, align: t.align, cols, tall: h.map((x) => x * more), size, x: text.x, y, w: text.w, h: sum * more });
      y += sum * more + 0.2;
    }
    text.h = need;
  }
  if (paras.length) {
    const size = sized(paras, text, tables.length ? 18 : shots.length ? 24 : 28);
    if (tall(paras, size, text.w) > text.h * 1.03) say("has more text than fits");
    out.splice(title ? 1 : 0, 0, { name: "Text", ph: tables.length || shots.length || !title ? undefined : "body", ...text, paras, size });
  }
  return out;
}

function widths(rows, room) {
  const want = rows[0].map((_, i) => Math.max(3, Math.min(34, Math.max(...rows.map((r) => wide(plain(r[i])))))) + 1.6);
  const sum = want.reduce((a, b) => a + b, 0);
  return want.map((w) => (w / sum) * room);
}

// writing
const fill = (c) => `<a:solidFill>${/^[\dA-F]{6}$/i.test(c) ? `<a:srgbClr val="${c}"/>` : `<a:schemeClr val="${c}"/>`}</a:solidFill>`;
const frame = (b, tag = "a:xfrm", rot = "") => `<${tag}${rot}><a:off x="${emu(b.x)}" y="${emu(b.y)}"/><a:ext cx="${emu(b.w)}" cy="${emu(b.h)}"/></${tag}>`;

export function write(slides, { color = COLOR, font = FONT, dark = false, pics = {} } = {}) {
  const files = {};
  const said = [];
  const night = dark ? "0F172A" : "";
  const front = dark ? night : deep(color, light(color) ? 0.45 : 0.2);
  const ink = "tx1";
  const soft = dark ? "94A3B8" : "57606A";
  const tone = dark ? pale(color, 0.45) : deep(color, 0.15);

  const words = (runs, size, on, link) => runs.flatMap((r) => r.s.split("\n").flatMap((l, i) => {
    const pr = `lang="en-US" sz="${Math.round(size * 100)}"${on.bold || r.b ? ' b="1"' : ""}${r.i ? ' i="1"' : ""}${r.u ? ' u="sng"' : ""}${r.x ? ' strike="sngStrike"' : ""} dirty="0"`;
    const inside = `${on.color ? fill(on.color) : ""}${r.code ? `<a:latin typeface="${MONO}"/><a:cs typeface="${MONO}"/>` : ""}${r.link ? `<a:hlinkClick r:id="${link(r.link)}"/>` : ""}`;
    return [...(i ? [`<a:br><a:rPr ${pr}/></a:br>`] : []), ...(l ? [`<a:r><a:rPr ${pr}${inside ? `>${inside}</a:rPr>` : "/>"}<a:t>${esc(l)}</a:t></a:r>`] : [])];
  })).join("");

  const text = (b, link, on = {}) => {
    const paras = b.paras.map((p, i) => {
      const size = b.size * (p.size || 1);
      const pad = 0.32 * (p.n + 1) + (p.num ? 0.16 : 0);
      const bullet = p.li ? `<a:buClr>${fill(tone).replace(/<\/?a:solidFill>/g, "")}</a:buClr>${p.num ? `<a:buFont typeface="+mj-lt"/><a:buAutoNum type="arabicPeriod"${p.num > 1 && !b.paras[i - 1]?.num ? ` startAt="${p.num}"` : ""}/>` : `<a:buFont typeface="Arial"/><a:buChar char="${p.n % 2 ? "–" : "•"}"/>`}` : "<a:buNone/>";
      const gap = i && !p.tight ? `<a:spcBef><a:spcPts val="${Math.round(gapOf(p, b.size) * 100)}"/></a:spcBef>` : "<a:spcBef><a:spcPts val=\"0\"/></a:spcBef>";
      return `<a:p><a:pPr marL="${p.li ? emu(pad) : 0}" indent="${p.li ? -emu(p.num ? 0.46 : 0.3) : 0}"${p.li && p.n ? ` lvl="${p.n}"` : ""}>${gap}${bullet}</a:pPr>${words(p.runs, size, { ...on, bold: p.bold || on.bold, color: p.bold && !on.bold ? tone : on.color }, link)}</a:p>`;
    });
    return `<p:txBody><a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" anchor="${b.mid ? "ctr" : b.ph === "ctrTitle" || b.ph === "title" ? "b" : "t"}"><a:normAutofit/></a:bodyPr><a:lstStyle/>${paras.join("") || "<a:p/>"}</p:txBody>`;
  };

  const images = new Map();
  slides.forEach((s, n) => {
    const own = [["rId1", "slideLayout", `../slideLayouts/slideLayout${{ title: 1, section: 4 }[s.kind] || (s.title && s.kind === "text" && !s.blocks.some((b) => ["img", "table"].includes(b.t)) ? 2 : 3)}.xml`]];
    const add = (type, to, out) => {
      const old = own.find((r) => r[1] === type && r[2] === to);
      if (old) return old[0];
      own.push([`rId${own.length + 1}`, type, to, out]);
      return own.at(-1)[0];
    };
    const link = (to) => add("hyperlink", to, true);
    const boxes = plan(s, pics, (what) => said.push(`slide ${n + 1} ${what}`));
    const body = boxes.map((b, i) => {
      const id = i + 2;
      if (b.pic) {
        const pic = look(pics[b.pic]);
        if (!images.has(b.pic)) {
          images.set(b.pic, `image${images.size + 1}.${pic.ext}`);
          files[`ppt/media/${images.get(b.pic)}`] = pics[b.pic];
        }
        const flat = pic.turned % 180 ? { x: b.x + (b.w - b.h) / 2, y: b.y + (b.h - b.w) / 2, w: b.h, h: b.w } : b;
        return `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="Picture ${id}" descr="${esc(b.alt)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${add("image", `../media/${images.get(b.pic)}`)}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${frame(flat, "a:xfrm", pic.turned ? ` rot="${pic.turned * 60000}"` : "")}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
      }
      if (b.rows) {
        const edge = (k, c, w) => `<a:${k} w="${w}">${c ? fill(c) : "<a:noFill/>"}</a:${k}>`;
        const line = dark ? "334155" : "D0D7DE";
        const cell = (c, r, i) => `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p>${b.align?.[i] ? `<a:pPr algn="${b.align[i] === "right" ? "r" : "ctr"}"/>` : ""}${words(c, b.size, { bold: !r, color: r ? ink : tone }, link)}<a:endParaRPr lang="en-US" sz="${b.size * 100}"/></a:p></a:txBody><a:tcPr marL="100000" marR="100000" marT="60000" marB="60000" anchor="ctr">${edge("lnL", "", 0)}${edge("lnR", "", 0)}${edge("lnT", "", 0)}${edge("lnB", r ? line : tone, r ? 6350 : 15875)}${r ? "<a:noFill/>" : fill(dark ? "1E293B" : pale(color))}</a:tcPr></a:tc>`;
        return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="Table ${id}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>${frame(b, "p:xfrm")}<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1"/><a:tblGrid>${b.cols.map((w) => `<a:gridCol w="${emu(w)}"/>`).join("")}</a:tblGrid>${b.rows.map((r, k) => `<a:tr h="${emu(b.tall[k])}">${r.map((c, i) => cell(c, k, i)).join("")}</a:tr>`).join("")}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
      }
      const on = s.kind === "title" ? { bold: b.ph === "ctrTitle", color: b.ph === "ctrTitle" ? "FFFFFF" : pale(color, 0.82) } : { bold: b.ph === "title", color: ink };
      const ph = b.ph ? `<p:ph type="${b.ph}"${{ subTitle: ' idx="1"', body: ' idx="1"' }[b.ph] || ""}/>` : "";
      return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${b.name}"/><p:cNvSpPr${ph ? "><a:spLocks noGrp=\"1\"/></p:cNvSpPr>" : ' txBox="1"/>'}<p:nvPr>${ph}</p:nvPr></p:nvSpPr><p:spPr>${frame(b)}${ph ? "" : '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/>'}</p:spPr>${text(b, link, on)}</p:sp>`;
    }).join("");
    const page = s.kind === "title" ? "" : `<p:sp><p:nvSpPr><p:cNvPr id="${boxes.length + 2}" name="Slide Number"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldNum" sz="quarter" idx="12"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:fld id="{B6F15528-21DE-4FAA-801E-634DDDAF4B2B}" type="slidenum"><a:rPr lang="en-US"/><a:t>${n + 1}</a:t></a:fld></a:p></p:txBody></p:sp>`;
    if (s.notes) {
      const id = add("notesSlide", `../notesSlides/notesSlide${n + 1}.xml`);
      if (id) files[`ppt/notesSlides/notesSlide${n + 1}.xml`] = `${top}<p:notes ${NSS}><p:cSld><p:spTree>${GROUP}<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${s.notes.split("\n").map((l) => `<a:p><a:r><a:rPr lang="en-US"/><a:t>${esc(l)}</a:t></a:r></a:p>`).join("")}</p:txBody></p:sp></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`;
      files[`ppt/notesSlides/_rels/notesSlide${n + 1}.xml.rels`] = rels([["rId1", "notesMaster", "../notesMasters/notesMaster1.xml"], ["rId2", "slide", `../slides/slide${n + 1}.xml`]]);
    }
    files[`ppt/slides/slide${n + 1}.xml`] = `${top}<p:sld ${NSS}><p:cSld><p:spTree>${GROUP}${body}${page}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
    files[`ppt/slides/_rels/slide${n + 1}.xml.rels`] = rels(own);
  });
  base(files, { slides, color, font, night, front, soft, tone });
  return { data: pack("ppt/presentation.xml", files, plain(slides[0].title || [{ s: "" }])), said };
}

const GROUP = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';

function base(files, { slides, color, font, night, front, soft, tone }) {
  const ph = (id, name, type, box, more = "", said = "") => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph ${type}/></p:nvPr></p:nvSpPr><p:spPr>${box ? `${frame(box)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>` : ""}</p:spPr><p:txBody>${more || "<a:bodyPr/><a:lstStyle/>"}${said || `<a:p><a:r><a:rPr lang="en-US"/><a:t>${name}</a:t></a:r></a:p>`}</p:txBody></p:sp>`;
  const flat = (anchor, l = "") => `<a:bodyPr lIns="0" tIns="0" rIns="0" bIns="0" anchor="${anchor}"><a:normAutofit/></a:bodyPr><a:lstStyle>${l}</a:lstStyle>`;
  const num = (from) => ph(from, "Slide Number", 'type="sldNum" sz="quarter" idx="12"', { x: W - M - 1, y: 6.92, w: 1, h: 0.3 }, flat("ctr", `<a:lvl1pPr algn="r"><a:defRPr sz="1100">${fill(soft)}</a:defRPr></a:lvl1pPr>`), '<a:p><a:fld id="{B6F15528-21DE-4FAA-801E-634DDDAF4B2B}" type="slidenum"><a:rPr lang="en-US"/><a:t>‹#›</a:t></a:fld></a:p>');
  const bg = (c) => (c ? `<p:bg><p:bgPr>${fill(c)}<a:effectLst/></p:bgPr></p:bg>` : "");
  const layouts = [
    ["Title", "title", front, ph(2, "Title", 'type="ctrTitle"', { x: M, y: 1.5, w: ROOM - 1.2, h: 2.7 }, flat("b", `<a:lvl1pPr><a:defRPr sz="5400" b="1">${fill("FFFFFF")}</a:defRPr></a:lvl1pPr>`)) + ph(3, "Subtitle", 'type="subTitle" idx="1"', { x: M, y: 4.45, w: ROOM - 1.2, h: 1.6 }, flat("t", `<a:lvl1pPr marL="0" indent="0"><a:buNone/><a:defRPr sz="2200">${fill(pale(color, 0.82))}</a:defRPr></a:lvl1pPr>`))],
    ["Title and Text", "obj", "", ph(2, "Title", 'type="title"') + ph(3, "Text", 'type="body" idx="1"') + num(4)],
    ["Title Only", "titleOnly", "", ph(2, "Title", 'type="title"') + num(3)],
    ["Section", "secHead", night ? "1E293B" : pale(color), ph(2, "Title", 'type="title"', { x: M, y: 2.4, w: ROOM - 1.2, h: 2.4 }, flat("ctr", '<a:lvl1pPr><a:defRPr sz="4400" b="1"/></a:lvl1pPr>')) + num(3)],
  ];
  layouts.forEach(([name, type, back, body], i) => {
    files[`ppt/slideLayouts/slideLayout${i + 1}.xml`] = `${top}<p:sldLayout ${NSS} type="${type}" preserve="1"><p:cSld name="${name}">${bg(back)}<p:spTree>${GROUP}${body}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;
    files[`ppt/slideLayouts/_rels/slideLayout${i + 1}.xml.rels`] = rels([["rId1", "slideMaster", "../slideMasters/slideMaster1.xml"]]);
  });
  const face = '<a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/>';
  const lvl = (n, size) => `<a:lvl${n}pPr marL="${emu(0.32 * n)}" indent="${-emu(0.3)}" algn="l"><a:spcBef><a:spcPts val="${n > 1 ? 500 : 1000}"/></a:spcBef><a:buClr>${/^[\dA-F]{6}$/.test(tone) ? `<a:srgbClr val="${tone}"/>` : ""}</a:buClr><a:buFont typeface="Arial"/><a:buChar char="${n % 2 ? "•" : "–"}"/><a:defRPr sz="${size}" kern="1200">${fill("tx1")}${face}</a:defRPr></a:lvl${n}pPr>`;
  const map = night ? 'bg1="dk2" tx1="lt1" bg2="dk1" tx2="lt2"' : 'bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2"';
  const accents = [1, 2, 3, 4, 5, 6].map((n) => `accent${n}="accent${n}"`).join(" ");
  files["ppt/slideMasters/slideMaster1.xml"] = `${top}<p:sldMaster ${NSS}><p:cSld><p:bg><p:bgPr>${fill("bg1")}<a:effectLst/></p:bgPr></p:bg><p:spTree>${GROUP}${ph(2, "Title", 'type="title"', HEAD, flat("b"))}${ph(3, "Text", 'type="body" idx="1"', BODY, flat("t"))}${num(4)}</p:spTree></p:cSld><p:clrMap ${map} ${accents} hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst>${layouts.map((_, i) => `<p:sldLayoutId id="${2147483649 + i}" r:id="rId${i + 1}"/>`).join("")}</p:sldLayoutIdLst><p:txStyles><p:titleStyle><a:lvl1pPr algn="l"><a:lnSpc><a:spcPct val="95000"/></a:lnSpc><a:buNone/><a:defRPr sz="3200" b="1" kern="1200">${fill("tx1")}<a:latin typeface="+mj-lt"/></a:defRPr></a:lvl1pPr></p:titleStyle><p:bodyStyle>${[2400, 2000, 1800, 1600, 1600].map((s, i) => lvl(i + 1, s)).join("")}</p:bodyStyle><p:otherStyle><a:lvl1pPr><a:defRPr sz="1800">${fill("tx1")}${face}</a:defRPr></a:lvl1pPr></p:otherStyle></p:txStyles></p:sldMaster>`;
  files["ppt/slideMasters/_rels/slideMaster1.xml.rels"] = rels([...layouts.map((_, i) => [`rId${i + 1}`, "slideLayout", `../slideLayouts/slideLayout${i + 1}.xml`]), [`rId${layouts.length + 1}`, "theme", "../theme/theme1.xml"]]);
  files["ppt/theme/theme1.xml"] = theme(color, font, night);
  const list = slides.map((_, i) => [`rId${i + 2}`, "slide", `slides/slide${i + 1}.xml`]);
  const next = list.length + 2;
  const noted = slides.some((s) => s.notes);
  files["ppt/presProps.xml"] = `${top}<p:presentationPr ${NSS}/>`;
  if (noted) {
    files["ppt/notesMasters/notesMaster1.xml"] = `${top}<p:notesMaster ${NSS}><p:cSld><p:bg><p:bgPr>${fill("FFFFFF")}<a:effectLst/></p:bgPr></p:bg><p:spTree>${GROUP}<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg" idx="2"/></p:nvPr></p:nvSpPr><p:spPr>${frame({ x: 0.75, y: 0.95, w: 6, h: 3.375 })}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:sp>${ph(3, "Notes", 'type="body" sz="quarter" idx="3"', { x: 0.75, y: 4.6, w: 6, h: 4 })}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" ${accents} hlink="hlink" folHlink="folHlink"/><p:notesStyle><a:lvl1pPr><a:defRPr sz="1200">${fill("tx1")}</a:defRPr></a:lvl1pPr></p:notesStyle></p:notesMaster>`;
    files["ppt/notesMasters/_rels/notesMaster1.xml.rels"] = rels([["rId1", "theme", "../theme/theme2.xml"]]);
    files["ppt/theme/theme2.xml"] = theme(color, font, "");
  }
  files["ppt/presentation.xml"] = `${top}<p:presentation ${NSS} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>${noted ? `<p:notesMasterIdLst><p:notesMasterId r:id="rId${next + 2}"/></p:notesMasterIdLst>` : ""}<p:sldIdLst>${list.map(([id], i) => `<p:sldId id="${256 + i}" r:id="${id}"/>`).join("")}</p:sldIdLst><p:sldSz cx="${emu(W)}" cy="${emu(H)}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`;
  files["ppt/_rels/presentation.xml.rels"] = rels([["rId1", "slideMaster", "slideMasters/slideMaster1.xml"], ...list, [`rId${next}`, "theme", "theme/theme1.xml"], [`rId${next + 1}`, "presProps", "presProps.xml"], ...(noted ? [[`rId${next + 2}`, "notesMaster", "notesMasters/notesMaster1.xml"]] : [])]);
}

// reading
const mixed = (hex, k, up) => [0, 2, 4].map((i) => Math.max(0, Math.min(255, Math.round(parseInt(hex.slice(i, i + 2), 16) * k + 255 * up))).toString(16).padStart(2, "0")).join("");
const slots = { bg1: "lt1", tx1: "dk1", bg2: "lt2", tx2: "dk2" };

function paint(el, look) {
  if (!el) return undefined;
  const c = el.kids.find((k) => /Clr$/.test(k.name));
  if (!c) return undefined;
  let hex = attr(c, c.name === "sysClr" ? "lastClr" : "val");
  if (c.name === "schemeClr") hex = look.colors[look.map[hex] || slots[hex] || hex];
  if (!/^[\da-f]{6}$/i.test(hex || "")) return undefined;
  const pct = (n) => Number(attr(kid(c, n), "val")) / 100000;
  return mixed(hex, pct("lumMod") || pct("shade") || 1, pct("lumOff") || (kid(c, "tint") ? 1 - pct("tint") : 0));
}
const filled = (el, look) => (kid(el, "noFill") ? "none" : paint(kid(el, "solidFill"), look) ?? (kid(el, "gradFill") ? paint(kid(el, "gradFill", "gsLst")?.kids[0], look) : undefined));

export function read(parts) {
  const show = parts["ppt/presentation.xml"] && kid(parse(parts["ppt/presentation.xml"]()), "presentation");
  if (!show) throw new Error("This file is damaged.");
  const rel = links(parts, "ppt/presentation.xml");
  const size = kid(show, "sldSz");
  const [w, h] = [Number(attr(size, "cx")) || emu(W), Number(attr(size, "cy")) || emu(H)];
  const pics = {};
  const kept = new Map();
  const open = (name) => {
    if (!parts[name]) return null;
    if (!kept.has(name)) kept.set(name, { root: parse(parts[name]()).kids[0], rel: links(parts, name) });
    return kept.get(name);
  };
  const sort = (r, type) => Object.values(r).find((x) => x.type === type)?.to;

  const slides = kids(kid(show, "sldIdLst"), "sldId").slice(0, 400).flatMap((s) => {
    const name = rel[attr(s, ":id")]?.to;
    if (!parts[name]) return [];
    const xml = parts[name]();
    const root = parse(xml).kids[0];
    const own = links(parts, name);
    const layout = open(sort(own, "slideLayout"));
    const master = layout && open(sort(layout.rel, "slideMaster"));
    const themes = master && open(sort(master.rel, "theme"));
    const colors = Object.fromEntries((kid(themes?.root, "themeElements", "clrScheme")?.kids || []).map((c) => [c.name, attr(c.kids[0], c.kids[0]?.name === "sysClr" ? "lastClr" : "val")]));
    const map = {};
    for (const k of ["bg1", "tx1", "bg2", "tx2"]) map[k] = attr(kid(master?.root, "clrMap"), k) || slots[k];
    const look = { colors, map };
    const tree = (r) => kid(r, "cSld", "spTree");
    const phOf = (sp) => sp && [...all(sp.kids[0], "ph")][0];
    const base = (from, ph) => {
      if (!from || !ph) return null;
      const [type, idx] = [attr(ph, "type") || "body", attr(ph, "idx")];
      const same = { ctrTitle: "title", subTitle: "body", obj: "body" };
      const list = kids(tree(from.root), "sp").map((sp) => [sp, phOf(sp)]).filter(([, p]) => p);
      return (list.find(([, p]) => idx && attr(p, "idx") === idx) || list.find(([, p]) => (attr(p, "type") || "body") === type) || list.find(([, p]) => (same[attr(p, "type")] || attr(p, "type") || "body") === (same[type] || type)))?.[0];
    };
    const bgOf = (r) => {
      const bg = kid(r, "cSld", "bg");
      return bg && (filled(kid(bg, "bgPr"), look) ?? paint(kid(bg, "bgRef"), look));
    };
    const shapes = [];
    const pic = (id, from) => {
      const to = from[id];
      if (!to || to.out || !parts[to.to]) return "";
      pics[to.to] ||= parts[to.to];
      return to.to;
    };

    const text = (sp, body, chain, ph) => {
      const type = ph && (attr(ph, "type") || "body");
      const style = kid(master?.root, "txStyles", type === "title" || type === "ctrTitle" ? "titleStyle" : ph && !["sldNum", "dt", "ftr"].includes(type) ? "bodyStyle" : "otherStyle");
      const lists = [kid(body, "lstStyle"), ...chain.map((c) => kid(c, "txBody", "lstStyle")), style].filter(Boolean);
      const scale = (Number(attr(kid(body, "bodyPr", "normAutofit"), "fontScale")) || 100000) / 100000;
      const nums = [];
      return kids(body, "p").map((p) => {
        const pr = kid(p, "pPr");
        const n = Math.min(8, Number(attr(pr, "lvl")) || 0);
        const from = [pr, ...lists.map((l) => kid(l, `lvl${n + 1}pPr`))].filter(Boolean);
        const defs = from.map((f) => kid(f, "defRPr")).filter(Boolean);
        const first = (list, fn) => {
          for (const x of list) {
            const v = fn(x);
            if (v !== undefined) return v;
          }
        };
        const bullet = first(from, (f) => (kid(f, "buNone") ? "" : kid(f, "buAutoNum") ? "1" : attr(kid(f, "buChar"), "char")));
        const runs = p.kids.flatMap((r) => {
          if (r.name === "br") return [{ s: "\n" }];
          if (!["r", "fld"].includes(r.name)) return [];
          const rp = kid(r, "rPr");
          const all = [rp, ...defs].filter(Boolean);
          const on = (k) => (/^(1|true|sng|sngStrike)/.test(first(all, (x) => attr(x, k)) || "") ? 1 : 0);
          const to = own[attr(kid(rp, "hlinkClick"), "id")];
          const t = kid(r, "t");
          return t?.text ? [{ s: t.text, node: r.name === "r" ? t : undefined, b: on("b"), i: on("i"), u: on("u"), x: on("strike"), code: /courier|consol|mono|menlo/i.test(attr(kid(rp, "latin"), "typeface") || "") ? 1 : 0, link: to?.out && /^(https?:|mailto:)/i.test(to.to) ? to.to : undefined, size: ((Number(first(all, (x) => attr(x, "sz"))) || 1800) / 100) * scale, color: first(all, (x) => filled(x, look)) }] : [];
        });
        nums.length = Math.min(nums.length, n + 1);
        if (bullet === "1" && runs.length) nums[n] = nums[n] === undefined ? Number(attr(kid(pr, "buAutoNum"), "startAt")) || 1 : nums[n] + 1;
        else nums.length = Math.min(nums.length, n);
        return { runs, n, el: p, bullet: runs.some((r) => r.s.trim()) ? bullet : "", num: bullet === "1" ? nums[n] : 0, side: { ctr: "center", r: "right" }[first(from, (f) => attr(f, "algn"))], gap: Number(attr(kid(first(from, (f) => kid(f, "spcBef"))?.kids?.[0] ? first(from, (f) => kid(f, "spcBef")) : null, "spcPts"), "val")) / 100 || 0 };
      });
    };

    const place = (el, at) => {
      const x = kid(el, "off") && kid(el, "ext") ? el : null;
      if (!x) return null;
      const n = (k, a) => Number(attr(kid(x, k), a)) || 0;
      return { x: at.x + (n("off", "x") - at.cx) * at.kx, y: at.y + (n("off", "y") - at.cy) * at.ky, w: n("ext", "cx") * at.kx, h: n("ext", "cy") * at.ky, turn: (Number(attr(x, "rot")) || 0) / 60000 };
    };

    const walk = (t, at, from, quiet) => {
      for (const el of t?.kids || []) {
        if (shapes.length > 600) return;
        if (el.name === "grpSp") {
          const x = kid(el, "grpSpPr", "xfrm");
          const box = place(x, at);
          const n = (k, a) => Number(attr(kid(x, k), a)) || 0;
          walk(el, box ? { x: box.x, y: box.y, cx: n("chOff", "x"), cy: n("chOff", "y"), kx: n("chExt", "cx") ? box.w / n("chExt", "cx") : at.kx, ky: n("chExt", "cy") ? box.h / n("chExt", "cy") : at.ky } : at, from, quiet);
        } else if (el.name === "sp" || el.name === "cxnSp") {
          const ph = phOf(el);
          if (quiet && ph) continue;
          const chain = ph ? [base(layout, ph), base(master, ph)].filter(Boolean) : [];
          const box = [el, ...chain].map((s) => place(kid(s, "spPr", "xfrm"), s === el ? at : { x: 0, y: 0, cx: 0, cy: 0, kx: 1, ky: 1 })).find(Boolean);
          if (!box) continue;
          const body = kid(el, "txBody");
          const bp = [body, ...chain.map((c) => kid(c, "txBody"))].map((b) => kid(b, "bodyPr")).filter(Boolean);
          const get = (k) => bp.map((b) => attr(b, k)).find((v) => v !== undefined);
          const back = [el, ...chain].map((s) => filled(kid(s, "spPr"), look)).find((v) => v !== undefined) ?? (kid(el, "style") ? paint(kid(el, "style", "fillRef"), look) : undefined);
          const ln = kid(el, "spPr", "ln");
          shapes.push({ ...box, type: ph ? attr(ph, "type") || "body" : "", name: attr([...all(el, "cNvPr")][0], "name") || "", fill: back === "none" ? undefined : back, line: ln ? (filled(ln, look) === "none" ? undefined : filled(ln, look)) : undefined, geo: attr(kid(el, "spPr", "prstGeom"), "prst"), mid: get("anchor"), pad: ["lIns", "tIns", "rIns", "bIns"].map((k, i) => Number(get(k) ?? (i % 2 ? 45720 : 91440))), paras: body ? text(el, body, chain, ph) : [] });
        } else if (el.name === "pic") {
          const box = place(kid(el, "spPr", "xfrm"), at) || place(kid(base(layout, phOf(el)), "spPr", "xfrm"), at);
          const src = pic(attr(kid(el, "blipFill", "blip"), "embed"), from);
          const cut = kid(el, "blipFill", "srcRect");
          if (box) shapes.push({ ...box, src, pic: true, alt: attr([...all(el, "cNvPr")][0], "descr") || "", cut: cut && ["l", "t", "r", "b"].map((k) => Number(attr(cut, k)) / 100000 || 0) });
        } else if (el.name === "graphicFrame") {
          const box = place(kid(el, "xfrm"), at);
          const tbl = [...all(el, "tbl")][0];
          if (!box) continue;
          if (!tbl) {
            shapes.push({ ...box, what: [...all(el, "chart")].length ? "Chart" : "Drawing" });
            continue;
          }
          const cols = kids(kid(tbl, "tblGrid"), "gridCol").map((c) => Number(attr(c, "w")) || 1);
          const rows = kids(tbl, "tr").map((tr) => ({ h: Number(attr(tr, "h")) || 0, cells: kids(tr, "tc").map((tc) => {
            const paras = text(tc, kid(tc, "txBody"), [], null);
            return { paras, runs: paras.flatMap((p, i) => [...(i ? [{ s: "\n" }] : []), ...p.runs]), el: paras.length === 1 && paras[0].el, side: paras[0]?.side, fill: filled(kid(tc, "tcPr"), look), under: filled(kid(tc, "tcPr", "lnB"), look), gone: attr(tc, "hMerge") === "1" || attr(tc, "vMerge") === "1", span: Number(attr(tc, "gridSpan")) || 1, deep: Number(attr(tc, "rowSpan")) || 1 };
          }) }));
          shapes.push({ ...box, cols, rows });
        }
      }
    };
    const flat = { x: 0, y: 0, cx: 0, cy: 0, kx: 1, ky: 1 };
    if (attr(root, "showMasterSp") !== "0") {
      if (attr(layout?.root, "showMasterSp") !== "0") walk(tree(master?.root), flat, master?.rel || {}, true);
      walk(tree(layout?.root), flat, layout?.rel || {}, true);
    }
    const wall = [[root, own], [layout?.root, layout?.rel], [master?.root, master?.rel]].find(([r]) => kid(r, "cSld", "bg"));
    const paper = attr(kid(wall?.[0], "cSld", "bg", "bgPr", "blipFill", "blip"), "embed");
    if (paper && pic(paper, wall[1])) shapes.unshift({ x: 0, y: 0, w, h, src: pic(paper, wall[1]), pic: true, alt: "" });
    const back = shapes.length;
    walk(tree(root), flat, own);
    const note = open(sort(own, "notesSlide"));
    const said = note && kids(tree(note.root), "sp").find((sp) => attr(phOf(sp), "type") === "body");
    const pick = (el) => kids(kid(el, "txBody"), "p").map((p) => [...all(p, "t")].map((t) => t.text).join("")).join("\n").trim();
    const kind = attr(layout?.root, "type");
    return [{ file: name, xml, shapes, back, bg: [root, layout?.root, master?.root].map(bgOf).find((c) => c && c !== "none") || "FFFFFF", ink: colors[map.tx1] || "000000", notes: said ? pick(said) : "", kind, hidden: attr(root, "show") === "0" }];
  });
  return { kind: "slides", w, h, slides, pics };
}

const isTitle = (s) => ["title", "ctrTitle"].includes(s.type);

export function toBlocks(s) {
  const own = s.shapes.slice(s.back).filter((x) => !["sldNum", "dt", "ftr"].includes(x.type));
  const title = own.find((x) => isTitle(x) && x.paras.some((p) => p.runs.length));
  const list = title ? [title, ...own.filter((x) => x !== title)] : own;
  return list.flatMap((x) => {
    if (x === title) {
      const paras = x.paras.filter((p) => p.runs.length);
      return [{ t: "h", n: 1, runs: bare(paras.flatMap((p, i) => [...(i ? [{ s: " " }] : []), ...p.runs])), el: paras.length === 1 && paras[0].el, file: s }];
    }
    if (x.pic) return x.src ? [{ t: "img", src: x.src, alt: x.alt }] : [];
    if (x.rows) {
      const rows = x.rows.map((r) => r.cells.map((c) => Object.assign(c.runs.map((k) => ({ ...k })), { el: c.el })));
      rows[0] = rows[0].map((c) => Object.assign(bare(c), { el: c.el }));
      return rows.length ? [{ t: "table", rows, align: x.rows.at(-1).cells.map((c) => c.side || ""), file: s }] : [];
    }
    if (!x.paras) return [];
    const quote = x.name === "Quote";
    return x.paras.filter((p) => p.runs.length).flatMap((p) => {
      const bold = !p.bullet && p.runs.every((r) => r.b || !r.s.trim()) && plain(p.runs).length < 120;
      if (p.runs.every((r) => r.code) && !p.bullet) return [{ t: "code", text: plain(p.runs), el: p.el, file: s, runs: p.runs }];
      return [{ t: p.bullet ? "li" : quote ? "quote" : bold && x.type !== "subTitle" ? "h" : "p", n: p.bullet ? Math.min(p.n, 4) : 3, num: p.num, runs: bold ? bare(p.runs) : p.runs, el: p.el, file: s }];
    });
  }).reduce((out, b) => {
    const last = out.at(-1);
    if (b.t === "code" && last?.t === "code") last.text += `\n${b.text}`;
    else out.push(b);
    return out;
  }, []);
}
const bare = (runs) => runs.map((r) => ({ ...r, b: 0 }));

export function toText(slides, spots) {
  let out = "";
  slides.forEach((s, n) => {
    if (n) out += "\n\n---\n\n";
    const mine = spots && [];
    const text = mark(toBlocks(s), mine);
    for (const m of mine || []) spots.push({ ...m, from: m.from + out.length, to: m.to + out.length, file: s });
    out += text || "(empty)";
    if (s.notes) out += `\n\nNotes: ${s.notes}`;
  });
  return out;
}
