import test from "node:test";
import assert from "node:assert/strict";
import { more, why } from "../web/why.js";

test("common failures get a short plain reason", () => {
  assert.equal(why("list_files", "ENOENT: no such file or directory, lstat '/x'"), "no such folder");
  assert.equal(why("read_file", "EACCES: permission denied, open '/x'"), "no permission");
  assert.equal(why("edit_file", "edit_file needs 'new' as text."), "the model left something out");
  assert.equal(why("edit_file", "Couldn't find old in a.txt. x"), "couldn't find the text to change");
  assert.equal(why("read_file", "There is no a.txt. Files here: b.txt"), "no such file");
  assert.equal(why("read_file", "Something else"), "");
  const e = { name: "read_file", output: "ENOENT: no such file or directory, lstat '/a/sam/Documents'" };
  assert.equal(more({ ...e, label: "Documents/x.txt" }, (p) => p), "There's no Documents/x.txt in this agent's own folder. If it's somewhere else on this computer, attach it or give its full path.");
  assert.equal(more({ ...e, label: "/a/ann/x.txt" }, (p) => p.replace("/a", "~")), "There's no file at ~/ann/x.txt. If it's somewhere else on this computer, attach it or give its full path.");
  assert.equal(more({ name: "edit_file", output: "edit_file needs 'new' as text." }), "The model left out part of this step, so nothing was changed.");
});
