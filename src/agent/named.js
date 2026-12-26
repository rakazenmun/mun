const small = new Set("a an the and or but so to of in on at by for from with into it its is are was were be as that this these those there then than when while if not no do does did can could would should will please you we i me my our your their some any all just also make sure so it say says called named what which how".split(" "));
const starts = /^(?:fix|add|make|write|create|update|change|find|look|check|build|implement|remove|delete|use|get|let|help|try|run|read|review|explain|show|tell|give|refactor|clean|improve|move|rename|test|see|go|want|need|like|hi|hey|hello|ok|okay)$/;
const spare = ["Bo", "Cy", "Dee", "Eli", "Fay", "Gus", "Ivy", "Jo", "Kai", "Lou", "Max", "Nia", "Oz", "Pia", "Quin", "Rae", "Sol", "Tess", "Uma", "Vic", "Wes", "Zoe"];

// two or three words of the task that say what it's about, so the branch reads well too
export function nameFor(task, taken) {
  const words = String(task || "").split(/\n|[.!?](?:\s|$)/)[0].toLowerCase().match(/[\p{L}\p{N}_]+(?:[.-][\p{L}\p{N}_]+)*/gu) || [];
  const some = words.map((w) => w.replace(/\.\w{1,5}$/, "")).filter((w, i) => w.length > 1 && w.length < 20 && !small.has(w) && !(i === 0 && starts.test(w)));
  const main = some.filter((w) => !starts.test(w));
  const told = main.length > 1 ? main : some;
  const list = told.slice(0, 2).join("-").length < 9 ? told.slice(0, 3) : told.slice(0, 2);
  const base = list.join("-").slice(0, 28) || spare.find((n) => !taken(n)) || "agent";
  for (let n = 1; ; n++) {
    const name = n > 1 ? `${base}-${n}` : base;
    if (!taken(name)) return name;
  }
}
