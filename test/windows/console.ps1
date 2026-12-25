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
  [DllImport("kernel32", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool ReadConsoleOutputCharacterW(IntPtr h, StringBuilder text, uint n, Coord at, out uint got);
  [DllImport("kernel32", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool WriteConsoleInputW(IntPtr h, Input[] list, uint n, out uint did);
  static IntPtr Open(string name) { return CreateFileW(name, 0xC0000000, 3, IntPtr.Zero, 3, 0, IntPtr.Zero); }

  public static string Read() {
    var h = Open("CONOUT$");
    Info i;
    if (!GetConsoleScreenBufferInfo(h, out i)) return "";
    var all = new StringBuilder();
    for (short y = 0; y <= i.Cursor.Y; y++) {
      var row = new StringBuilder(i.Size.X + 1);
      uint got;
      ReadConsoleOutputCharacterW(h, row, (uint)i.Size.X, new Coord { X = 0, Y = y }, out got);
      all.Append(row.ToString().TrimEnd()).Append("\n");
    }
    return all.ToString();
  }

  public static void Send(string text) {
    var h = Open("CONIN$");
    foreach (var c in text) {
      var key = c == '\r' ? (ushort)13 : c == '\x03' ? (ushort)67 : (ushort)0;
      var down = new Input { Type = 1, Down = 1, Repeat = 1, Key = key, Char = c, State = c == '\x03' ? 8u : 0u };
      var up = down;
      up.Down = 0;
      uint did;
      WriteConsoleInputW(h, new[] { down, up }, 2, out did);
    }
  }
}
"@

$todo = @(Get-Content $steps -Raw -Encoding UTF8 | ConvertFrom-Json)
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
    [Con]::Send([string]$todo[$n].key)
    $n++
  }
  Start-Sleep -Milliseconds 100
}
[void][Con]::FreeConsole()
if (!$p.HasExited) { Start-Process taskkill -ArgumentList "/pid $($p.Id) /T /F" -WindowStyle Hidden -Wait }
$out = [Text.Encoding]::UTF8.GetBytes($text)
[Console]::OpenStandardOutput().Write($out, 0, $out.Length)
