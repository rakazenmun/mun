using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;
using System.Threading;

static class Wall {
  const uint TOKEN_ALL = 0xF01FF, STARTF = 0x100, UNICODE_ENV = 0x400;

  [StructLayout(LayoutKind.Sequential)] struct SidAttr { public IntPtr Sid; public uint Attr; }
  [StructLayout(LayoutKind.Sequential)] struct SecAttr { public int Size; public IntPtr Desc; public int Inherit; }
  [StructLayout(LayoutKind.Sequential)] struct Proc { public IntPtr Process, Thread; public int Pid, Tid; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct Start {
    public int Size; public string Reserved, Desktop, Title;
    public int X, Y, W, H, Cw, Ch, Fill, Flags; public short Show, Reserved2; public IntPtr Reserved3, In, Out, Err;
  }

  [DllImport("advapi32", SetLastError = true)] static extern bool OpenProcessToken(IntPtr p, uint access, out IntPtr token);
  [DllImport("advapi32", SetLastError = true)] static extern bool CreateRestrictedToken(IntPtr token, uint flags, int nDeny, SidAttr[] deny, int nPriv, IntPtr priv, int nLimit, SidAttr[] limit, out IntPtr made);
  [DllImport("advapi32", SetLastError = true)] static extern bool SetTokenInformation(IntPtr token, int kind, IntPtr data, int size);
  [DllImport("advapi32", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool CreateProcessAsUserW(IntPtr token, string app, StringBuilder line, IntPtr pa, IntPtr ta, bool inherit, uint flags, IntPtr env, string cwd, ref Start start, out Proc made);
  [DllImport("advapi32", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool ConvertStringSecurityDescriptorToSecurityDescriptorW(string text, int rev, out IntPtr desc, IntPtr size);
  [DllImport("advapi32", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool ConvertStringSidToSidW(string text, out IntPtr sid);
  [DllImport("advapi32", SetLastError = true)] static extern bool GetSecurityDescriptorDacl(IntPtr desc, out bool has, out IntPtr acl, out bool usual);
  [DllImport("advapi32", SetLastError = true)] static extern bool GetSecurityDescriptorSacl(IntPtr desc, out bool has, out IntPtr acl, out bool usual);
  [DllImport("advapi32", CharSet = CharSet.Unicode)] static extern int SetNamedSecurityInfoW(string name, int kind, int what, IntPtr owner, IntPtr group, IntPtr dacl, IntPtr sacl);
  [DllImport("advapi32", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool GetFileSecurityW(string name, int what, byte[] desc, int size, out int need);
  [DllImport("advapi32", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool SetFileSecurityW(string name, int what, IntPtr desc);
  [DllImport("advapi32")] static extern int SetSecurityInfo(IntPtr thing, int kind, int what, IntPtr owner, IntPtr group, IntPtr dacl, IntPtr sacl);
  [DllImport("advapi32", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool CreateProcessWithLogonW(string user, string domain, string pass, int how, string app, StringBuilder line, uint flags, IntPtr env, string cwd, ref Start start, out Proc made);
  [DllImport("kernel32")] static extern IntPtr GetEnvironmentStringsW();
  [DllImport("kernel32")] static extern IntPtr GetCurrentProcess();
  [DllImport("kernel32")] static extern IntPtr GetStdHandle(int n);
  [DllImport("kernel32")] static extern uint WaitForSingleObject(IntPtr h, uint ms);
  [DllImport("kernel32")] static extern bool GetExitCodeProcess(IntPtr h, out uint code);
  [DllImport("user32", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr CreateWindowStationW(string name, int flags, uint access, ref SecAttr sec);
  [DllImport("user32", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr CreateDesktopW(string name, IntPtr dev, IntPtr mode, int flags, uint access, ref SecAttr sec);
  [DllImport("user32", SetLastError = true)] static extern IntPtr GetProcessWindowStation();
  [DllImport("user32", SetLastError = true)] static extern bool SetProcessWindowStation(IntPtr h);
  [DllImport("user32", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool GetUserObjectInformationW(IntPtr h, int what, StringBuilder text, int size, out int need);

  static readonly string me = WindowsIdentity.GetCurrent().User.Value;

  static void Check(bool ok, string what) {
    if (!ok) throw new Exception(what + ": " + new Win32Exception(Marshal.GetLastWin32Error()).Message);
  }

  static SidAttr Sid(string text) {
    IntPtr sid;
    Check(ConvertStringSidToSidW(text, out sid), "sid " + text);
    return new SidAttr { Sid = sid };
  }

  static IntPtr Desc(string sddl) {
    IntPtr desc;
    Check(ConvertStringSecurityDescriptorToSecurityDescriptorW(sddl, 1, out desc, IntPtr.Zero), "sddl");
    return desc;
  }

  static IntPtr Sacl(IntPtr desc) {
    IntPtr sacl;
    bool has, usual;
    Check(GetSecurityDescriptorSacl(desc, out has, out sacl, out usual), "label");
    return sacl;
  }

  static string LabelOf(string p) {
    int need;
    byte[] buf = new byte[1024];
    if (!GetFileSecurityW(p, 0x10, buf, buf.Length, out need)) return "";
    int at = BitConverter.ToInt32(buf, 12);
    if (at == 0 || BitConverter.ToInt16(buf, at + 4) == 0) return "";
    return BitConverter.ToInt32(buf, at + 24) + " " + BitConverter.ToInt32(buf, at + 12) + " " + (buf[at + 9] & 15);
  }

  static bool Label(string p, string level, string rights, string flow) {
    bool dir = Directory.Exists(p);
    if (!dir && !File.Exists(p)) return true;
    if (!dir) flow = "";
    int bits = (flow.Contains("OI") ? 1 : 0) | (flow.Contains("CI") ? 2 : 0) | (flow.Contains("NP") ? 4 : 0) | (flow.Contains("IO") ? 8 : 0);
    string was = LabelOf(p), kind = (level == "LW" ? 4096 : 8192) + " " + (rights == "NW" ? 1 : 3) + " ";
    if (was == kind + bits) return true;
    IntPtr desc = Desc("S:(ML;" + flow + ";" + rights + ";;;" + level + ")");
    if (was == kind + (bits ^ 8)) return SetFileSecurityW(p, 0x10, desc);
    return SetNamedSecurityInfoW(p, 1, 0x10, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, Sacl(desc)) == 0;
  }

  static readonly string[] kinds = { ".exe", ".dll", ".node" };

  static void Programs(string dir, List<string> found) {
    try {
      foreach (string f in Directory.GetFiles(dir)) if (Array.IndexOf(kinds, Path.GetExtension(f).ToLowerInvariant()) >= 0 && LabelOf(f).StartsWith("4096 ")) found.Add(f);
      foreach (string d in Directory.GetDirectories(dir))
        if (Path.GetFileName(d) != ".git" && (File.GetAttributes(d) & FileAttributes.ReparsePoint) == 0) Programs(d, found);
    } catch (UnauthorizedAccessException) {
    } catch (IOException) {}
  }

  static string Room() {
    string desktop = "mun" + System.Diagnostics.Process.GetCurrentProcess().Id;
    SecAttr sec = new SecAttr { Size = Marshal.SizeOf(typeof(SecAttr)), Inherit = 1, Desc = Desc("D:(A;;GA;;;" + me + ")(A;;GA;;;SY)S:(ML;;NW;;;LW)") };
    IntPtr was = GetProcessWindowStation(), made = CreateWindowStationW(null, 0, 0xE037F, ref sec);
    Check(made != IntPtr.Zero, "window station");
    SetSecurityInfo(made, 7, 0x10, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, Sacl(sec.Desc));
    StringBuilder name = new StringBuilder(256);
    int need;
    Check(GetUserObjectInformationW(made, 2, name, 512, out need), "window station name");
    Check(SetProcessWindowStation(made), "window station");
    IntPtr desk = CreateDesktopW(desktop, IntPtr.Zero, IntPtr.Zero, 0, 0x1FF, ref sec);
    string why = desk == IntPtr.Zero ? new Win32Exception(Marshal.GetLastWin32Error()).Message : null;
    SetProcessWindowStation(was);
    if (why != null) throw new Exception("desktop: " + why);
    return name + "\\" + desktop;
  }

  static void Set(IntPtr token, int kind, SidAttr value, int size, string what) {
    IntPtr box = Marshal.AllocHGlobal(Marshal.SizeOf(typeof(SidAttr)));
    Marshal.StructureToPtr(value, box, false);
    Check(SetTokenInformation(token, kind, box, size), what);
  }

  static int Main(string[] args) {
    try {
      return (int)(args.Length > 1 ? Run(args[0]) : Apart(args[0]));
    } catch (Exception e) {
      Console.Error.WriteLine("mun wall: " + e.Message);
      return 97;
    }
  }

  static Start Pipes() {
    Start start = new Start { Flags = (int)STARTF, In = GetStdHandle(-10), Out = GetStdHandle(-11), Err = GetStdHandle(-12) };
    start.Size = Marshal.SizeOf(typeof(Start));
    return start;
  }

  static uint Wait(IntPtr process) {
    WaitForSingleObject(process, 0xFFFFFFFF);
    uint code;
    GetExitCodeProcess(process, out code);
    return code;
  }

  static uint Apart(string file) {
    string exe = System.Diagnostics.Process.GetCurrentProcess().MainModule.FileName;
    Start start = Pipes();
    Proc made;
    Check(CreateProcessWithLogonW("mun", "mun", "mun", 2, exe, new StringBuilder("\"" + exe + "\" \"" + file + "\" in"), UNICODE_ENV | 0x08000000, GetEnvironmentStringsW(), Path.GetDirectoryName(exe), ref start, out made), "session");
    return Wait(made.Process);
  }

  static bool Apply(string key, string val) {
    if (key == "write") return Label(val, "LW", "NW", "OICI");
    if (key == "raise" || key == "open") return Label(val, "ME", "NW", "OICI");
    if (key == "keep" && LabelOf(val) == "8192 3 11") return true;
    if (key == "shut" || key == "keep") return Label(val, "ME", "NWNR", "OICI");
    if (key == "peek") return Label(val, "ME", "NWNR", "OICIIO");
    if (key == "top") return Label(val, "ME", "NWNR", "OINPIO");
    return true;
  }

  static string Ends(string list) {
    return Path.Combine(Path.GetDirectoryName(list), Path.GetFileName(list).Replace("exes-", "ends-"));
  }

  static void Close(string list) {
    string ends = Ends(list);
    if (!File.Exists(ends)) return;
    foreach (string row in File.ReadAllLines(ends)) {
      int cut = row.IndexOf(' ');
      Apply(row.Substring(0, cut), row.Substring(cut + 1));
    }
    File.Delete(ends);
  }

  static void Sweep(string dir) {
    foreach (string ends in Directory.GetFiles(dir, "ends-*.txt")) {
      string list = Path.Combine(dir, Path.GetFileName(ends).Replace("ends-", "exes-"));
      try {
        using (new FileStream(list + ".use", FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None)) Close(list);
      } catch (IOException) {}
    }
  }

  static FileStream Turn(string file) {
    string spot = Path.Combine(Path.GetDirectoryName(file), "turn");
    while (true) {
      try {
        return new FileStream(spot, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None);
      } catch (IOException) {
        Thread.Sleep(5);
      }
    }
  }

  static uint Run(string file) {
    string cwd = null, line = null, list = null;
    List<string> trees = new List<string>();
    FileStream use = null, turn = Turn(file);
    foreach (string row in File.ReadAllLines(file, Encoding.UTF8)) {
      int cut = row.IndexOf(' ');
      string key = row.Substring(0, cut), val = row.Substring(cut + 1);
      bool ok = true;
      if (key == "cwd") cwd = val;
      else if (key == "run") line = Encoding.UTF8.GetString(Convert.FromBase64String(val));
      else if (key == "tree") trees.Add(val);
      else if (key == "exes") {
        list = val;
        Sweep(Path.GetDirectoryName(list));
        use = new FileStream(val + ".use", FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.ReadWrite);
        if (File.Exists(list)) foreach (string p in File.ReadAllLines(list)) Label(p, "LW", "NW", "");
      }
      else if (key == "end") File.AppendAllText(Ends(list), val + "\n");
      else ok = Apply(key, val) || key == "raise" || key == "peek";
      if (!ok) throw new Exception((key == "write" || key == "open" ? "can't open " : "can't close ") + val);
    }
    turn.Close();

    IntPtr mine, held, acl;
    bool has, usual;
    Check(OpenProcessToken(GetCurrentProcess(), TOKEN_ALL, out mine), "token");
    SidAttr[] off = { Sid("S-1-5-32-544"), Sid("S-1-5-114") };
    Check(CreateRestrictedToken(mine, 1, off.Length, off, 0, IntPtr.Zero, 0, null, out held), "token");
    Set(held, 4, Sid(me), IntPtr.Size, "owner");
    Check(GetSecurityDescriptorDacl(Desc("D:(A;;GA;;;" + me + ")(A;;GA;;;SY)"), out has, out acl, out usual), "dacl");
    Set(held, 6, new SidAttr { Sid = acl }, IntPtr.Size, "default dacl");
    SidAttr low = Sid("S-1-16-4096");
    low.Attr = 0x20;
    Set(held, 25, low, Marshal.SizeOf(typeof(SidAttr)) + 12, "level");

    Start start = Pipes();
    start.Desktop = Room();
    Proc made;
    Check(CreateProcessAsUserW(held, null, new StringBuilder(line), IntPtr.Zero, IntPtr.Zero, true, UNICODE_ENV, IntPtr.Zero, cwd, ref start, out made), "start");
    File.WriteAllText(file + ".pid", made.Pid.ToString());
    uint code = Wait(made.Process);

    use.Close();
    try {
      using (Turn(file))
      using (new FileStream(list + ".use", FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None)) {
        Close(list);
        List<string> found = new List<string>();
        foreach (string dir in trees) Programs(dir, found);
        if (File.Exists(list)) {
          HashSet<string> had = new HashSet<string>(found);
          foreach (string p in File.ReadAllLines(list)) if (!had.Contains(p) && File.Exists(p)) found.Add(p);
        }
        foreach (string p in found) Label(p, "ME", "NW", "");
        File.WriteAllLines(list, found.ToArray());
      }
    } catch (IOException) {}
    return code;
  }
}
