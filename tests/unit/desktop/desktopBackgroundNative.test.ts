import { spawn } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { windowsDesktopNative } from '@process/system/desktopAgent/desktopNative';

const fixture = String.raw`
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
Add-Type -ReferencedAssemblies System.Windows.Forms -TypeDefinition @'
using System.Windows.Forms;
public class TomnyNonActivatingFixture : Form {
  protected override bool ShowWithoutActivation { get { return true; } }
}
'@
$form=New-Object TomnyNonActivatingFixture
$form.Text='Tomny Desktop UIA test fixture'
$form.StartPosition=[System.Windows.Forms.FormStartPosition]::Manual
$form.Location=New-Object Drawing.Point(-30000,-30000)
$form.Size=New-Object Drawing.Size(300,200)
$form.ShowInTaskbar=$false
$text=New-Object Windows.Forms.TextBox
$text.AccessibleName='Fixture input'
$text.Location=New-Object Drawing.Point(10,10)
$text.Text='initial'
$form.Controls.Add($text)
$button=New-Object Windows.Forms.Button
$button.AccessibleName='Fixture button'
$button.Text='Change'
$button.Location=New-Object Drawing.Point(10,45)
$button.Add_Click({$text.Text='invoked'})
$form.Controls.Add($button)
$password=New-Object Windows.Forms.TextBox
$password.AccessibleName='Fixture password'
$password.UseSystemPasswordChar=$true
$password.Text='fixture-only'
$password.Location=New-Object Drawing.Point(10,85)
$form.Controls.Add($password)
$timer=New-Object Windows.Forms.Timer
$timer.Interval=60000
$timer.Add_Tick({$form.Close()})
$timer.Start()
$form.Add_Shown({
  [Console]::WriteLine(('READY:'+ $form.Handle.ToInt64()))
  [Console]::Out.Flush()
})
[Windows.Forms.Application]::Run($form)
`;
describe.skipIf(process.platform !== 'win32')('native UI Automation against an isolated test window', () => {
  it('reads, sets and invokes controls without moving the foreground and omits password fields', async () => {
    const encoded=Buffer.from(fixture,'utf16le').toString('base64');
    const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-STA','-EncodedCommand',encoded],{windowsHide:true,stdio:['ignore','pipe','pipe']});
    try {
      const hwnd=await new Promise<string>((resolve,reject)=>{
        let buffer='';
        const timeout=setTimeout(()=>reject(new Error('fixture startup timeout')),15000);
        child.stdout?.on('data',chunk=>{
          buffer+=String(chunk);
          const match=/READY:(\d+)/u.exec(buffer);
          if(match){clearTimeout(timeout);resolve(match[1]);}
        });
        child.once('error',error=>{clearTimeout(timeout);reject(error);});
        child.once('exit',()=>{clearTimeout(timeout);reject(new Error('fixture exited'));});
        child.stderr?.resume();
      });
      const target={windowId:hwnd,processId:child.pid!,title:'Tomny Desktop UIA test fixture'};
      const first=await windowsDesktopNative({operation:'uiaInspect',...target});
      const input=first.elements?.find(e=>e.canSetValue && e.value==='initial');
      const button=first.elements?.find(e=>e.canInvoke && (e.name==='Fixture button'||e.name==='Change'));
      if (!input || !button) throw new Error('Fixture UIA tree: '+JSON.stringify(first.elements));
      expect(input?.canSetValue).toBe(true);
      expect(button?.canInvoke).toBe(true);
      expect(JSON.stringify(first.elements)).not.toContain('fixture-only');
      expect((await windowsDesktopNative({operation:'foreground'})).foreground).not.toBe(hwnd);
      await windowsDesktopNative({operation:'uiaSetValue',...target,elementId:input!.id,value:'set-by-uia'});
      const afterSet=await windowsDesktopNative({operation:'uiaInspect',...target});
      expect(afterSet.elements?.find(e=>e.id===input!.id)?.value).toBe('set-by-uia');
      await windowsDesktopNative({operation:'uiaInvoke',...target,elementId:button!.id});
      const afterInvoke=await windowsDesktopNative({operation:'uiaInspect',...target});
      expect(afterInvoke.elements?.find(e=>e.id===input!.id)?.value).toBe('invoked');
      expect((await windowsDesktopNative({operation:'foreground'})).foreground).not.toBe(hwnd);
    } finally { if(child.exitCode===null) child.kill(); }
  },60000);
});
