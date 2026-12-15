using System;
using System.IO;
using System.Drawing;
using System.Windows.Forms;
using System.Diagnostics;
using System.Net.Sockets;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;
using System.Runtime.InteropServices;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

class HRApp : Form {
    const string Home = "http://127.0.0.1:3838/";
    static readonly string Folder = AppDomain.CurrentDomain.BaseDirectory;
    static readonly string[] Installation = File.ReadAllLines(Path.Combine(Folder,"installation.txt"));
    static readonly string Project = Installation[0];
    static readonly string Node = Installation[1];
    readonly WebView2 browser = new WebView2();
    readonly Label status = new Label();
    readonly NotifyIcon tray = new NotifyIcon();
    readonly System.Windows.Forms.Timer activateTimer = new System.Windows.Forms.Timer();
    readonly HttpClient http = new HttpClient(new HttpClientHandler {UseProxy=false, AllowAutoRedirect=false});
    Process server;
    bool quitting, notified;
    static bool verify;
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("shell32.dll")] static extern int SetCurrentProcessExplicitAppUserModelID(string id);
    [STAThread] static void Main(string[] args) {
        bool first;
        using(var signal=new EventWaitHandle(false,EventResetMode.AutoReset,@"Local\HR-Automation.ShowDashboard",out first)){
            if(!first){ signal.Set(); return; }
            verify = Array.IndexOf(args,"--verify")>=0;
            SetProcessDPIAware();
            SetCurrentProcessExplicitAppUserModelID("Local.HRAutomation.Desktop");
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new HRApp(signal));
        }
    }
    HRApp(EventWaitHandle signal){
        Text="HR Automation";
        Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        StartPosition=FormStartPosition.CenterScreen;
        var work=Screen.PrimaryScreen.WorkingArea;
        Size=new Size(Math.Min(1360,work.Width-40),Math.Min(900,work.Height-40));
        MinimumSize=new Size(840,540);
        BackColor=Color.FromArgb(15,15,17);
        status.Dock=DockStyle.Fill;
        status.Font=new Font("Segoe UI",14);
        status.TextAlign=ContentAlignment.MiddleCenter;
        status.ForeColor=Color.WhiteSmoke;
        status.Text="Starting HR Automation\u2026";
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
        activateTimer.Interval=250;
        activateTimer.Tick+=delegate{ if(signal.WaitOne(0))RestoreApp(); };
        activateTimer.Start();
        Shown+=StartApp;
        FormClosing+=delegate(object sender,FormClosingEventArgs e){
            if(!quitting && (e.CloseReason==CloseReason.UserClosing || e.CloseReason==CloseReason.TaskManagerClosing)){
                e.Cancel=true;
                Hide();
                if(!notified){
                    notified=true;
                    tray.ShowBalloonTip(4000,Text,"Still running. Double-click the tray icon to reopen, or right-click to quit.",ToolTipIcon.Info);
                }
            } else {
                quitting=true;
                tray.Visible=false;
                tray.Dispose();
                activateTimer.Stop();
                http.Dispose();
                if(server!=null && !server.HasExited) server.Kill();
            }
        };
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
        try{
            using(var r=await http.GetAsync(Home+"api/preflight")){
                if(!r.IsSuccessStatusCode || !(await r.Content.ReadAsStringAsync()).Contains("Dashboard connected"))
                    throw new Exception("Port 3838 is occupied by another service.");
            }
            using(var r=await http.GetAsync(Home)){
                if(!r.IsSuccessStatusCode || !(await r.Content.ReadAsStringAsync()).Contains("<title>HR Dashboard</title>"))
                    throw new Exception("The local dashboard build is unavailable.");
            }
            return true;
        } catch(HttpRequestException e){
            var cause=e.GetBaseException() as SocketException;
            if(cause!=null && cause.SocketErrorCode==SocketError.ConnectionRefused)return false;
            throw;
        }
    }
    Process RunNode(string args){
        var info=new ProcessStartInfo(Node,args){WorkingDirectory=Project,UseShellExecute=false,CreateNoWindow=true};
        return Process.Start(info);
    }
    async Task StartServer(){
        http.Timeout=TimeSpan.FromSeconds(12);
        if(await Ready())return;
        if(!File.Exists(Path.Combine(Project,@"dist\dashboard\index.html"))){
            status.Text="Building HR Automation\u2026";
            using(var build=RunNode("node_modules/vite/bin/vite.js build --config vite.dashboard.config.ts")){
                await Task.Run(()=>build.WaitForExit());
                if(build.ExitCode!=0)throw new Exception("Dashboard build failed.");
            }
        }
        if(quitting)return;
        server=RunNode("--disable-warning=DEP0205 --env-file=.env --import tsx src/cli.ts dashboard --prod --no-clean --host 127.0.0.1");
        var watch=Stopwatch.StartNew();
        while(watch.Elapsed.TotalMinutes<3 && !quitting){
            status.Text="Starting HR Automation\u2026  "+(int)watch.Elapsed.TotalSeconds+"s";
            await Task.Delay(600);
            if(await Ready())return;
            if(server.HasExited) throw new Exception("The dashboard server stopped during startup. Check the local installation.");
        }
        throw new Exception("Dashboard startup timed out.");
    }
    static bool Local(string address){
        Uri u;
        return Uri.TryCreate(address,UriKind.Absolute,out u) && u.GetLeftPart(UriPartial.Authority)==Home.TrimEnd('/');
    }
    async void StartApp(object sender,EventArgs e){
        try{
            await StartServer();
            if(quitting)return;
            status.Text="Opening dashboard\u2026";
            var env=await CoreWebView2Environment.CreateAsync(null,Path.Combine(Folder,"Profile"));
            await browser.EnsureCoreWebView2Async(env);
            var core=browser.CoreWebView2;
            core.Settings.IsPasswordAutosaveEnabled=false;
            core.Settings.IsGeneralAutofillEnabled=false;
            core.NavigationStarting+=(s,n)=>{if(!Local(n.Uri))n.Cancel=true;};
            core.NewWindowRequested+=(s,n)=>{
                n.Handled=true;
                if(n.IsUserInitiated && (Local(n.Uri)||n.Uri.StartsWith("https://",StringComparison.OrdinalIgnoreCase)))
                    Process.Start(new ProcessStartInfo(n.Uri){UseShellExecute=true});
            };
            core.NavigationCompleted+=async (s,n)=>{
                if(!n.IsSuccess){
                    status.Text="Dashboard unavailable. Press Ctrl+R to retry.";
                    status.BringToFront();
                    return;
                }
                browser.BringToFront();
                browser.Focus();
                if(verify){
                    verify=false;
                    try{
                        for(int i=0;i<30;i++){
                            await Task.Delay(500);
                            if(await core.ExecuteScriptAsync("document.querySelectorAll('button').length>10 && document.body.innerText.includes('Live')")=="true"){
                                var dir=Directory.CreateDirectory(Path.Combine(Project,@".screenshots\windows"));
                                using(var f=File.Create(Path.Combine(dir.FullName,"desktop-app.png")))
                                    await core.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,f);
                                return;
                            }
                        }
                        File.WriteAllText(Path.Combine(Folder,"verify.log"),"Live indicator missing");
                    }catch(Exception err){File.WriteAllText(Path.Combine(Folder,"verify.log"),err.Message);}
                }
            };
            core.Navigate(Home);
        }catch(Exception err){
            if(quitting)return;
            File.WriteAllText(Path.Combine(Folder,"app-error.log"),err.ToString());
            MessageBox.Show(this,err.Message,Text,MessageBoxButtons.OK,MessageBoxIcon.Error);
            quitting=true;
            Close();
        }
    }
}
