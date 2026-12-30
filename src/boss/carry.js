import * as store from "../store.js";
import { git, safe } from "../git.js";
import { eachRepo } from "../roots.js";

// an agent that comes after another one starts from its branch, or it would write tests for code it can't see
export async function carry(to, from) {
  const out = [];
  for (const a of eachRepo(to.data).filter((x) => x.git)) for (const b of from.flatMap(eachRepo).filter((x) => x.git && store.sameDir(x.git.repo, a.git.repo))) {
    const at = [...safe(), "-c", `user.name=${a.name} (mun)`, "-c", "user.email=agent@mun.local"];
    try {
      await git(a.folder, ...at, "merge", "-q", "--ff", "--no-verify", "--no-gpg-sign", "-m", `Merge ${b.git.branch}`, `refs/heads/${b.git.branch}`);
      out.push({ name: b.name, branch: b.git.branch });
    } catch {
      await git(a.folder, ...at, "merge", "--abort").catch(() => {});
      out.push({ name: b.name, branch: b.git.branch, clash: true });
    }
  }
  return out;
}
