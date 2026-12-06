/** Bounded UI Automation transport. No physical input, SetFocus, or clipboard. */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { NativeRequest, NativeResult } from './desktopNative';

type BackgroundRequest = Extract<NativeRequest, { operation: 'uiaInspect' | 'uiaInvoke' | 'uiaSetValue' }>;
const runFile = promisify(execFile);
const script = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class TomnyUiaWindow {
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder b, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder b, int n);
  [DllImport("user32.dll")] public static extern bool IsChild(IntPtr parent, IntPtr child);
  [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr h);
  [DllImport("user32.dll", EntryPoint="GetWindowLongW")] public static extern int GetWindowLong(IntPtr h, int index);
  [DllImport("user32.dll", EntryPoint="SendMessageTimeoutW", CharSet=CharSet.Unicode)]
  private static extern IntPtr MessageText(IntPtr h,uint msg,IntPtr w,StringBuilder text,uint flags,uint ms,out IntPtr result);
  [DllImport("user32.dll", EntryPoint="SendMessageTimeoutW", CharSet=CharSet.Unicode)]
  private static extern IntPtr SetTextMessage(IntPtr h,uint msg,IntPtr w,string text,uint flags,uint ms,out IntPtr result);
  [DllImport("user32.dll", EntryPoint="SendMessageTimeoutW")]
  private static extern IntPtr Message(IntPtr h,uint msg,IntPtr w,IntPtr l,uint flags,uint ms,out IntPtr result);
  private static string Class(IntPtr h) { var b=new StringBuilder(256); GetClassName(h,b,b.Capacity); return b.ToString(); }
  private static bool Edit(IntPtr h) { var c=Class(h); return c.Equals("Edit",StringComparison.OrdinalIgnoreCase) || c.StartsWith("WindowsForms10.EDIT.",StringComparison.OrdinalIgnoreCase); }
  private static bool Button(IntPtr h) { var c=Class(h); return c.Equals("Button",StringComparison.OrdinalIgnoreCase) || c.StartsWith("WindowsForms10.BUTTON.",StringComparison.OrdinalIgnoreCase); }
  public static bool Password(IntPtr h) { return h!=IntPtr.Zero && Edit(h) && (GetWindowLong(h,-16)&0x20)!=0; }
  private static bool Child(IntPtr root,IntPtr h,uint pid) {
    if(h==IntPtr.Zero || !IsWindow(h) || !IsChild(root,h)) return false;
    uint actual; GetWindowThreadProcessId(h,out actual); return actual==pid;
  }
  public static bool CanReadEdit(IntPtr root,IntPtr h,uint pid) { return Child(root,h,pid) && Edit(h) && !Password(h); }
  public static bool CanSet(IntPtr root,IntPtr h,uint pid) { return CanReadEdit(root,h,pid) && IsWindowEnabled(h) && (GetWindowLong(h,-16)&0x800)==0; }
  public static bool CanInvoke(IntPtr root,IntPtr h,uint pid) {
    if(!Child(root,h,pid) || !Button(h) || !IsWindowEnabled(h)) return false;
    int kind=GetWindowLong(h,-16)&0xf; return kind==0 || kind==1 || kind==11;
  }
  public static string ReadEdit(IntPtr root,IntPtr h,uint pid) {
    if(!CanReadEdit(root,h,pid)) return null;
    var b=new StringBuilder(501); IntPtr result;
    return MessageText(h,0x000D,new IntPtr(b.Capacity),b,3,1000,out result)==IntPtr.Zero ? null : b.ToString();
  }
  public static bool SetEdit(IntPtr root,IntPtr h,uint pid,string text) {
    if(!CanSet(root,h,pid)) return false; IntPtr result;
    return SetTextMessage(h,0x000C,IntPtr.Zero,text,3,1000,out result)!=IntPtr.Zero && result!=IntPtr.Zero;
  }
  public static bool InvokeButton(IntPtr root,IntPtr h,uint pid) {
    if(!CanInvoke(root,h,pid)) return false; IntPtr result;
    return Message(h,0x00F5,IntPtr.Zero,IntPtr.Zero,3,1000,out result)!=IntPtr.Zero;
  }
  public static bool Matches(IntPtr h, uint pid, string title) {
    if (!IsWindow(h)) return false;
    uint p; GetWindowThreadProcessId(h, out p);
    var b = new StringBuilder(260);
    return p == pid && GetWindowText(h,b,260)>0 && String.Equals(b.ToString(),title,StringComparison.Ordinal);
  }
}
'@
$r=ConvertFrom-Json ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('__PAYLOAD__')))
$h=[IntPtr]([long]$r.windowId)
function Assert-Window {
  if (-not [TomnyUiaWindow]::Matches($h,[uint32]$r.processId,[string]$r.title)) { throw 'DESKTOP_TARGET_CHANGED' }
}
function Sensitive($e) {
  return ($null -eq $e -or $e.Current.ProcessId -ne [int]$r.processId -or $e.Current.IsPassword -or [TomnyUiaWindow]::Password([IntPtr]([long]$e.Current.NativeWindowHandle)))
}
function Assert-Element($e) {
  if (Sensitive $e) { throw 'DESKTOP_SENSITIVE_FIELD_BLOCKED' }
}
function Clip($v, [int]$n) {
  $t=[string]$v
  return $t.Substring(0,[Math]::Min($n,$t.Length))
}
Assert-Window
$root=[System.Windows.Automation.AutomationElement]::FromHandle($h)
Assert-Element $root
$walker=[System.Windows.Automation.TreeWalker]::ControlViewWalker
$q=New-Object 'System.Collections.Generic.Queue[object]'
$q.Enqueue(@{ element=$root; depth=0 })
$nodes=New-Object 'System.Collections.Generic.List[object]'
$visited=0
$scheduled=1
$matched=$false
$point=$null
while ($q.Count -gt 0 -and $visited -lt 120) {
  $item=$q.Dequeue()
  $e=$item.element
  $visited++
    if (Sensitive $e) { continue }
  $id=($e.GetRuntimeId() -join ',')
  $childHandle=[IntPtr]([long]$e.Current.NativeWindowHandle)
  $nativeEdit=[TomnyUiaWindow]::CanReadEdit($h,$childHandle,[uint32]$r.processId)
  $nativeSet=[TomnyUiaWindow]::CanSet($h,$childHandle,[uint32]$r.processId)
  $nativeInvoke=[TomnyUiaWindow]::CanInvoke($h,$childHandle,[uint32]$r.processId)
  $invoke=$null
  $value=$null
  $canInvoke=$e.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern,[ref]$invoke)
  $canValue=$e.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern,[ref]$value)
  if ($r.operation -eq 'uiaInspect') {
        $type=Clip $e.Current.ControlType.ProgrammaticName 80
    # A generic UIA pane can incorrectly expose an edit's raw text as Name.
    # Do not expose arbitrary pane names. Native Edit controls receive a fixed label.
    $name=if($nativeEdit){'Edit'}elseif($type -eq 'ControlType.Pane' -and -not $nativeInvoke){'Pane'}else{Clip $e.Current.Name 200}
    if($nativeEdit){$type='ControlType.Edit'}elseif($nativeInvoke -and $type -eq 'ControlType.Pane'){$type='ControlType.Button'}
    $entry=@{ id=$id; name=$name; type=$type; depth=$item.depth; enabled=$e.Current.IsEnabled;
      canInvoke=($canInvoke -or $nativeInvoke); canSetValue=(($canValue -and -not $value.Current.IsReadOnly) -or $nativeSet) }
    if ($canValue) { $entry.value=Clip $value.Current.Value 500 }
    elseif ($nativeEdit) { $entry.value=[TomnyUiaWindow]::ReadEdit($h,$childHandle,[uint32]$r.processId) }
    $nodes.Add($entry)
  } elseif ($id -ceq [string]$r.elementId) {
    Assert-Window
    Assert-Element $e
    # Revalidate ancestry just before applying any action; do not act on a reparented element.
    $ancestor=$e
    $within=$false
    for($i=0;$i -le 12 -and $null -ne $ancestor;$i++) {
      Assert-Element $ancestor
      if (($ancestor.GetRuntimeId() -join ',') -ceq ($root.GetRuntimeId() -join ',')) { $within=$true; break }
      $ancestor=$walker.GetParent($ancestor)
    }
    if (-not $within -or -not $e.Current.IsEnabled) { throw 'DESKTOP_BACKGROUND_ELEMENT_UNAVAILABLE' }
        try { $bounds=$e.Current.BoundingRectangle; if(-not $bounds.IsEmpty -and $bounds.Width -gt 0 -and $bounds.Height -gt 0){$point=@{x=[int]($bounds.Left+$bounds.Width/2);y=[int]($bounds.Top+$bounds.Height/2)}} } catch { $point=$null }
    if ($r.operation -eq 'uiaInvoke' -and $canInvoke) { $invoke.Invoke() }
        elseif ($r.operation -eq 'uiaSetValue' -and $canValue -and -not $value.Current.IsReadOnly) { $value.SetValue([string]$r.value) }
    elseif ($r.operation -eq 'uiaSetValue' -and $nativeSet) {
      if(-not [TomnyUiaWindow]::SetEdit($h,$childHandle,[uint32]$r.processId,[string]$r.value)){throw 'DESKTOP_BACKGROUND_ACTION_UNSUPPORTED'}
    } elseif ($r.operation -eq 'uiaInvoke' -and $nativeInvoke) {
      if(-not [TomnyUiaWindow]::InvokeButton($h,$childHandle,[uint32]$r.processId)){throw 'DESKTOP_BACKGROUND_ACTION_UNSUPPORTED'}
    } else { throw 'DESKTOP_BACKGROUND_ACTION_UNSUPPORTED' }
    $matched=$true
    break
  }
  if ($item.depth -lt 10 -and $scheduled -lt 120) {
    $child=$walker.GetFirstChild($e)
    while ($null -ne $child -and $scheduled -lt 120) {
      $q.Enqueue(@{element=$child;depth=($item.depth+1)})
      $scheduled++
      if ($scheduled -lt 120) { $child=$walker.GetNextSibling($child) }
    }
  }
}
if ($r.operation -eq 'uiaInspect') { @{ok=$true;elements=@($nodes.ToArray());bounded=($scheduled -ge 120)} | ConvertTo-Json -Depth 5 -Compress }
elseif ($matched) { @{ok=$true;point=$point} | ConvertTo-Json -Depth 3 -Compress }
else { throw 'DESKTOP_BACKGROUND_ELEMENT_UNAVAILABLE' }
`;

export const windowsBackgroundNative = async (request: BackgroundRequest): Promise<NativeResult> => {
  if (process.platform !== 'win32') throw new Error('DESKTOP_WINDOWS_ONLY');
  const payload = Buffer.from(JSON.stringify(request), 'utf8').toString('base64');
  const encoded = Buffer.from(script.replace('__PAYLOAD__', payload), 'utf16le').toString('base64');
  try {
    const { stdout } = await runFile('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
      { timeout: 12_000, maxBuffer: 1024 * 1024, windowsHide: true });
    const result = JSON.parse(stdout.trim()) as NativeResult;
    if (!result || result.ok !== true) throw new Error('DESKTOP_BACKGROUND_UNAVAILABLE');
    return result;
  } catch {
    // PowerShell diagnostics may contain application data or argument text.
    throw new Error('DESKTOP_BACKGROUND_UNAVAILABLE');
  }
};
