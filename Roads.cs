using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Globalization;
using System.IO;

// A regional, in-memory cartographic layer. This code receives only public
// features. Client markers are drawn separately, after rendering the map.
internal sealed partial class Roads
{
    // Integer Web Mercator pixels at z22. Conversion to float happens only
    // after subtracting the tile origin, even over a high-zoom street.
    const int World = 1 << 30;
    const int TileSize = 256;
    enum Kind { Park, Water, Path, Service, Local, Tertiary, Secondary, Primary, Ramp, Trunk, Freeway, Suburb, Village, Town, City }
    static readonly int[] Visible = {11,9,16,15,13,12,11,10,12,8,6,12,11,9,7};
    static readonly int[] Named   = {15,14,20,18,15,14,13,12,20,12,11,12,11,9,7};
    static readonly Color Paper = Ink(0xf4f3ed);
    static Color Ink(int rgb) { return Color.FromArgb(rgb >> 16,(rgb >> 8) & 255,rgb & 255); }

    sealed class Feature
    {
        public int Id;
        public Kind Kind;
        public string Name;
        public Point[] Points;
        public int Left, Top, Right, Bottom;
    }

    // Index each geometry in one zoom band. Oversized ways go into a coarser
    // grid so an anomalously large bounding box cannot flood the index.
    sealed class Grid
    {
        public int Shift, MinZoom;
        public readonly Dictionary<int,List<Feature>> Cells = new Dictionary<int,List<Feature>>();
    }
    readonly Dictionary<int,Grid> grids = new Dictionary<int,Grid>();
    readonly Dictionary<long,string> cache = new Dictionary<long,string>();
    readonly Queue<long> recent = new Queue<long>();
    int sequence;

    // Public OSM house numbers only. Independent of the street grids so
    // low-zoom views and route calculations never enumerate address points.
    // Store pixel offsets within a 32K cell and a number with optional A-Z
    // suffix in eight bytes. No address strings or private markers are held.
    struct NumberPoint
    {
        public ushort X,Y;
        public uint Code;
    }
    readonly Dictionary<int,List<NumberPoint>> houseCells = new Dictionary<int,List<NumberPoint>>();
    const int HouseShift=15, HouseMask=(1<<HouseShift)-1;
    int houseCount;

    internal void AddHouseNumber(PointF position,string number)
    {
        if(houseCount>=2500000||String.IsNullOrWhiteSpace(number)||
           !(Math.Abs(position.X)<=180&&Math.Abs(position.Y)<=85.05113))return;
        number=number.Trim();
        int digits=number.Length;
        char letter=char.ToUpperInvariant(number[digits-1]);
        uint suffix=0,value=0;
        if(letter>='A'&&letter<='Z'){suffix=(uint)(letter-'A'+1);digits--;}
        // Do not reinterpret ranges, multiple addresses, fractions or a
        // leading zero as one house. Omit them from this visual layer.
        if(digits<1||digits>8||(digits>1&&number[0]=='0'))return;
        for(int i=0;i<digits;i++){
            if(number[i]<'0'||number[i]>'9')return;
            value=value*10+(uint)(number[i]-'0');
        }
        var p=WorldPixel(position.X,position.Y);
        int key=((p.Y>>HouseShift)<<16)+(p.X>>HouseShift);
        if(!houseCells.TryGetValue(key,out var cell)){
            if(houseCells.Count>=131072)return;
            houseCells[key]=cell=new List<NumberPoint>();
        }
        if(cell.Count>=16384)return;
        cell.Add(new NumberPoint {X=(ushort)(p.X&HouseMask),Y=(ushort)(p.Y&HouseMask),Code=value*27+suffix});
        houseCount++;
        if(cache.Count!=0){cache.Clear();recent.Clear();}
    }
    static Point WorldPixel(double lon,double lat)
    {
        double radians=Math.Max(-85.05112878,Math.Min(lat,85.05112878))*Math.PI/180;
        return new Point((int)Math.Round(World*((lon+180)/360)),
            (int)Math.Round(World*(.5-Math.Log(Math.Tan(Math.PI/4+radians/2))/(2*Math.PI))));
    }

    static bool Classify(string type,out Kind kind)
    {
        switch(type) {
            case "city": kind=Kind.City; break;
            case "town": kind=Kind.Town; break;
            case "village": kind=Kind.Village; break;
            case "suburb": kind=Kind.Suburb; break;
            case "water": kind=Kind.Water; break;
            case "park": kind=Kind.Park; break;
            case "motorway": kind=Kind.Freeway; break;
            case "trunk": kind=Kind.Trunk; break;
            case "motorway_link": case "trunk_link": kind=Kind.Ramp; break;
            case "primary": case "primary_link": kind=Kind.Primary; break;
            case "secondary": case "secondary_link": kind=Kind.Secondary; break;
            case "tertiary": case "tertiary_link": kind=Kind.Tertiary; break;
            case "residential": case "unclassified": case "living_street": case "road":
                kind=Kind.Local; break;
            case "service": kind=Kind.Service; break;
            case "pedestrian": case "footway": case "cycleway": case "path": case "track": case "steps":
                kind=Kind.Path; break;
            default: kind=default(Kind); return false;
        }
        return true;
    }

    // Build sequentially on the indexing thread, then publish to the reader.
    public void Add(string type,string name,PointF[] coords)
    {
        Kind kind;
        if(coords==null || !Classify(type,out kind)) return;
        bool place=kind>=Kind.Suburb, area=kind<=Kind.Water;
        if(coords.Length<(place?1:area?3:2)) return;
        if(string.IsNullOrWhiteSpace(name) || name.Length>80 || kind==Kind.Path || kind==Kind.Ramp) name=null;
        if(place && name==null) return;
        var f=new Feature { Kind=kind, Name=name, Id=sequence++, Left=World, Top=World,
                            Points=new Point[place ? 1 : coords.Length] };
        for(int j=0;j<f.Points.Length;j++) {
            double lon=coords[j].X, lat=coords[j].Y;
            if(!(Math.Abs(lon)<=180 && Math.Abs(lat)<=90)) return;
            var pixel=WorldPixel(lon,lat);
            int x=pixel.X,y=pixel.Y;
            f.Points[j]=pixel;
            f.Left=Math.Min(f.Left,x); f.Right=Math.Max(f.Right,x);
            f.Top=Math.Min(f.Top,y); f.Bottom=Math.Max(f.Bottom,y);
        }
        int z=Visible[(int)kind];
        if(area) {
            int span=Math.Max(f.Right-f.Left,f.Bottom-f.Top);
            if(span<=0) return;
            while(z<19 && span<(3 << (22-z))) z++;
        }
        int shift=30-Math.Min(14,z+1);
        while((1+((f.Right-f.Left)>>shift))*(1+((f.Bottom-f.Top)>>shift))>25) shift++;
        int key=z*32+shift;
        if(!grids.TryGetValue(key,out var grid)) grids[key]=grid=new Grid {MinZoom=z,Shift=shift};
        for(int cy=f.Top>>shift;cy<=f.Bottom>>shift;cy++)
            for(int cx=f.Left>>shift;cx<=f.Right>>shift;cx++) {
                int cell=(cy<<15)+cx;
                if(!grid.Cells.TryGetValue(cell,out var list)) grid.Cells[cell]=list=new List<Feature>();
                list.Add(f);
            }
        if(cache.Count!=0) { cache.Clear(); recent.Clear(); }
    }

    // Include the same neighboring candidates on either side of tile seams.
    List<Feature> Find(int z,int x,int y,int scale)
    {
        long pad=224L*scale;
        int left=(int)Math.Max(0,x-pad), top=(int)Math.Max(0,y-pad);
        int right=(int)Math.Min(World,x+256L*scale+pad), bottom=(int)Math.Min(World,y+256L*scale+pad);
        var features=new List<Feature>();
        var visited=new HashSet<int>();
        foreach(var grid in grids.Values) {
            if(grid.MinZoom>z) continue;
            int shift=grid.Shift;
            for(int cy=top>>shift;cy<=bottom>>shift;cy++)
                for(int cx=left>>shift;cx<=right>>shift;cx++) {
                    if(!grid.Cells.TryGetValue((cy<<15)+cx,out var list)) continue;
                    foreach(var f in list) {
                        if(f.Left>right || f.Right<left || f.Top>bottom || f.Bottom<top) continue;
                        if(visited.Add(f.Id)) features.Add(f);
                    }
                }
        }
        features.Sort((a,b)=>a.Kind!=b.Kind ? (int)a.Kind-(int)b.Kind : a.Id.CompareTo(b.Id));
        return features;
    }

    // Render under a lock. Duplicate requests share one memory-only result,
    // and the FIFO bounds the cache even when the user pans continuously.
    public string Tile(int z,int x,int y)
    {
        if(z<0 || z>19 || x<0 || y<0 || x>=(1<<z) || y>=(1<<z)) throw new ArgumentOutOfRangeException();
        long key=((long)z<<40)+((long)x<<20)+y;
        lock(cache) {
            if(cache.TryGetValue(key,out string png)) return png;
            int scale=1<<(22-z);
            using(var image=new Bitmap(TileSize,TileSize,PixelFormat.Format24bppRgb))
            using(var stream=new MemoryStream()) {
                using(var g=Graphics.FromImage(image)) Paint(g,z,x*TileSize*scale,y*TileSize*scale,scale);
                image.Save(stream,ImageFormat.Png);
                png=Convert.ToBase64String(stream.GetBuffer(),0,(int)stream.Length);
            }
            if(recent.Count>=128) cache.Remove(recent.Dequeue());
            recent.Enqueue(key);
            return cache[key]=png;
        }
    }

    static PointF[] Project(Feature f,int x,int y,int scale)
    {
        var points=new PointF[f.Points.Length];
        for(int i=0;i<points.Length;i++) {
            var p=f.Points[i];
            points[i]=new PointF((p.X-x)/(float)scale,(p.Y-y)/(float)scale);
        }
        return points;
    }

    static Pen Stroke(Color color,float width)
    {
        return new Pen(color,width) { LineJoin=LineJoin.Round, StartCap=LineCap.Round, EndCap=LineCap.Round };
    }

    static void Pave(Graphics g,Kind k,int zoom,List<PointF[]> paths)
    {
        bool express=k>=Kind.Trunk, ramp=k==Kind.Ramp, path=k==Kind.Path;
        float size=(float)Math.Pow(1.45,Math.Min(zoom,19)-14);
        float width=path ? 1.25f : Math.Min(28,
            express ? 1.6f+size*4.6f : ramp ? 1+size*2 :
            k>=Kind.Secondary ? 1+size*3.8f : k==Kind.Tertiary ? .8f+size*3f :
            k==Kind.Local ? .1f+size*2f : size*1.15f);
        Color edge=Ink(express ? 0xcf945d : k>=Kind.Primary ? 0xd7bb8f : 0xd6d4c9);
        Color fill=Ink(path ? 0xc3b8a7 : express ? 0xffcf8b : k>=Kind.Primary ? 0xffe6ad :
            k==Kind.Secondary ? 0xfff3d5 : 0xffffff);
        using(var outline=Stroke(edge,width+(zoom>=14?1.6f:.95f)))
        using(var ink=Stroke(fill,width)) {
            if(path) ink.DashStyle=DashStyle.Dash;
            else foreach(var p in paths) g.DrawLines(outline,p);
            foreach(var p in paths) g.DrawLines(ink,p);
        }
    }

    void Paint(Graphics g,int z,int x,int y,int scale)
    {
        g.Clear(Paper);
        var features=Find(z,x,y,scale);
        bool numbers=z>=18&&houseCount>0;
        if(features.Count==0&&!numbers) return;
        g.SmoothingMode=SmoothingMode.AntiAlias;
        var labels=new List<Label>();
        var paths=new List<PointF[]>();
        using(var water=new SolidBrush(Ink(0xaed8e8)))
        using(var park=new SolidBrush(Ink(0xd5e8cc))) {
            Kind current=Kind.Park;
            foreach(var f in features) {
                if(current!=f.Kind) {
                    if(paths.Count>0) Pave(g,current,z,paths);
                    paths.Clear();
                    current=f.Kind;
                }
                bool draw=current<Kind.Suburb && f.Right>=x-20L*scale && f.Left<=x+276L*scale &&
                          f.Bottom>=y-20L*scale && f.Top<=y+276L*scale;
                bool name=f.Name!=null && z>=Named[(int)current];
                if(!draw&&!name) continue;
                var p=Project(f,x,y,scale);
                if(draw) {
                    if(current<=Kind.Water) g.FillPolygon(current==Kind.Water?water:park,p);
                    else paths.Add(p);
                }
                if(name) AddLabels(f,p,z,labels);
            }
            if(paths.Count>0) Pave(g,current,z,paths);
        }
        if(labels.Count>0||numbers) {
            var used=new List<RectangleF>();
            if(labels.Count>0)DrawLabels(g,labels,used);
            if(numbers)DrawHouseNumbers(g,x,y,scale,used);
        }
    }

    sealed class Label
    {
        public Feature Way;
        public int Sequence;
        public float X,Y,Angle,Size;
        public double Length;
        public string Name;
    }

    static string Street(string s)
    {
        return s.Replace(" Road"," Rd").Replace(" Street"," St").Replace(" Avenue"," Ave")
            .Replace(" Boulevard"," Blvd").Replace(" Highway"," Hwy").Replace(" Drive"," Dr")
            .Replace(" Parkway"," Pkwy").Replace(" Freeway"," Fwy").Replace(" Lane"," Ln");
    }

    static void AddLabels(Feature f,PointF[] p,int z,List<Label> result)
    {
        Kind k=f.Kind;
        if(k>=Kind.Suburb || k<=Kind.Water) {
            float size=k==Kind.City ? 15 : k==Kind.Town ? 13 : k>=Kind.Suburb ? 12 : 11;
            float x0=p[0].X,y0=p[0].Y;
            if(k<=Kind.Water) {
                float span=(f.Right-f.Left)/(float)(1<<(22-z));
                if(span<f.Name.Length*6+24 || ((f.Bottom-f.Top)>>(22-z))<36) return;
                x0+=((long)f.Left+f.Right-2L*f.Points[0].X)/(float)(1<<(23-z));
                y0+=((long)f.Top+f.Bottom-2L*f.Points[0].Y)/(float)(1<<(23-z));
            }
            result.Add(new Label {Way=f,Name=f.Name,X=x0,Y=y0,Size=size});
            return;
        }
        // Sample around a label's midpoint, following the entire way rather
        // than a single segment. Skip bends where the chord is too short.
        string name=Street(f.Name);
        float font=k>=Kind.Secondary ? 12 : 11;
        double spanNeeded=Math.Max(32,name.Length*font*.52+10);
        if(spanNeeded>194) return;
        double total=0;
        var offsets=new double[p.Length];
        for(int i=1;i<p.Length;i++) {
            double dx=p[i].X-p[i-1].X,dy=p[i].Y-p[i-1].Y;
            offsets[i]=total+=Math.Sqrt(dx*dx+dy*dy);
        }
        if(total<spanNeeded) return;
        int count=1+(int)((total-spanNeeded)/300);
        double step=total/count;
        int cursor=1,previous=-1;
        for(int i=1;i<p.Length;i++) {
            if(Math.Min(p[i-1].X,p[i].X)>460 || Math.Max(p[i-1].X,p[i].X)<-204 ||
               Math.Min(p[i-1].Y,p[i].Y)>460 || Math.Max(p[i-1].Y,p[i].Y)<-204) continue;
            int first=Math.Max(previous+1,(int)Math.Ceiling(offsets[i-1]/step-.5));
            for(int n=first;n<count && step*(n+.5)<=offsets[i];n++) {
                previous=n;
                double mid=step*(n+.5);
                var a=Along(p,offsets,mid-spanNeeded/2,ref cursor);
                var b=Along(p,offsets,mid+spanNeeded/2,ref cursor);
                float cx=(a.X+b.X)*.5f,cy=(a.Y+b.Y)*.5f;
                if(cx<-204 || cy<-204 || cx>460 || cy>460) continue;
                double dx=b.X-a.X,dy=b.Y-a.Y;
                if(dx*dx+dy*dy<spanNeeded*spanNeeded*.93) continue;
                float angle=(float)(Math.Atan2(dy,dx)*180/Math.PI);
                if(angle>90) angle-=180;
                if(angle<-90) angle+=180;
                result.Add(new Label {Way=f,Sequence=n,X=cx,Y=cy,Angle=angle,Length=total,Size=font,Name=name});
            }
        }
    }

    static PointF Along(PointF[] p,double[] offsets,double distance,ref int i)
    {
        while(i<offsets.Length-1 && offsets[i]<distance) i++;
        double step=offsets[i]-offsets[i-1];
        double t=step<=0?0:(distance-offsets[i-1])/step;
        return new PointF((float)(p[i-1].X+(p[i].X-p[i-1].X)*t),(float)(p[i-1].Y+(p[i].Y-p[i-1].Y)*t));
    }

    static void DrawLabels(Graphics g,List<Label> labels,List<RectangleF> used)
    {
        labels.Sort((a,b)=>{
            int cmp=(int)b.Way.Kind-(int)a.Way.Kind;
            if(cmp==0) cmp=b.Length.CompareTo(a.Length);
            if(cmp==0) cmp=a.Way.Id.CompareTo(b.Way.Id);
            return cmp==0?a.Sequence.CompareTo(b.Sequence):cmp;
        });
        var names=new List<Label>();
        using(var font=new FontFamily("Segoe UI"))
        using(var format=StringFormat.GenericTypographic)
        using(var halo=Stroke(Color.FromArgb(224,255,255,255),3.1f))
        using(var brush=new SolidBrush(Color.Black)) {
            foreach(var l in labels) {
                bool place=l.Way.Kind>=Kind.Suburb;
                bool skip=false;
                foreach(var prev in names) {
                    if(prev.Name!=l.Name) continue;
                    float dx=l.X-prev.X,dy=l.Y-prev.Y;
                    if(dx*dx+dy*dy<175*175) {skip=true;break;}
                }
                if(skip) continue;
                using(var path=new GraphicsPath())
                using(var transform=new Matrix()) {
                    path.AddString(l.Name,font,(int)(place?FontStyle.Bold:FontStyle.Regular),l.Size,PointF.Empty,format);
                    var bounds=path.GetBounds();
                    if(bounds.Width>196 || bounds.Height<=0) continue;
                    transform.Translate(l.X,l.Y);
                    transform.Rotate(l.Angle);
                    transform.Translate(-bounds.Left-bounds.Width/2,-bounds.Top-bounds.Height/2);
                    path.Transform(transform);
                    var box=path.GetBounds();
                    box.Inflate(6,4);
                    foreach(var other in used) if(box.IntersectsWith(other)) {skip=true;break;}
                    if(skip) continue;
                    used.Add(box); names.Add(l);
                    if(box.Left>256 || box.Right<0 || box.Top>256 || box.Bottom<0) continue;
                    brush.Color=Ink(place ? 0x334552 : l.Way.Kind==Kind.Water ? 0x35738f :
                                    l.Way.Kind==Kind.Park ? 0x527b4b : 0x566268);
                    g.DrawPath(halo,path);
                    g.FillPath(brush,path);
                }
            }
        }
    }

    void DrawHouseNumbers(Graphics g,int x,int y,int scale,List<RectangleF> used)
    {
        // Include a margin at tile seams. Numbers are centered on their
        // original point or omitted. Never move them across a road to fit.
        int left=Math.Max(0,x-64*scale),right=Math.Min(World,x+320*scale);
        int top=Math.Max(0,y-24*scale),bottom=Math.Min(World,y+280*scale);
        var numbers=new Dictionary<Point,uint>();
        for(int cy=top>>HouseShift;cy<=bottom>>HouseShift;cy++)
        for(int cx=left>>HouseShift;cx<=right>>HouseShift;cx++){
            if(!houseCells.TryGetValue((cy<<16)+cx,out var cell))continue;
            foreach(var n in cell){
                int px=(cx<<HouseShift)+n.X,py=(cy<<HouseShift)+n.Y;
                if(px<left||px>right||py<top||py>bottom)continue;
                var at=new Point((px-x+64*scale+scale/2)/scale-64,(py-y+24*scale+scale/2)/scale-24);
                if(numbers.TryGetValue(at,out uint previous)&&previous!=n.Code)numbers[at]=uint.MaxValue;
                else numbers[at]=n.Code;
                if(numbers.Count>512)return;
            }
        }
        if(numbers.Count==0)return;
        using(var font=new FontFamily("Segoe UI"))
        using(var format=StringFormat.GenericTypographic)
        using(var halo=Stroke(Color.FromArgb(228,255,255,255),2.5f))
        using(var ink=new SolidBrush(Ink(0x515c66))){
            foreach(var pair in numbers){
                uint code=pair.Value;
                if(code==uint.MaxValue)continue;
                string name=(code/27).ToString(CultureInfo.InvariantCulture);
                if(code%27!=0)name+=(char)('A'+code%27-1);
                int px=pair.Key.X,py=pair.Key.Y;
                using(var path=new GraphicsPath())
                using(var shift=new Matrix()){
                    path.AddString(name,font,(int)FontStyle.Regular,11,Point.Empty,format);
                    var bounds=path.GetBounds();
                    var box=new RectangleF(px-bounds.Width/2,py-bounds.Height/2,bounds.Width,bounds.Height);
                    shift.Translate(box.Left-bounds.Left,box.Top-bounds.Top);
                    box.Inflate(4,3);
                    bool skip=false;
                    foreach(var other in used)if(box.IntersectsWith(other)){skip=true;break;}
                    if(skip)continue;
                    used.Add(box);
                    if(box.Left>256||box.Right<0||box.Top>256||box.Bottom<0)continue;
                    path.Transform(shift);
                    g.DrawPath(halo,path);
                    g.FillPath(ink,path);
                }
            }
        }
    }
}
