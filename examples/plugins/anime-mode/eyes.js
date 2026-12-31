const path = (d, fill, more = "") => `<path d="${d}" fill="${fill}" ${more}/>`;
const line = (d, color, w, more = "") => `<path d="${d}" fill="none" stroke="${color}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" ${more}/>`;

const hair = [
  "M-60 -40 H1260 V20 L1130 96 L1112 58 L1010 150 L1002 74 L900 132 L886 70 L742 190 L748 84 L660 128 L640 74 L560 226 L556 92 L430 142 L440 78 L318 170 L322 72 L196 132 L206 66 L70 156 L84 58 L-60 110Z",
  "M-60 -40 H1260 V60 C1180 60 1120 110 1096 176 C1086 120 1060 92 1020 78 C900 88 800 120 716 214 C722 150 706 104 668 82 C560 96 470 140 402 214 C408 150 380 104 330 82 C220 100 130 140 82 214 C76 140 20 104 -60 96Z",
  "M-60 -40 H1260 V104 L1216 214 L1168 76 L1064 104 L1036 236 L984 78 L640 60 L616 118 L588 58 L220 82 L160 232 L132 86 L40 110 L-8 226 L-60 100Z",
];
const shine = [
  "M120 -10 L250 44 L330 -10 L420 52 L540 -10 L620 40 L760 -10 L870 48 L980 -10 L1090 40 L1190 -10 L1090 16 L980 4 L870 24 L760 4 L620 18 L540 4 L420 26 L330 4 L250 22Z",
  "M60 -10 C160 50 300 60 420 20 C560 60 700 60 820 18 C940 56 1080 50 1180 -10 C1080 22 940 30 820 4 C700 34 560 34 420 6 C300 34 160 26 60 -10Z",
  "M20 -10 L160 40 L480 14 L720 14 L1040 40 L1180 -10 L1040 18 L720 0 L480 0 L160 18Z",
];

function eye(h) {
  const ink = "#120a1c";
  const id = `anime-iris-${h}`;
  const white = "M-152 30 C-112 -14 -34 -44 46 -44 C98 -40 134 -18 154 14 C122 46 60 66 -10 66 C-70 66 -122 52 -152 30Z";
  return `<g><clipPath id="${id}-c"><path d="${white}"/></clipPath>${path(white, "#fff")}
<g clip-path="url(#${id}-c)"><g transform="translate(-4 0) scale(1.14)"><ellipse cx="6" cy="6" rx="62" ry="78" fill="hsl(${h} 90% 16%)"/><ellipse cx="6" cy="10" rx="54" ry="70" fill="url(#${id})"/>
<path d="M6 -48 L16 -8 L46 -26 L28 6 L62 14 L28 22 L42 56 L14 34 L6 76 L-4 34 L-34 54 L-18 22 L-52 14 L-18 6 L-36 -26 L-6 -8Z" fill="hsl(${h} 100% 74% / .55)"/>
<ellipse cx="6" cy="8" rx="20" ry="30" fill="${ink}"/></g><path d="M-90 -70 H130 V-20 C60 -32 -10 -28 -90 6Z" fill="hsl(${h} 60% 22% / .55)"/>
<ellipse cx="-20" cy="-18" rx="15" ry="19" fill="#fff"/><circle cx="32" cy="38" r="9" fill="#fff"/></g>
${path("M-186 50 C-146 -14 -52 -72 54 -66 C114 -60 160 -30 190 -36 C180 -8 166 4 152 18 C126 -18 90 -38 40 -38 C-44 -40 -112 -8 -146 34Z", ink)}
${path("M150 20 L196 6 L160 40Z M126 -30 L172 -70 L156 -26Z", ink)}
${line("M-84 66 C-40 82 40 82 98 58", ink, 6)}${line("M-126 -40 C-60 -80 40 -92 120 -70", `hsl(${h} 45% 48%)`, 5)}</g>`;
}

export function eyes(h, n) {
  const ink = "#120a1c";
  const brow = "M-206 -22 C-126 -84 10 -128 156 -132 L186 -114 C66 -100 -56 -66 -180 6Z";
  const id = `anime-iris-${h}`;
  const one = `${eye(h)}${path(brow, ink)}`;
  return `<svg viewBox="0 0 1200 420" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="hsl(${h} 95% 26%)"/><stop offset=".55" stop-color="hsl(${h} 96% 54%)"/><stop offset="1" stop-color="hsl(${(h + 40) % 360} 100% 78%)"/></linearGradient><linearGradient id="${id}-skin" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="hsl(${h} 46% 66%)"/><stop offset=".5" stop-color="hsl(${h} 70% 90%)"/><stop offset="1" stop-color="hsl(${h} 90% 97%)"/></linearGradient></defs>
<rect x="-60" y="-60" width="1320" height="540" fill="url(#${id}-skin)"/>
${path("M560 250 L604 356 L640 372 L600 380Z", `hsl(${h} 45% 74%)`)}${line("M598 330 L612 366 L642 370", ink, 5)}
${line("M196 356 l42 -22 M236 372 l42 -22 M962 334 l42 22 M922 350 l42 22", `hsl(${h} 70% 62%)`, 6)}
<g transform="translate(884 236) rotate(5)">${one}</g><g transform="translate(316 236) scale(-1 1) rotate(5)">${one}</g>
<g transform="translate(0 6)">${path(hair[n % 3], `hsl(${h} 40% 50% / .55)`, `transform="translate(10 22)"`)}${path(hair[n % 3], `hsl(${h} 72% 30%)`)}${path(shine[n % 3], `hsl(${h} 96% 70%)`)}</g></svg>`;
}
