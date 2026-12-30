import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.MUN_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "mun-computer-"));
const { nvidia, registry, amd, spare, computer } = await import("../src/computer.js");
const GB = 2 ** 30;

test("nvidia-smi gives the biggest card", () => {
  assert.deepEqual(nvidia("NVIDIA GeForce GTX 1050, 2048\nNVIDIA GeForce RTX 4060, 8188\n"), { name: "NVIDIA GeForce RTX 4060", memory: 8188 * 2 ** 20 });
  assert.equal(nvidia(""), null);
  assert.equal(nvidia("NVIDIA-SMI has failed because it couldn't communicate with the NVIDIA driver.\n"), null);
});

test("the windows registry gives a card's real memory, not the 4 GB wmi stops at", () => {
  const key = "HKEY_LOCAL_MACHINE\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}";
  const text = [
    "", key, "    Class    REG_SZ    Display", "",
    `${key}\\0000`, "    DriverDesc    REG_SZ    Intel(R) UHD Graphics 770", "    HardwareInformation.qwMemorySize    REG_QWORD    0x8000000", "",
    `${key}\\0001`, "    DriverDesc    REG_SZ    AMD Radeon RX 7600", "    HardwareInformation.qwMemorySize    REG_QWORD    0x1ff000000", "",
    `${key}\\0001\\UMD`, "    Something    REG_SZ    1", "", "ERROR: Access is denied.", "",
  ].join("\r\n");
  assert.deepEqual(registry(text), { name: "AMD Radeon RX 7600", memory: 0x1ff000000 });
  assert.equal(registry("ERROR: Access is denied.\r\n"), null);
});

test("an amd card on linux is read from its driver", { skip: process.platform === "win32" && "the folder is a linux one" }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mun-drm-"));
  const put = (card, files) => {
    fs.mkdirSync(path.join(root, card, "device"), { recursive: true });
    for (const [f, t] of Object.entries(files)) fs.writeFileSync(path.join(root, card, "device", f), t);
  };
  put("card0", { vendor: "0x8086\n" });
  put("card1", { vendor: "0x1002\n", mem_info_vram_total: `${16 * GB}\n` });
  put("card1-DP-1", {});
  assert.deepEqual(amd(root), { name: "AMD graphics", memory: 16 * GB });
  assert.equal(amd(path.join(root, "none")), null);
});

test("a model leaves room for your other programs", () => {
  const at = (gb, card) => Math.round((spare({ memory: gb * GB, card: card && { memory: card * GB } }) / GB) * 10) / 10;
  assert.deepEqual([4, 8, 16, 32, 64].map((g) => at(g)), [2.6, 5, 10, 22, 46]);
  assert.equal(at(16, 24), 23, "a big card holds more than the computer's own memory");
  assert.equal(at(32, 8), 22);
});

test("this computer can be read", async () => {
  const c = await computer();
  assert.equal(c.memory, os.totalmem());
  assert.ok(c.disk > 0);
  assert.ok(c.spare > 0 && c.spare < Math.max(c.memory, c.card?.memory || 0));
  if (process.platform === "darwin") assert.ok(c.chip);
});
