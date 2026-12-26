const ip4 = (h) => h.match(/../g).reverse().map((x) => parseInt(x, 16)).join(".");
const loop6 = "00000000000000000000000001000000";
const mapped = /^0{16}FFFF0000/i;

export function open(text4, text6) {
  const rows = (t) => t.split("\n").slice(1).map((l) => l.trim().split(/\s+/)).filter((r) => r[3] === "0A").map((r) => r[1].split(":"));
  const list = [
    ...rows(text4).map(([h, p]) => [ip4(h), p]),
    ...rows(text6).flatMap(([h, p]) => (h === loop6 ? [["::1", p]] : /^0+$/.test(h) ? [["::", p]] : mapped.test(h) ? [[ip4(h.slice(24)), p]] : [])),
  ];
  return [...new Set(list.map(([h, p]) => `${h} ${parseInt(p, 16)}`))];
}

