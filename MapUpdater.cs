// Standalone Windows map manager. No arguments, client database or uploads.
// Compile with Pbf.cs, MapBuilder.cs, StreetRanges.cs and -resource:Regions.tsv,Regions.tsv.
using System;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Cache;
using System.Reflection;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

[assembly: System.Runtime.Versioning.TargetFramework(".NETFramework,Version=v4.8")]
[assembly: AssemblyVersion("0.17.0.0")]
internal sealed class MapUpdater : Form
{
    const string Host = "download.geofabrik.de";
    const long MaxBytes = 3800000000L;
    const FileAttributes UnsafeFlags = FileAttributes.ReparsePoint | FileAttributes.Offline |
        (FileAttributes)(0x40000 | 0x80000 | 0x100000 | 0x400000);
    const uint ReplaceExisting = 1, WriteThrough = 8;
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, ExactSpelling=true, SetLastError=true)]
    static extern bool MoveFileExW(string source, string destination, uint flags);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, ExactSpelling=true, SetLastError=true)]
    static extern uint QueryDosDeviceW(string name, StringBuilder target, int length);

    internal sealed class Area
    {
        public string Id, Code, State, Name;
        public double South, West, North, East;
        public Uri Source;
        public bool Saved;
        public string[] CountyIds;
        public string Label => Id == Code ? State : Name + ", " + State;
        public int Order => CountyIds!=null ? 4 : Id == Code ? 2 : 3;
        public override string ToString() => (Id == Code ? "Whole state" : Name) + (Saved ? "  (saved)" : "");
    }

    internal static bool Allowed(Uri uri)
    {
        return uri != null && uri.IsAbsoluteUri && uri.Scheme == Uri.UriSchemeHttps &&
            uri.Host == Host && uri.IsDefaultPort && uri.UserInfo.Length == 0 &&
            uri.Query.Length == 0 && uri.Fragment.Length == 0 &&
            Regex.IsMatch(uri.AbsolutePath, @"^/north-america/us/(?:[a-z0-9-]+/)*[a-z0-9-]+\.osm\.pbf\z");
    }

    internal static List<Area> Parse(TextReader reader)
    {
        var result = new List<Area>();
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var states = new Dictionary<string,string>();
        string line;
        while ((line = reader.ReadLine()) != null) {
            if (line.Length == 0) continue;
            var s = line.Split('\t');
            if (s.Length != 9 || !Regex.IsMatch(s[1],@"^[A-Z]{2}\z") ||
                !(s[0] == s[1] || Regex.IsMatch(s[0], @"^[0-9]{5}\z")) ||
                s[2].Length == 0 || s[3].Length == 0 || !seen.Add(s[0])) throw new InvalidDataException();
            double coord(int i) => double.Parse(s[i],NumberStyles.Float,CultureInfo.InvariantCulture);
            var a = new Area { Id=s[0], Code=s[1], State=s[2], Name=s[3], South=coord(4), West=coord(5),
                North=coord(6), East=coord(7), Source=new Uri(s[8], UriKind.Absolute) };
            if (!(a.South >= -90 && a.North <= 90 && a.South < a.North && Math.Abs(a.West) <= 180 &&
                Math.Abs(a.East) <= 180 && a.West != a.East) || !Allowed(a.Source)) throw new InvalidDataException();
            string fingerprint = a.State + "\t" + a.Source.AbsoluteUri;
            if (states.TryGetValue(a.Code, out var old) && old != fingerprint) throw new InvalidDataException();
            states[a.Code] = fingerprint;
            result.Add(a);
        }
        if (states.Count==0 || states.Keys.Any(code=>!seen.Contains(code))) throw new InvalidDataException();
        return result;
    }

    internal static List<Area> Catalog()
    {
        using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("Regions.tsv"))
        using (var reader = new StreamReader(stream, new UTF8Encoding(false,true))) return Parse(reader);
    }

    // Counties in the embedded catalog already have their margins applied.
    // Express longitudes around 180 degrees so Alaska's Aleutians wrap correctly.
    internal static Area Combine(IEnumerable<Area> selection)
    {
        var counties = selection.OrderBy(c=>c.Name,StringComparer.Ordinal).ThenBy(c=>c.Id).ToArray();
        if(counties.Length<2 || counties.Any(c=>c.Order!=3 || c.Code!=counties[0].Code ||
            !Regex.IsMatch(c.Id,@"^[0-9]{5}\z")) || counties.Select(c=>c.Id).Distinct().Count()!=counties.Length)
            throw new InvalidDataException();
        var first=counties[0];
        bool ordinary=counties.All(c=>c.Name.EndsWith(" County",StringComparison.Ordinal));
        string name(int i)=>ordinary ? counties[i].Name.Substring(0,counties[i].Name.Length-7) : counties[i].Name;
        string label=counties.Length==2 ? name(0)+" + "+name(1) :
            name(0)+", "+name(1)+" + "+(counties.Length==3 ? name(2) : (counties.Length-2)+" more");
        if(ordinary && counties.Length<=3)label+=" counties";
        double aroundPacific(double lon)=>lon<0 ? lon+360 : lon;
        return new Area { Id="Multi"+first.Code, Code=first.Code, State=first.State, Name=label,
            CountyIds=counties.Select(c=>c.Id).OrderBy(id=>id,StringComparer.Ordinal).ToArray(),
            Source=first.Source, South=counties.Min(c=>c.South), North=counties.Max(c=>c.North),
            West=counties.OrderBy(c=>aroundPacific(c.West)).First().West,
            East=counties.OrderByDescending(c=>aroundPacific(c.East)).First().East };
    }

    static string ChoicePath(string root,string stateCode)=>Path.Combine(root,"Multi"+stateCode+".counties.txt");

    // A short key from the standard map header pairs the saved selection with
    // the right map even if Windows shuts down during a two-file replacement.
    static string MapKey(string path)
    {
        CheckLocal(path);
        using(var f=File.OpenRead(path)){
            byte[] marker=Encoding.ASCII.GetBytes("Daymark Region 2");
            if(f.ReadByte()!=marker.Length || marker.Any(b=>f.ReadByte()!=b))throw new InvalidDataException();
            byte[] key=new byte[32];
            for(int i=0;i<key.Length;){
                int n=f.Read(key,i,key.Length-i);
                if(n<=0)throw new InvalidDataException();
                i+=n;
            }
            return Convert.ToBase64String(key);
        }
    }

    string ReadChoices(string stateCode)
    {
        string path=ChoicePath(folder,stateCode);
        if(!Exists(path))return null;
        var prefix=MapKey(Path.Combine(folder,"Multi"+stateCode+".dmap"))+" ";
        using(var f=File.OpenRead(path))
        using(var r=new StreamReader(f,Encoding.ASCII,false)){
            if(f.Length>4096)throw new InvalidDataException();
            string[] rows=r.ReadToEnd().Split('\n');
            if(rows.Length>2)throw new InvalidDataException();
            return rows.SingleOrDefault(x=>x.StartsWith(prefix,StringComparison.Ordinal))?.Substring(prefix.Length);
        }
    }
    void RestoreChoices(HashSet<string> files)
    {
        foreach(var state in areas.Where(c=>c.Order==2).ToArray()){
            if(!files.Contains("Multi"+state.Code))continue;
            try{
                string ids=ReadChoices(state.Code);
                if(ids==null)continue;
                var wanted=new HashSet<string>(ids.Split(','));
                var combined=Combine(areas.Where(c=>c.Order==3 && c.Code==state.Code && wanted.Contains(c.Id)));
                // Round-tripping rejects repeated, unknown, out-of-state and malformed IDs.
                if(string.Join(",",combined.CountyIds)!=ids)continue;
                combined.Saved=true;
                areas.Add(combined);
            }catch{/* Damaged or missing metadata never affects the other maps. */}
        }
    }
    void PublishChoices(Area a,string staged)
    {
        string dest=ChoicePath(folder,a.Code);
        string text=MapKey(staged)+" "+string.Join(",",a.CountyIds);
        var previous=areas.FirstOrDefault(item=>item.Id==a.Id && item.Saved);
        if(previous!=null && Exists(MapFile(previous))){
            string old=MapKey(MapFile(previous))+" ";
            if(!text.StartsWith(old,StringComparison.Ordinal))text+="\n"+old+string.Join(",",previous.CountyIds);
        }
        WriteAtomic(dest,text);
    }
    void WriteAtomic(string dest,string text)
    {
        string temp=Temporary(".text");
        try {
            var bytes=Encoding.ASCII.GetBytes(text);
            using(var f=new FileStream(temp,FileMode.CreateNew,FileAccess.Write,FileShare.None)){
                f.Write(bytes,0,bytes.Length);f.Flush(true);
            }
            Publish(temp,dest);
        }finally{Cleanup(temp);}
    }

    internal sealed class CountyPicker : Form
    {
        readonly Area[] counties;
        readonly HashSet<string> chosen=new HashSet<string>();
        readonly TextBox search=new TextBox { AccessibleName="Filter counties", MaxLength=100 };
        readonly CheckedListBox list=new CheckedListBox { CheckOnClick=true, IntegralHeight=false,
            HorizontalScrollbar=true, AccessibleName="Counties and equivalents" };
        readonly ListBox summary=new ListBox { IntegralHeight=false, HorizontalScrollbar=true,
            AccessibleName="Selected counties" };
        readonly Label counter=new Label(), empty=new Label();
        readonly Button accept=new Button(), remove=new Button(), clear=new Button();
        bool refreshing;
        internal Area[] Selection => counties.Where(c=>chosen.Contains(c.Id)).ToArray();

        internal CountyPicker(Area[] options,IEnumerable<string> initial)
        {
            counties=options;
            chosen.UnionWith(initial);
            SuspendLayout();
            Text="Daymark  ·  Select multiple counties";
            Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            ShowInTaskbar=false;
            StartPosition=FormStartPosition.CenterParent;
            MaximizeBox=MinimizeBox=false;
            BackColor=Color.White;
            ForeColor=Color.FromArgb(26,47,45);
            AutoScaleDimensions=new SizeF(96,96);
            AutoScaleMode=AutoScaleMode.Dpi;
            Font=new Font("Segoe UI",10);
            MinimumSize=new Size(540,410);
            ClientSize=new Size(700,510);
            AutoScroll=true;
            var content=new Panel { Size=ClientSize, MinimumSize=ClientSize, Anchor=AnchorStyles.Top|AnchorStyles.Left };
            Controls.Add(content);
            void Put(Control c,int x,int y,int w,int h){
                c.SetBounds(x,y,w,h);
                content.Controls.Add(c);
            }
            void ButtonAt(Button b,string text,int x,int y,int w,bool primary=false){
                b.Text=text;b.FlatStyle=FlatStyle.Flat;
                b.FlatAppearance.BorderColor=primary?Leaf:Color.FromArgb(185,202,198);
                b.BackColor=primary?Leaf:Color.FromArgb(247,250,249);
                b.ForeColor=primary?Color.White:Leaf;
                b.Cursor=Cursors.Hand;
                Put(b,x,y,w,35);
            }
            Put(new Label { Text=options[0].State,Font=new Font(Font.FontFamily,16,FontStyle.Bold) },22,16,656,37);
            Put(new Label { Text="Select at least two counties. One map covers a rectangle with a margin around them, including any places in between." },23,59,652,49);
            Put(new Label { Text="Find a county" },23,116,310,23);
            Put(search,25,142,317,27);
            Put(list,25,176,317,226);
            empty.Text="No matches. Try a shorter name.";
            empty.ForeColor=Color.DimGray;
            Put(empty,31,187,299,40); empty.BringToFront();
            counter.ForeColor=Leaf;
            counter.Font=new Font(Font,FontStyle.Bold);
            Put(counter,358,116,316,23);
            Put(summary,360,142,316,217);
            ButtonAt(remove,"Remove",360,367,148);
            ButtonAt(clear,"Clear all",518,367,158);
            Put(new Panel { BackColor=Color.FromArgb(216,227,223) },25,422,651,1);
            Put(new Label { Text="Daymark saves one custom map per state after you build it.", ForeColor=Color.FromArgb(66,89,89) },22,441,345,52);
            var back=new Button();
            ButtonAt(back,"Cancel",383,448,118);
            ButtonAt(accept,"Use selection",511,448,165,true);
            back.DialogResult=DialogResult.Cancel;
            accept.DialogResult=DialogResult.OK;
            CancelButton=back; AcceptButton=accept;
            search.TextChanged+=(s,e)=>Filter();
            list.ItemCheck+=(s,e)=>{
                if(refreshing)return;
                var c=(Area)list.Items[e.Index];
                if(e.NewValue==CheckState.Checked)chosen.Add(c.Id);
                else chosen.Remove(c.Id);
                UpdateSummary();
            };
            summary.SelectedIndexChanged+=(s,e)=>remove.Enabled=summary.SelectedItem!=null;
            remove.Click+=(s,e)=>{
                if(!(summary.SelectedItem is Area c))return;
                chosen.Remove(c.Id);Filter();UpdateSummary();
            };
            clear.Click+=(s,e)=>{chosen.Clear();Filter();UpdateSummary();};
            Filter();UpdateSummary();
            ActiveControl=search;
            ResumeLayout();
        }
        void Filter()
        {
            string term=search.Text.Trim();
            refreshing=true;
            list.BeginUpdate();
            try{
                list.Items.Clear();
                foreach(var c in counties)
                    if(c.Name.IndexOf(term,StringComparison.CurrentCultureIgnoreCase)>=0)
                        list.Items.Add(c,chosen.Contains(c.Id));
            }finally{list.EndUpdate();refreshing=false;}
            empty.Visible=list.Items.Count==0;
        }
        void UpdateSummary()
        {
            summary.BeginUpdate();
            summary.Items.Clear();
            summary.Items.AddRange(Selection);
            summary.EndUpdate();
            counter.Text=summary.Items.Count+" selected";
            accept.Enabled=summary.Items.Count>=2;
            accept.BackColor=accept.Enabled ? Leaf : Color.FromArgb(233,239,238);
            clear.Enabled=summary.Items.Count>0;
            remove.Enabled=false;
        }
    }

    Area[] StateCounties() => areas.Where(c=>c.Order==3 && c.State==(string)states.SelectedItem)
        .OrderBy(c=>c.Name).ToArray();
    internal CountyPicker OpenPicker()
    {
        var options=StateCounties();
        var current=Selection;
        var saved=areas.FirstOrDefault(c=>c.State==(string)states.SelectedItem && c.CountyIds!=null);
        var initial=current?.CountyIds ?? (current?.Order==3 ? new[]{current.Id} : saved?.CountyIds ?? new string[0]);
        return new CountyPicker(options,initial);
    }
    internal void SelectCounties(Area[] selected)
    {
        var current=StateCounties();
        if(selected.Any(c=>!current.Contains(c)))throw new InvalidDataException();
        var combined=Combine(selected);
        var saved=areas.FirstOrDefault(c=>c.Id==combined.Id && c.CountyIds.SequenceEqual(combined.CountyIds));
        // Keep the prior saved set available until the replacement is built.
        foreach(var draft in regions.Items.OfType<Area>().Where(c=>c.CountyIds!=null&&!c.Saved).ToArray())
            regions.Items.Remove(draft);
        if(saved==null)regions.Items.Insert(1,combined);
        regions.SelectedItem=saved??combined;
    }

    readonly List<Area> areas;
    readonly string folder;
    readonly ComboBox states = Selector(), regions = Selector();
    readonly Label active = new Label(), detail = new Label(), status = new Label();
    readonly Button download = new Button(), use = new Button(), ranges = new Button();
    readonly Button import = new Button(), cached = new Button(), cancel = new Button();
    readonly LinkLabel multiple=new LinkLabel {Text="Select multiple counties",LinkColor=Color.FromArgb(17,105,88),
        ActiveLinkColor=Color.FromArgb(24,65,56),TextAlign=ContentAlignment.TopRight };
    readonly CheckBox keep = new CheckBox();
    readonly ProgressBar progress = new ProgressBar { Visible = false, Style = ProgressBarStyle.Continuous };
    static readonly Color Leaf = Color.FromArgb(17,105,88);
    CancellationTokenSource stop;
    int result = 2;
    Area Selection => regions.SelectedItem as Area;
    static ComboBox Selector() => new ComboBox { DropDownStyle=ComboBoxStyle.DropDownList,
        AutoCompleteSource=AutoCompleteSource.ListItems, AutoCompleteMode=AutoCompleteMode.SuggestAppend,
        IntegralHeight=false, DropDownHeight=260 };

    [STAThread]
    static int Main()
    {
        try {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            using (var mutex = new Mutex(true, @"Local\DaymarkOfflineMapUpdate", out bool first)) {
                if (!first) {
                    MessageBox.Show("A map window is already open.", "Daymark maps");
                    return 1;
                }
                using (var form = new MapUpdater()) {
                    Application.Run(form);
                    return form.result;
                }
            }
        } catch {
            MessageBox.Show("Could not open the map catalog. Check the installation and local map folder.", "Daymark maps");
            return 1;
        }
    }

    MapUpdater() : this(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData,
        Environment.SpecialFolderOption.DoNotVerify), "Daymark", "Workspace", "Maps")) {}

    internal MapUpdater(string root)
    {
        folder = root;
        areas = Catalog();
        string current = null;
        try {
            CheckLocal(folder);
            if (Directory.Exists(folder)) {
                var ids = new HashSet<string>(Directory.GetFiles(folder,"*.dmap")
                    .Select(Path.GetFileNameWithoutExtension),StringComparer.OrdinalIgnoreCase);
                foreach(var a in areas) a.Saved = ids.Contains(a.Id);
                RestoreChoices(ids);
                var activeFile = Path.Combine(folder,"active.txt");
                CheckLocal(activeFile);
                if (File.Exists(activeFile) && new FileInfo(activeFile).Length < 64)
                    current = File.ReadAllText(activeFile, Encoding.ASCII).Trim();
            }
        } catch { current = null; }
        var selected = areas.FirstOrDefault(a=>a.Id==current && a.Saved);
        BuildWindow(selected?.Label);
        states.Items.Add("Choose a state");
        states.Items.AddRange(areas.Select(a=>a.State).Distinct().OrderBy(s=>s).Cast<object>().ToArray());
        states.SelectedIndexChanged += (s,e) => {
            regions.BeginUpdate();
            regions.Items.Clear();
            regions.Items.Add("Choose a county or the whole state");
            regions.Items.AddRange(areas.Where(a => a.State == (string)states.SelectedItem)
                .OrderBy(a=>a.CountyIds!=null?2.5:a.Order).ThenBy(a=>a.Name).Cast<object>().ToArray());
            regions.EndUpdate();
            regions.Enabled=states.SelectedIndex>0;
            regions.SelectedIndex = 0;
            multiple.Enabled=StateCounties().Length>=2;
            keep.Checked = false;
            RefreshSelection();
        };
        regions.SelectedIndexChanged += (s,e) => RefreshSelection();
        states.SelectedIndex=selected==null?0:states.Items.IndexOf(selected.State);
        if (selected!=null) regions.SelectedItem=selected;
        multiple.LinkClicked+=(s,e)=>{
            if(stop!=null)return;
            using(var dialog=OpenPicker())
                if(dialog.ShowDialog(this)==DialogResult.OK)SelectCounties(dialog.Selection);
        };
        download.Click += (s,e) => {
            var a = Selection;
            if (a == null || stop != null) return;
            var message = "Download the " + a.State + " OpenStreetMap file from Geofabrik and build " + a.Label +
                " on this PC?\r\n\r\nThe provider can see your IP address and state request. No client records, searches or pins are sent. " +
                "A state file can be several gigabytes. A successful build replaces this region’s previous map.";
            if (MessageBox.Show(this,message,"Download offline map?",MessageBoxButtons.OKCancel,
                MessageBoxIcon.Information,MessageBoxDefaultButton.Button2) == DialogResult.OK) Start(a,null);
        };
        import.Click += (s,e) => ImportFile();
        cached.Click += (s,e) => { if (Selection!=null) Start(Selection,CacheFile(Selection)); };
        use.Click += (s,e) => { if (Selection!=null) Choose(Selection); };
        ranges.Click += (s,e) => {
            var map=Selection;
            if(stop!=null || map==null || !ranges.Enabled)return;
            using(var dialog=new RangeWindow(this,map)){
                dialog.ShowDialog(this);
                if(dialog.Changed)Choose(map);
            }
        };
        cancel.Click += (s,e) => Close();
        FormClosing += (s,e) => {
            if (stop == null) return;
            e.Cancel = true;
            if (stop.IsCancellationRequested) return;
            cancel.Enabled = false;
            status.Text = "Canceling. The current map will stay active.";
            stop.Cancel();
        };
    }

    void BuildWindow(string activeName)
    {
        SuspendLayout();
        Text = "Daymark  ·  Offline maps";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        BackColor = Color.White;
        ForeColor = Color.FromArgb(26,47,45);
        AutoScaleDimensions = new SizeF(96,96);
        AutoScaleMode = AutoScaleMode.Dpi;
        Font = new Font("Segoe UI",10);
        StartPosition = FormStartPosition.CenterScreen;
        MinimumSize = new Size(530,420);
        ClientSize = new Size(650,518);
        MaximizeBox = false;
        AutoScroll = true;
        var content = new Panel { Location = Point.Empty, Width = 650, Height=518,
            Anchor = AnchorStyles.Left|AnchorStyles.Top|AnchorStyles.Right, MinimumSize = new Size(620,518) };
        Controls.Add(content);
        var wide=AnchorStyles.Left|AnchorStyles.Top|AnchorStyles.Right;
        var right=AnchorStyles.Top|AnchorStyles.Right;
        void Put(Control c,int x,int y,int w,int h,AnchorStyles anchor=AnchorStyles.Left|AnchorStyles.Top) {
            c.SetBounds(x,y,w,h); c.Anchor=anchor; content.Controls.Add(c);
        }
        void ButtonAt(Button b,string text,int x,int y,int w,bool highlight=false,bool toRight=false){
            b.Text=text; b.FlatStyle=FlatStyle.Flat; b.FlatAppearance.BorderSize=1;
            b.FlatAppearance.BorderColor=highlight?Leaf:Color.FromArgb(185,202,198);
            b.BackColor=highlight?Leaf:Color.FromArgb(247,250,249);
            b.ForeColor=highlight?Color.White:Leaf;
            if(highlight)b.EnabledChanged+=(s,e)=>{
                b.BackColor=b.Enabled?Leaf:Color.FromArgb(233,239,238);
                b.FlatAppearance.BorderColor=b.Enabled?Leaf:Color.FromArgb(212,225,222);
            };
            b.Cursor=Cursors.Hand;
            Put(b,x,y,w,36,toRight?right:AnchorStyles.Left|AnchorStyles.Top);
        }
        Put(new Label {Text="Offline maps",Font=new Font(Font.FontFamily,17,FontStyle.Bold)},24,16,600,40,wide);
        active.Text=activeName==null?"No map selected yet":"Active map    "+activeName;
        active.ForeColor=Leaf; active.AutoEllipsis=true;
        Put(active,26,58,598,24,wide);
        Put(new Label{Text="State"},26,97,204,23);
        Put(new Label{Text="Map area"},252,97,154,23);
        Put(multiple,416,97,208,23,right);
        states.AccessibleName="State";
        regions.AccessibleName="County or whole state";
        states.TabIndex=0; regions.TabIndex=1; multiple.TabIndex=2;
        Put(states,26,121,208,28); Put(regions,252,121,372,28,wide);
        detail.ForeColor=Color.FromArgb(66,89,89);
        Put(detail,26,160,598,54,wide);
        ButtonAt(use,"Use saved map",26,214,161,true);
        ButtonAt(ranges,"Improve address search",198,214,226);
        Put(new Panel {BackColor=Color.FromArgb(216,227,223)},26,269,598,1,wide);
        Put(new Label{Text="Get or refresh a map", Font=new Font(Font.FontFamily,12,FontStyle.Bold)},25,284,598,29,wide);
        Put(new Label{Text="Daymark downloads the full state from Geofabrik, then builds your area on this PC. You can also import a local .osm.pbf state file without going online.",ForeColor=detail.ForeColor},26,316,598,47,wide);
        ButtonAt(download,"Download map",26,366,161,true);
        ButtonAt(import,"Import state file",198,366,164);
        ButtonAt(cached,"Build from saved file",373,366,222);
        keep.Text="Keep the downloaded state file for other counties";
        Put(keep,26,411,598,27,wide);
        Put(progress,26,444,598,8,wide);
        status.ForeColor=Leaf;status.AutoEllipsis=true;
        Put(status,26,466,459,44,wide);
        ButtonAt(cancel,"Close",519,462,105,false,true);
        CancelButton=cancel;
        ActiveControl=states;
        ResumeLayout();
    }

    string CacheFile(Area a) => Path.Combine(folder,a.Code+".osm.pbf");
    string MapFile(Area a) => Path.Combine(folder,a.Id+".dmap");
    static bool Exists(string path) {
        try { CheckLocal(path); return File.Exists(path); }
        catch { return false; }
    }
    void RefreshSelection()
    {
        var a=Selection;
        download.Enabled=import.Enabled=keep.Enabled=a!=null;
        if(a==null){
            use.Enabled=ranges.Enabled=cached.Enabled=false;
            download.Text="Download map";
            detail.Text=states.SelectedIndex<=0?
                "Choose your state to get started. Then choose the area you want to see on the map.":
                StateCounties().Length>=2?
                "Choose a county, or click Select multiple counties to combine nearby areas. A smaller map takes less memory.":
                "Choose your map area, then click Download map.";
            status.Text="You can close this window and choose a map later.";
            return;
        }
        use.Enabled=ranges.Enabled=a.Saved && Exists(MapFile(a));
        cached.Enabled=Exists(CacheFile(a));
        download.Text=use.Enabled?"Update map":"Download map";
        detail.Text=(use.Enabled?"Saved on this PC. ":"") + (a.CountyIds!=null?
            a.CountyIds.Length+" counties selected. One map covers a rectangle around them, including the places in between and a margin on each side.":
            a.Order==3?
            "The county map includes a margin around its boundaries within the selected state. Nearby streets may be included.":
            "A whole state can be too large for this PC. Choose a county to use less memory.");
        status.Text=use.Enabled?"Missing house numbers? Improve address search can add county estimates to your saved map.":
            cached.Enabled?"Saved state file available for "+a.State+".":"Click Download map to get this area.";
    }

    // All writable paths are under the local map directory. Neither downloads
    // nor redirects choose a filename. No lookup or planner data enters this app.
    internal static void CheckLocal(string path)
    {
        if (string.IsNullOrEmpty(path)||path.Length<3||!char.IsLetter(path[0])||path[1]!=':'||path[2]!='\\'||
            path.IndexOf(':',2)>=0||Path.GetFullPath(path)!=path)throw new IOException();
        var target=new StringBuilder(1024);
        if(QueryDosDeviceW(path.Substring(0,2),target,target.Capacity)==0){
            if(Marshal.GetLastWin32Error()!=5)throw new IOException();
        } else if(!Regex.IsMatch(target.ToString(),@"^\\Device\\HarddiskVolume[0-9]+\z",RegexOptions.IgnoreCase))throw new IOException();
        string current=path.Substring(0,3);
        var type=new DriveInfo(current).DriveType;
        if(type!=DriveType.Fixed&&type!=DriveType.Removable)throw new IOException();
        foreach (var part in path.Substring(3).Split('\\')) {
            if(part.Length==0||part.TrimEnd(' ','.')!=part||part.IndexOfAny(Path.GetInvalidFileNameChars())>=0||
               Regex.IsMatch(part,@"^(?:OneDrive|Dropbox|iCloudDrive|Google Drive)(?: - .*|$)|\.lnk$",RegexOptions.IgnoreCase))throw new IOException();
            current=Path.Combine(current,part);
            try { if((File.GetAttributes(current)&UnsafeFlags)!=0)throw new IOException(); }
            catch(FileNotFoundException) when(current==path){return;}
        }
    }
    void Prepare()
    {
        // The helper can run before the planner. Validate each missing parent
        // before creating its child, just as we do for imported map files.
        var pending=new Stack<string>();
        for(var dir=new DirectoryInfo(folder);dir!=null&&!dir.Exists;dir=dir.Parent)
            pending.Push(dir.FullName);
        while(pending.Count>0){
            var path=pending.Pop();
            CheckLocal(path);
            Directory.CreateDirectory(path);
        }
        CheckLocal(folder);
    }
    internal static void Publish(string staged,string dest)
    {
        CheckLocal(staged);
        CheckLocal(dest);
        if(!MoveFileExW(staged,dest,ReplaceExisting|WriteThrough))throw new IOException();
    }
    string Temporary(string suffix)=>Path.Combine(folder,Guid.NewGuid().ToString("N")+suffix+".part");
    internal void Activate(Area a)
    {
        if(a==null||!areas.Contains(a)||!Exists(MapFile(a)))throw new IOException();
        Prepare();
        WriteAtomic(Path.Combine(folder,"active.txt"),a.Id);
    }
    void Choose(Area a)
    {
        if(stop!=null)return;
        try{Activate(a);result=0;Close();}
        catch{MessageBox.Show(this,"Could not switch maps. Check local map files and folder permissions.",Text);}
    }
    void ImportFile()
    {
        if(Selection==null||stop!=null)return;
        using(var picker=new OpenFileDialog{Title="Choose a "+Selection.State+" OpenStreetMap extract",Filter="OpenStreetMap (*.osm.pbf)|*.osm.pbf",
            RestoreDirectory=true,CheckFileExists=false,CheckPathExists=false,Multiselect=false,DereferenceLinks=false,
            InitialDirectory=Environment.GetFolderPath(Environment.SpecialFolder.UserProfile)})
            if(picker.ShowDialog(this)==DialogResult.OK)Start(Selection,picker.FileName);
    }

    const long RangeMax=256L*1024*1024;
    internal Area[] RangeCounties(Area map)
    {
        if(map==null||!areas.Contains(map)||!map.Saved||!Exists(MapFile(map)))return Array.Empty<Area>();
        return areas.Where(c=>c.Order==3&&c.Code==map.Code&&
            (map.Order==2||map.Id==c.Id||(map.CountyIds!=null&&map.CountyIds.Contains(c.Id))))
            .OrderBy(c=>c.Name).ToArray();
    }
    static string CountyZip(Area county)
    {
        if(county==null||county.Order!=3||!Regex.IsMatch(county.Id??"",@"\A[0-9]{5}\z")||
           !Regex.IsMatch(county.Code??"",@"\A[A-Z]{2}\z"))throw new InvalidDataException();
        return "tl_2025_"+county.Id+"_addrfeat.zip";
    }
    internal static Uri RangeSource(Area county) =>
        new Uri("https://www2.census.gov/geo/tiger/TIGER2025/ADDRFEAT/"+CountyZip(county));
    string RangeFile(Area county)
    {
        CountyZip(county);
        return Path.Combine(folder,"Census2025-"+county.Code+"-"+county.Id+".zip");
    }
    internal void RemoveRanges(Area map,Area county)
    {
        if(!RangeCounties(map).Contains(county))throw new InvalidDataException();
        string path=RangeFile(county);
        CheckLocal(path);
        File.Delete(path);
    }
    static void CopyRanges(Stream source,long expected,FileStream output,CancellationToken token)
    {
        if(expected==0||expected>RangeMax)throw new InvalidDataException();
        byte[] buffer=new byte[131072];
        long copied=0;
        for(;;){
            token.ThrowIfCancellationRequested();
            int length=source.Read(buffer,0,buffer.Length);
            if(length==0)break;
            copied+=length;
            if(copied>RangeMax||(expected>=0&&copied>expected))throw new InvalidDataException();
            output.Write(buffer,0,length);
        }
        if(copied==0||(expected>=0&&copied!=expected))throw new InvalidDataException();
        output.Flush(true);
    }
    // Only the confirmed Download county file action reaches this path.
    // The URL comes entirely from the embedded county catalog, never a lookup.
    static void DownloadRanges(Area county,FileStream output,CancellationToken token)
    {
        using(var deadline=CancellationTokenSource.CreateLinkedTokenSource(token)){
            deadline.CancelAfter(TimeSpan.FromMinutes(10));
            var request=WebRequest.CreateHttp(RangeSource(county));
            request.Method="GET";
            request.UserAgent="Daymark-Offline-Map-Updater/0.17.0";
            request.Proxy=null;
            request.UseDefaultCredentials=false;
            request.Credentials=null;
            request.CookieContainer=null;
            request.AllowAutoRedirect=false;
            request.AutomaticDecompression=DecompressionMethods.None;
            request.CachePolicy=new RequestCachePolicy(RequestCacheLevel.BypassCache);
            request.Timeout=request.ReadWriteTimeout=45000;
            using(deadline.Token.Register(request.Abort))
            using(var response=(HttpWebResponse)request.GetResponse()){
                if(response.StatusCode!=HttpStatusCode.OK||response.Headers[HttpResponseHeader.ContentRange]!=null)
                    throw new InvalidDataException();
                using(var stream=response.GetResponseStream())
                    CopyRanges(stream,response.ContentLength,output,deadline.Token);
            }
        }
    }
    // Validate the staged bytes before replacement. A canceled or corrupt file
    // cannot displace the previous county data or switch the active map.
    internal int SaveRanges(Area map,Area county,string local,CancellationToken token)
    {
        token.ThrowIfCancellationRequested();
        if(!RangeCounties(map).Contains(county))throw new InvalidDataException();
        string dest=RangeFile(county), temp=Temporary(".ranges");
        CheckLocal(dest);CheckLocal(temp);
        bool created=false;
        try{
            using(var output=new FileStream(temp,FileMode.CreateNew,FileAccess.Write,FileShare.None,131072,FileOptions.SequentialScan)){
                created=true;
                if(local!=null){
                    CheckLocal(local);
                    if(!String.Equals(Path.GetFileName(local),CountyZip(county),StringComparison.OrdinalIgnoreCase))
                        throw new InvalidDataException();
                    using(var input=new FileStream(local,FileMode.Open,FileAccess.Read,FileShare.Read,131072,FileOptions.SequentialScan))
                        CopyRanges(input,input.Length,output,token);
                }else DownloadRanges(county,output,token);
            }
            token.ThrowIfCancellationRequested();
            CheckLocal(temp);
            int sides=0;
            StreetRanges.Read(temp,county.Id,s=>{
                if(s.Intersects(county.South,county.West,county.North,county.East))sides++;
            },token);
            if(sides==0)throw new InvalidDataException();
            token.ThrowIfCancellationRequested();
            Publish(temp,dest);
            created=false;
            return sides;
        }finally{if(created)Cleanup(temp);}
    }

    internal sealed class RangeWindow : Form
    {
        readonly MapUpdater manager;
        readonly Area map;
        readonly ComboBox county=Selector();
        readonly Label info=new Label(), note=new Label(), footer=new Label();
        readonly Button get=new Button(), open=new Button(), remove=new Button(), done=new Button();
        readonly ProgressBar bar=new ProgressBar{Style=ProgressBarStyle.Marquee,Visible=false};
        readonly Area[] options;
        CancellationTokenSource work;
        internal bool Changed {get;private set;}
        Area Selected => county.SelectedIndex>0 ? options[county.SelectedIndex-1] : null;
        internal RangeWindow(MapUpdater owner,Area current)
        {
            manager=owner;map=current;
            options=manager.RangeCounties(map);
            SuspendLayout();
            Text="Daymark  ·  Improve address search";
            ShowInTaskbar=false;
            StartPosition=FormStartPosition.CenterParent;
            MaximizeBox=MinimizeBox=false;
            Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            BackColor=Color.White;ForeColor=Color.FromArgb(26,47,45);
            AutoScaleDimensions=new SizeF(96,96);AutoScaleMode=AutoScaleMode.Dpi;
            Font=new Font("Segoe UI",10);
            ClientSize=new Size(650,462);MinimumSize=new Size(500,390);AutoScroll=true;
            var panel=new Panel{Size=ClientSize,MinimumSize=ClientSize};
            Controls.Add(panel);
            void Put(Control c,int x,int y,int w,int h){
                c.SetBounds(x,y,w,h);
                panel.Controls.Add(c);
            }
            void ActionButton(Button b,string text,int x,int y,int w,bool primary=false){
                b.Text=text;b.FlatStyle=FlatStyle.Flat;
                b.FlatAppearance.BorderColor=primary?Leaf:Color.FromArgb(185,202,198);
                b.BackColor=primary?Leaf:Color.FromArgb(247,250,249);
                b.ForeColor=primary?Color.White:Leaf;b.Cursor=Cursors.Hand;
                b.EnabledChanged+=(s,e)=>b.BackColor=b.Enabled?(primary?Leaf:Color.FromArgb(247,250,249)):Color.FromArgb(233,239,238);
                Put(b,x,y,w,36);
            }
            Put(new Label{Text="Improve address search",Font=new Font(Font.FontFamily,16,FontStyle.Bold)},23,16,598,36);
            Put(new Label{Text="Optional US Census street ranges can estimate a position when the offline map lacks a house number. These suggestions need your review. Check the entrance before saving a pin.",ForeColor=Color.FromArgb(66,89,89)},25,61,598,69);
            Put(new Label{Text="County in "+map.State},25,137,596,23);
            county.AccessibleName="County for offline address estimates";
            county.Items.Add("Choose a county");
            county.Items.AddRange(options.Select(x=>x.Name).Cast<object>().ToArray());
            Put(county,26,164,598,28);
            info.ForeColor=Leaf;
            Put(info,25,200,600,47);
            ActionButton(get,"Download county file",26,251,212,true);
            ActionButton(open,"Import local ZIP",248,251,180);
            ActionButton(remove,"Remove file",438,251,186);
            note.AutoEllipsis=true;
            Put(note,25,304,599,66);
            Put(bar,26,373,598,7);
            Put(new Panel{BackColor=Color.FromArgb(216,227,223)},26,387,598,1);
            footer.ForeColor=Color.FromArgb(66,89,89);
            footer.AutoEllipsis=true;
            Put(footer,25,401,405,56);
            ActionButton(done,"Close",442,403,182);
            county.SelectedIndexChanged+=(s,e)=>RefreshCounty();
            county.SelectedIndex=options.Length==1?1:0;
            get.Click+=(s,e)=>{
                var c=Selected;
                if(c==null||work!=null)return;
                string message="Download the 2025 street ranges for "+c.Label+" from the US Census Bureau?\r\n\r\n"+
                    "The provider sees your IP address and county file request. Daymark sends no client details, addresses, searches or pins. Lookups stay on this PC."+
                    (Exists(manager.RangeFile(c))?"\r\n\r\nA successful download replaces the current county file.":"");
                if(MessageBox.Show(this,message,"Download county file?",MessageBoxButtons.OKCancel,MessageBoxIcon.Information,
                    MessageBoxDefaultButton.Button2)==DialogResult.OK)BeginSave(c,null);
            };
            open.Click+=(s,e)=>{
                var c=Selected;
                if(c==null||work!=null)return;
                string file=CountyZip(c);
                using(var picker=new OpenFileDialog{Title="Choose "+file+" for "+c.Name,
                    Filter="2025 US Census county file ("+file+")|"+file, Multiselect=false,
                    RestoreDirectory=true,CheckFileExists=false,CheckPathExists=false,DereferenceLinks=false,
                    InitialDirectory=Environment.GetFolderPath(Environment.SpecialFolder.UserProfile)})
                    if(picker.ShowDialog(this)==DialogResult.OK&&
                        (!Exists(manager.RangeFile(c))||MessageBox.Show(this,"Replace Daymark’s saved county file for "+c.Name+
                            " with the selected ZIP?","Replace county file?",MessageBoxButtons.OKCancel,MessageBoxIcon.Question,
                            MessageBoxDefaultButton.Button2)==DialogResult.OK))BeginSave(c,picker.FileName);
            };
            remove.Click+=(s,e)=>{
                var c=Selected;
                if(c==null||work!=null||!Exists(manager.RangeFile(c)))return;
                if(MessageBox.Show(this,"Remove the saved street ranges for "+c.Label+" from all your offline maps? "+
                    "Your client pins, maps and original imported file will stay in place.","Remove county file?",
                    MessageBoxButtons.OKCancel,MessageBoxIcon.Question,MessageBoxDefaultButton.Button2)!=DialogResult.OK)return;
                try{
                    manager.RemoveRanges(map,c);
                    Changed=true;RefreshCounty();
                    note.Text="County file removed. Existing pins are unchanged.";
                }catch{note.Text="Could not remove the county file. Check local folder permissions and try again.";}
            };
            done.Click+=(s,e)=>Close();
            CancelButton=done;
            FormClosing+=(s,e)=>{
                if(work==null)return;
                e.Cancel=true;
                if(work.IsCancellationRequested)return;
                done.Enabled=false;note.Text="Canceling the county file update.";work.Cancel();
            };
            ActiveControl=county;
            ResumeLayout();
        }
        void RefreshCounty()
        {
            var c=Selected;
            bool busy=work!=null,saved=c!=null&&Exists(manager.RangeFile(c));
            info.Text=c==null?"Add county files individually. You can skip counties you don’t visit.":
                (saved?"Saved on this PC. ":"No county file saved. ")+"For offline import, choose "+CountyZip(c)+".";
            county.Enabled=!busy&&options.Length>1;
            get.Enabled=open.Enabled=!busy&&c!=null;
            remove.Enabled=!busy&&saved;
            done.Text=busy?"Cancel":Changed?"Use map && close":"Close";
            done.Enabled=true;
            bar.Visible=busy;
            note.Text="Download requests the selected county from the US Census Bureau. You can also import a local 2025 Census ZIP without going online.";
            footer.Text=(Changed?"Closing will use ":"After changes, closing will use ")+map.Label+".";
        }
        async void BeginSave(Area c,string local)
        {
            if(work!=null||c!=Selected)return;
            work=new CancellationTokenSource();
            var token=work.Token;
            RefreshCounty();
            note.Text=local==null?"Downloading and checking the public county file.":"Checking the local county file.";
            string message;
            try{
                int count=await Task.Run(()=>manager.SaveRanges(map,c,local,token),token);
                Changed=true;
                message=String.Format("Saved {0:N0} street ranges for {1}. Address estimates will appear when a match is available. Check each pin before saving.",count,c.Name);
            }catch{
                message=token.IsCancellationRequested?"Canceled. The previous county data is unchanged.":
                    local==null?"Could not add the county file. Check your connection and available disk space, or import a local Census ZIP.":
                    "Choose the matching 2025 Census ZIP on a local drive. Keep the original file name. The size limit is 256 MB.";
            }finally{work.Dispose();work=null;RefreshCounty();}
            note.Text=message;
        }
    }

    static void Download(Area area,string output,Action<int,string> report,CancellationToken token)
    {
        ServicePointManager.SecurityProtocol = SecurityProtocolType.SystemDefault;
        var uri = area.Source;
        using (var deadline = CancellationTokenSource.CreateLinkedTokenSource(token)) {
            deadline.CancelAfter(TimeSpan.FromMinutes(120));
            for(int count=0;count<=5;count++) {
                deadline.Token.ThrowIfCancellationRequested();
                if(!Allowed(uri))throw new InvalidDataException();
                var request=WebRequest.CreateHttp(uri);
                request.Method="GET";
                request.UserAgent="Daymark-Offline-Map-Updater/0.17.0";
                request.Proxy=null;
                request.UseDefaultCredentials=false;
                request.Credentials=null;
                request.CookieContainer=null;
                request.AllowAutoRedirect=false;
                request.AutomaticDecompression=DecompressionMethods.None;
                request.CachePolicy=new RequestCachePolicy(RequestCacheLevel.BypassCache);
                request.Timeout=request.ReadWriteTimeout=45000;
                using(deadline.Token.Register(request.Abort))
                using(var response=(HttpWebResponse)request.GetResponse()) {
                    int code=(int)response.StatusCode;
                    if(code==301||code==302||code==303||code==307||code==308){
                        string where=response.Headers[HttpResponseHeader.Location];
                        if(string.IsNullOrWhiteSpace(where))throw new InvalidDataException();
                        uri=new Uri(uri,where);
                        continue;
                    }
                    long expected=response.ContentLength;
                    if(code!=200||expected<=0||expected>MaxBytes||response.Headers[HttpResponseHeader.ContentRange]!=null)
                        throw new InvalidDataException();
                    if(new DriveInfo(Path.GetPathRoot(output)).AvailableFreeSpace<expected+520000000L)throw new IOException();
                    using(var stream=response.GetResponseStream())
                    using(var file=new FileStream(output,FileMode.CreateNew,FileAccess.Write,FileShare.None,131072,FileOptions.SequentialScan)){
                        var buffer=new byte[131072];
                        long received=0;
                        int last=-1;
                        for(;;){
                            deadline.Token.ThrowIfCancellationRequested();
                            int read=stream.Read(buffer,0,buffer.Length);
                            if(read==0)break;
                            received+=read;
                            if(received>expected)throw new InvalidDataException();
                            file.Write(buffer,0,read);
                            int p=(int)(100*received/expected);
                            if(p!=last){
                                report(p*3/4,string.Format("Downloading {0}   {1:N1} of {2:N1} MB",area.State,received/1e6,expected/1e6));
                                last=p;
                            }
                        }
                        if(received!=expected||file.Length!=expected)throw new InvalidDataException();
                        file.Flush(true);
                    }
                    return;
                }
            }
            throw new InvalidDataException();
        }
    }
    static void Cleanup(string path)
    {
        try{if(path!=null){CheckLocal(path);File.Delete(path);}}catch{/* Only our temporary public data files. */}
    }
    void Running(bool busy)
    {
        foreach(var c in new Control[]{states,regions,download,import,keep})c.Enabled=!busy;
        multiple.Enabled=!busy && StateCounties().Length>=2;
        use.Enabled=ranges.Enabled=cached.Enabled=!busy;
        cancel.Text=busy?"Cancel":"Close";
        cancel.Enabled=true;
        progress.Value=0;
        progress.Visible=busy;
        if(!busy)RefreshSelection();
    }
    async void Start(Area a,string localSource)
    {
        if(stop!=null||a==null)return;
        if(a.CountyIds!=null && !a.Saved && Exists(MapFile(a))){
            string msg="Replace your saved custom map for "+a.State+" with "+a.Label+"?\r\n\r\n"+
                "Your existing map stays available until the new map is ready. Other maps will stay on this PC.";
            if(MessageBox.Show(this,msg,"Replace custom map?",MessageBoxButtons.OKCancel,
                MessageBoxIcon.Question,MessageBoxDefaultButton.Button2)!=DialogResult.OK)return;
        }
        Running(true);
        stop=new CancellationTokenSource();
        var token=stop.Token;
        string source=null,staged=null;
        string failure="Check that the local map folder is writable and has enough free space.";
        bool downloaded=localSource==null;
        try{
            Prepare();
            var dest=MapFile(a);
            CheckLocal(dest);
            staged=Temporary(".dmap");CheckLocal(staged);
            Action<int,string> report=(value,label)=>BeginInvoke(new Action(()=>{
                if(!token.IsCancellationRequested&&stop!=null){progress.Value=value;status.Text=label;}
            }));
            if(downloaded){
                source=Temporary(".osm.pbf");
                CheckLocal(source);
                status.Text="Connecting to Geofabrik.";
                failure="Download failed. Check the connection and free space. The maximum state download is 3.8 GB.";
                await Task.Run(()=>Download(a,source,report,token),token);
            } else {
                failure="Choose a local .osm.pbf file outside a network drive or cloud folder, up to 3.8 GB.";
                if(!localSource.EndsWith(".osm.pbf",StringComparison.OrdinalIgnoreCase))throw new IOException();
                CheckLocal(localSource);
                var file=new FileInfo(localSource);
                if(!file.Exists||file.Length==0||file.Length>MaxBytes)throw new IOException();
            }
            token.ThrowIfCancellationRequested();
            failure="Could not index this map. Check that the extract covers the selected region. For large states, choose a smaller area such as a county.";
            status.Text="Building local map and address index.";
            string input=source??localSource;
            CheckLocal(input);CheckLocal(staged);
            await Task.Run(()=>MapBuilder.Build(input,staged,
                p=>report(downloaded?75+p*24/100:p,"Building local map   "+p+"%"),token,
                a.Label,a.Code,a.South,a.West,a.North,a.East),token);
            token.ThrowIfCancellationRequested();
            cancel.Enabled=false;
            failure="Could not install the map. Check folder permissions or close other programs using map files.";
            if(downloaded&&keep.Checked){Publish(source,CacheFile(a));source=null;}
            if(a.CountyIds!=null)PublishChoices(a,staged);
            Publish(staged,dest);
            staged=null;
            if(a.CountyIds!=null && !areas.Contains(a)){
                var previous=areas.FirstOrDefault(c=>c.Id==a.Id);
                if(previous!=null){areas.Remove(previous);regions.Items.Remove(previous);}
                areas.Add(a);
            }
            a.Saved=true;
            failure="The map was saved but could not be activated. Check folder permissions and choose Use saved map.";
            Activate(a);
            result=0;
        }catch{
            result=token.IsCancellationRequested?2:1;
        }finally{
            Cleanup(source);Cleanup(staged);
            stop.Dispose();stop=null;
        }
        if(result==1){
            result=2;
            Running(false);
            MessageBox.Show(this,failure,"Map update failed",MessageBoxButtons.OK,MessageBoxIcon.Warning);
        }else Close();
    }
}
