const rect = (x, y, w, h, fill, r = 0) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" style="fill:${fill}"/>`;
const dot = (x, y, r, fill, more = "") => `<circle cx="${x}" cy="${y}" r="${r}" style="fill:${fill}" ${more}/>`;
const oval = (x, y, w, h, fill) => `<ellipse cx="${x}" cy="${y}" rx="${w}" ry="${h}" style="fill:${fill}"/>`;
const shape = (d, fill) => `<path d="${d}" style="fill:${fill}"/>`;
const line = (d, color, w) => `<path d="${d}" fill="none" stroke-width="${w}" stroke-linecap="round" style="stroke:${color}"/>`;
const at = (x, y, art) => `<g transform="translate(${x} ${y})">${art}</g>`;

export const svg = (x, y, w, h, art, name = "") => `<svg class="${name}" viewBox="${x} ${y} ${w} ${h}" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px" aria-hidden="true">${art}</svg>`;

// room
const wide = 1400;

function lights(shift) {
  const bulbs = [[28, 36], [56, 40], [84, 36], [138, 16], [166, 14], [194, 17], [436, 37], [470, 41], [506, 36], [580, 15], [614, 11], [648, 15]];
  return at(shift, 0, line("M0 22 Q55 48 110 22 T220 22", "var(--base)", 2) + line("M402 22 Q470 50 540 22 T680 22", "var(--base)", 2) + bulbs.map(([x, y]) => dot(x, y, 8, "#ffd37a", `opacity=".22"`) + dot(x, y, 3.6, "#ffd98a")).join(""));
}

function floor(top, h) {
  let out = rect(-wide, top - 14, wide * 3, 14, "var(--base)") + rect(-wide, top, wide * 3, h, "var(--floor)");
  const rows = [0, 22, 48, 80, 118];
  while (rows.at(-1) < h) rows.push(rows.at(-1) + 42);
  for (let i = 1; i < rows.length; i++) {
    out += rect(-wide, top + rows[i], wide * 3, 2, "var(--plank)");
    for (let x = -wide + (i * 130) % 220; x < wide * 2; x += 220) out += rect(x, top + rows[i - 1], 2, rows[i] - rows[i - 1], "var(--plank)");
  }
  return out;
}

function wall(top) {
  let out = rect(-wide, 0, wide * 3, top, "var(--wall)");
  for (let x = -wide; x < wide * 2; x += 40) out += rect(x, 0, 20, top, "var(--stripe)");
  return out + [-1360, -680, 0, 680, 1360].map(lights).join("");
}

const stars = [[260, 62], [285, 84], [306, 60], [268, 104], [322, 104], [362, 112]].map(([x, y]) => dot(x, y, 1.4, "var(--star)")).join("");
const panes = [[262, 122], [300, 120], [303, 130], [351, 124]].map(([x, y]) => rect(x, y, 3, 4, "var(--lamp)")).join("");
const pane = rect(236, 40, 150, 112, "#3d2532", 6) + rect(243, 47, 136, 98, "var(--sky)") + dot(345, 74, 14, "var(--sun)") + dot(339, 70, 12, "var(--bite)") + stars + shape("M243 145 V122 L262 110 L280 124 L300 106 L326 126 L350 112 L379 128 V145Z", "var(--hills)") + panes + rect(309, 47, 4, 98, "#3d2532") + rect(243, 94, 136, 4, "#3d2532") + rect(230, 150, 162, 8, "#4a2d3b", 3) + shape("M228 34 H262 C262 80 250 110 234 156 H224Z", "#c96a5a") + shape("M394 34 H360 C360 80 372 110 388 156 H398Z", "#c96a5a") + rect(220, 30, 182, 6, "#d9a066", 3);

const door = rect(18, 128, 74, 172, "#3d2532", 4) + rect(24, 134, 62, 166, "#9c6644", 3) + rect(32, 144, 46, 60, "#875537", 3) + rect(32, 214, 46, 74, "#875537", 3) + dot(78, 216, 3.5, "#f0c36a");

const books = [[118, 8, 26, "#e2574c"], [127, 7, 30, "#e8b04b"], [135, 9, 24, "#6a8caf"], [145, 7, 28, "#7fb069"], [153, 8, 22, "#d9d4f5"]].map(([x, w, h, c]) => rect(x, 96 - h, w, h, c, 1)).join("");
const shelf = rect(112, 96, 92, 8, "#9c6644", 2) + books + rect(176, 82, 16, 14, "#c96a5a", 3) + line("M184 82 C176 66 170 68 168 74 M184 82 C184 62 190 60 194 64 M184 82 C192 70 200 72 200 78", "#7fb069", 4);

function bricks() {
  let out = "";
  for (let j = 0; j < 9; j++) for (let i = 0; i < 5; i++) {
    const x = 484 + i * 38 - (j % 2 ? 19 : 0);
    const from = Math.max(x, 482);
    const to = Math.min(x + 34, 628);
    if (to > from) out += rect(from, 150 + j * 17, to - from, 13, "#b9675a", 2);
  }
  return out;
}
const fireplace = rect(480, 146, 150, 154, "#a8584a", 4) + bricks() + rect(468, 136, 174, 14, "#9c6644", 3) + shape("M510 300 V222 Q555 178 600 222 V300Z", "#24141c") + dot(555, 272, 44, "#ff9a3d", `opacity=".18"`) + rect(526, 284, 58, 9, "#6b4128", 4) + rect(534, 277, 44, 8, "#7d4e31", 4) + rect(488, 118, 14, 18, "#f3e3cf", 2) + rect(493, 108, 4, 10, "#ffd98a", 2) + rect(596, 114, 26, 22, "#3d2532", 2) + rect(599, 117, 20, 16, "#7fa3c7");
const flame = svg(536, 226, 40, 54, shape("M555 226 C574 248 580 262 572 280 H538 C530 262 546 254 555 226Z", "#ff8a3d"), "cozy-fire") + svg(542, 246, 26, 34, shape("M556 246 C567 260 568 270 564 280 H547 C543 268 553 264 556 246Z", "#ffd15c"), "cozy-fire cozy-quick");

const rug = (x, y, k) => [[236, 54, "#c96a5a"], [208, 45, "#e9c79a"], [182, 37, "#c96a5a"], [150, 29, "#d98370"]].map(([w, h, c]) => oval(x, y, w * k, h, c)).join("");
const table = oval(250, 382, 46, 14, "#7d4e31") + oval(250, 378, 46, 14, "#9c6644") + rect(228, 362, 13, 13, "#f3e3cf", 3) + rect(262, 365, 12, 11, "#e2574c", 3);
const couch = rect(150, 232, 206, 72, "#4f7a78", 18) + rect(140, 264, 34, 72, "#5d8c89", 14) + rect(332, 264, 34, 72, "#5d8c89", 14) + rect(166, 292, 174, 40, "#6b9c98", 10) + rect(252, 294, 2, 36, "#4f7a78") + rect(152, 334, 10, 10, "#3d2532") + rect(344, 334, 10, 10, "#3d2532") + shape("M306 262 l20 -6 l6 20 l-20 6Z", "#e8b04b");
const back = rect(520, 318, 92, 60, "#7a4e8a", 18);
const seat = rect(510, 346, 24, 50, "#8d5fa0", 10) + rect(600, 346, 24, 50, "#8d5fa0", 10) + rect(526, 362, 80, 34, "#8d5fa0", 8);
const desk = rect(392, 250, 92, 8, "#9c6644", 2) + rect(398, 258, 6, 48, "#7d4e31") + rect(472, 258, 6, 48, "#7d4e31") + shape("M420 232 H456 L460 250 H416Z", "#3a3464") + dot(438, 241, 3, "#8ecae6");
const steam = svg(228, 346, 14, 13, line("M233 357 q-3 -5 0 -9 M238 357 q-3 -5 0 -9", "#fff6e6", 1.6), "cozy-steam");

export function scene(small, h) {
  if (!small) {
    const art = wall(300) + floor(300, h - 300) + pane + door + shelf + fireplace + rug(330, 388, 1) + couch + back + seat + desk + table;
    return svg(-wide, 0, wide * 3, h, art, "cozy-back") + flame + steam;
  }
  const art = wall(330) + floor(330, h - 330) + at(-212, 0, pane) + at(0, 30, door) + at(136, 26, shelf) + at(-262, 30, fireplace) + rug(195, 706, 0.8) + at(-58, 277, couch) + at(-262, 30, back + seat) + at(-262, 40, desk);
  return svg(-wide, 0, wide * 3, h, art, "cozy-back") + `<div class="cozy-move">${flame}</div>`;
}

// agents
const skins = [["#f4a261", "#4a2413"], ["#8ecae6", "#173a52"], ["#cdb4f0", "#2f1f52"], ["#ffd166", "#4d3608"], ["#b5d99c", "#24421a"], ["#f7b2c4", "#5b2036"], ["#9fdccb", "#17453a"], ["#f0927f", "#54190f"], ["#b9c4f5", "#232c5e"], ["#e8d3b0", "#4a3617"]];
const hats = [
  (c) => shape("M-17 -17 L-16 -35 L-4 -27Z M17 -17 L16 -35 L4 -27Z", c),
  () => shape("M0 -27 C-2 -40 10 -42 14 -39 C12 -31 5 -28 0 -27Z", "#7fb069"),
  () => "",
  () => line("M-18 -10 C-20 -36 20 -36 18 -10", "#3a3464", 4) + rect(-23, -12, 8, 13, "#3a3464", 3) + rect(15, -12, 8, 13, "#3a3464", 3),
  () => shape("M0 7 L-10 2 L-10 13Z M0 7 L10 2 L10 13Z", "#e2574c") + dot(0, 7, 3, "#b83d34"),
  () => shape("M-19 -14 C-18 -34 18 -34 19 -14 Q0 -20 -19 -14Z", "#5d8c89") + dot(0, -32, 5, "#f6e7d2"),
  () => line("M-5 -27 Q-7 -36 -11 -39 M5 -27 Q7 -36 11 -39", "#6b4128", 2) + dot(-11, -39, 3, "#ffd98a") + dot(11, -39, 3, "#ffd98a"),
  () => shape("M4 -25 L18 -34 L19 -20Z M4 -25 L-8 -36 L-10 -23Z", "#d9628a") + dot(4, -26, 3.4, "#a83f63"),
];
export const looks = 40;

const body = "M-19 18 C-23 -22 -12 -28 0 -28 C12 -28 23 -22 19 18 Q0 24 -19 18Z";
const cushion = svg(-52, 1, 104, 35, oval(0, 20, 52, 16, "#b98a5e") + oval(0, 14, 46, 13, "#f3e3cf"), "cozy-cushion");
const blanket = svg(-26, -4, 52, 32, shape("M-22 4 Q0 -6 22 4 L26 20 Q0 28 -26 20Z", "#6a8caf"), "cozy-blanket");
const laptop = svg(-22, 2, 44, 20, shape("M-18 2 H18 L22 20 H-22Z", "#3a3464") + dot(0, 11, 3, "#8ecae6"), "cozy-laptop");
const fronts = svg(-56, 6, 114, 50, at(-566, -340, seat), "cozy-arms") + svg(-46, -4, 92, 74, at(-438, -236, desk), "cozy-desk");

export function guy(n) {
  const [skin, ink] = skins[n % skins.length];
  const cheeks = `<g opacity=".55">${oval(-13, -2, 3.2, 2, "#ff8f8f")}${oval(13, -2, 3.2, 2, "#ff8f8f")}</g>`;
  const eyes = [-7, 7].map((x) => dot(x, -8, 3, ink) + dot(x + 1, -9, 1, "#fff")).join("");
  const up = `<g class="cozy-up">${eyes}${line("M-3 -2 q3 3 6 0", ink, 1.6)}</g>`;
  const shut = `<g class="cozy-shut">${line("M-12 -7 q4 4 8 0 M4 -7 q4 4 8 0", ink, 2)}</g>`;
  const arm = svg(12, -52, 26, 38, line("M16 -20 q14 -6 14 -24", skin, 9), "cozy-arm");
  return cushion + `<span class="cozy-body">${arm}${svg(-26, -46, 52, 72, shape(body, skin) + hats[n % hats.length](skin) + `<g class="cozy-face">${up}${shut}${cheeks}</g>`)}</span>` + laptop + blanket + fronts;
}

// spots
export const gap = 136;
export const maps = {
  wide: {
    w: 680, h: 466, each: 6, top: 410,
    door: [{ x: 56, y: 284, look: 2, box: [-52, 101, 44, 4], tag: 28 }],
    couch: [{ x: 212, y: 278, look: 3, box: [-96, 134, 52, 4], tag: 28 }, { x: 288, y: 278, look: -3, box: [-30, 124, 52, 4], tag: 28 }],
    desk: [{ x: 438, y: 236, look: 0, box: [-52, 104, 46, 2], tag: 26 }],
    chair: [{ x: 566, y: 340, look: -3, box: [-54, 150, 118, 4], tag: 32, lean: 26 }],
    floor: [[379], [484], [274], [169], [626, -36, 88], [64]].map(([x, left = -51, w = 102]) => ({ x, box: [left, w, 42, 2] })),
  },
  small: {
    w: 390, h: 748, each: 3, top: 692,
    door: [{ x: 56, y: 314, look: 2, box: [-52, 101, 44, 4], tag: 28 }],
    couch: [{ x: 154, y: 555, look: 3, box: [-146, 178, 52, 4], tag: 28 }, { x: 230, y: 555, look: -3, box: [-30, 178, 52, 4], tag: 28 }],
    desk: [{ x: 176, y: 276, look: 0, box: [-56, 110, 46, 2], tag: 26 }],
    chair: [{ x: 304, y: 370, look: -3, box: [-70, 150, 118, 4], tag: 32, lean: 26 }],
    floor: [195, 325, 65].map((x) => ({ x, box: [-62, 124, 42, 2] })),
  },
};
