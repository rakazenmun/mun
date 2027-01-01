import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const version = (process.argv[2] || pkg.version).replace(/^v/, "");
const repo = "rakazenmun/mun";
const id = "WilliamNguyen.mun";
const guid = "4b90f144-3953-594c-8802-a3d4f2dc138a";
const schema = "1.28.0";
const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
const exe = `https://github.com/${repo}/releases/download/v${version}/mun-${version}-win-x64.exe`;
const copyright = readFileSync(join(root, "LICENSE"), "utf8").match(/^Copyright.*$/m)[0];

async function sha(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  const hash = createHash("sha256");
  for await (const chunk of res.body) hash.update(chunk);
  return hash.digest("hex");
}

async function release() {
  const res = await fetch(`https://api.github.com/repos/${repo}/releases/tags/v${version}`, { headers: { accept: "application/vnd.github+json", ...(token ? { authorization: `Bearer ${token}` } : {}) } });
  if (!res.ok) throw new Error(`no release v${version} (${res.status})`);
  return res.json();
}

function yaml(type, fields) {
  const lines = [`# yaml-language-server: $schema=https://aka.ms/winget-manifest.${type}.${schema}.schema.json`, ""];
  const put = (obj, pad) => {
    for (const [k, v] of Object.entries(obj)) {
      if (Array.isArray(v)) {
        lines.push(`${pad}${k}:`);
        for (const item of v) {
          const at = lines.length;
          put(item, pad + "  ");
          lines[at] = lines[at].replace(`${pad}  `, `${pad}- `);
        }
      } else if (v && typeof v === "object") {
        lines.push(`${pad}${k}:`);
        put(v, pad + "  ");
      } else lines.push(`${pad}${k}: ${typeof v === "string" && /[:#'"{}\[\],&*?|<>=!%@`]|^\s|\s$/.test(v) ? JSON.stringify(v) : v}`);
    }
  };
  put(fields, "");
  return lines.join("\n") + "\n";
}

const [hash, rel] = await Promise.all([sha(exe), release()]);
const date = rel.published_at.slice(0, 10);
const head = { PackageIdentifier: id, PackageVersion: version };
const tail = { ManifestVersion: schema };

const bucket = join(root, "bucket", "mun.json");
const scoop = JSON.parse(readFileSync(bucket, "utf8"));
scoop.version = version;
scoop.description = pkg.description;
scoop.bin = "resources\\bin\\mun.cmd";
scoop.architecture["64bit"] = { url: `${exe}#/dl.7z`, hash };
writeFileSync(bucket, JSON.stringify(scoop, null, 4) + "\n");

const dir = join(root, "winget", "manifests", id[0].toLowerCase(), ...id.split("."), version);
mkdirSync(dir, { recursive: true });
const one = (scope, flag) => ({ Architecture: "x64", Scope: scope, InstallerUrl: exe, InstallerSha256: hash.toUpperCase(), InstallerSwitches: { Custom: flag }, ...(scope === "machine" ? { ElevationRequirement: "elevatesSelf" } : {}) });

writeFileSync(join(dir, `${id}.yaml`), yaml("version", { ...head, DefaultLocale: "en-US", ManifestType: "version", ...tail }));
writeFileSync(join(dir, `${id}.installer.yaml`), yaml("installer", {
  ...head,
  InstallerType: "nullsoft",
  InstallerSwitches: { Upgrade: "--updated" },
  UpgradeBehavior: "install",
  ProductCode: guid,
  ReleaseDate: date,
  Installers: [one("user", "/currentuser"), one("machine", "/allusers")],
  ManifestType: "installer",
  ...tail,
}));
writeFileSync(join(dir, `${id}.locale.en-US.yaml`), yaml("defaultLocale", {
  ...head,
  PackageLocale: "en-US",
  Publisher: pkg.author,
  PublisherUrl: "https://github.com/rakazenmun",
  PublisherSupportUrl: `https://github.com/${repo}/issues`,
  PrivacyUrl: `https://github.com/${repo}/blob/main/PRIVACY.md`,
  Author: pkg.author,
  PackageName: pkg.build.productName,
  PackageUrl: `https://github.com/${repo}`,
  License: pkg.license,
  LicenseUrl: `https://github.com/${repo}/blob/main/LICENSE`,
  Copyright: copyright,
  ShortDescription: pkg.description,
  Moniker: "mun",
  ReleaseNotesUrl: rel.html_url,
  ManifestType: "defaultLocale",
  ...tail,
}));

console.log(`bucket/mun.json -> ${version}\n${dir}\nsha256 ${hash}`);
