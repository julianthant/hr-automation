using System;
using System.IO;
using System.Drawing;
using System.Windows.Forms;
using System.Diagnostics;
using System.Net.Sockets;
using System.Net.NetworkInformation;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;
using System.Runtime.InteropServices;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

class HRApp : Form {
    static int port = 3838;
    static string Home { get { return "http://127.0.0.1:"+port+"/"; } }
    static string Project { get { return DesktopRuntime.Project; } }
    static string Logs { get { return DesktopRuntime.Logs; } }
    readonly WebView2 browser = new WebView2();
    readonly StartupScreen status = new StartupScreen();
    bool waitingForDashboard = true, retryAvailable;
    readonly NotifyIcon tray = new NotifyIcon();
    RegisteredWaitHandle activation;
    readonly HttpClient http = new HttpClient(new HttpClientHandler {UseProxy=false, AllowAutoRedirect=false});
    Process server;
    bool quitting, notified;
    static bool verify;
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    public static void Run(EventWaitHandle signal, bool verification) {
        verify = verification;
        if(verify)port=3988;
        Application.Run(new HRApp(signal));
    }
    HRApp(EventWaitHandle signal){
        Text="HR Automation";
        Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        StartPosition=FormStartPosition.CenterScreen;
        var work=Screen.PrimaryScreen.WorkingArea;
        Size=new Size(Math.Min(1360,work.Width-40),Math.Min(900,work.Height-40));
        MinimumSize=new Size(840,540);
        BackColor=Color.FromArgb(15,15,17);
        browser.Visible=false;
        browser.Dock=DockStyle.Fill;
        browser.DefaultBackgroundColor=BackColor;
        Controls.Add(status);
        Controls.Add(browser);
        status.BringToFront();
        tray.Icon=Icon;
        tray.Text=Text;
        tray.ContextMenuStrip=new ContextMenuStrip();
        tray.ContextMenuStrip.Items.Add("Open HR Automation",null,delegate{RestoreApp();});
        tray.ContextMenuStrip.Items.Add("Quit HR Automation",null,delegate{QuitApp();});
        tray.DoubleClick+=delegate{RestoreApp();};
        tray.Visible=true;
        Load+=delegate{
            var ui=SynchronizationContext.Current;
            activation=ThreadPool.RegisterWaitForSingleObject(signal,delegate{
                ui.Post(delegate{if(!quitting)RestoreApp();},null);
            },null,Timeout.Infinite,false);
        };
        VisibleChanged+=UpdateMemoryTarget;
        Resize+=UpdateMemoryTarget;
        Shown+=StartApp;
        FormClosing+=delegate(object sender,FormClosingEventArgs e){
            if(!quitting && (e.CloseReason==CloseReason.UserClosing || e.CloseReason==CloseReason.TaskManagerClosing)){
                e.Cancel=true;
                HideToTray();
                if(!notified){
                    notified=true;
                    tray.ShowBalloonTip(4000,Text,"Still running. Double-click the tray icon to reopen, or right-click to quit.",ToolTipIcon.Info);
                }
            } else {
                quitting=true;
                tray.Visible=false;
                tray.Dispose();
                if(activation!=null)activation.Unregister(null);
                http.Dispose();
                if(server!=null && !server.HasExited) server.Kill();
            }
        };
    }
    void HideToTray(){

        browser.Visible=false;
        Hide();
    }
    void UpdateMemoryTarget(object sender,EventArgs args){
        if(quitting || browser.CoreWebView2==null)return;

        bool background=!Visible || WindowState==FormWindowState.Minimized;
        browser.Visible=!background && !waitingForDashboard;
        try {
            browser.CoreWebView2.MemoryUsageTargetLevel=background ?
                CoreWebView2MemoryUsageTargetLevel.Low : CoreWebView2MemoryUsageTargetLevel.Normal;
        } catch(NotImplementedException) {

        }
    }
    void RestoreApp(){
        Show();
        if(WindowState==FormWindowState.Minimized)WindowState=FormWindowState.Normal;
        Activate();
        SetForegroundWindow(Handle);
    }
    void QuitApp(){
        if(server!=null && !server.HasExited && MessageBox.Show("Quit and stop the local dashboard server? Finish active work first to avoid interruptions.",Text,MessageBoxButtons.OKCancel,MessageBoxIcon.Question,MessageBoxDefaultButton.Button2)!=DialogResult.OK)return;
        quitting=true;
        Close();
    }
    async Task<bool> Ready(){


        if(!Array.Exists(IPGlobalProperties.GetIPGlobalProperties().GetActiveTcpListeners(),
            ep=>ep.Port==port && (ep.Address.Equals(System.Net.IPAddress.Loopback) ||
                                  ep.Address.Equals(System.Net.IPAddress.Any))))return false;
        if((verify || DesktopRuntime.Staged) && server==null)throw new Exception("Port "+port+" is already in use. Close the other dashboard first.");
        try{
            using(var r=await http.GetAsync(Home+"api/preflight")){
                if(!r.IsSuccessStatusCode || !(await r.Content.ReadAsStringAsync()).Contains("Dashboard connected"))
                    throw new Exception("Port "+port+" is occupied by another service.");
            }


            if(server==null)using(var r=await http.GetAsync(Home,HttpCompletionOption.ResponseHeadersRead)){
                if(!r.IsSuccessStatusCode || r.Content.Headers.ContentType==null ||
                   r.Content.Headers.ContentType.MediaType!="text/html")
                    throw new Exception("The local dashboard build is unavailable.");
                using(var reader=new StreamReader(await r.Content.ReadAsStreamAsync())){
                    var prefix=new char[1024];
                    int count=await reader.ReadBlockAsync(prefix,0,prefix.Length);
                    var page=new string(prefix,0,count);
                    if(!page.Contains("<title>HR Automation</title>") && !page.Contains("<title>HR Dashboard</title>"))
                        throw new Exception("Unexpected page on port "+port+".");
                }
            }
            return true;
        } catch(HttpRequestException e){
            var cause=e.GetBaseException() as SocketException;
            if(cause!=null && cause.SocketErrorCode==SocketError.ConnectionRefused)return false;
            throw;
        }
    }
    async Task StartServer(){
        http.Timeout=TimeSpan.FromSeconds(12);
        if(await Ready())return;
        if(!DesktopRuntime.Staged && !File.Exists(Path.Combine(Project,@"dist\dashboard\index.html"))){
            status.UpdateStage("Preparing the dashboard\u2026");
            using(var build=DesktopRuntime.StartNode("node_modules/vite/bin/vite.js build --config apps/dashboard/vite.config.ts",verify)){
                await Task.Run(()=>build.WaitForExit());
                if(build.ExitCode!=0)throw new Exception("Dashboard build failed.");
            }
        }
        if(quitting)return;
        if(!DesktopRuntime.Staged && !File.Exists(Path.Combine(Project,@"dist\desktop\server.mjs")))
            throw new Exception("Run npm.cmd run build:desktop-server in the project folder.");
        var arguments=DesktopRuntime.Staged ? "--no-global-search-paths \""+Path.Combine(Project,@"dist\desktop\server.mjs")+"\" "+port :
            (verify ? "" : "--env-file-if-exists=.env ")+"dist/desktop/server.mjs dashboard --prod --no-clean --host 127.0.0.1 --port "+port;
        server=DesktopRuntime.StartNode(arguments,verify);
        var watch=Stopwatch.StartNew();
        while(watch.Elapsed.TotalMinutes<3 && !quitting){
            await Task.Delay(120);
            if(server.HasExited) throw new Exception("The dashboard server stopped during startup. Restore the complete application folder and check port "+port+".");
            if(await Ready())return;
        }
        throw new Exception("Dashboard startup timed out.");
    }
    static bool Local(string address){
        Uri u;
        return Uri.TryCreate(address,UriKind.Absolute,out u) && u.GetLeftPart(UriPartial.Authority)==Home.TrimEnd('/');
    }
    async Task Expect(CoreWebView2 core, string script, string step){
        for(int i=0;i<100;i++){
            if(await core.ExecuteScriptAsync("Boolean("+script+")")=="true")return;
            await Task.Delay(75);
        }
        throw new Exception("Setup verification failed during "+step);
    }
    async Task VerifySettings(CoreWebView2 core){
        string finish="document.querySelector('[title=\"Finish setup\"]')";
        string name="document.getElementById('operator-timekeeper-name')";
        string change="document.getElementById('workspace-location')";
        string save="Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='Save changes')";
        string close="document.querySelector('[aria-label=\"Close settings\"]')";
        await Expect(core,finish+" && !document.querySelector('[role=dialog]')","postpone");
        await core.ExecuteScriptAsync(finish+".click()");
        await Expect(core,name+" && "+change,"open General");
        await core.ExecuteScriptAsync(
            "window.chrome.webview.addEventListener('message',e=>{window.lastWorkspace=e.data});"+
            "Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Open folder').click()");
        await Expect(core,"window.lastWorkspace==='workspace|opened'","open saved folder");
        await core.ExecuteScriptAsync(change+".click()");
        await Expect(core,"window.lastWorkspace==='workspace|cancel'","cancel selection");
        await Expect(core,"!"+change+".disabled && !"+save,"cancel");
        await core.ExecuteScriptAsync(change+".click()");
        await Expect(core,save+" && document.body.innerText.includes('Selected HR Verify')","select");
        await core.ExecuteScriptAsync(
            "Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call("+name+",'"+Path.GetFileName(DesktopRuntime.Data)+"');"+
            name+".dispatchEvent(new Event('input',{bubbles:true}))");
        await core.ExecuteScriptAsync(save+".click()");
        await Expect(core,"!"+save+" && !"+finish,"save preferences");
        await core.ExecuteScriptAsync(close+".click()");
        await Expect(core,"!"+name,"close");
        await core.ExecuteScriptAsync("document.querySelector('[aria-label=Settings]').click()");
        await Expect(core,name+"?.value==='"+Path.GetFileName(DesktopRuntime.Data)+"' && document.body.innerText.includes('Selected HR Verify')","reopen");
        await core.ExecuteScriptAsync(close+".click()");
    }
    async Task VerifyTray(CoreWebView2 core){

        await core.ExecuteScriptAsync("document.querySelector('[aria-controls=terminal-drawer][aria-expanded=false]')?.click()");
        await Task.Delay(450);
        var host=Process.GetCurrentProcess();
        var cpu=host.TotalProcessorTime;
        HideToTray();
        await Task.Delay(1500);
        if(await core.ExecuteScriptAsync("document.hidden")!="true")
            throw new Exception("The hidden WebView still reports itself as visible.");
        var before=await core.ExecuteScriptAsync("document.body.innerText");
        await Task.Delay(3000);
        if(before!=await core.ExecuteScriptAsync("document.body.innerText"))
            throw new Exception("The empty dashboard continued updating in the tray.");
        var backgroundMs=(host.TotalProcessorTime-cpu).TotalMilliseconds;
        var restore=Stopwatch.StartNew();
        RestoreApp();
        while(restore.ElapsedMilliseconds<5000){
            if(await core.ExecuteScriptAsync("!document.hidden && !!document.querySelector('.dashboard-shell[data-connected=true]')")=="true"
                && before!=await core.ExecuteScriptAsync("document.body.innerText")){
                File.WriteAllText(Path.Combine(Logs,"verify.log"),"Live after restore (ms): "+restore.ElapsedMilliseconds+
                    "; host CPU during 4.5s hidden (ms): "+backgroundMs);
                return;
            }
            await Task.Delay(25);
        }
        throw new Exception("Clock or live connection failed to resume.");
    }
    async Task PrepareBrowser(){
        var env=await CoreWebView2Environment.CreateAsync(null,DesktopRuntime.Browser);
        await browser.EnsureCoreWebView2Async(env);
    }
    protected override bool ProcessCmdKey(ref Message msg,Keys key){
        if(retryAvailable && key==(Keys.Control|Keys.R)){
            retryAvailable=false;
            status.UpdateStage("Reconnecting to the dashboard\u2026");
            browser.CoreWebView2.Navigate(Home);
            return true;
        }
        return base.ProcessCmdKey(ref msg,key);
    }

    async void DashboardLoaded(object sender,CoreWebView2NavigationCompletedEventArgs e){
        if(quitting || !waitingForDashboard)return;
        var core=browser.CoreWebView2;
        try{
            if(!e.IsSuccess)throw new Exception("Dashboard navigation failed: "+e.WebErrorStatus);
            var wait=Stopwatch.StartNew();
            while(!quitting){
                string rendered=await core.ExecuteScriptAsync("!!document.querySelector('.dashboard-shell') || !!document.querySelector('#root')?.innerText?.trim()");
                if(rendered=="true")break;
                if(wait.ElapsedMilliseconds>15000)throw new Exception("The dashboard did not render.");
                await Task.Delay(60);
            }
            if(quitting)return;
            core.NavigationCompleted-=DashboardLoaded;
            waitingForDashboard=false;
            status.Hide();
            UpdateMemoryTarget(this,EventArgs.Empty);
            browser.BringToFront();
            if(browser.Visible)browser.Focus();
            if(verify){
                try{
                    for(int i=0;i<30;i++){
                        await Task.Delay(500);
                        if(await core.ExecuteScriptAsync("document.querySelectorAll('button').length>10 && !!document.querySelector('.dashboard-shell[data-connected=true]')")=="true"){
                            var dir=Directory.CreateDirectory(DesktopRuntime.Staged ? Logs : Path.Combine(Project,@".screenshots\windows"));
                            using(var f=File.Create(Path.Combine(dir.FullName,DesktopRuntime.Staged ? "dashboard.png" : "desktop-development.png")))
                                await core.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,f);
                            if(DesktopRuntime.Staged)await VerifySettings(core);
                            await VerifyTray(core);
                            return;
                        }
                    }
                    File.WriteAllText(Path.Combine(Logs,"verify.log"),"Dashboard stream not connected");
                }catch(Exception err){File.WriteAllText(Path.Combine(Logs,"verify.log"),err.Message);}
                finally {quitting=true; Close();}
            }
        }catch(Exception err){
            if(quitting)return;
            if(verify){
                File.WriteAllText(Path.Combine(Logs,"verify.log"),err.Message);
                quitting=true;
                Close();
                return;
            }
            retryAvailable=true;
            status.UpdateStage("Dashboard unavailable. Press Ctrl+R to retry.",true);
        }
    }

    async void StartApp(object sender,EventArgs e){
        try{
            status.Refresh();
            if(verify){
                using(var preview=new Bitmap(status.Width,status.Height)){
                    status.DrawToBitmap(preview,status.ClientRectangle);
                    preview.Save(Path.Combine(Logs,"startup.png"),System.Drawing.Imaging.ImageFormat.Png);
                }
            }
            await Task.WhenAll(StartServer(),PrepareBrowser());
            if(quitting)return;
            status.UpdateStage("Opening the dashboard\u2026");
            var core=browser.CoreWebView2;
            UpdateMemoryTarget(this,EventArgs.Empty);
            core.Settings.IsPasswordAutosaveEnabled=false;
            core.Settings.IsGeneralAutofillEnabled=false;
            if(DesktopRuntime.Staged)Workspace.Attach(this,core,Home,verify);
            core.NavigationStarting+=(s,n)=>{if(!Local(n.Uri))n.Cancel=true;};
            core.NewWindowRequested+=(s,n)=>{
                n.Handled=true;
                if(n.IsUserInitiated && (Local(n.Uri)||n.Uri.StartsWith("https://",StringComparison.OrdinalIgnoreCase)))
                    Process.Start(new ProcessStartInfo(n.Uri){UseShellExecute=true});
            };
            core.NavigationCompleted+=DashboardLoaded;
            core.Navigate(Home);
        }catch(Exception err){
            if(quitting)return;
            DesktopRuntime.Fail(err,verify);
            quitting=true;
            Close();
        }
    }
}
