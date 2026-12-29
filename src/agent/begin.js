import * as agents from "../agent.js";
import * as prep from "../ready.js";

export async function begin(b) {
  let a = agents.create(b);
  try {
    await prep.keep(b.ready);
    if (b.repo?.trim()) a = await agents.useGit(a.id, b.repo, { branch: b.branch, later: true });
    for (const f of Array.isArray(b.more) ? b.more : []) if (String(f).trim()) a = await agents.addFolder(a.id, f, { branch: b.branch, later: true });
    agents.setUp(agents.get(a.id));
    return a;
  } catch (err) {
    agents.remove(a.id);
    throw err;
  }
}
