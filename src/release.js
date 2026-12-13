const RELEASES = process.env.MUN_RELEASES_URL || "https://api.github.com/repos/rakazenmun/mun/releases/latest";

export function newer(tag, now) {
  const a = String(tag).replace(/^v/, "").split(/[.-]/).map(Number);
  const b = String(now).replace(/^v/, "").split(/[.-]/).map(Number);
  for (let i = 0; i < 3; i++) {
    if ((a[i] || 0) > (b[i] || 0)) return true;
    if ((a[i] || 0) < (b[i] || 0)) return false;
  }
  return false;
}

export async function latest(now, arch = process.arch) {
  const res = await fetch(RELEASES, { headers: { accept: "application/vnd.github+json", "user-agent": "mun" } });
  if (!res.ok) return null;
  const r = await res.json();
  if (r.draft || r.prerelease || !newer(r.tag_name, now)) return null;
  const dmgs = (r.assets || []).filter((a) => a.name.endsWith(".dmg"));
  const dmg = dmgs.find((a) => a.name.includes(arch)) || dmgs[0];
  return { version: r.tag_name.replace(/^v/, ""), url: dmg ? dmg.browser_download_url : r.html_url, page: r.html_url };
}
