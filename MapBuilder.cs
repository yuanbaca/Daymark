using System;
using System.Drawing;
using System.IO;
using System.Collections.Generic;
using System.Security.Cryptography;
using System.Text;
using System.Threading;

// Converts public OSM features only. No planner reference, query or customer input.
internal sealed class MapBuilder
{
    // Geofabrik snapshots contain nodes in ID order. Use their high 48 bits to
    // select a range, then binary-search low 16 bits in segmented arrays.
    // This takes ~10 bytes per in-region node without reallocation spikes.
    sealed class Locations
    {
        const int Bits=16, Size=1<<Bits, Mask=Size-1;
        sealed class Range { public int Start,End; }
        sealed class Block {
            public readonly ushort[] Id=new ushort[Size];
            public readonly PointF[] XY=new PointF[Size];
        }
        readonly List<Block> blocks=new List<Block>();
        readonly Dictionary<long,Range> groups=new Dictionary<long,Range>();
        int count;
        long previous=-1;
        Range current;
        Block tail;
        public void Add(long id,PointF p) {
            if(id<=previous)throw new InvalidDataException("Use an OSM extract sorted by type and node ID.");
            if(count==80000000)throw TooLarge();
            if((id>>Bits)!=(previous>>Bits)) {
                if(groups.Count==1000000)throw TooLarge();
                groups.Add(id>>Bits,current=new Range {Start=count});
            }
            if((count&Mask)==0)blocks.Add(tail=new Block());
            tail.Id[count&Mask]=(ushort)(id&Mask);
            tail.XY[count&Mask]=p;
            previous=id;
            current.End=++count;
        }
        public bool Find(long id,out PointF p) {
            if(groups.TryGetValue(id>>Bits,out var range)) {
                int start=range.Start,end=range.End,want=(int)(id&Mask);
                while(start<end){
                    int mid=(start+end)>>1;
                    var block=blocks[mid>>Bits];
                    int value=block.Id[mid&Mask];
                    if(value==want){p=block.XY[mid&Mask];return true;}
                    if(value<want)start=mid+1;else end=mid;
                }
            }
            p=default(PointF);
            return false;
        }
    }
    readonly Locations nodes=new Locations();
    readonly BinaryWriter w;
    readonly double south,west,north,east;
    readonly string state;
    readonly CancellationToken cancel;
    int features,addresses,roads,vertices,seen;
    bool ways;
    static InvalidDataException TooLarge() => new InvalidDataException("Map too large for this version. Choose a smaller area such as a county.");
    MapBuilder(BinaryWriter output,CancellationToken token,double s,double wLon,double n,double e,string code){
        w=output;cancel=token;south=s;west=wLon;north=n;east=e;
        state=code;
    }
    static string Get(Dictionary<string,string> tags,string key){
        return tags!=null && tags.TryGetValue(key,out string s)&&s.Length<=300?s:"";
    }
    void Feature(string type,string name,PointF[] pts,int length) {
        if(++features>3000000||(vertices+=length)>30000000)throw TooLarge();
        w.Write((byte)1);
        w.Write(type);w.Write(name);w.Write(length);
        for(int i=0;i<length;i++){ w.Write(pts[i].X);w.Write(pts[i].Y); }
    }
    void Address(Dictionary<string,string> tags,PointF p) {
        var number=Get(tags,"addr:housenumber");
        var street=Get(tags,"addr:street");
        if(String.IsNullOrWhiteSpace(number)||String.IsNullOrWhiteSpace(street))return;
        // Neighboring-state points can occur along extract boundaries.
        // The map header supplies one state for every stored address.
        string code=Get(tags,"addr:state").Trim().ToUpperInvariant();
        if(code.StartsWith("US-",StringComparison.Ordinal))code=code.Substring(3);
        if(code.Length==2&&code!=state)return;
        if(++addresses>2500000)throw TooLarge();
        w.Write((byte)2);w.Write(p.X);w.Write(p.Y);
        w.Write(number);w.Write(street);w.Write(Get(tags,"addr:city"));w.Write(Get(tags,"addr:postcode"));
    }
    bool Inside(double lat,double lon) =>
        lat>=south&&lat<=north&&(west<east?lon>=west&&lon<=east:lon>=west||lon<=east);
    void Node(long id,double lat,double lon,Dictionary<string,string> tags) {
        if((++seen&65535)==0)cancel.ThrowIfCancellationRequested();
        if(ways)throw new InvalidDataException("OSM nodes must precede ways.");
        if(!Inside(lat,lon))return;
        PointF p=new PointF((float)lon,(float)lat);
        nodes.Add(id,p);
        if(tags==null)return;
        string place=Get(tags,"place");
        if(place=="city"||place=="town"||place=="village"||place=="suburb"){
            string label=Get(tags,"name");
            if(label!="")Feature(place,label,new[]{p},1);
        }
        Address(tags,p);
    }
    static string Road(string type) {
        switch(type) {
            case "motorway":case "trunk":case "primary":case "secondary":case "tertiary":
            case "motorway_link":case "trunk_link":case "primary_link":case "secondary_link":case "tertiary_link":
            case "residential":case "unclassified":case "living_street":case "road":case "service":case "pedestrian":return type;
            default:return "";
        }
    }
    // A vertex average is biased towards detailed walls. For a closed
    // outline use its area centroid, provided the resulting map point is
    // actually inside. Translate to a local origin before summing areas.
    internal static PointF AddressPoint(PointF[] pts,int count,bool closed){
        if(!closed||count<4)return LineCenter(pts,count);
        double x0=pts[0].X,y0=pts[0].Y,area=0,sx=0,sy=0;
        double lo=y0,hi=y0;
        for(int i=1;i<count;i++){
            double ax=pts[i-1].X-x0,ay=pts[i-1].Y-y0,bx=pts[i].X-x0,by=pts[i].Y-y0;
            double cross=ax*by-ay*bx;
            area+=cross;sx+=(ax+bx)*cross;sy+=(ay+by)*cross;
            lo=Math.Min(lo,pts[i].Y);hi=Math.Max(hi,pts[i].Y);
        }
        if(area!=0){
            var center=new PointF((float)(x0+sx/(3*area)),(float)(y0+sy/(3*area)));
            if(InRing(pts,count,center))return center;
        }
        // A concave building can surround an empty courtyard. Intersect a
        // horizontal line with the polygon, then use an interior interval.
        // Avoid unbounded scans of every vertex pair in detailed footprints.
        var cuts=new List<double>();
        double widest=0;
        PointF best=pts[0];
        for(int row=1;row<=7;row++){
            float y=(float)(lo+(hi-lo)*row/8);
            if(y<=lo||y>=hi)continue;
            cuts.Clear();
            for(int i=1;i<count;i++){
                var a=pts[i-1];var b=pts[i];
                if((a.Y>y)!=(b.Y>y))cuts.Add(Crossing(a,b,y));
            }
            cuts.Sort();
            for(int j=1;j<cuts.Count;j+=2){
                double width=cuts[j]-cuts[j-1];
                if(width<=widest)continue;
                float x=(float)((cuts[j]+cuts[j-1])/2);
                if(x>cuts[j-1]&&x<cuts[j]){
                    widest=width;best=new PointF(x,y);
                }
            }
        }
        // A collapsed outline at stored precision can have no interior.
        // Its first vertex is still an actual location on the footprint.
        return best;
    }
    static double Crossing(PointF a,PointF b,double y) =>
        a.X+((double)b.X-a.X)*(y-a.Y)/((double)b.Y-a.Y);
    static bool InRing(PointF[] pts,int count,PointF p){
        bool inside=false;
        for(int i=1;i<count;i++){
            var a=pts[i-1];var b=pts[i];
            if((a.Y>p.Y)!=(b.Y>p.Y)&&Crossing(a,b,p.Y)>p.X)inside=!inside;
        }
        return inside;
    }
    static double Segment(PointF a,PointF b,double scale){
        double dx=(b.X-a.X)*scale,dy=b.Y-a.Y;
        return Math.Sqrt(dx*dx+dy*dy);
    }
    static PointF LineCenter(PointF[] pts,int count){
        double scale=Math.Cos(pts[0].Y*Math.PI/180),length=0;
        for(int i=1;i<count;i++)length+=Segment(pts[i-1],pts[i],scale);
        double remain=length/2;
        for(int i=1;i<count;i++){
            var a=pts[i-1];var b=pts[i];
            double segment=Segment(a,b,scale);
            if(segment>0&&remain<=segment){
                double t=remain/segment;
                return new PointF((float)(a.X+(b.X-a.X)*t),(float)(a.Y+(b.Y-a.Y)*t));
            }
            remain-=segment;
        }
        return pts[0];
    }
    void Way(long[] ids,Dictionary<string,string> tags,Pbf.Position[] locations) {
        if((++seen&16383)==0)cancel.ThrowIfCancellationRequested();
        ways=true;
        if(tags==null||ids.Length<2||ids.Length>20000)return;
        string kind=Road(Get(tags,"highway"));
        bool road=kind.Length>0,closed=ids[0]==ids[ids.Length-1],address=tags.ContainsKey("addr:housenumber");
        if(!road&&closed){
            if(Get(tags,"natural")=="water"||Get(tags,"landuse")=="reservoir")kind="water";
            else if(Get(tags,"leisure")=="park"||Get(tags,"leisure")=="nature_reserve"||Get(tags,"landuse")=="forest")kind="park";
        }
        if(kind==""&&!address)return;
        string name=Get(tags,"name");
        if(name=="")name=Get(tags,"ref");
        PointF[] pts=null;
        int count=0;
        // Keep in-bounds stretches of roads. Missing nodes break the line,
        // never bridge an area outside the selection or the international date line.
        for(int i=0;i<ids.Length;i++){
            bool found=nodes.Find(ids[i],out var p);
            if(!found&&locations!=null){
                var embedded=locations[i];
                found=Inside(embedded.Lat,embedded.Lon);
                if(found)p=new PointF((float)embedded.Lon,(float)embedded.Lat);
            }
            if(!found||(count>0&&Math.Abs(pts[count-1].X-p.X)>180)){
                if(!road)return;
                if(count>=2){Feature(kind,name,pts,count);roads++;}
                count=0;address=false;
                if(!found)continue;
            }
            if(pts==null)pts=new PointF[ids.Length];
            pts[count++]=p;
        }
        if(count<2)return;
        if(kind!=""){
            Feature(kind,name,pts,count);
            if(road)roads++;
        }
        if(address)Address(tags,AddressPoint(pts,count,closed));
    }
    public static string Build(string source,string output,Action<int> progress,CancellationToken cancel,
        string regionLabel,string stateCode,double south,double west,double north,double east)
    {
        if(String.IsNullOrWhiteSpace(regionLabel)||regionLabel.Length>180||Array.Exists(regionLabel.ToCharArray(),char.IsControl)||
            stateCode==null||stateCode.Length!=2||stateCode[0]<'A'||stateCode[0]>'Z'||stateCode[1]<'A'||stateCode[1]>'Z'||
            !(south>=-90&&north<=90&&south<north&&Math.Abs(west)<=180&&Math.Abs(east)<=180&&west!=east))
            throw new InvalidDataException("Choose a valid map region.");
        cancel.ThrowIfCancellationRequested();
        using(var ms=new FileStream(output,FileMode.CreateNew,FileAccess.ReadWrite,FileShare.None,1<<17))
        using(var writer=new BinaryWriter(ms,Encoding.UTF8,true))
        {
            writer.Write("Daymark Region 2");
            writer.Write(new byte[32]);
            long start=ms.Position;
            writer.Write(DateTime.UtcNow.Ticks);
            writer.Write(regionLabel);writer.Write(stateCode);
            writer.Write(south);writer.Write(west);writer.Write(north);writer.Write(east);
            var b=new MapBuilder(writer,cancel,south,west,north,east,stateCode);
            Pbf.ReadLocated(source,b.Node,b.Way,i=>{
                cancel.ThrowIfCancellationRequested();
                if(ms.Length>450000000)throw TooLarge();
                if(i<100)progress?.Invoke(i);
            });
            cancel.ThrowIfCancellationRequested();
            // Small rural areas can lack mapped house numbers entirely.
            if(b.roads<2)throw new InvalidDataException("The extract has too few roads in the selected area.");
            writer.Write((byte)0);
            writer.Flush();
            if(ms.Length>450000000)throw TooLarge();
            ms.Position=start;
            byte[] digest;
            using(var sha=SHA256.Create())digest=sha.ComputeHash(ms);
            cancel.ThrowIfCancellationRequested();
            ms.Position=start-32;
            writer.Write(digest);writer.Flush();ms.Flush(true);
            progress?.Invoke(100);
            return b.features.ToString("N0")+" features, "+b.roads.ToString("N0")+" road sections, "+b.addresses.ToString("N0")+" address points";
        }
    }
}
