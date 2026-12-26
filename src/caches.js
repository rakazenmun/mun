import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { agentDir } from "./store.js";

export const cacheOf = (id) => path.join(agentDir(id), "cache");

export function caches(dir, folder) {
  const at = (name) => (dir[0] === "/" ? path.posix : path).join(dir, name);
  return {
    XDG_CACHE_HOME: at("cache"),
    XDG_CONFIG_HOME: at("config"),
    XDG_DATA_HOME: at("data"),
    XDG_STATE_HOME: at("state"),
    npm_config_cache: at("npm"),
    npm_config_logs_max: "0",
    electron_config_cache: at("electron"),
    ...(!fs.existsSync(path.join(folder, ".yarnrc.yml")) && { YARN_CACHE_FOLDER: at("yarn") }),
    YARN_GLOBAL_FOLDER: at("berry"),
    BUN_INSTALL_CACHE_DIR: at("bun"),
    DENO_DIR: at("deno"),
    PLAYWRIGHT_BROWSERS_PATH: at("playwright"),
    PUPPETEER_CACHE_DIR: at("puppeteer"),
    CYPRESS_CACHE_FOLDER: at("cypress"),
    PIP_CACHE_DIR: at("pip"),
    PYTHONUSERBASE: at("python"),
    CARGO_HOME: at("cargo"),
    RUSTUP_HOME: at("rustup"),
    GOPATH: at("go"),
    GOCACHE: at("go-build"),
    BUNDLE_USER_HOME: at("bundle"),
    NUGET_PACKAGES: at("nuget"),
    DOTNET_CLI_HOME: at("dotnet"),
    // its first run left a certificate with a key in the repo, and every restore asked about seven certificate sites
    DOTNET_GENERATE_ASPNET_CERTIFICATE: "false",
    NUGET_CERT_REVOCATION_MODE: "offline",
  };
}

export function rust() {
  const dir = process.env.RUSTUP_HOME || path.join(os.homedir(), ".rustup");
  return fs.existsSync(dir) ? { RUSTUP_HOME: dir, RUSTUP_AUTO_INSTALL: "0" } : {};
}

const BOX = "/tmp/mun-cache";

export const inBox = (folder) => ({ ...caches(BOX, folder), GRADLE_USER_HOME: `${BOX}/gradle`, MAVEN_ARGS: `-Dmaven.repo.local=${BOX}/maven` });
