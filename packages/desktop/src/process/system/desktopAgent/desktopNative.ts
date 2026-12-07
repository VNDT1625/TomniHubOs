/** Windows desktop automation transport. Only fixed, typed operations reach PowerShell. */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { windowsBackgroundNative } from './desktopBackgroundNative';

export type DesktopWindow = {
  id: string;
  title: string;
  processId: number;
  x: number;
  y: number;
  width: number;
  height: number;
};
export type DesktopButton = 'left' | 'right' | 'middle';
export type TargetWindow = { windowId: string; processId: number; title: string };
export type NativeRequest =
  | { operation: 'windows' }
  | { operation: 'foreground' }
    | { operation: 'isPassword' }
  | ({ operation: 'uiaInspect' } & TargetWindow)
  | ({ operation: 'uiaInvoke'; elementId: string } & TargetWindow)
  | ({ operation: 'uiaSetValue'; elementId: string; value: string } & TargetWindow)
    | ({ operation: 'focus' } & TargetWindow)
  | ({ operation: 'close' } & TargetWindow)
  | ({ operation: 'fullCapture' } & TargetWindow)
  | { operation: 'move'; x: number; y: number }
  | ({ operation: 'click'; x: number; y: number; button: DesktopButton; count: 1 | 2 } & TargetWindow)
  | ({
      operation: 'drag';
      fromX: number;
      fromY: number;
      toX: number;
      toY: number;
      button: 'left' | 'right';
    } & TargetWindow)
  | ({ operation: 'scroll'; x: number; y: number; amount: number } & TargetWindow)
  | ({ operation: 'type'; text: string } & TargetWindow)
  | ({
      operation: 'key';
      key:
        | 'enter'
        | 'escape'
        | 'tab'
        | 'backspace'
        | 'delete'
        | 'up'
        | 'down'
        | 'left'
        | 'right'
        | 'home'
        | 'end'
        | 'ctrl+a'
        | 'ctrl+c'
        | 'ctrl+v';
    } & TargetWindow)
  | ({ operation: 'capture'; x: number; y: number; width: number; height: number } & TargetWindow);

export type DesktopElement = { id: string; name: string; type: string; depth: number; enabled: boolean; canInvoke: boolean; canSetValue: boolean; value?: string };
export type NativeResult = {
  elements?: DesktopElement[];
    bounded?: boolean;
    width?: number; height?: number; x?: number; y?: number;
  point?: { x: number; y: number };
  windows?: DesktopWindow[];
  inputSize?: number;
  foreground?: string;
  isPassword?: boolean;
  png?: string;
  ok?: boolean;
};
export type DesktopNative = (request: NativeRequest) => Promise<NativeResult>;

const isPngBase64 = (value: unknown): value is string => {
  if (typeof value !== 'string' || value.length === 0 || value.length > 5_000_000 || value.length % 4 !== 0) return false;
  if (!/^[A-Za-z0-9+/]+={0,2}$/u.test(value)) return false;
  const bytes = Buffer.from(value, 'base64');
  if (bytes.toString('base64') !== value || bytes.length < 33) return false;
  if (!bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return false;
  return bytes.readUInt32BE(8) === 13 && bytes.toString('ascii', 12, 16) === 'IHDR' &&
    bytes.readUInt32BE(16) > 0 && bytes.readUInt32BE(20) > 0;
};

const runFile = promisify(execFile);

// This source is constant. The operation and its values travel only as base64 JSON;
// no model-controlled input is ever parsed as shell or PowerShell source.
const WIN32_SOURCE = String.raw`
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public class TomnyDesktop {
  public delegate bool EnumProc(IntPtr h, IntPtr p);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT {
    public ushort vk, scan;
    public uint flags, time;
    public UIntPtr extra;
  }
    [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT {
    public int dx, dy;
    public uint mouseData, flags, time;
    public UIntPtr extra;
  }
  [StructLayout(LayoutKind.Explicit)] public struct INPUTUNION {
    [FieldOffset(0)] public KEYBDINPUT keyboard;
    [FieldOffset(0)] public MOUSEINPUT mouse;
  }
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public INPUTUNION data; }
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr p);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int length);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hwnd, out RECT rect);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hwnd);
  [DllImport("user32.dll", SetLastError=true)] public static extern bool PostMessage(IntPtr hwnd, uint msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT point);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint flags);
  public static bool Hits(string id, int x, int y) {
    var hit=WindowFromPoint(new POINT { X=x, Y=y });
    return hit!=IntPtr.Zero && GetAncestor(hit,2)==Handle(id);
  }
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);
  [DllImport("user32.dll", SetLastError=true)] public static extern uint SendInput(uint count, INPUT[] input, int size);
      public static int InputSize() { return Marshal.SizeOf(typeof(INPUT)); }
  public static bool Contains(string id, int x, int y) {
    RECT r;
    return IsWindow(Handle(id)) && GetWindowRect(Handle(id),out r) &&
      x>=r.Left && x<r.Right && y>=r.Top && y<r.Bottom;
  }
    public static IntPtr Handle(string id) { return new IntPtr(long.Parse(id)); }
  public static bool Matches(string id, int pid, string title) {
    IntPtr h=Handle(id);
    if (!IsWindow(h)) return false;
    uint actualPid; GetWindowThreadProcessId(h,out actualPid);
    var buffer=new StringBuilder(260);
    if(GetWindowText(h,buffer,buffer.Capacity)<=0) return false;
    return actualPid==(uint)pid && String.Equals(title,buffer.ToString(),StringComparison.Ordinal);
  }
  public static string Current() { return GetForegroundWindow().ToInt64().ToString(); }
  public static bool Focus(string id) {
    IntPtr h=Handle(id);
    return IsWindow(h) && (GetForegroundWindow()==h || SetForegroundWindow(h));
  }
  public static void Down(uint button) { mouse_event(button,0,0,0,UIntPtr.Zero); }
  public static bool SendUnicode(string s) {
    foreach(char c in s) {
      INPUT down = new INPUT { type=1, data=new INPUTUNION { keyboard=new KEYBDINPUT { vk=0, scan=(ushort)c, flags=4 } } };
      INPUT up = new INPUT { type=1, data=new INPUTUNION { keyboard=new KEYBDINPUT { vk=0, scan=(ushort)c, flags=6 } } };
      if(SendInput(2,new INPUT[]{down,up},Marshal.SizeOf(typeof(INPUT)))!=2) return false;
    }
    return true;
  }
  
  [DllImport("user32.dll")] public static extern void keybd_event(byte code, byte scan, uint flags, UIntPtr extra);
    public static void Key(ushort code, bool down, bool ignored) { keybd_event((byte)code,0,(uint)(down?0:2),UIntPtr.Zero); }
  public static object[] Windows() {
    var result=new List<object>();
    EnumWindows((hwnd,param)=>{
      if(!IsWindowVisible(hwnd)) return true;
      var buffer=new StringBuilder(260);
      if(GetWindowText(hwnd,buffer,buffer.Capacity)<=0) return true;
      RECT r;
      if(!GetWindowRect(hwnd,out r) || r.Right<=r.Left || r.Bottom<=r.Top) return true;
      uint pid; GetWindowThreadProcessId(hwnd,out pid);
      result.Add(new {id=hwnd.ToInt64().ToString(), title=buffer.ToString(), processId=pid,
        x=r.Left,y=r.Top,width=r.Right-r.Left,height=r.Bottom-r.Top});
      return result.Count<120;
    },IntPtr.Zero);
    return result.ToArray();
  }
}
`;
const POWERSHELL_SOURCE = [
  "$ErrorActionPreference = 'Stop'",
  '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
  "Add-Type -TypeDefinition @'",
  WIN32_SOURCE,
  "'@",
  '[TomnyDesktop]::SetProcessDPIAware() | Out-Null',
  `$r = ConvertFrom-Json -InputObject ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('__PAYLOAD__')))`,
  "if($r.operation -in @('capture','fullCapture')) { Add-Type -AssemblyName System.Drawing; Add-Type -AssemblyName System.Windows.Forms }",
  '$output = @{ ok = $true }',
  "if($r.operation -in @('focus','close','click','drag','scroll','type','key','capture','fullCapture')) {",
  "  if(-not [TomnyDesktop]::Matches([string]$r.windowId,[int]$r.processId,[string]$r.title)) { throw 'DESKTOP_TARGET_CHANGED' }",
  '}',
  "if($r.operation -in @('click','drag','scroll','type','key','capture','fullCapture')) {",
  "  if([TomnyDesktop]::Current() -ne [string]$r.windowId) { throw 'DESKTOP_FOREGROUND_CHANGED' }",
  "  if($r.operation -in @('click','scroll')) {",
  "    if(-not [TomnyDesktop]::Contains([string]$r.windowId,[int]$r.x,[int]$r.y)) { throw 'DESKTOP_POINT_OUTSIDE_APPROVED_WINDOW' }",
  '  }',
  "  if($r.operation -eq 'drag') {",
  '    if(-not [TomnyDesktop]::Contains([string]$r.windowId,[int]$r.fromX,[int]$r.fromY) -or',
  "       -not [TomnyDesktop]::Contains([string]$r.windowId,[int]$r.toX,[int]$r.toY)) { throw 'DESKTOP_POINT_OUTSIDE_APPROVED_WINDOW' }",
  '  }',
  "  if($r.operation -eq 'capture') {",
  '    if((-not [TomnyDesktop]::Contains([string]$r.windowId,[int]$r.x,[int]$r.y)) -or',
  "       (-not [TomnyDesktop]::Contains([string]$r.windowId,([int]$r.x+[int]$r.width-1),([int]$r.y+[int]$r.height-1)))) { throw 'DESKTOP_CAPTURE_WINDOW_CHANGED' }",
  '  }',
  '}',
  'switch ($r.operation) {',
  " 'windows' { $output = @{ windows = @([TomnyDesktop]::Windows()); inputSize = [TomnyDesktop]::InputSize() } }",
  " 'foreground' { $output = @{ foreground = [TomnyDesktop]::Current() } }",
  " 'isPassword' {",
  '   try {',
  '     Add-Type -AssemblyName UIAutomationClient',
  '     $focused=[System.Windows.Automation.AutomationElement]::FocusedElement',
  '     $output=@{isPassword=($null -eq $focused -or [bool]$focused.Current.IsPassword)}',
  '   } catch { $output=@{isPassword=$true} }',
  ' }',
    " 'focus' { if (-not [TomnyDesktop]::Focus([string]$r.windowId)) { throw 'WINDOW_FOCUS_FAILED' } }",
  " 'close' { if (-not [TomnyDesktop]::PostMessage([TomnyDesktop]::Handle([string]$r.windowId),16,[IntPtr]::Zero,[IntPtr]::Zero)) { throw 'DESKTOP_CLOSE_FAILED' } }",
  " 'move' { if (-not [TomnyDesktop]::SetCursorPos([int]$r.x,[int]$r.y)) { throw 'CURSOR_MOVE_FAILED' } }",
  " 'click' {",
    "   if (-not [TomnyDesktop]::Hits([string]$r.windowId,[int]$r.x,[int]$r.y)) { throw 'DESKTOP_POINT_OCCLUDED' }",
  '   [TomnyDesktop]::SetCursorPos([int]$r.x,[int]$r.y) | Out-Null',
  "   $down = if ($r.button -eq 'right') { 8 } elseif ($r.button -eq 'middle') { 32 } else { 2 }",
  "   $up = if ($r.button -eq 'right') { 16 } elseif ($r.button -eq 'middle') { 64 } else { 4 }",
  '   for($i=0;$i -lt [int]$r.count;$i++) {',
  '     [TomnyDesktop]::Down([uint32]$down); Start-Sleep -Milliseconds 45; [TomnyDesktop]::Down([uint32]$up)',
  '     if($i -eq 0 -and [int]$r.count -eq 2) { Start-Sleep -Milliseconds 90 }',
  '   }',
  ' }',
  " 'drag' {",
  "   $down=if($r.button -eq 'right'){8}else{2}",
  "   $up=if($r.button -eq 'right'){16}else{4}",
    "   if (-not [TomnyDesktop]::Hits([string]$r.windowId,[int]$r.fromX,[int]$r.fromY) -or -not [TomnyDesktop]::Hits([string]$r.windowId,[int]$r.toX,[int]$r.toY)) { throw 'DESKTOP_POINT_OCCLUDED' }",
  '   [TomnyDesktop]::SetCursorPos([int]$r.fromX,[int]$r.fromY) | Out-Null',
  '   [TomnyDesktop]::Down([uint32]$down)',
  '   try { for($i=1;$i -le 24;$i++) {',
  '     $x=[int]([int]$r.fromX + ([int]$r.toX-[int]$r.fromX)*$i/24)',
  '     $y=[int]([int]$r.fromY + ([int]$r.toY-[int]$r.fromY)*$i/24)',
    "     if ([TomnyDesktop]::Current() -ne [string]$r.windowId -or -not [TomnyDesktop]::Hits([string]$r.windowId,$x,$y)) { throw 'DESKTOP_POINT_OCCLUDED' }",
  '     [TomnyDesktop]::SetCursorPos($x,$y) | Out-Null; Start-Sleep -Milliseconds 13',
  '   } } finally { [TomnyDesktop]::Down([uint32]$up) }',
  ' }',
  " 'scroll' {",
    "   if (-not [TomnyDesktop]::Hits([string]$r.windowId,[int]$r.x,[int]$r.y)) { throw 'DESKTOP_POINT_OCCLUDED' }",
  '   [TomnyDesktop]::SetCursorPos([int]$r.x,[int]$r.y) | Out-Null',
  '   $amount=[int]$r.amount',
  '   $signedBits=[BitConverter]::ToUInt32([BitConverter]::GetBytes([int]$amount),0)',
  '   [TomnyDesktop]::mouse_event(2048,0,0,$signedBits,[UIntPtr]::Zero)',
  ' }',
  " 'type' { if (-not [TomnyDesktop]::SendUnicode([string]$r.text)) { throw 'KEYBOARD_INPUT_FAILED' } }",
  " 'key' {",
  "   $keys=@{'enter'=13;'escape'=27;'tab'=9;'backspace'=8;'delete'=46;'up'=38;'down'=40;'left'=37;'right'=39;'home'=36;'end'=35}",
  '   $key=[string]$r.key',
  "   if($key.StartsWith('ctrl+')) {",
  "     $keyCode=@{'ctrl+a'=65;'ctrl+c'=67;'ctrl+v'=86}[$key]",
  "     if(-not $keyCode) { throw 'KEY_NOT_ALLOWED' }",
  '     [TomnyDesktop]::Key(17,$true,$true)',
  '     try { [TomnyDesktop]::Key([ushort]$keyCode,$true,$true); [TomnyDesktop]::Key([ushort]$keyCode,$false,$true) }',
  '     finally { [TomnyDesktop]::Key(17,$false,$true) }',
  '   } else {',
  "     if(-not $keys.ContainsKey($key)) { throw 'KEY_NOT_ALLOWED' }",
  '     [TomnyDesktop]::Key([ushort]$keys[$key],$true,$true)',
  '     [TomnyDesktop]::Key([ushort]$keys[$key],$false,$true)',
  '   }',
  ' }',
  " 'capture' {",
  '   $bitmap=New-Object System.Drawing.Bitmap([int]$r.width,[int]$r.height)',
  '   try {',
  '     $g=[Drawing.Graphics]::FromImage($bitmap)',
  '     try { $g.CopyFromScreen([int]$r.x,[int]$r.y,0,0,$bitmap.Size) } finally { $g.Dispose() }',
  '     $stream=New-Object System.IO.MemoryStream',
  '     try { $bitmap.Save($stream,[Drawing.Imaging.ImageFormat]::Png); $output=@{png=[Convert]::ToBase64String($stream.ToArray())} }',
  '     finally { $stream.Dispose() }',
  '   } finally { $bitmap.Dispose() }',
  ' }',
    " 'fullCapture' {",
  '   $rect=[System.Windows.Forms.SystemInformation]::VirtualScreen',
  "   if($rect.Width -lt 1 -or $rect.Height -lt 1 -or ([long]$rect.Width * $rect.Height) -gt 20000000) { throw 'DESKTOP_CAPTURE_TOO_LARGE' }",
  '   $bitmap=New-Object System.Drawing.Bitmap($rect.Width,$rect.Height)',
  '   try {',
  '     $g=[Drawing.Graphics]::FromImage($bitmap)',
  '     try { $g.CopyFromScreen($rect.X,$rect.Y,0,0,$bitmap.Size) } finally { $g.Dispose() }',
  '     $scale=[Math]::Min(1,[Math]::Min(1920.0/$rect.Width,1080.0/$rect.Height))',
  '     $small=New-Object System.Drawing.Bitmap($bitmap,[int]($rect.Width*$scale),[int]($rect.Height*$scale))',
  '     $stream=New-Object System.IO.MemoryStream',
  '     try { $small.Save($stream,[Drawing.Imaging.ImageFormat]::Png); $output=@{png=[Convert]::ToBase64String($stream.ToArray());width=$rect.Width;height=$rect.Height;x=$rect.X;y=$rect.Y} }',
  '     finally { $small.Dispose(); $stream.Dispose() }',
  '   } finally { $bitmap.Dispose() }',
  ' }',
  " default { throw 'UNKNOWN_DESKTOP_OPERATION' }",
  '}',
  '$output | ConvertTo-Json -Compress -Depth 5',
].join('\n');

/** Safe, bounded diagnostics: never return the encoded command, raw stderr or typed input. */
export function classifyDesktopNativeFailure(error: unknown): Error {
  const detail = error && typeof error === 'object' ? error as { code?: unknown; killed?: unknown; signal?: unknown } : {};
  if (detail.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return new Error('DESKTOP_NATIVE_OUTPUT_LIMIT');
  if (detail.code === 'ENOMEM' || detail.code === 'EAGAIN') return new Error('DESKTOP_NATIVE_RESOURCE_UNAVAILABLE');
  if (detail.code === 'E2BIG') return new Error('DESKTOP_NATIVE_COMMAND_TOO_LARGE');
  if (detail.code === 'ENOENT') return new Error('DESKTOP_NATIVE_POWERSHELL_MISSING');
  if (detail.code === 'EACCES' || detail.code === 'EPERM') return new Error('DESKTOP_NATIVE_START_DENIED');
  if (detail.code === 'ETIMEDOUT' || detail.killed === true) return new Error('DESKTOP_NATIVE_TIMEOUT_OR_TERMINATED');
  return new Error('DESKTOP_NATIVE_PROCESS_FAILED');
}

export function parseDesktopNativeOutput(request: NativeRequest, stdout: string): NativeResult {
  let parsed: unknown;
  try { parsed = JSON.parse(stdout.trim()); }
  catch { throw new Error('DESKTOP_NATIVE_OUTPUT_INVALID'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('DESKTOP_NATIVE_OUTPUT_INVALID');
    const result = parsed as NativeResult;
  if ((request.operation === 'capture' || request.operation === 'fullCapture') && !isPngBase64(result.png)) {
    throw new Error('DESKTOP_CAPTURE_INVALID_PNG');
  }
  if (request.operation === 'windows' && !Array.isArray(result.windows)) throw new Error('DESKTOP_NATIVE_OUTPUT_INVALID');
  return result;
}

export const windowsDesktopNative: DesktopNative = async (request) => {
  if (process.platform !== 'win32') throw new Error('DESKTOP_WINDOWS_ONLY');
  if (request.operation === 'uiaInspect' || request.operation === 'uiaInvoke' || request.operation === 'uiaSetValue') return windowsBackgroundNative(request);
  const payload = Buffer.from(JSON.stringify(request), 'utf8').toString('base64');
  const encoded = Buffer.from(POWERSHELL_SOURCE.replace('__PAYLOAD__', payload), 'utf16le').toString('base64');
  let stdout: string;
  try {
    ({ stdout } = await runFile(
      'powershell.exe',
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
      { timeout: 12_000, maxBuffer: 7 * 1024 * 1024, windowsHide: true }
    ));
  } catch (error) {
    throw classifyDesktopNativeFailure(error);
  }
  return parseDesktopNativeOutput(request, stdout);
};
