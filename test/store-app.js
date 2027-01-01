import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const code = `
using System; using System.IO; using System.Runtime.InteropServices; using System.Text; using Microsoft.Win32.SafeHandles;
public class StoreApp {
  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern SafeFileHandle CreateFileW(string name, uint access, uint share, IntPtr sec, uint how, uint flags, IntPtr other);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool DeviceIoControl(SafeFileHandle h, uint code, byte[] data, int size, IntPtr o, int n, out int got, IntPtr wait);
  public static void Make(string at) {
    var text = Encoding.Unicode.GetBytes("Mun.Fake_1\\0Mun.Fake_1!App\\0C:\\\\Program Files\\\\WindowsApps\\\\Mun.Fake_1\\\\app.exe\\0" + "0\\0");
    var all = new byte[12 + text.Length];
    BitConverter.GetBytes(0x8000001Bu).CopyTo(all, 0);
    BitConverter.GetBytes((ushort)(4 + text.Length)).CopyTo(all, 4);
    BitConverter.GetBytes(3u).CopyTo(all, 8);
    text.CopyTo(all, 12);
    File.WriteAllBytes(at, new byte[0]);
    using (var h = CreateFileW(at, 0x40000000, 0, IntPtr.Zero, 3, 0x02200000, IntPtr.Zero)) {
      int got;
      if (h.IsInvalid || !DeviceIoControl(h, 0x900A4, all, all.Length, IntPtr.Zero, 0, out got, IntPtr.Zero)) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
    }
  }
}`;

// the link Windows keeps in WindowsApps for python and other Store apps
export function storeApp(...files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "store-app-"));
  const make = files.map((f) => `[StoreApp]::Make('${f.replaceAll("'", "''")}')`).join("\n");
  fs.writeFileSync(path.join(dir, "make.ps1"), `\ufeff$ErrorActionPreference = 'Stop'\nAdd-Type -TypeDefinition @'\n${code}\n'@\n${make}\n`);
  execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", path.join(dir, "make.ps1")], { stdio: "inherit" });
  fs.rmSync(dir, { recursive: true, force: true });
  for (const f of files) {
    let why = "";
    try {
      fs.statSync(f);
    } catch (err) {
      why = err.code;
    }
    if (why !== "EACCES") throw new Error(`${f} isn't like a Store app, looking at it gives ${why || "a file"}`);
  }
}
