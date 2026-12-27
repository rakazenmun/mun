using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;
using System.Threading;

static class Wall {
  const string OWNER = "S-1-3-4";
  const uint TOKEN_ALL = 0xF01FF, STARTF = 0x100, UNICODE_ENV = 0x400;

  [StructLayout(LayoutKind.Sequential)] struct SidAttr { public IntPtr Sid; public uint Attr; }
  [StructLayout(LayoutKind.Sequential)] struct SecAttr { public int Size; public IntPtr Desc; public int Inherit; }
  [StructLayout(LayoutKind.Sequential)] struct Proc { public IntPtr Process, Thread; public int Pid, Tid; }
  [StructLayout(LayoutKind.Sequential)] struct Text { public ushort Length, Max; public IntPtr Buffer; }
  [StructLayout(LayoutKind.Sequential)] struct Thing { public int Size; public IntPtr Root, Name; public int Attr; public IntPtr Desc, Qos; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct Found {
    public uint Attr, C1, C2, A1, A2, W1, W2, High, Low, Tag, Spare;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string Name;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 14)] public string Short;
  }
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
  [DllImport("advapi32", SetLastError = true)] static extern bool GetTokenInformation(IntPtr token, int kind, IntPtr data, int size, out int need);
  [DllImport("secur32")] static extern uint LsaGetLogonSessionData(ref long id, out IntPtr data);
  [DllImport("secur32")] static extern uint LsaFreeReturnBuffer(IntPtr data);
  [DllImport("ntdll")] static extern uint NtOpenDirectoryObject(out IntPtr h, uint access, ref Thing thing);
  [DllImport("ntdll")] static extern uint NtSetSecurityObject(IntPtr h, int what, IntPtr desc);
  [DllImport("kernel32", SetLastError = true)] static extern IntPtr CreateJobObjectW(IntPtr sec, IntPtr name);
  [DllImport("kernel32", SetLastError = true)] static extern bool SetInformationJobObject(IntPtr job, int kind, byte[] data, int size);
  [DllImport("kernel32", SetLastError = true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
  [DllImport("kernel32")] static extern uint ResumeThread(IntPtr thread);
  [DllImport("kernel32")] static extern bool TerminateProcess(IntPtr process, uint code);
  [DllImport("kernel32")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32")] static extern ulong GetTickCount64();
  [DllImport("kernel32")] static extern void GetStartupInfoW(IntPtr start);
  [DllImport("kernel32", SetLastError = true)] static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
  [DllImport("kernel32", SetLastError = true)] static extern bool DuplicateHandle(IntPtr from, IntPtr h, IntPtr to, out IntPtr made, uint access, bool inherit, uint how);
  [DllImport("kernel32", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr FindFirstFileW(string name, out Found it);
  [DllImport("kernel32", CharSet = CharSet.Unicode)] static extern bool FindNextFileW(IntPtr h, out Found it);
  [DllImport("kernel32")] static extern bool FindClose(IntPtr h);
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

  // home
  static bool Flat(string p, string text) {
    return SetFileSecurityW(p, 0x10, Desc(text));
  }

  // the second row waits for when the folder opens again
  const string IDLE = "S:(ML;;NWNRNX;;;ME)(ML;OICIIO;NW;;;LW)";

  static bool Shut(string p) {
    string was = LabelOf(p);
    return was == "8192 7 0" || was == "8192 3 3" || Flat(p, was == "4096 1 3" ? IDLE : "S:(ML;;NWNRNX;;;ME)");
  }

  static void Open(string p) {
    if (LabelOf(p).StartsWith("8192 7 ")) Flat(p, Hands(p, 4096) ? "S:(ML;OICI;NW;;;LW)" : "S:(ML;;NW;;;ME)");
  }

  static bool Hands(string p, int level) {
    int need;
    byte[] buf = new byte[1024];
    if (!GetFileSecurityW(p, 0x10, buf, buf.Length, out need)) return false;
    int at = BitConverter.ToInt32(buf, 12);
    if (at == 0 || BitConverter.ToInt16(buf, at + 4) != 2) return false;
    return BitConverter.ToInt32(buf, at + 8 + BitConverter.ToInt16(buf, at + 10) + 16) == level;
  }

  static void Hide(string key) {
    SetNamedSecurityInfoW("CURRENT_USER\\" + key, 4, 0x10, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, Sacl(Desc("S:(ML;CI;NWNR;;;ME)")));
  }

  // the names in it stay readable, because go and java read them to find their own path
  static bool Way(string p, HashSet<string> keep) {
    Found it;
    if ((LabelOf(p) != "8192 1 0" || !Hands(p, 8192)) && !Flat(p, "S:(ML;;NW;;;ME)(ML;OICINPIO;NWNRNX;;;ME)")) return false;
    IntPtr h = FindFirstFileW(p + "\\*", out it);
    if (h == new IntPtr(-1)) return false;
    do {
      string at = p + "\\" + it.Name;
      bool link = (it.Attr & 0x400) != 0 && (it.Tag & 0x20000000) != 0;
      if (it.Name != "." && it.Name != ".." && !link && it.Name != "LocalLow" && !keep.Contains(at)) Shut(at);
    } while (FindNextFileW(h, out it));
    FindClose(h);
    return true;
  }

  // other agents
  // the owner of a folder can always change its rights, unless one of them is about owners
  static bool Bar(string p, string sid, bool on) {
    if (!Directory.Exists(p) && !File.Exists(p)) return true;
    int need;
    byte[] buf = new byte[65536];
    if (!GetFileSecurityW(p, 4, buf, buf.Length, out need)) return false;
    RawSecurityDescriptor desc = new RawSecurityDescriptor(buf, 0);
    RawAcl acl = desc.DiscretionaryAcl;
    if (acl == null) return !on;
    int bars = 0;
    for (int i = acl.Count - 1; i >= 0; i--) {
      CommonAce ace = acl[i] as CommonAce;
      if (ace == null || ace.IsInherited) continue;
      string who = ace.SecurityIdentifier.Value;
      if (who == sid || who == OWNER) acl.RemoveAce(i);
      else if (who.StartsWith("S-1-5-5-")) bars++;
    }
    if (on) acl.InsertAce(0, Mark(AceQualifier.AccessDenied, sid));
    if (on || bars > 0) acl.InsertAce(bars + (on ? 1 : 0), Mark(AceQualifier.AccessAllowed, OWNER));
    if ((desc.ControlFlags & ControlFlags.DiscretionaryAclAutoInherited) != 0) desc.SetFlags(desc.ControlFlags | ControlFlags.DiscretionaryAclAutoInheritRequired);
    byte[] now = new byte[desc.BinaryLength];
    desc.GetBinaryForm(now, 0);
    IntPtr at = Marshal.AllocHGlobal(now.Length);
    Marshal.Copy(now, 0, at, now.Length);
    return SetFileSecurityW(p, 4, at);
  }

  static CommonAce Mark(AceQualifier how, string sid) {
    return new CommonAce(AceFlags.None, how, 0x1F01FF, new SecurityIdentifier(sid), false, null);
  }

  static string Session(IntPtr token, string not) {
    int need;
    string found = null;
    GetTokenInformation(token, 2, IntPtr.Zero, 0, out need);
    IntPtr buf = Marshal.AllocHGlobal(need);
    Check(GetTokenInformation(token, 2, buf, need, out need), "groups");
    for (int i = 0; i < Marshal.ReadInt32(buf); i++) {
      SidAttr it = (SidAttr)Marshal.PtrToStructure(new IntPtr(buf.ToInt64() + IntPtr.Size + i * Marshal.SizeOf(typeof(SidAttr))), typeof(SidAttr));
      if ((it.Attr & 0xC0000000) != 0xC0000000) continue;
      found = new SecurityIdentifier(it.Sid).Value;
      if (found != not) return found;
    }
    if (found == null) throw new Exception("no session");
    return found;
  }

  static void Who(IntPtr token) {
    int need;
    GetTokenInformation(token, 2, IntPtr.Zero, 0, out need);
    IntPtr buf = Marshal.AllocHGlobal(need);
    GetTokenInformation(token, 2, buf, need, out need);
    for (int i = 0; i < Marshal.ReadInt32(buf); i++) {
      SidAttr it = (SidAttr)Marshal.PtrToStructure(new IntPtr(buf.ToInt64() + IntPtr.Size + i * Marshal.SizeOf(typeof(SidAttr))), typeof(SidAttr));
      string v = new SecurityIdentifier(it.Sid).Value;
      if (v.StartsWith("S-1-5-5-")) marks += " " + v + "=" + it.Attr.ToString("x");
    }
    GetTokenInformation(token, 10, buf, need, out need);
    marks += " id " + Marshal.ReadInt32(buf, 12) + "-" + (uint)Marshal.ReadInt32(buf, 8);
  }

  static bool Lives(string file) {
    if (File.GetLastWriteTimeUtc(file) < DateTime.UtcNow.AddMilliseconds(-(double)GetTickCount64())) return false;
    string[] n = Path.GetFileNameWithoutExtension(file).Split('-');
    long id = (long.Parse(n[n.Length - 2]) << 32) | long.Parse(n[n.Length - 1]);
    IntPtr data;
    uint s = LsaGetLogonSessionData(ref id, out data);
    if (s == 0) LsaFreeReturnBuffer(data);
    return s != 0xC000005F;
  }

  static void Unbar(string file) {
    foreach (string row in File.ReadAllLines(file)) if (row.StartsWith("bar ")) Bar(row.Substring(4), Path.GetFileNameWithoutExtension(file), false);
    File.Delete(file);
  }

  static bool Meets(string a, string b) {
    return (a + "\\").StartsWith(b + "\\", StringComparison.OrdinalIgnoreCase) || (b + "\\").StartsWith(a + "\\", StringComparison.OrdinalIgnoreCase);
  }

  static List<string> Awake(string dir) {
    List<string> files = new List<string>();
    foreach (string file in Directory.GetFiles(dir, "S-1-5-5-*.txt")) {
      if (Lives(file)) files.Add(file);
      else Unbar(file);
    }
    return files;
  }

  static List<string> Owned(string file) {
    return new List<string>(File.ReadAllLines(file)).FindAll(r => r.StartsWith("own ")).ConvertAll(r => r.Substring(4));
  }

  static void Others(string dir, string sid, List<string> files, List<string> own, List<string> rest, List<string> bars) {
    List<string> busy = new List<string>();
    foreach (string file in files) {
      List<string> theirs = Owned(file);
      busy.AddRange(theirs);
      string[] rows = File.ReadAllLines(file);
      foreach (string p in own) {
        if (Array.IndexOf(rows, "bar " + p) >= 0 || theirs.Exists(q => Meets(q, p))) continue;
        File.AppendAllText(file, "bar " + p + "\n");
        Bar(p, Path.GetFileNameWithoutExtension(file), true);
      }
    }
    foreach (string p in rest) {
      if (busy.Exists(q => Meets(q, p))) bars.Add(p);
      else if (!Shut(p)) Stuck(p);
    }
    string mine = Path.Combine(dir, sid + ".txt");
    File.WriteAllLines(mine, own.ConvertAll(p => "own " + p).ToArray());
    File.AppendAllLines(mine, bars.ConvertAll(p => "bar " + p));
    foreach (string p in new HashSet<string>(bars, StringComparer.OrdinalIgnoreCase)) {
      if (!Bar(p, sid, true)) Stuck(p);
    }
  }

  // a memory card has no rights to set
  static void Stuck(string p) {
    string why = new Win32Exception(Marshal.GetLastWin32Error()).Message;
    if (!p.StartsWith("\\\\") && (Directory.Exists(p) || File.Exists(p)) && new DriveInfo(p).DriveFormat.EndsWith("FS")) throw new Exception("can't close " + p + ": " + why);
  }

  // without it node can't start a program, and bash can't open a pipe
  static void Street() {
    string name = "\\??";
    Text text = new Text { Length = (ushort)(name.Length * 2), Max = (ushort)(name.Length * 2 + 2), Buffer = Marshal.StringToHGlobalUni(name) };
    IntPtr at = Marshal.AllocHGlobal(Marshal.SizeOf(typeof(Text))), h;
    Marshal.StructureToPtr(text, at, false);
    Thing it = new Thing { Size = Marshal.SizeOf(typeof(Thing)), Name = at, Attr = 0x40 };
    uint s = NtOpenDirectoryObject(out h, 0x40000, ref it);
    if (s == 0) s = NtSetSecurityObject(h, 4, Desc("D:(A;OICI;GA;;;SY)(A;OICI;GA;;;" + me + ")(A;OICI;GXGR;;;WD)"));
    if (s != 0) throw new Exception("drive letters: " + s.ToString("x"));
  }

  static IntPtr Powers(IntPtr token, out int n) {
    int need;
    GetTokenInformation(token, 3, IntPtr.Zero, 0, out need);
    IntPtr buf = Marshal.AllocHGlobal(need);
    Check(GetTokenInformation(token, 3, buf, need, out need), "privileges");
    n = Marshal.ReadInt32(buf);
    return new IntPtr(buf.ToInt64() + 4);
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

  static string marks = "";
  static void At(string what) {
    string now = " " + what + " " + (int)(DateTime.Now - System.Diagnostics.Process.GetCurrentProcess().StartTime).TotalMilliseconds;
    marks += now;
    if (!File.Exists("C:\\live\\live.txt")) return;
    try {
      File.AppendAllText("C:\\live\\live.txt", System.Diagnostics.Process.GetCurrentProcess().Id + now + "\n");
    } catch (Exception) {}
  }
  static void Said() {
    string to = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "times.log");
    if (File.Exists(to)) File.AppendAllText(to, marks + "\n");
  }

  static int Main(string[] args) {
    At("start");
    try {
      return (int)(args.Length > 1 ? Run(args[0], int.Parse(args[1]), args[2], args.Length > 3 ? args[3] : "") : Apart(args[0]));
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

  // the pipes after the first three, which only node knows how to hand on
  static string More() {
    IntPtr start = Marshal.AllocHGlobal(104);
    GetStartupInfoW(start);
    int size = Marshal.ReadInt16(start, 66);
    if (size < 4) return "";
    byte[] all = new byte[size];
    Marshal.Copy(Marshal.ReadIntPtr(start, 72), all, 0, size);
    return BitConverter.ToInt32(all, 0) > 3 ? Convert.ToBase64String(all) : "";
  }

  static void Take(ref Start start, int from, string more) {
    byte[] all = Convert.FromBase64String(more);
    int n = BitConverter.ToInt32(all, 0);
    IntPtr outer = OpenProcess(0x40, false, from), made;
    Check(outer != IntPtr.Zero, "pipes");
    IntPtr[] first = { start.In, start.Out, start.Err };
    for (int i = 0; i < n; i++) {
      int at = 4 + n + i * 8;
      long h = BitConverter.ToInt64(all, at);
      if (i < 3) made = first[i];
      else if (h == -1 || h == -2 || !DuplicateHandle(outer, new IntPtr(h), GetCurrentProcess(), out made, 0, true, 2)) made = new IntPtr(-1);
      BitConverter.GetBytes(made.ToInt64()).CopyTo(all, at);
    }
    CloseHandle(outer);
    start.Reserved2 = (short)all.Length;
    start.Reserved3 = Marshal.AllocHGlobal(all.Length);
    Marshal.Copy(all, 0, start.Reserved3, all.Length);
  }

  // what's inside ends when mun does
  static IntPtr Tied() {
    IntPtr job = CreateJobObjectW(IntPtr.Zero, IntPtr.Zero);
    byte[] limit = new byte[144];
    limit[17] = 0x20;
    Check(SetInformationJobObject(job, 9, limit, limit.Length), "job");
    return job;
  }

  static string Near() {
    IntPtr mine;
    Check(OpenProcessToken(GetCurrentProcess(), 8, out mine), "token");
    try {
      return Session(mine, null);
    } catch (Exception) {
      return "none";
    }
  }

  static uint Apart(string file) {
    string exe = System.Diagnostics.Process.GetCurrentProcess().MainModule.FileName;
    bool stays = Array.IndexOf(File.ReadAllLines(file), "stay yes") >= 0;
    Start start = Pipes();
    Proc made;
    Check(CreateProcessWithLogonW("mun", "mun", "mun", 2, exe, new StringBuilder("\"" + exe + "\" \"" + file + "\" " + System.Diagnostics.Process.GetCurrentProcess().Id + " " + Near() + " " + More()), UNICODE_ENV | 0x08000000 | (stays ? 4u : 0), GetEnvironmentStringsW(), Path.GetDirectoryName(exe), ref start, out made), "session");
    if (stays) {
      Check(AssignProcessToJobObject(Tied(), made.Process), "job");
      ResumeThread(made.Thread);
    }
    uint code = Wait(made.Process);
    CloseHandle(made.Process);
    At("outer waited");
    CloseHandle(made.Thread);
    string named = file + ".in";
    if (File.Exists(named)) {
      string bars = Path.Combine(Path.GetDirectoryName(file), File.ReadAllText(named) + ".txt");
      File.Delete(named);
      using (Turn(file)) if (File.Exists(bars) && !Lives(bars)) Unbar(bars);
    }
    At("unbar");
    Said();
    return code;
  }

  static bool Apply(string key, string val) {
    if (key == "write") return Label(val, "LW", "NW", "OICI");
    if (key == "raise" || key == "open") return Label(val, "ME", "NW", "OICI");
    if (key == "keep" && LabelOf(val) == "8192 3 11") return true;
    if (key == "shut" || key == "keep") return Label(val, "ME", "NWNR", "OICI");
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

  // one byte a second lets nothing out, and programs here can still reach each other
  static IntPtr Offline() {
    IntPtr job = CreateJobObjectW(IntPtr.Zero, IntPtr.Zero);
    byte[] rate = new byte[16];
    rate[0] = 1;
    rate[8] = 3;
    if (!SetInformationJobObject(job, 32, rate, 16)) throw new Exception("internet: " + new Win32Exception(Marshal.GetLastWin32Error()).Message);
    return job;
  }

  static uint Run(string file, int from, string near, string more) {
    string cwd = null, line = null, list = null;
    bool names = false, held = false;
    List<string> trees = new List<string>(), ways = new List<string>(), own = new List<string>(), rest = new List<string>(), bars = new List<string>();
    HashSet<string> keep = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    FileStream use = null, turn = Turn(file);
    foreach (string row in File.ReadAllLines(file, Encoding.UTF8)) {
      int cut = row.IndexOf(' ');
      string key = row.Substring(0, cut), val = row.Substring(cut + 1);
      bool ok = true;
      if (key == "cwd") cwd = val;
      else if (key == "run") line = Encoding.UTF8.GetString(Convert.FromBase64String(val));
      else if (key == "tree") trees.Add(val);
      else if (key == "way") ways.Add(val);
      else if (key == "free") {
        keep.Add(val);
        Open(val);
      }
      else if (key == "hide") Hide(val);
      else if (key == "own") own.Add(val);
      else if (key == "rest") rest.Add(val);
      else if (key == "bar") bars.Add(val);
      else if (key == "names") names = true;
      else if (key == "offline") held = true;
      else if (key == "exes") {
        list = val;
        Sweep(Path.GetDirectoryName(list));
        use = new FileStream(val + ".use", FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.ReadWrite);
        if (File.Exists(list)) foreach (string p in File.ReadAllLines(list)) Label(p, "LW", "NW", "");
      }
      else if (key == "end") File.AppendAllText(Ends(list), val + "\n");
      else ok = Apply(key, val) || key == "raise";
      if (!ok) throw new Exception((key == "write" || key == "open" ? "can't open " : "can't close ") + val);
    }
    At("rows");
    string dir = Path.GetDirectoryName(file);
    List<string> files = Awake(dir);
    foreach (string f in files) keep.UnionWith(Owned(f));
    keep.UnionWith(ways);
    foreach (string p in ways) if (!Way(p, keep)) throw new Exception("can't close " + p);
    At("ways");
    IntPtr mine, low, acl;
    bool has, usual;
    int n;
    Check(OpenProcessToken(GetCurrentProcess(), TOKEN_ALL, out mine), "token");
    string sid = Session(mine, near);
    File.WriteAllText(file + ".in", sid);
    Who(mine);
    marks += " near " + near + " picked " + sid;
    Others(dir, sid, files, own, rest, bars);
    turn.Close();
    At("bars");

    SidAttr[] off = { Sid("S-1-5-32-544"), Sid("S-1-5-114") };
    At("powers");
    IntPtr powers = Powers(mine, out n);
    string how = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "how.log"), who = "(A;;GX;;;" + me + ")";
    if (File.Exists(how)) {
      string pick = File.ReadAllText(how).Trim();
      if (pick == "own") pick = near;
      off = new SidAttr[] { off[0], off[1], Sid(pick) };
      who = "(A;;GA;;;" + pick + ")";
    }
    if (names) Check(CreateRestrictedToken(mine, 1, off.Length, off, 0, IntPtr.Zero, 0, null, out low), "token");
    else {
      Street();
      Check(CreateRestrictedToken(mine, 0, off.Length, off, n, powers, 0, null, out low), "token");
    }
    Set(low, 4, Sid(me), IntPtr.Size, "owner");
    Check(GetSecurityDescriptorDacl(Desc("D:(A;;GA;;;" + sid + ")(A;;GA;;;SY)" + who + "(A;;RC;;;OW)"), out has, out acl, out usual), "dacl");
    Set(low, 6, new SidAttr { Sid = acl }, IntPtr.Size, "default dacl");
    SidAttr level = Sid("S-1-16-4096");
    level.Attr = 0x20;
    Set(low, 25, level, Marshal.SizeOf(typeof(SidAttr)) + 12, "level");

    At("token");
    Start start = Pipes();
    start.Desktop = Room();
    At("room");
    if (more != "") Take(ref start, from, more);
    Proc made;
    IntPtr job = held ? Offline() : IntPtr.Zero;
    Check(CreateProcessAsUserW(low, null, new StringBuilder(line), IntPtr.Zero, IntPtr.Zero, true, UNICODE_ENV | (held ? 4u : 0), IntPtr.Zero, cwd, ref start, out made), "start");
    if (held) {
      if (!AssignProcessToJobObject(job, made.Process)) {
        TerminateProcess(made.Process, 1);
        throw new Exception("internet: can't hold it");
      }
      ResumeThread(made.Thread);
    }
    File.WriteAllText(file + ".pid", made.Pid.ToString());
    At("began");
    uint code = Wait(made.Process);
    At("ended");

    use.Close();
    try {
      using (Turn(file))
      using (new FileStream(list + ".use", FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None)) {
        Close(list);
        List<string> found = new List<string>();
        foreach (string d in trees) Programs(d, found);
        if (File.Exists(list)) {
          HashSet<string> had = new HashSet<string>(found);
          foreach (string p in File.ReadAllLines(list)) if (!had.Contains(p) && File.Exists(p)) found.Add(p);
        }
        foreach (string p in found) Label(p, "ME", "NW", "");
        File.WriteAllLines(list, found.ToArray());
      }
    } catch (IOException) {}
    At("after");
    Said();
    return code;
  }
}
