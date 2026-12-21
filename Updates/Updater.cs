using System;
using System.IO;
using System.Drawing;
using System.Diagnostics;
using System.Reflection;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

[assembly: AssemblyTitle("Daymark program updates")]
[assembly: AssemblyVersion("0.17.0.0")]
[assembly: System.Runtime.Versioning.TargetFramework(".NETFramework,Version=v4.8")]

internal sealed class UpdateWindow : Form
{
    static readonly string Root=AppDomain.CurrentDomain.BaseDirectory;
    static string key;
    readonly Version installed;
    readonly bool fromPlanner;
    readonly bool online=GitHubFeed.Channel()!=null;
    readonly Button check=new Button(), browse=new Button(), apply=new Button(), close=new Button();
    readonly Label status=new Label();
    readonly TextBox detail=new TextBox();
    readonly ProgressBar progress=new ProgressBar();
    CancellationTokenSource busy;
    GitHubFeed remote;
    Version verified;
    string work;
    bool submitted;

    [STAThread]
    static int Main(string[] args)
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        try {
            using(var reader=new StreamReader(Assembly.GetExecutingAssembly().GetManifestResourceStream("Public.xml")))
                key=reader.ReadToEnd().Trim();
            if(args.Length==2 && args[0]=="--apply" && Version.TryParse(args[1],out var v)
                && v.Build>=0 && v.Revision<0 && v.ToString()==args[1])return Installer.Run(v,key);
            bool review=args.Length==1 && args[0]=="--planner-review";
            if(args.Length>1||args.Length==1&&!review&&args[0]!="--planner")return 1;
            using(var mutex=new Mutex(true,@"Local\DaymarkProgramUpdate",out bool first)){
                if(!first)throw new IOException("A program update is already open.");
                using(var window=new UpdateWindow(args.Length==1)){
                    if(review && window.online)window.Shown+=async(s,e)=>await window.Run(null,true);
                    Application.Run(window);
                    return window.submitted?42:0;
                }
            }
        }catch(Exception ex){
            MessageBox.Show(ex is IOException?ex.Message:"Open the updater from a fully extracted Daymark folder.",
                "Daymark updates", MessageBoxButtons.OK, MessageBoxIcon.Information);
            return 1;
        }
    }

    UpdateWindow(bool planner)
    {
        fromPlanner=planner;
        var app=FileVersionInfo.GetVersionInfo(Path.Combine(Root,"Daymark.exe"));
        installed=new Version(app.FileMajorPart,app.FileMinorPart,app.FileBuildPart);
        Text="Daymark  •  Program updates";
        Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        Font=new Font("Segoe UI",10f);
        AutoScaleDimensions=new SizeF(96f,96f);
        AutoScaleMode=AutoScaleMode.Dpi;
        StartPosition=FormStartPosition.CenterScreen;
        ClientSize=new Size(570,426);
        FormBorderStyle=FormBorderStyle.FixedDialog;
        MinimizeBox=MaximizeBox=false;
        BackColor=Color.FromArgb(248,250,247);
        ForeColor=Color.FromArgb(24,57,51);
        var title=new Label{Text="Daymark  "+installed,Font=new Font("Segoe UI Semibold",17f)};
        var intro=new Label{Text=online
            ?"Check GitHub for a new version, or open a signed update saved on this PC. GitHub can see your IP address. Your clients, searches and maps stay on this PC."
            :"Online updates are not set up in this copy. If you have a Daymark update ZIP, open it here to verify the file and review the version before installing."};
        void Place(Control c,int x,int y,int width,int height){
            c.SetBounds(x,y,width,height);Controls.Add(c);
        }
        void Style(Button b,string label,bool primary=false){
            b.Text=label;
            b.FlatStyle=FlatStyle.Flat;b.FlatAppearance.BorderSize=1;
            b.FlatAppearance.BorderColor=Color.FromArgb(177,199,187);
            b.ForeColor=primary?Color.White:ForeColor;
            b.BackColor=primary?Color.FromArgb(18,102,82):Color.White;
            b.UseVisualStyleBackColor=false;
        }
        Place(title,24,16,520,43);Place(intro,25,64,520,69);
        Style(check,"Check GitHub");Style(browse,"Open signed ZIP…");
        Place(check,25,138,151,36);Place(browse,online?186:25,138,174,36);
        check.Visible=check.Enabled=online;
        Place(status,25,194,520,28);
        status.Text=online?"Ready to check":"Ready to open a ZIP";
        status.Font=new Font("Segoe UI Semibold",10.5f);
        detail.Multiline=true;detail.ReadOnly=true;detail.ScrollBars=ScrollBars.Vertical;
        detail.BackColor=BackColor;detail.ForeColor=ForeColor;detail.BorderStyle=BorderStyle.None;
        detail.Text="Updates replace program files only. Your planner and maps stay in place. Daymark will ask before it installs an update and restarts.";
        Place(detail,25,225,520,103);
        Place(progress,25,341,520,6);
        Style(apply,"Download && verify",true);Style(close,"Close");
        Place(apply,225,366,192,38);Place(close,427,366,118,38);
        apply.Visible=false;
        check.Click+=async(s,e)=>await Run(null,true);
        browse.Click+=async(s,e)=>{
            using(var d=new OpenFileDialog{Title="Select a signed Daymark update",Filter="Daymark update (*.zip)|*.zip",
                RestoreDirectory=true,DereferenceLinks=false,CheckFileExists=true}){
                if(d.ShowDialog(this)==DialogResult.OK)await Run(d.FileName,false);
            }
        };
        apply.Click+=async(s,e)=>{if(verified==null)await Run(null,false);else Submit();};
        close.Click+=(s,e)=>Close();
        CancelButton=close;
        FormClosing+=(s,e)=>{if(busy!=null){e.Cancel=true;busy.Cancel();close.Enabled=false;}};
        FormClosed+=(s,e)=>{if(!submitted)Cleanup();};
    }

    void Cleanup()
    {
        verified=null;
        if(work==null)return;
        try{
            if((File.GetAttributes(work)&FileAttributes.ReparsePoint)==0){
                foreach(string n in new[]{"Apply.exe","update.zip"})File.Delete(Path.Combine(work,n));
                Directory.Delete(work,false);
            }
        }catch{}
        work=null;
    }

    async Task Run(string local,bool checking)
    {
        if(busy!=null)return;
        Cleanup();
        if(checking||local!=null)remote=null;
        var op=busy=new CancellationTokenSource();
        var cancel=op.Token;
        apply.Visible=check.Enabled=browse.Enabled=false;
        close.Text="Cancel";progress.Value=0;progress.Style=ProgressBarStyle.Marquee;
        status.Text=checking?"Checking GitHub…":local==null?"Downloading the update…":"Checking the local update…";
        detail.Text="";
        try {
            if(checking){
                var feed=await Task.Run(()=>GitHubFeed.Check(cancel));
                cancel.ThrowIfCancellationRequested();
                if(feed.Version<=installed){
                    status.Text="You’re up to date";
                    detail.Text="Installed version "+installed+". The latest published version is "+feed.Version+".";
                }else{
                    remote=feed;
                    status.Text="Daymark "+feed.Version+" available  •  "+(feed.Bytes/1048576.0).ToString("0.0")+" MB";
                    detail.Text=String.IsNullOrWhiteSpace(feed.Notes)?"No release notes supplied.":feed.Notes.Replace("\r\n","\n").Replace("\n","\r\n");
                    apply.Text="Download && verify";apply.Visible=true;
                }
                return;
            }
            var folder=Path.Combine(Root,".daymark-work-"+Guid.NewGuid().ToString("N"));
            var zip=Path.Combine(folder,"update.zip");
            var report=new Progress<int>(n=>{
                if(busy==op){progress.Style=ProgressBarStyle.Continuous;progress.Value=Math.Min(100,Math.Max(n,0));}
            });
            Version expected=local==null?remote.Version:await Task.Run(()=>SignedPackage.Inspect(local,key));
            if(expected<=installed)throw new InvalidDataException("This package is version "+expected+". Choose a version newer than "+installed+".");
            if(Directory.Exists(folder))throw new IOException("Choose the update again.");
            Directory.CreateDirectory(folder);work=folder;
            await Task.Run(()=>{
                cancel.ThrowIfCancellationRequested();
                if(local!=null)File.Copy(local,zip,false);
                else remote.Download(zip,((IProgress<int>)report).Report,cancel);
            });
            cancel.ThrowIfCancellationRequested();
            status.Text="Checking the signature and program files…";
            string stage=Path.Combine(work,"check");
            var version=await Task.Run(()=>SignedPackage.Stage(zip,stage,installed,expected,key));
            foreach(string n in SignedPackage.Files)File.Delete(Path.Combine(stage,n));
            Directory.Delete(stage,false);
            cancel.ThrowIfCancellationRequested();
            verified=version;
            status.Text="Verified Daymark "+version;
            detail.Text="Install and restart to replace version "+installed+". Daymark will back up the current program files in this folder. Your encrypted data, CSV files and maps will stay where they are."+
                (fromPlanner?"":" Close Daymark before continuing.");
            apply.Text="Install && restart";apply.Visible=true;
        }catch(Exception ex){
            Cleanup();
            status.Text=cancel.IsCancellationRequested?"Canceled":"Update unavailable";
            detail.Text=cancel.IsCancellationRequested?"No program files were changed.":
                ex is IOException||ex is InvalidDataException?ex.Message:"Could not verify the package. Use a writable local Daymark folder and the original signed ZIP.";
        }finally{
            progress.Style=ProgressBarStyle.Continuous;progress.Value=verified==null?0:100;
            check.Enabled=online;browse.Enabled=close.Enabled=true;close.Text="Close";busy=null;op.Dispose();
        }
    }

    void Submit()
    {
        try {
            if(!fromPlanner && Mutex.TryOpenExisting(@"Local\DaymarkVisitPlanner",out var existing)){
                existing.Dispose();detail.Text="Close Daymark first, then choose Install and restart.";return;
            }
            var path=Path.Combine(work,"Apply.exe");
            File.Copy(Application.ExecutablePath,path,false);
            using(var child=Process.Start(new ProcessStartInfo(path,"--apply "+verified){
                WorkingDirectory=work,UseShellExecute=false
            }))if(child==null)throw new IOException();
            submitted=true;Close();
        }catch{
            Cleanup();apply.Visible=false;
            status.Text="Could not start the installer";
            detail.Text="Check folder permissions and free space, then try again. Your program files are unchanged.";
        }
    }
}
