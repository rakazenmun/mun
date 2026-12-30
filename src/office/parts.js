import crypto from "node:crypto";
import { esc, parse, attr, kids, kid } from "./xml.js";
import { zip } from "./zip.js";

export const top = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
export const NS = {
  a: "http://schemas.openxmlformats.org/drawingml/2006/main",
  r: "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
  rel: "http://schemas.openxmlformats.org/package/2006/relationships",
  types: "http://schemas.openxmlformats.org/package/2006/content-types",
};
export const COLOR = "2563EB";
export const FONT = "Arial";

const doc = "application/vnd.openxmlformats-officedocument.";
const kinds = [
  [/^word\/document\.xml$/, `${doc}wordprocessingml.document.main+xml`],
  [/^word\/(styles|numbering|settings|footer)\d*\.xml$/, `${doc}wordprocessingml.$1+xml`],
  [/^xl\/workbook\.xml$/, `${doc}spreadsheetml.sheet.main+xml`],
  [/^xl\/worksheets\/[^/]+\.xml$/, `${doc}spreadsheetml.worksheet+xml`],
  [/^xl\/styles\.xml$/, `${doc}spreadsheetml.styles+xml`],
  [/^ppt\/presentation\.xml$/, `${doc}presentationml.presentation.main+xml`],
  [/^ppt\/slides\/[^/]+\.xml$/, `${doc}presentationml.slide+xml`],
  [/^ppt\/slideLayouts\/[^/]+\.xml$/, `${doc}presentationml.slideLayout+xml`],
  [/^ppt\/slideMasters\/[^/]+\.xml$/, `${doc}presentationml.slideMaster+xml`],
  [/^ppt\/notesSlides\/[^/]+\.xml$/, `${doc}presentationml.notesSlide+xml`],
  [/^ppt\/notesMasters\/[^/]+\.xml$/, `${doc}presentationml.notesMaster+xml`],
  [/^ppt\/presProps\.xml$/, `${doc}presentationml.presProps+xml`],
  [/\/theme\/[^/]+\.xml$/, `${doc}theme+xml`],
  [/^docProps\/app\.xml$/, `${doc}extended-properties+xml`],
  [/^docProps\/core\.xml$/, "application/vnd.openxmlformats-package.core-properties+xml"],
];

export const rels = (list) => `${top}<Relationships xmlns="${NS.rel}">${list.map(([id, type, to, out]) => `<Relationship Id="${id}" Type="${type.includes("/") ? type : `${NS.r}/${type}`}" Target="${esc(to)}"${out ? ' TargetMode="External"' : ""}/>`).join("")}</Relationships>`;

const mainOf = (names) => names.filter((n) => /^(word|xl|ppt)\//.test(n)).sort();
const stamp = (files) => {
  const h = crypto.createHash("sha256");
  for (const n of mainOf(Object.keys(files))) h.update(n).update("\0").update(files[n]).update("\0");
  return `mun-${h.digest("hex").slice(0, 32)}`;
};

// the stamp says the file is still as mun made it, so mun may write it whole again and lose nothing
export function pack(main, files, title) {
  const all = {
    "docProps/app.xml": `${top}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Template>${stamp(files)}</Template><Application>mun</Application></Properties>`,
    "docProps/core.xml": `${top}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${esc(title)}</dc:title></cp:coreProperties>`,
    "_rels/.rels": rels([["rId1", "officeDocument", main], ["rId2", "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties", "docProps/core.xml"], ["rId3", "extended-properties", "docProps/app.xml"]]),
    ...files,
  };
  const types = Object.keys(all).flatMap((n) => {
    const [re, type] = kinds.find(([re]) => re.test(n)) || [];
    return re ? [`<Override PartName="/${n}" ContentType="${type.replace("$1", re.exec(n)[1])}"/>`] : [];
  });
  const pics = ["png", "jpeg", "gif"].filter((x) => Object.keys(all).some((n) => n.endsWith(`.${x}`))).map((x) => `<Default Extension="${x}" ContentType="image/${x}"/>`);
  return zip({ "[Content_Types].xml": `${top}<Types xmlns="${NS.types}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${pics.join("")}${types.join("")}</Types>`, ...all });
}

export function ours(parts) {
  try {
    const app = parts["docProps/app.xml"]?.() || "";
    const was = /<Template>(mun-[\da-f]{32})<\/Template>/.exec(app)?.[1];
    return !!was && was === stamp(Object.fromEntries(mainOf(Object.keys(parts)).map((n) => [n, parts[n].bytes()])));
  } catch {
    return false;
  }
}

const clean = (p) => {
  const out = [];
  for (const b of p.split("/")) b === ".." ? out.pop() : b && b !== "." && out.push(b);
  return out.join("/");
};

export function links(parts, name) {
  const cut = name.lastIndexOf("/") + 1;
  const file = `${name.slice(0, cut)}_rels/${name.slice(cut)}.rels`;
  const out = {};
  if (parts[file]) for (const r of kids(kid(parse(parts[file]()), "Relationships"), "Relationship")) {
    const to = attr(r, "Target") || "";
    out[attr(r, "Id")] = { type: (attr(r, "Type") || "").split("/").pop(), out: attr(r, "TargetMode") === "External", to: attr(r, "TargetMode") === "External" ? to : clean(to.startsWith("/") ? to : name.slice(0, cut) + to) };
  }
  return out;
}

export const theme = (color, font, dark) => `${top}<a:theme xmlns:a="${NS.a}" name="mun"><a:themeElements><a:clrScheme name="mun"><a:dk1><a:srgbClr val="1F2328"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="${dark || "111827"}"/></a:dk2><a:lt2><a:srgbClr val="F3F4F6"/></a:lt2>${[color, "F59E0B", "10B981", "EF4444", "8B5CF6", "14B8A6"].map((c, i) => `<a:accent${i + 1}><a:srgbClr val="${c}"/></a:accent${i + 1}>`).join("")}<a:hlink><a:srgbClr val="${color}"/></a:hlink><a:folHlink><a:srgbClr val="6B7280"/></a:folHlink></a:clrScheme><a:fontScheme name="mun">${["major", "minor"].map((k) => `<a:${k}Font><a:latin typeface="${esc(font)}"/><a:ea typeface=""/><a:cs typeface=""/></a:${k}Font>`).join("")}</a:fontScheme><a:fmtScheme name="mun"><a:fillStyleLst>${'<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${[6350, 12700, 19050].map((w) => `<a:ln w="${w}"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>`).join("")}</a:lnStyleLst><a:effectStyleLst>${"<a:effectStyle><a:effectLst/></a:effectStyle>".repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${'<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;

const mix = (hex, to, k) => [0, 2, 4].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - k) + to * k).toString(16).padStart(2, "0")).join("").toUpperCase();
export const pale = (hex, k = 0.9) => mix(hex, 255, k);
export const deep = (hex, k = 0.35) => mix(hex, 0, k);
export const light = (hex) => [[0, 0.299], [2, 0.587], [4, 0.114]].reduce((n, [i, k]) => n + parseInt(hex.slice(i, i + 2), 16) * k, 0) > 150;
