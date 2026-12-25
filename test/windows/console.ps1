param([string]$cwd, [string]$line, [string]$steps, [int]$seconds = 60)

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class Con {
  [StructLayout(LayoutKind.Sequential)] public struct Coord { public short X; public short Y; }
  [StructLayout(LayoutKind.Sequential)] public struct Rect { public short L; public short T; public short R; public short B; }
  [StructLayout(LayoutKind.Sequential)] public struct Info { public Coord Size; public Coord Cursor; public ushort Attr; public Rect Window; public Coord Max; }
  [StructLayout(LayoutKind.Explicit, CharSet = CharSet.Unicode)] public struct Input {
    [FieldOffset(0)] public ushort Type;
    [FieldOffset(4)] public int Down;
    [FieldOffset(8)] public ushort Repeat;
    [FieldOffset(10)] public ushort Key;
    [FieldOffset(12)] public ushort Scan;
    [FieldOffset(14)] public char Char;
    [FieldOffset(16)] public uint State;
  }
  [DllImport("kernel32", SetLastError = true)] public static extern bool FreeConsole();
  [DllImport("kernel32", SetLastError = true)] public static extern bool AttachConsole(uint pid);
  [DllImport("kernel32", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr CreateFileW(string name, uint access, uint share, IntPtr sec, uint how, uint flags, IntPtr more);
  [DllImport("kernel32", SetLastError = true)] static extern bool GetConsoleScreenBufferInfo(IntPtr h, out Info info);
  [DllImport("kernel32", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool ReadConsoleOutputCharacterW(IntPtr h, [Out] char[] text, uint n, Coord at, out uint got);
  [DllImport("kernel32", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool WriteConsoleInputW(IntPtr h, Input[] list, uint n, out uint did);
  [DllImport("kernel32", SetLastError = true)] static extern bool GetConsoleMode(IntPtr h, out uint mode);
  [DllImport("user32", CharSet = CharSet.Unicode)] static extern short VkKeyScanW(char c);
  [DllImport("user32")] static extern uint MapVirtualKeyW(uint code, uint how);
  static IntPtr Open(string name) { return CreateFileW(name, 0xC0000000, 3, IntPtr.Zero, 3, 0, IntPtr.Zero); }

  public static string Read() {
    var h = Open("CONOUT$");
    Info i;
    if (!GetConsoleScreenBufferInfo(h, out i)) return "";
    var all = new StringBuilder();
    for (short y = 0; y <= i.Cursor.Y; y++) {
      var row = new char[i.Size.X];
      uint got;
      ReadConsoleOutputCharacterW(h, row, (uint)i.Size.X, new Coord { X = 0, Y = y }, out got);
      all.Append(new string(row, 0, (int)got).TrimEnd()).Append("\n");
    }
    return all.ToString();
  }

  public static string Send(string text) {
    var h = Open("CONIN$");
    uint mode;
    GetConsoleMode(h, out mode);
    var note = "mode " + mode;
    foreach (var c in text) {
      var code = c == '\x03' ? (short)0x243 : VkKeyScanW(c);
      var key = (ushort)(code & 0xff);
      var state = ((code & 0x100) != 0 ? 16u : 0u) | ((code & 0x200) != 0 ? 8u : 0u);
      var down = new Input { Type = 1, Down = 1, Repeat = 1, Key = key, Scan = (ushort)MapVirtualKeyW(key, 0), Char = c, State = state };
      var up = down;
      up.Down = 0;
      uint did;
      var ok = WriteConsoleInputW(h, new[] { down, up }, 2, out did);
      note += " " + key + ":" + did + (ok ? "" : " error " + Marshal.GetLastWin32Error());
    }
    return note;
  }
}
"@

$todo = @(Get-Content $steps -Raw -Encoding UTF8 | ConvertFrom-Json | ForEach-Object { $_ })
$p = Start-Process cmd.exe -ArgumentList "/v:on /d /c `"$line & echo EXIT !errorlevel! & ping -n 8 127.0.0.1 >nul`"" -WorkingDirectory $cwd -PassThru
[void][Con]::FreeConsole()
for ($i = 0; $i -lt 50 -and !([Con]::AttachConsole($p.Id)); $i++) { Start-Sleep -Milliseconds 100 }
$end = (Get-Date).AddSeconds($seconds)
$text = ""
$n = 0
while ((Get-Date) -lt $end) {
  $now = [Con]::Read()
  if ($now) { $text = $now }
  if ($text -match "(?m)^EXIT -?\d+") { break }
  if ($n -lt $todo.Count -and $text -match $todo[$n].wait) {
    Start-Sleep -Milliseconds 700
    [Console]::Error.WriteLine([Con]::Send([string]$todo[$n].key))
    $n++
  }
  Start-Sleep -Milliseconds 100
}
[void][Con]::FreeConsole()
if (!$p.HasExited) { Start-Process taskkill -ArgumentList "/pid $($p.Id) /T /F" -WindowStyle Hidden -Wait }
$out = [Text.Encoding]::UTF8.GetBytes($text)
[Console]::OpenStandardOutput().Write($out, 0, $out.Length)
