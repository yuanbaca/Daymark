using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: AssemblyTitle("Daymark")]
[assembly: AssemblyDescription("Visit planning by area")]
[assembly: AssemblyVersion("0.17.0.0")]
[assembly: System.Runtime.Versioning.TargetFramework(".NETFramework,Version=v4.8")]

sealed partial class Daymark : Form
{
    static readonly string Root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Daymark", "Workspace");
    static readonly string DataFile = Path.Combine(Root, "visits.dat");
    const string LockName = @"Local\DaymarkVisitPlanner";
    readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = 48000000 };
    readonly WebView2 web = new WebView2();
    bool loaded, readFailed, writeFailed;
    FileStream session;
    DaymarkVault vault;
    int sessionVersion;

    [STAThread]
    static void Main(string[] args)
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        try
        {
            using (var mutex = new Mutex(true, LockName, out bool first))
            {
                if (!first) throw new IOException("Daymark is already open. Switch to the existing window.");
                FinishUpdate(args);
                using (var window = new Daymark()) Application.Run(window);
            }
        }
        catch (Exception ex) { ReportFailure(ex); }
    }

    static void ReportFailure(Exception ex)
    {
        Environment.ExitCode = 1;
        MessageBox.Show("Daymark could not start. " + ex.Message +
            "\n\nCheck that the app was fully extracted, the Microsoft Edge WebView2 Runtime is installed and your local app folder is writable.",
            "Daymark", MessageBoxButtons.OK, MessageBoxIcon.Error);
    }

    Daymark()
    {
        Text = "Daymark  •  Visit planner";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        BackColor = Color.FromArgb(247,248,245);
        AutoScaleMode = AutoScaleMode.None;
        StartPosition = FormStartPosition.CenterScreen;
        var bounds = Screen.PrimaryScreen.WorkingArea;
        float scale;
        using (var g = CreateGraphics()) scale = g.DpiX / 96f;
        MinimumSize = new Size(Math.Min((int)(805 * scale), bounds.Width), Math.Min((int)(565 * scale), bounds.Height));
        Size = new Size(Math.Min((int)(1360 * scale), bounds.Width), Math.Min((int)(880 * scale), bounds.Height));
        if (Width >= bounds.Width || Height >= bounds.Height) WindowState = FormWindowState.Maximized;
        web.AllowExternalDrop = false;
        web.DefaultBackgroundColor = Color.White;
        web.Dock = DockStyle.Fill;
        Controls.Add(web);
        Shown += Start;
        FormClosed += (s,e) => { StopAutomaticUpdates(); vault?.Dispose(); session?.Dispose(); };
        Resize += (s,e) => {
            if (WindowState==FormWindowState.Minimized && vault!=null && vault.Enabled && !vault.Locked &&
                !web.IsDisposed && web.CoreWebView2!=null)
                web.CoreWebView2.PostWebMessageAsJson("{\"event\":\"minimized\"}");
        };
        FormClosing += (s,e) => {
            if (writeFailed && MessageBox.Show(this, "Your last changes could not be saved. Close anyway?", "Unsaved changes",
                MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) != DialogResult.Yes)
                e.Cancel = true;
        };
    }

    async void Start(object sender, EventArgs args)
    {
        try
        {
            string parent=Path.GetDirectoryName(Root);
            CheckLocal(parent);
            Directory.CreateDirectory(parent);
            CheckLocal(Root);
            Directory.CreateDirectory(Root);
            foreach (var f in new[]{DataFile,DataFile+".bak",DataFile+".tmp",DataFile+".bak.tmp",Path.Combine(Root,"PrivateUI"),Path.Combine(Root,"daymark.lock")}) CheckLocal(f);
            currentMap=Task.Run(LoadMap);
            session = new FileStream(Path.Combine(Root,"daymark.lock"),FileMode.OpenOrCreate,FileAccess.ReadWrite,FileShare.None);
            vault = new DaymarkVault(DataFile);
            var options=new CoreWebView2EnvironmentOptions {
                IsCustomCrashReportingEnabled=true,
                AreBrowserExtensionsEnabled=false,
                AdditionalBrowserArguments="--disable-background-networking --disable-sync --disable-component-update --disable-logging --disable-domain-reliability --disable-features=Translate,AutofillServerCommunication"
            };
            var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(Root,"PrivateUI"),options);
            if (IsDisposed) return;
            var ctrl=env.CreateCoreWebView2ControllerOptions();
            ctrl.IsInPrivateModeEnabled=true;
            await web.EnsureCoreWebView2Async(env,ctrl);
            if (IsDisposed) return;
            var core = web.CoreWebView2;
            var settings = core.Settings;
            settings.AreDevToolsEnabled = false;
            settings.IsReputationCheckingRequired = false;
            settings.AreDefaultContextMenusEnabled = false;
            settings.AreBrowserAcceleratorKeysEnabled = false;
            settings.IsGeneralAutofillEnabled = false;
            settings.IsPasswordAutosaveEnabled = false;
            settings.IsWebMessageEnabled = true;
            settings.IsBuiltInErrorPageEnabled = false;
            settings.AreHostObjectsAllowed = false;
            // NavigateToString starts as a data URL and has an about:blank origin.
            bool firstNavigation = true;
            core.NavigationStarting += (s,e) => {
                e.Cancel = !firstNavigation || !(e.Uri=="about:blank" || e.Uri.StartsWith("data:text/html", StringComparison.OrdinalIgnoreCase));
                firstNavigation = false;
            };
            core.NewWindowRequested += (s,e) => e.Handled = true;
            core.PermissionRequested += (s,e) => e.State = CoreWebView2PermissionState.Deny;
            core.DownloadStarting += (s,e) => e.Cancel = true;
            // The whole page is embedded. The renderer has no remote resources.
            core.AddWebResourceRequestedFilter("http*://*", CoreWebView2WebResourceContext.All);
            core.WebResourceRequested += (s,e) => {
                e.Response = env.CreateWebResourceResponse(null, 403, "Blocked", "");
            };
            core.WebMessageReceived += Message;
            using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("daymark.html"))
            using (var reader = new StreamReader(stream)) core.NavigateToString(reader.ReadToEnd());
        }
        catch (Exception ex) { ReportFailure(ex); Close(); }
    }

    string ReadData()
    {
        var data = vault.Read();
        if (data!=null && json.DeserializeObject(data) == null) throw new InvalidDataException();
        return data;
    }

    void Store(string data)
    {
        if (readFailed || !loaded || String.IsNullOrWhiteSpace(data) || data.Length > 20000000 ||
            json.DeserializeObject(data) == null) throw new InvalidDataException();
        vault.Save(data);
    }

    string Export(string text,bool calendar,bool roster=false,bool mileage=false,bool sheet=false)
    {
        var ext=calendar?"ics":"csv";
        using (var dialog = new SaveFileDialog {
            Title = calendar?"Save an unencrypted calendar file":sheet?"Save a new mileage sheet copy":"Save an unencrypted CSV",
            Filter = calendar?"Calendar (*.ics)|*.ics":"CSV spreadsheet (*.csv)|*.csv", DefaultExt = ext,
            FileName = (roster?"Daymark-Clients-":sheet?"Daymark-Mileage-Sheet-":mileage?"Daymark-Mileage-":"Daymark-") + DateTime.Today.ToString("yyyy-MM-dd") + "."+ext, OverwritePrompt = true,
            RestoreDirectory = true, DereferenceLinks=false, InitialDirectory=Environment.GetFolderPath(Environment.SpecialFolder.UserProfile)
        }) {
            if (dialog.ShowDialog(this) != DialogResult.OK) return "";
            if (vault.Locked || !Path.GetExtension(dialog.FileName).Equals("."+ext, StringComparison.OrdinalIgnoreCase)) throw new IOException();
            CheckLocal(dialog.FileName);
            if(sheet)SaveMileageCopy(dialog.FileName,text);
            else File.WriteAllText(dialog.FileName, text, new UTF8Encoding(!calendar));
            return "saved";
        }
    }

    // Never replace a template or an existing report, even through an alias.
    static void SaveMileageCopy(string path,string text)
    {
        CheckLocal(path);
        if (!Path.GetExtension(path).Equals(".csv",StringComparison.OrdinalIgnoreCase))throw new IOException();
        FileStream output;
        try { output=new FileStream(path,FileMode.CreateNew,FileAccess.Write,FileShare.None); }
        catch(IOException) when(File.Exists(path)) {
            throw new DaymarkVault.Notice("Choose a new file name for the mileage copy. Existing files are protected.");
        }
        using(output)
        using(var writer = new StreamWriter(output,new UTF8Encoding(true)))
            writer.Write(text);
    }

    public class Request
    {
        public int id {get;set;}
        public string command {get;set;}
        public string text {get;set;}
    }
    public class PinChange
    {
        public string current { get;set; }
        public string next { get;set; }
    }

    async void Message(object sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (e.Source != "about:blank") return;
        Request request;
        try { request = json.Deserialize<Request>(e.WebMessageAsJson); } catch { return; }
        if (request == null) return;
        int requestSession = sessionVersion;
        string value = "", error = null, text = request.text ?? "";
        try
        {
            if (vault.Locked && request.command!="security" && request.command!="unlock" && request.command!="lock")
                throw new DaymarkVault.Notice("Unlock Daymark first.");
            switch (request.command)
            {
                case "security":
                    value=json.Serialize(new { enabled=vault.Enabled, locked=vault.Locked });
                    break;
                case "unlock":
                    vault.Unlock(text);
                    break;
                case "setPin":
                    if (!loaded || readFailed || writeFailed)
                        throw new DaymarkVault.Notice("Load and save your list before changing your PIN.");
                    var update=json.Deserialize<PinChange>(text);
                    vault.SetPin(update.current,update.next);
                    break;
                case "lock":
                    ForgetWorkbook();
                    vault.Lock();
                    loaded=false;
                    requestSession=++sessionVersion;
                    break;
                case "load":
                    value = ReadData();
                    loaded = true;
                    break;
                case "save":
                    Store(text);
                    writeFailed = false;
                    break;
                case "prepareRemoval":
                    value=PrepareRemoval(text);
                    break;
                case "replacePrivate":
                    ForgetWorkbook();
                    RemoveData(false,text);
                    requestSession=++sessionVersion;
                    break;
                case "removeAll":
                    ForgetWorkbook();
                    RemoveData(true,text);
                    StopAutomaticUpdates();
                    requestSession=++sessionVersion;
                    break;
                case "openCaseExcel":
                case "saveCaseExcel":
                    value=await CaseCommand(request.command=="openCaseExcel",text,requestSession);
                    break;
                case "openMileageExcel":
                case "saveMileageExcel":
                    value=await ExcelCommand(request.command=="openMileageExcel",text,requestSession);
                    break;
                case "closeCaseExcel":
                case "closeMileageExcel":
                    ForgetWorkbook(text);
                    break;
                case "mileageTemplate":
                case "sourceImport":
                case "sourcePick":
                case "sourceRead":
                    value=await SourceCommand(request.command,text);
                    break;
                case "tile":
                    value=await MapTile(text);
                    break;
                case "roadMiles":
                    value=await RoadMiles(text,requestSession);
                    break;
                case "mapInfo":
                    value=await MapInfo();
                    break;
                case "updateStatus":
                    value=await UpdateStatus(text,requestSession);
                    break;
                case "programUpdates":
                    value=await ProgramUpdates(text);
                    break;
                case "updateMap":
                    value=await UpdateMap();
                    break;
                case "lookup":
                    value=await Lookup(text);
                    break;
                case "copy":
                    var clip=new DataObject();
                    clip.SetText(text);
                    clip.SetData("ExcludeClipboardContentFromMonitorProcessing",false,new MemoryStream(new byte[4]));
                    Clipboard.SetDataObject(clip,true);
                    break;
                case "export":
                case "exportMileageSheet":
                case "exportMileage":
                case "exportRoster":
                case "exportIcs":
                    // Start modal UI after returning from the WebView event handler.
                    await Task.Yield();
                    if (vault.Locked || requestSession!=sessionVersion) throw new DaymarkVault.Notice("Daymark was locked.");
                    value = Export(text,request.command=="exportIcs",request.command=="exportRoster",request.command=="exportMileage",request.command=="exportMileageSheet");
                    break;
                default: throw new DaymarkVault.Notice("Unknown Daymark action.");
            }
        }
        catch (DaymarkVault.Notice notice) { error=notice.Message; }
        catch
        {
            switch (request.command)
            {
                case "load":
                    readFailed = true;
                    error = "Could not read the local file. Nothing was overwritten. See the recovery steps in the guide.";
                    break;
                case "save":
                    writeFailed = true;
                    error = "Could not save changes. Check available disk space and try again.";
                    break;
                case "lookup":
                    error = "Could not check this address on the offline map. Confirm the street and city.";
                    break;
                case "setPin":
                    error = "Could not change the PIN. Check disk space and the current data and backup files.";
                    break;
                case "roadMiles":
                    error = "Could not estimate this trip on the offline map.";
                    break;
                case "tile":
                    error = "Local map unavailable. Check Settings.";
                    break;
                default:
                    error = "Windows could not complete this action. Please try again.";
                    break;
            }
        }
        if (requestSession!=sessionVersion) { value=null; error="Daymark was locked."; }
        if (!IsDisposed && !web.IsDisposed && web.CoreWebView2 != null)
            web.CoreWebView2.PostWebMessageAsJson(json.Serialize(new { request.id, value, error }));
    }

}
