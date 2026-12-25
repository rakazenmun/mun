export function parse(link) {
  const text = String(link || "").trim();
  const [, repo, kind, number] = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+\/[\w.-]+)\/(issues|pull)\/(\d{1,9})(?:[/?#]\S*)?$/i.exec(text) || /^([\w.-]+\/[\w.-]+)(#)(\d{1,9})$/.exec(text) || [];
  if (!repo || repo.split("/").some((p) => /^\.+$/.test(p))) throw new Error("Paste a link to a GitHub issue, like https://github.com/owner/name/issues/42.");
  if (kind.toLowerCase() === "pull") throw new Error("That link is a pull request. Paste a link to an issue.");
  return { repo, number: Number(number) };
}

export const isLink = (text) => /^(?:https?:\/\/)?(?:www\.)?github\.com\/\S+$|^[\w.-]+\/[\w.-]+#\d+$/i.test(String(text).trim());
