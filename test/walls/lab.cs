using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;

static class Lab {
  [StructLayout(LayoutKind.Sequential)] struct SidAttr { public IntPtr Sid; public uint Attr; }
  [StructLayout(LayoutKind.Sequential)] struct SecAttr { public int Size; public IntPtr Desc; public int Inherit; }
  [StructLayout(LayoutKind.Sequential)] struct Proc { public IntPtr Process, Thread; public int Pid, Tid; }
  [StructLayout(LayoutKind.Sequential)] struct Caps { public IntPtr Package, List; public int Count, Reserved; }
  [StructLayout(LayoutKind.Sequential)] struct Text { public ushort Length, Max; public IntPtr Buffer; }
  [StructLayout(LayoutKind.Sequential)] struct Thing { public int Size; public IntPtr Root, Name; public int Attr; public IntPtr Desc, Qos; }
  [StructLayout(LayoutKind.Sequential)] struct Io { public IntPtr Status, Info; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct Start {
    public int Size; public string Reserved, Desktop, Title;
    public int X, Y, W, H, Cw, Ch, Fill, Flags; public short Show, Reserved2; public IntPtr Reserved3, In, Out, Err, List;
  }

  [DllImport("advapi32", SetLastError = true)] static extern bool OpenProcessToken(IntPtr p, uint access, out IntPtr token);
  [DllImport("advapi32", SetLastError = true)] static extern bool CreateRestrictedToken(IntPtr token, uint flags, int nDeny, SidAttr[] deny, int nPriv, IntPtr priv, int nLimit, SidAttr[] limit, out IntPtr made);
  [DllImport("advapi32", SetLastError = true)] static extern bool GetTokenInformation(IntPtr token, int kind, IntPtr data, int size, out int need);
  [DllImport("advapi32", SetLastError = true)] static extern bool AdjustTokenPrivileges(IntPtr token, bool all, IntPtr set, int size, IntPtr was, IntPtr need);
  [DllImport("advapi32", SetLastError = true)] static extern bool SetTokenInformation(IntPtr token, int kind, IntPtr data, int size);
  [DllImport("advapi32", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool CreateProcessAsUserW(IntPtr token, string app, StringBuilder line, IntPtr pa, IntPtr ta, bool inherit, uint flags, IntPtr env, string cwd, ref Start start, out Proc made);
  [DllImport("advapi32", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool CreateProcessWithLogonW(string user, string domain, string pass, int how, string app, StringBuilder line, uint flags, IntPtr env, string cwd, ref Start start, out Proc made);
  [DllImport("advapi32", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool ConvertStringSecurityDescriptorToSecurityDescriptorW(string text, int rev, out IntPtr desc, IntPtr size);
  [DllImport("advapi32", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool ConvertSecurityDescriptorToStringSecurityDescriptorW(IntPtr desc, int rev, int what, out IntPtr text, IntPtr size);
  [DllImport("advapi32", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool ConvertStringSidToSidW(string text, out IntPtr sid);
  [DllImport("advapi32", SetLastError = true)] static extern bool GetSecurityDescriptorDacl(IntPtr desc, out bool has, out IntPtr acl, out bool usual);
  [DllImport("advapi32", SetLastError = true)] static extern bool GetSecurityDescriptorSacl(IntPtr desc, out bool has, out IntPtr acl, out bool usual);
  [DllImport("advapi32")] static extern int SetSecurityInfo(IntPtr thing, int kind, int what, IntPtr owner, IntPtr group, IntPtr dacl, IntPtr sacl);
  [DllImport("advapi32", CharSet = CharSet.Unicode)] static extern int SetNamedSecurityInfoW(string name, int kind, int what, IntPtr owner, IntPtr group, IntPtr dacl, IntPtr sacl);
  [DllImport("kernelbase", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool DeriveCapabilitySidsFromName(string name, out IntPtr groups, out int nGroups, out IntPtr sids, out int nSids);
  [DllImport("userenv", CharSet = CharSet.Unicode)] static extern int CreateAppContainerProfile(string name, string shown, string about, IntPtr caps, int nCaps, out IntPtr sid);
  [DllImport("userenv", CharSet = CharSet.Unicode)] static extern int DeleteAppContainerProfile(string name);
  [DllImport("kernel32")] static extern IntPtr GetEnvironmentStringsW();
  [DllImport("kernel32")] static extern IntPtr GetCurrentProcess();
  [DllImport("kernel32")] static extern IntPtr GetStdHandle(int n);
  [DllImport("kernel32")] static extern uint WaitForSingleObject(IntPtr h, uint ms);
  [DllImport("kernel32")] static extern bool GetExitCodeProcess(IntPtr h, out uint code);
  [DllImport("kernel32", SetLastError = true)] static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
  [DllImport("kernel32", SetLastError = true)] static extern bool InitializeProcThreadAttributeList(IntPtr list, int count, int flags, ref IntPtr size);
  [DllImport("kernel32", SetLastError = true)] static extern bool UpdateProcThreadAttribute(IntPtr list, uint flags, IntPtr what, IntPtr value, IntPtr size, IntPtr was, IntPtr back);
  [DllImport("user32", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr CreateWindowStationW(string name, int flags, uint access, ref SecAttr sec);
  [DllImport("user32", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr CreateDesktopW(string name, IntPtr dev, IntPtr mode, int flags, uint access, ref SecAttr sec);
  [DllImport("user32")] static extern IntPtr GetProcessWindowStation();
  [DllImport("user32", SetLastError = true)] static extern bool SetProcessWindowStation(IntPtr h);
  [DllImport("user32", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool GetUserObjectInformationW(IntPtr h, int what, StringBuilder text, int size, out int need);
  [DllImport("ntdll")] static extern uint NtOpenFile(out IntPtr h, uint access, ref Thing it, out Io io, uint share, uint options);
  [DllImport("ntdll")] static extern uint NtOpenDirectoryObject(out IntPtr h, uint access, ref Thing it);
  [DllImport("ntdll")] static extern uint NtQueryDirectoryObject(IntPtr h, IntPtr buf, int size, bool one, bool again, ref uint at, out uint got);
  [DllImport("ntdll")] static extern uint NtQuerySecurityObject(IntPtr h, int what, IntPtr buf, int size, out int need);
  [DllImport("ntdll")] static extern uint NtQueryInformationFile(IntPtr h, out Io io, IntPtr buf, int size, int what);
  [DllImport("ntdll")] static extern uint NtQueryObject(IntPtr h, int what, IntPtr buf, int size, out int need);
  [DllImport("kernel32", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr CreateFileW(string name, uint access, uint share, IntPtr sec, uint how, uint flags, IntPtr t);
  [DllImport("kernel32", SetLastError = true, CharSet = CharSet.Unicode)] static extern int GetFinalPathNameByHandleW(IntPtr h, StringBuilder text, int size, int flags);
  [DllImport("kernel32", SetLastError = true)] static extern bool DeviceIoControl(IntPtr h, uint code, byte[] give, int nGive, byte[] take, int nTake, out int got, IntPtr o);
  [DllImport("ntdll")] static extern uint NtSetSecurityObject(IntPtr h, int what, IntPtr desc);
  [DllImport("ntdll")] static extern uint NtCreateDirectoryObject(out IntPtr h, uint access, ref Thing it);
  [DllImport("ntdll")] static extern uint NtSetInformationProcess(IntPtr h, int what, ref IntPtr value, int size);
  [DllImport("ntdll")] static extern uint NtQueryInformationProcess(IntPtr h, int what, IntPtr buf, int size, out int need);
  [DllImport("ntdll")] static extern uint NtCreateLowBoxToken(out IntPtr made, IntPtr token, uint access, IntPtr it, IntPtr pack, int nCaps, SidAttr[] caps, int nHandles, IntPtr handles);
  [DllImport("kernel32", SetLastError = true)] static extern IntPtr CreateJobObjectW(IntPtr sec, IntPtr name);
  [DllImport("kernel32", SetLastError = true)] static extern bool SetInformationJobObject(IntPtr job, int what, byte[] value, int size);
  [DllImport("kernel32", SetLastError = true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
  [DllImport("kernel32")] static extern uint ResumeThread(IntPtr h);
  [DllImport("kernel32")] static extern bool TerminateProcess(IntPtr h, uint code);
  [DllImport("kernel32", SetLastError = true)] static extern IntPtr OpenFileById(Microsoft.Win32.SafeHandles.SafeFileHandle near, byte[] id, uint access, uint share, IntPtr sec, uint flags);
  [DllImport("advapi32", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool SetFileSecurityW(string name, int what, byte[] desc);
  [DllImport("advapi32", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool SetFileSecurityW(string name, int what, IntPtr desc);
  [DllImport("ntdll")] static extern uint NtClose(IntPtr h);

  static readonly string me = WindowsIdentity.GetCurrent().User.Value;

  static void Check(bool ok, string what) {
    if (!ok) throw new Exception(what + ": " + Marshal.GetLastWin32Error() + " " + new Win32Exception(Marshal.GetLastWin32Error()).Message);
  }

  static SidAttr Sid(string text, uint attr) {
    IntPtr sid;
    Check(ConvertStringSidToSidW(text, out sid), "sid " + text);
    return new SidAttr { Sid = sid, Attr = attr };
  }

  static IntPtr Desc(string sddl) {
    IntPtr desc;
    Check(ConvertStringSecurityDescriptorToSecurityDescriptorW(sddl, 1, out desc, IntPtr.Zero), "sddl");
    return desc;
  }

  static IntPtr Sacl(string sddl) {
    IntPtr acl;
    bool has, usual;
    Check(GetSecurityDescriptorSacl(Desc(sddl), out has, out acl, out usual), "sacl");
    return acl;
  }

  static IntPtr Box(object value) {
    IntPtr at = Marshal.AllocHGlobal(Marshal.SizeOf(value));
    Marshal.StructureToPtr(value, at, false);
    return at;
  }

  static string Room(List<string> who) {
    string rights = "(A;;GA;;;" + me + ")(A;;GA;;;SY)";
    foreach (string s in who) rights += "(A;;GA;;;" + s + ")";
    SecAttr sec = new SecAttr { Size = Marshal.SizeOf(typeof(SecAttr)), Inherit = 1, Desc = Desc("D:" + rights + "S:(ML;;NW;;;LW)") };
    IntPtr was = GetProcessWindowStation(), made = CreateWindowStationW(null, 0, 0xE037F, ref sec);
    Check(made != IntPtr.Zero, "window station");
    SetSecurityInfo(made, 7, 0x10, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, Sacl("S:(ML;;NW;;;LW)"));
    StringBuilder name = new StringBuilder(256);
    int need;
    Check(GetUserObjectInformationW(made, 2, name, 512, out need), "window station name");
    Check(SetProcessWindowStation(made), "window station");
    string desktop = "lab" + System.Diagnostics.Process.GetCurrentProcess().Id;
    IntPtr desk = CreateDesktopW(desktop, IntPtr.Zero, IntPtr.Zero, 0, 0x1FF, ref sec);
    int err = Marshal.GetLastWin32Error();
    SetProcessWindowStation(was);
    if (desk == IntPtr.Zero) throw new Exception("desktop: " + new Win32Exception(err).Message);
    return name + "\\" + desktop;
  }

  static Start Pipes() {
    Start start = new Start { Flags = 0x100, In = GetStdHandle(-10), Out = GetStdHandle(-11), Err = GetStdHandle(-12) };
    start.Size = Marshal.SizeOf(typeof(Start)) - IntPtr.Size;
    return start;
  }

  static int Wait(Proc made) {
    uint code;
    WaitForSingleObject(made.Process, 0xFFFFFFFF);
    GetExitCodeProcess(made.Process, out code);
    return (int)code;
  }

  static int Apart(string file) {
    string exe = System.Diagnostics.Process.GetCurrentProcess().MainModule.FileName;
    Start start = Pipes();
    Proc made;
    Check(CreateProcessWithLogonW("lab", "lab", "lab", 2, exe, new StringBuilder("\"" + exe + "\" in \"" + file + "\""), 0x08000400, GetEnvironmentStringsW(), Path.GetDirectoryName(exe), ref start, out made), "session");
    return Wait(made);
  }

  static IntPtr Powers(IntPtr token, out int n) {
    int need;
    GetTokenInformation(token, 3, IntPtr.Zero, 0, out need);
    IntPtr buf = Marshal.AllocHGlobal(need);
    Check(GetTokenInformation(token, 3, buf, need, out need), "privileges");
    n = Marshal.ReadInt32(buf);
    return new IntPtr(buf.ToInt64() + 4);
  }

  static List<string> Same(IntPtr token) {
    int need;
    List<string> all = new List<string> { me };
    GetTokenInformation(token, 2, IntPtr.Zero, 0, out need);
    IntPtr buf = Marshal.AllocHGlobal(need);
    Check(GetTokenInformation(token, 2, buf, need, out need), "groups");
    for (int i = 0; i < Marshal.ReadInt32(buf); i++) {
      SidAttr it = (SidAttr)Marshal.PtrToStructure(new IntPtr(buf.ToInt64() + IntPtr.Size + i * Marshal.SizeOf(typeof(SidAttr))), typeof(SidAttr));
      if ((it.Attr & 0x34) == 4) all.Add(new SecurityIdentifier(it.Sid).Value);
    }
    return all;
  }

  static string Groups() {
    IntPtr token;
    int need, n;
    OpenProcessToken(GetCurrentProcess(), 8, out token);
    GetTokenInformation(token, 2, IntPtr.Zero, 0, out need);
    IntPtr buf = Marshal.AllocHGlobal(need);
    Check(GetTokenInformation(token, 2, buf, need, out need), "groups");
    string all = "";
    for (int i = 0; i < Marshal.ReadInt32(buf); i++) {
      SidAttr it = (SidAttr)Marshal.PtrToStructure(new IntPtr(buf.ToInt64() + IntPtr.Size + i * Marshal.SizeOf(typeof(SidAttr))), typeof(SidAttr));
      all += new SecurityIdentifier(it.Sid).Value + ":" + it.Attr.ToString("x") + " ";
    }
    Powers(token, out n);
    return "groups " + all + "privileges " + n;
  }

  static int Plain(string[] a) {
    IntPtr mine, held;
    Check(OpenProcessToken(GetCurrentProcess(), 0xF01FF, out mine), "token");
    SidAttr[] off = { Sid("S-1-5-32-544", 0), Sid("S-1-5-114", 0) };
    Check(CreateRestrictedToken(mine, 1, off.Length, off, 0, IntPtr.Zero, 0, null, out held), "plain token");
    Check(SetTokenInformation(held, 4, Box(Sid(me, 0)), IntPtr.Size), "owner");
    IntPtr acl;
    bool has, usual;
    Check(GetSecurityDescriptorDacl(Desc("D:(A;;GA;;;" + me + ")(A;;GA;;;SY)"), out has, out acl, out usual), "dacl");
    Check(SetTokenInformation(held, 6, Box(new SidAttr { Sid = acl }), IntPtr.Size), "default dacl");
    Check(SetTokenInformation(held, 25, Box(Sid("S-1-16-8192", 0x20)), Marshal.SizeOf(typeof(SidAttr)) + 12), "level");
    string exe = System.Diagnostics.Process.GetCurrentProcess().MainModule.FileName, line = "\"" + exe + "\"";
    for (int i = 1; i < a.Length; i++) line += " \"" + a[i] + "\"";
    Start start = Pipes();
    start.Desktop = Room(new List<string>());
    Proc made;
    Check(CreateProcessAsUserW(held, null, new StringBuilder(line), IntPtr.Zero, IntPtr.Zero, true, 0x08000400, IntPtr.Zero, null, ref start, out made), "plain");
    return Wait(made);
  }

  static string Street(string how) {
    IntPtr h, text, buf = Marshal.AllocHGlobal(8192);
    int need;
    string said = "";
    Thing it = Named("\\??");
    uint s = NtOpenDirectoryObject(out h, 0x20000, ref it);
    said += "read " + s.ToString("x");
    if (s == 0 && NtQuerySecurityObject(h, 0x17, buf, 8192, out need) == 0 && ConvertSecurityDescriptorToStringSecurityDescriptorW(buf, 1, 0x17, out text, IntPtr.Zero)) said += " " + Marshal.PtrToStringUni(text);
    IntPtr desc = Desc("D:(A;OICI;GA;;;SY)(A;OICI;GA;;;" + me + ")(A;OICI;GXGR;;;WD)S:(ML;OICI;NW;;;LW)");
    if (how == "rights") {
      s = NtOpenDirectoryObject(out h, 0x40000, ref it);
      said += "\nopen to change " + s.ToString("x");
      if (s == 0) said += " change " + NtSetSecurityObject(h, 4, desc).ToString("x");
    }
    if (how == "own") {
      Thing none = new Thing { Size = Marshal.SizeOf(typeof(Thing)), Desc = desc };
      s = NtCreateDirectoryObject(out h, 0xF000F, ref none);
      said += "\nmake " + s.ToString("x");
      if (s == 0) said += " use " + NtSetInformationProcess(GetCurrentProcess(), 23, ref h, IntPtr.Size).ToString("x");
    }
    return said + "\n" + Groups();
  }

  static int Run(string file) {
    string mode = "", level = "low", cwd = "", line = "", pack = "", rate = "", deny = "", street = "";
    bool walk = true, asleep = false;
    List<string> bar = new List<string>();
    List<string> limit = new List<string>(), caps = new List<string>(), who = new List<string>();
    foreach (string row in File.ReadAllLines(file, Encoding.UTF8)) {
      int cut = row.IndexOf(' ');
      string key = row.Substring(0, cut), val = row.Substring(cut + 1);
      if (key == "mode") mode = val;
      if (key == "level") level = val;
      if (key == "cwd") cwd = val;
      if (key == "run") line = Encoding.UTF8.GetString(Convert.FromBase64String(val));
      if (key == "pack") pack = val;
      if (key == "rate") rate = val;
      if (key == "deny") deny = val;
      if (key == "street") street = val;
      if (key == "walk") walk = val != "no";
      if (key == "walk") asleep = val == "asleep";
      if (key == "bar") bar.Add(val);
      if (key == "limit") limit.Add(val);
      if (key == "cap") caps.Add(val);
      if (key == "who") who.Add(val);
    }
    Start start = Pipes();
    if (street != "") File.WriteAllText(file + ".street", Street(street));
    IntPtr mine, held, acl;
    bool has, usual;
    Check(OpenProcessToken(GetCurrentProcess(), 0xF01FF, out mine), "token");
    SidAttr[] off = { Sid("S-1-5-32-544", 0), Sid("S-1-5-114", 0) };
    if (mode == "same" || mode == "writes") limit = Same(mine);
    foreach (string d in bar) Fence(d, Mine(mine), 0x1f01ff, false);
    SidAttr[] only = mode == "sid" || mode == "same" || mode == "writes" ? limit.ConvertAll(s => Sid(s, 0)).ToArray() : null;
    int nPriv;
    IntPtr step = Powers(mine, out nPriv);
    if (deny.StartsWith("first ")) off = new[] { off[0], off[1], Sid("S-1-16-8192", 0) };
    else if (deny.StartsWith("self ")) {
      start.Desktop = Room(who);
      Check(SetTokenInformation(mine, 25, Box(Sid(deny.Substring(5), 0x20)), Marshal.SizeOf(typeof(SidAttr)) + 12), "level of itself");
      off = new[] { off[0], off[1], Sid(deny.Substring(5), 0) };
      level = "kept";
    }
    else if (deny != "") {
      IntPtr copy;
      Check(CreateRestrictedToken(mine, 0, 0, null, 0, IntPtr.Zero, 0, null, out copy), "copy");
      Check(SetTokenInformation(copy, 25, Box(Sid(deny, 0x20)), Marshal.SizeOf(typeof(SidAttr)) + 12), "level first");
      mine = copy;
      off = new[] { off[0], off[1], Sid(deny, 0) };
      level = "kept";
    }
    Check(CreateRestrictedToken(mine, (walk ? 1u : 0) | (mode == "writes" ? 8u : 0), off.Length, off, walk ? 0 : nPriv, walk ? IntPtr.Zero : step, only == null ? 0 : only.Length, only, out held), "restricted token");
    if (asleep) Check(AdjustTokenPrivileges(held, true, IntPtr.Zero, 0, IntPtr.Zero, IntPtr.Zero), "asleep");
    Check(SetTokenInformation(held, 4, Box(Sid(me, 0)), IntPtr.Size), "owner");
    string dacl = "D:(A;;GA;;;" + me + ")(A;;GA;;;SY)";
    foreach (string s in who) dacl += "(A;;GA;;;" + s + ")";
    Check(GetSecurityDescriptorDacl(Desc(dacl), out has, out acl, out usual), "dacl");
    Check(SetTokenInformation(held, 6, Box(new SidAttr { Sid = acl }), IntPtr.Size), "default dacl");
    if (deny.StartsWith("first ")) Check(SetTokenInformation(held, 25, Box(Sid(deny.Substring(6), 0x20)), Marshal.SizeOf(typeof(SidAttr)) + 12), "level after");
    else if (level == "low") Check(SetTokenInformation(held, 25, Box(Sid("S-1-16-4096", 0x20)), Marshal.SizeOf(typeof(SidAttr)) + 12), "level");

    if (start.Desktop == null) start.Desktop = Room(who);
    uint flags = 0x400;
    IntPtr holder = IntPtr.Zero;
    if (mode == "box" || mode == "raw") {
      IntPtr size = IntPtr.Zero, all = Marshal.AllocHGlobal(Math.Max(1, caps.Count) * Marshal.SizeOf(typeof(SidAttr)));
      for (int i = 0; i < caps.Count; i++) Marshal.StructureToPtr(Sid(caps[i], 4), new IntPtr(all.ToInt64() + i * Marshal.SizeOf(typeof(SidAttr))), false);
      Caps c = new Caps { Package = Sid(pack, 0).Sid, List = all, Count = caps.Count };
      InitializeProcThreadAttributeList(IntPtr.Zero, 1, 0, ref size);
      start.List = Marshal.AllocHGlobal(size);
      Check(InitializeProcThreadAttributeList(start.List, 1, 0, ref size), "attributes");
      Check(UpdateProcThreadAttribute(start.List, 0, new IntPtr(0x20009), Box(c), new IntPtr(Marshal.SizeOf(typeof(Caps))), IntPtr.Zero, IntPtr.Zero), "capabilities");
      start.Size += IntPtr.Size;
      flags |= 0x80000;
    }
    Proc made;
    if (mode == "raw") {
      Check(CreateProcessAsUserW(held, null, new StringBuilder("cmd.exe"), IntPtr.Zero, IntPtr.Zero, false, flags | 4, IntPtr.Zero, cwd, ref start, out made), "holder");
      holder = made.Process;
      List<SidAttr> list = caps.ConvertAll(s => Sid(s, 4));
      foreach (string s in limit) list.Add(Sid(s, 4));
      IntPtr boxed;
      uint r = NtCreateLowBoxToken(out boxed, held, 0xF01FF, IntPtr.Zero, Sid(pack, 0).Sid, list.Count, list.ToArray(), 0, IntPtr.Zero);
      if (r != 0) {
        TerminateProcess(holder, 1);
        throw new Exception("container token " + r.ToString("x"));
      }
      held = boxed;
      flags = 0x400;
      start.Size -= IntPtr.Size;
      start.List = IntPtr.Zero;
    }
    if (rate != "") flags |= 4;
    Check(CreateProcessAsUserW(held, null, new StringBuilder(line), IntPtr.Zero, IntPtr.Zero, true, flags, IntPtr.Zero, cwd, ref start, out made), "start");
    if (rate != "") {
      IntPtr job = CreateJobObjectW(IntPtr.Zero, IntPtr.Zero);
      byte[] net = new byte[16];
      BitConverter.GetBytes(long.Parse(rate)).CopyTo(net, 0);
      net[8] = 3;
      Check(SetInformationJobObject(job, 32, net, 16), "rate");
      Check(AssignProcessToJobObject(job, made.Process), "job");
      ResumeThread(made.Thread);
    }
    int code = Wait(made);
    if (holder != IntPtr.Zero) TerminateProcess(holder, 1);
    return code;
  }

  static void Grant(string path, string sid, int mask, bool deep, bool label) {
    var id = new SecurityIdentifier(sid);
    var how = deep ? InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit : InheritanceFlags.None;
    if (Directory.Exists(path)) {
      var s = Directory.GetAccessControl(path, AccessControlSections.Access);
      s.AddAccessRule(new FileSystemAccessRule(id, (FileSystemRights)mask, how, PropagationFlags.None, AccessControlType.Allow));
      Directory.SetAccessControl(path, s);
    } else {
      var s = File.GetAccessControl(path, AccessControlSections.Access);
      s.AddAccessRule(new FileSystemAccessRule(id, (FileSystemRights)mask, AccessControlType.Allow));
      File.SetAccessControl(path, s);
    }
    if (label) SetNamedSecurityInfoW(path, 1, 0x10, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, Sacl("S:(ML;OICI;NW;;;LW)"));
  }

  static void Fence(string path, string sid, int mask, bool below) {
    var id = new SecurityIdentifier(sid);
    var flow = below ? InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit : InheritanceFlags.None;
    FileSystemSecurity s = Directory.Exists(path) ? (FileSystemSecurity)Directory.GetAccessControl(path, AccessControlSections.Access) : File.GetAccessControl(path, AccessControlSections.Access);
    s.AddAccessRule(new FileSystemAccessRule(id, (FileSystemRights)mask, Directory.Exists(path) ? flow : InheritanceFlags.None, PropagationFlags.None, AccessControlType.Deny));
    Check(SetFileSecurityW(path, 4, s.GetSecurityDescriptorBinaryForm()), "fence");
  }

  static string ById(string near, long id) {
    byte[] desc = new byte[24];
    BitConverter.GetBytes(24).CopyTo(desc, 0);
    BitConverter.GetBytes(id).CopyTo(desc, 8);
    using (var hint = File.OpenRead(near)) {
      IntPtr h = OpenFileById(hint.SafeFileHandle, desc, 0x80000000, 7, IntPtr.Zero, 0);
      if (h == new IntPtr(-1)) return "error " + Marshal.GetLastWin32Error();
      using (var f = new StreamReader(new FileStream(new Microsoft.Win32.SafeHandles.SafeFileHandle(h, true), FileAccess.Read))) return "READ " + f.ReadToEnd();
    }
  }

  static Thing Named(string name) {
    Text t = new Text { Length = (ushort)(name.Length * 2), Max = (ushort)(name.Length * 2 + 2), Buffer = Marshal.StringToHGlobalUni(name) };
    return new Thing { Size = Marshal.SizeOf(typeof(Thing)), Name = Box(t), Attr = 0x40 };
  }

  static List<string> In(string dir) {
    List<string> all = new List<string>();
    IntPtr h, buf = Marshal.AllocHGlobal(65536);
    Thing it = Named(dir);
    if (NtOpenDirectoryObject(out h, 1, ref it) != 0) return all;
    uint at = 0, got;
    while (NtQueryDirectoryObject(h, buf, 65536, true, all.Count == 0, ref at, out got) == 0) {
      Text name = (Text)Marshal.PtrToStructure(buf, typeof(Text)), kind = (Text)Marshal.PtrToStructure(new IntPtr(buf.ToInt64() + Marshal.SizeOf(typeof(Text))), typeof(Text));
      all.Add(Marshal.PtrToStringUni(kind.Buffer, kind.Length / 2) + " " + dir.TrimEnd('\\') + "\\" + Marshal.PtrToStringUni(name.Buffer, name.Length / 2));
    }
    NtClose(h);
    return all;
  }

  static string Who(string name) {
    IntPtr h, text, buf = Marshal.AllocHGlobal(8192);
    Io io;
    int need;
    Thing it = Named(name.TrimStart('d'));
    uint s = name.StartsWith("d") ? NtOpenDirectoryObject(out h, 0x20000, ref it) : NtOpenFile(out h, 0x20000, ref it, out io, 7, 0);
    if (s != 0) return s.ToString("x");
    s = NtQuerySecurityObject(h, 0x14, buf, 8192, out need);
    NtClose(h);
    if (s != 0) return s.ToString("x");
    return ConvertSecurityDescriptorToStringSecurityDescriptorW(buf, 1, 0x14, out text, IntPtr.Zero) ? Marshal.PtrToStringUni(text) : "?";
  }

  static string Try(string name, uint access) {
    IntPtr h;
    Io io;
    Thing it = Named(name);
    uint s = NtOpenFile(out h, access, ref it, out io, 7, 0);
    if (s == 0) NtClose(h);
    return s.ToString("x");
  }

  static void Path1(string p) {
    IntPtr h = CreateFileW(p, 0, 7, IntPtr.Zero, 3, 0x02000000, IntPtr.Zero), buf = Marshal.AllocHGlobal(65536);
    Io io;
    int need;
    foreach (int what in new[] { 9, 48, 21 }) Console.WriteLine(p + " info " + what + " " + NtQueryInformationFile(h, out io, buf, 65536, what).ToString("x") + " " + Marshal.PtrToStringUni(new IntPtr(buf.ToInt64() + 4), Math.Min(120, Marshal.ReadInt32(buf) / 2)));
    Console.WriteLine("object " + NtQueryObject(h, 1, buf, 65536, out need).ToString("x"));
    foreach (int flags in new[] { 0, 1, 2, 4, 8, 9, 10, 12 }) {
      StringBuilder text = new StringBuilder(1000);
      int n = GetFinalPathNameByHandleW(h, text, 1000, flags);
      Console.WriteLine("final " + flags + " " + (n == 0 ? "error " + Marshal.GetLastWin32Error() : text.ToString()));
    }
    IntPtr m = CreateFileW("\\\\.\\MountPointManager", 0, 7, IntPtr.Zero, 3, 0, IntPtr.Zero);
    Console.WriteLine("mount manager " + (m == new IntPtr(-1) ? "error " + Marshal.GetLastWin32Error() : "open"));
  }

  static void Norm(string[] a) {
    IntPtr buf = Marshal.AllocHGlobal(65536);
    Io io;
    for (int i = 1; i < a.Length; i++) {
      string said = "";
      foreach (uint access in new uint[] { 0, 1, 0x20, 0x80, 0x120089, 0x1200a9, 0x02000000 }) {
        IntPtr h = CreateFileW(a[i], access, 7, IntPtr.Zero, 3, 0x02000000, IntPtr.Zero);
        said += " " + access.ToString("x") + ":" + (h == new IntPtr(-1) ? "shut " + Marshal.GetLastWin32Error() : NtQueryInformationFile(h, out io, buf, 65536, 48).ToString("x"));
      }
      IntPtr up = CreateFileW(Path.GetDirectoryName(a[i].TrimEnd('\\')) ?? a[i], 0x20, 7, IntPtr.Zero, 3, 0x02000000, IntPtr.Zero), near;
      Thing it = Named(Path.GetFileName(a[i]));
      it.Root = up;
      uint s = NtOpenFile(out near, 0x100080, ref it, out io, 7, 0x20);
      said += " near:" + (s != 0 ? "shut " + s.ToString("x") : NtQueryInformationFile(near, out io, buf, 65536, 48).ToString("x"));
      Console.WriteLine(a[i] + said);
    }
  }

  static string Mine(IntPtr token) {
    int need;
    GetTokenInformation(token, 2, IntPtr.Zero, 0, out need);
    IntPtr buf = Marshal.AllocHGlobal(need);
    Check(GetTokenInformation(token, 2, buf, need, out need), "groups");
    for (int i = 0; i < Marshal.ReadInt32(buf); i++) {
      SidAttr it = (SidAttr)Marshal.PtrToStructure(new IntPtr(buf.ToInt64() + IntPtr.Size + i * Marshal.SizeOf(typeof(SidAttr))), typeof(SidAttr));
      if ((it.Attr & 0xC0000000) == 0xC0000000) return new SecurityIdentifier(it.Sid).Value;
    }
    throw new Exception("no session");
  }

  static string Door(string name, uint access) {
    IntPtr h;
    Thing it = Named(name);
    uint s = NtOpenDirectoryObject(out h, access, ref it);
    if (s == 0) NtClose(h);
    return s.ToString("x");
  }

  static void Look() {
    foreach (string n in new[] { "\\", "\\Device", "\\GLOBAL??", "\\??", "\\RPC Control", "\\BaseNamedObjects", "\\Sessions", "\\KnownDlls", "\\Security", "\\Windows" }) Console.WriteLine("dir " + n + " traverse " + Door(n, 2) + " query " + Door(n, 1));
    foreach (string n in new[] { "\\Device\\Null", "\\??\\NUL", "\\GLOBAL??\\NUL", "\\Device\\CNG", "\\Device\\KsecDD", "\\Device\\NamedPipe", "\\Device\\NamedPipe\\", "\\Device\\MountPointManager", "\\??\\MountPointManager", "\\Device\\Nsi", "\\Device\\Afd", "\\Device\\Afd\\x", "\\Device\\ConDrv\\Reference" }) Console.WriteLine("open " + n + " read " + Try(n, 0x80100000) + " write " + Try(n, 0x40100000) + " attributes " + Try(n, 0x100080));
  }

  static int Main(string[] a) {
    try {
      if (a[0] == "run") return Apart(a[1]);
      if (a[0] == "in") return Run(a[1]);
      if (a[0] == "plain") return Plain(a);
      if (a[0] == "groups") Console.WriteLine(Groups());
      if (a[0] == "label") Check(SetFileSecurityW(a[1], 0x10, Desc(a[2])), "label");
      if (a[0] == "deny") Fence(a[1], a[2], 0x1f01ff, false);
      if (a[0] == "grant") Grant(a[1], a[2], Convert.ToInt32(a[3], 16), a[4].Contains("deep"), a[4].Contains("low"));
      if (a[0] == "fence") Fence(a[1], a[2], Convert.ToInt32(a[3], 16), a[4] == "below");
      if (a[0] == "byid") Console.WriteLine(ById(a[1], long.Parse(a[2])));
      if (a[0] == "list") foreach (string s in In(a[1])) Console.WriteLine(s);
      if (a[0] == "who") foreach (string s in File.ReadAllLines(a[1])) Console.WriteLine(s + " " + Who(s));
      if (a[0] == "look") Look();
      if (a[0] == "path") Path1(a[1]);
      if (a[0] == "norm") Norm(a);
      if (a[0] == "names") foreach (string n in new[] { "isolatedWin32-volumeRootMinimal", "isolatedWin32-profilesRootMinimal", "isolatedWin32-userProfileMinimal", "isolatedWin32-accessFromLowIntegrityLevel", "registryRead" }) {
        IntPtr g, c;
        int ng, nc;
        if (!DeriveCapabilitySidsFromName(n, out g, out ng, out c, out nc)) Console.WriteLine(n + " none");
        else for (int i = 0; i < nc; i++) Console.WriteLine(n + " " + new SecurityIdentifier(Marshal.ReadIntPtr(c, i * IntPtr.Size)).Value);
      }
      if (a[0] == "profile") {
        IntPtr sid;
        int r = CreateAppContainerProfile(a[1], a[1], a[1], IntPtr.Zero, 0, out sid);
        Console.WriteLine(r.ToString("x") + " " + (r == 0 ? new SecurityIdentifier(sid).Value : ""));
      }
      if (a[0] == "unprofile") Console.WriteLine(DeleteAppContainerProfile(a[1]).ToString("x"));
      return 0;
    } catch (Exception e) {
      Console.Error.WriteLine("lab: " + e.Message);
      return 97;
    }
  }
}
