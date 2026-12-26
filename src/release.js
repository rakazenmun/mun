const RELEASES = process.env.MUN_RELEASES_URL || "https://api.github.com/repos/rakazenmun/mun/releases/latest";
const PAGES = process.env.MUN_RELEASES_URL || "https://github.com/rakazenmun/mun/releases";

export function newer(tag, now) {
  const a = String(tag).replace(/^v/, "").split(/[.-]/).map(Number);
  const b = String(now).replace(/^v/, "").split(/[.-]/).map(Number);
  for (let i = 0; i < 3; i++) {
    if ((a[i] || 0) > (b[i] || 0)) return true;
    if ((a[i] || 0) < (b[i] || 0)) return false;
  }
  return false;
}

// GitHub answers 60 of these an hour for a whole address, so an office or a VPN never heard of a new version
async function plain(now, arch) {
  const res = await fetch(`${PAGES}/latest/download/latest-mac.yml`, { headers: { "user-agent": "mun" } });
  if (!res.ok) return null;
  const text = await res.text();
  const version = /^version: (\d+\.\d+\.\d+)$/m.exec(text)?.[1];
  if (!version || !newer(version, now)) return null;
  const files = [...text.matchAll(/^ +- url: ([\w.-]+\.dmg)$/gm)].map((m) => m[1]);
  const dmg = files.find((f) => f.includes(arch)) || files[0];
  const page = `${PAGES}/tag/v${version}`;
  return { version, url: dmg ? `${PAGES}/download/v${version}/${dmg}` : page, page };
}

export async function latest(now, arch = process.arch) {
  const res = await fetch(RELEASES, { headers: { accept: "application/vnd.github+json", "user-agent": "mun" } });
  if ([403, 429].includes(res.status)) return plain(now, arch);
  if (!res.ok) return null;
  const r = await res.json();
  if (r.draft || r.prerelease || !newer(r.tag_name, now)) return null;
  const dmgs = (r.assets || []).filter((a) => a.name.endsWith(".dmg"));
  const dmg = dmgs.find((a) => a.name.includes(arch)) || dmgs[0];
  return { version: r.tag_name.replace(/^v/, ""), url: dmg ? dmg.browser_download_url : r.html_url, page: r.html_url };
}
