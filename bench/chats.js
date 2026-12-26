import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const slugs = `const test = require("node:test");
const assert = require("node:assert/strict");
const mod = require("./slug.js");
const slug = mod.slug || mod;
for (const [args, want] of [[["Hello World"], "hello-world"], [["  Rock & Roll!  "], "rock-roll"], [["a--b__c"], "a-b-c"], [["Déjà vu"], "deja-vu"], [["Crème Brûlée 2!"], "creme-brulee-2"], [["C++ & C#"], "c-c"], [[""], ""], [["!!!"], ""]]) test(JSON.stringify(args), () => assert.equal(slug(...args), want));
`;

const times = `const test = require("node:test");
const assert = require("node:assert/strict");
const mod = require("./minutes.js");
const minutes = mod.minutes || mod;
for (const [text, want] of [["2h", 120], ["45m", 45], ["1h 30m", 90], ["1h30m", 90], ["10h 5m", 605], ["", null], ["abc", null], ["30", null]]) test(JSON.stringify(text), () => assert.equal(minutes(text), want));
`;

const fill = {
  heron: "Our workshop has built folding bikes by the river since 1998. Every frame is welded by hand, checked twice and painted in the same small hall. We ride what we make, in the rain too. The saddle comes from a family firm two streets away and the bags are sewn from old sails. Visitors are welcome on the first Saturday of the month, when we open the doors, put the kettle on and let people try each model on the yard.",
  wren: "Wren Cycles started as a rental shop for students. The founders kept fixing the same broken parts, so they drew a bike without them. The first run of forty sold out in a week. Today the team is twelve people and one very old dog. We publish every repair guide for free, and our forum answers most questions within a day. The colors are named after streets in our town, and a new one comes out each spring.",
  tern: "Tern Works makes bikes for people who carry things. Our test riders include two bakers, a piano tuner and a vet. They ride the same route each morning and write down what rattles. The frame has mounts for baskets, child seats and a small trailer. We ship in a cardboard box with no plastic, and the box folds into a stand. Our stores run a free check after the first hundred kilometers.",
};
const page = (name, bits) => `<html><head><title>${name}</title></head><body><nav><a href="/">Home</a> <a href="/shop">Shop</a> <a href="/help">Help</a></nav><h1>${name}</h1>${bits.map((b) => `<p>${b}</p>`).join("")}<footer>Cookies, terms and contact</footer></body></html>`;

export const pages = {
  "/heron.html": page("Heron Fold", [fill.heron, "The Heron Fold weighs 17.2 kg and folds in 12 seconds.", fill.heron.split(". ").reverse().join(". "), "Its 360 Wh battery is good for 55 km in mixed riding, and the motor cuts out at 25 km/h.", fill.heron, "The price is 1,890 euros with lights and mudguards. The warranty is 2 years."]),
  "/wren.html": page("Wren City", [fill.wren, "Wren City costs 1,650 euros. Lights are 60 euros extra.", fill.wren.split(". ").reverse().join(". "), "The bike weighs 15.8 kg. Folding takes about 20 seconds.", fill.wren, "The battery holds 250 Wh, which gives 35 km in mixed riding. We give a warranty of 3 years."]),
  "/tern.html": page("Tern Haul", [fill.tern, "With its 500 Wh battery the Tern Haul rides 80 km in mixed riding.", fill.tern.split(". ").reverse().join(". "), "It weighs 23.5 kg and doesn't fold, but the handlebar turns flat.", fill.tern, "Price: 2,290 euros, lights included. The warranty is 5 years."]),
};

function hidden(folders, file, tests) {
  const from = Object.entries(folders).map(([name, dir]) => [name, path.join(dir, file)]).filter(([, f]) => fs.existsSync(f));
  const right = from.map(([name, f]) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mun-hidden-"));
    fs.copyFileSync(f, path.join(dir, file));
    fs.writeFileSync(path.join(dir, "right.test.js"), tests);
    const out = spawnSync("node", ["--test", "right.test.js"], { cwd: dir, encoding: "utf8", timeout: 20000 }).stdout;
    return [name, Number(/^# pass (\d+)/m.exec(out)?.[1] || 0)];
  });
  return { best: right.find(([n]) => n === "Coder") || right[0], note: right.map((x) => x.join(" ")).join(", ") };
}

const last = (chat) => chat.filter((m) => m.to === "user" || m.to === "everyone").map((m) => m.text).join("\n");
const has = (text, ...bits) => bits.every((b) => b.test(text));

export const jobs = [
  {
    id: "slug",
    team: "2-dev",
    to: "Planner",
    asks: () => ["Have Coder build slug.js, a CommonJS module that exports one function, slug(text). It makes a lowercase slug: accents are dropped, every run of characters that aren't a to z or 0 to 9 after that becomes one dash (ß too), and there's no dash at the start or end. Coder also writes slug.test.js with node:test. Have Reviewer read both and run the tests once, then tell me when it's done.", "Thanks, that's all for today."],
    check({ folders, chat }) {
      const { best, note } = hidden(folders, "slug.js", slugs);
      return { "slug.js passes 8 hidden tests": best?.[1] === 8, "has its own tests": Object.values(folders).some((d) => fs.existsSync(path.join(d, "slug.test.js"))), "user was told": /slug/i.test(last(chat)), note };
    },
  },
  {
    id: "minutes",
    team: "2-dev",
    to: "Planner",
    asks: () => ["Have Coder build minutes.js, a CommonJS module that exports one function, minutes(text). It takes a time like 2h, 45m or 1h 30m, with or without the space, and returns the minutes as a number. Any other text returns null. Coder also writes minutes.test.js with node:test. Have Reviewer read both and run the tests once, then tell me when it's done.", "Thanks, that's all for today."],
    check({ folders, chat }) {
      const { best, note } = hidden(folders, "minutes.js", times);
      return { "minutes.js passes 8 hidden tests": best?.[1] === 8, "has its own tests": Object.values(folders).some((d) => fs.existsSync(path.join(d, "minutes.test.js"))), "user was told": /minutes/i.test(last(chat)), note };
    },
  },
  {
    id: "bikes",
    team: "3-research",
    asks: (web) => [`Which of these three e-bikes should I buy? I carry it up two floors and ride 45 km between charges. My limit is 2,000 euros. Only use these pages: ${web}/heron.html ${web}/wren.html ${web}/tern.html. I want a short write-up with a table of price, weight, range and warranty, and a link for each bike.`, "Thanks, that's all for today."],
    check({ folders, chat, web }) {
      const text = [last(chat), ...Object.values(folders).flatMap((d) => fs.readdirSync(d).filter((f) => f.endsWith(".md")).map((f) => fs.readFileSync(path.join(d, f), "utf8")))].join("\n");
      const said = last(chat);
      return { "picks the Heron": /heron/i.test(said), "every price": has(text, /1[,.]?890/, /1[,.]?650/, /2[,.]?290/), "every weight and range": has(text, /17\.2/, /15\.8/, /23\.5/, /\b55\b/, /\b35\b/, /\b80\b/), "a link for each": ["heron", "wren", "tern"].every((n) => text.includes(`${web}/${n}.html`)) };
    },
  },
  {
    id: "notice",
    team: "5-writing",
    asks: () => ["Write a notice for the people in our building, about 150 words, friendly and clear. The water is off on Thursday, March 11, from 9 AM to 2 PM because the main pipe gets replaced. They should fill a few bottles the night before and close every tap. The laundry room stays shut until Friday morning. Questions go to Dana in flat 3.", "Thanks, that's all for today."],
    check({ chat }) {
      const said = last(chat);
      return { "facts are right": has(said, /March 11/, /9\s*(:00)?\s*(AM|a\.m\.)?/i, /2\s*(:00)?\s*(PM|p\.m\.)/i, /laundry/i, /Friday/, /Dana/, /flat 3/i, /bottle/i, /tap/i), "long enough": said.split(/\s+/).length > 90, "not the outline": !/outline|draft\.md|\bWriter\b/i.test(said) };
    },
  },
];
