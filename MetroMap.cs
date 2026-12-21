using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;

// Read-only public data. The planner does not write or cache client lookups.
internal sealed class MetroMap {
    internal readonly Roads Streets=new Roads();
    internal readonly AddressIndex Addresses;
    internal int features,points;
    internal DateTime built;
    public readonly string regionLabel,stateCode;
    public readonly double south,west,north,east;
    internal double? focusLat,focusLon;

    struct StreetSample
    {
        public string Name;
        public double Lat,Lon;
    }
    // A single middle vertex may be miles from the requested section of a
    // road. Add bounded hints along its actual segments, even on older maps.
    // Preserve the first pass for middle points so long ways cannot crowd out
    // other streets of the same name. These are only street-level hints.
    static void SampleStreet(List<StreetSample> extra,string name,PointF[] points) {
        const int limit=250000;
        if(extra.Count>=limit)return;
        double longitudeScale=111.32*Math.Cos(points[0].Y*Math.PI/180);
        double Length(int i){
            double dx=(points[i].X-points[i-1].X)*longitudeScale;
            double dy=(points[i].Y-points[i-1].Y)*111.32;
            return Math.Sqrt(dx*dx+dy*dy);
        }
        double total=0;
        for(int i=1;i<points.Length;i++)total+=Length(i);
        if(total<.4)return;
        int steps=Math.Min(46,(int)Math.Ceiling(total/.4));
        double before=0;int part=0;
        for(int i=1;i<points.Length&&part<=steps;i++){
            double segment=Length(i);
            if(segment<=0)continue;
            var a=points[i-1];var b=points[i];
            while(part<=steps&&total*part/steps<=before+segment+1e-9){
                double t=Math.Max(0,Math.Min(1,(total*part/steps-before)/segment));
                extra.Add(new StreetSample { Name=name,Lat=a.Y+(b.Y-a.Y)*t,Lon=a.X+(b.X-a.X)*t });
                if(extra.Count>=limit)return;
                part++;
            }
            before+=segment;
        }
    }
    PointF Coord(BinaryReader r) {
        float x=r.ReadSingle(),y=r.ReadSingle();
        // Stored as floats, so compare against bounds rounded to that precision.
        bool inside=west<east ? x>=(float)west&&x<=(float)east : x>=(float)west||x<=(float)east;
        if(!(inside&&Math.Abs(x)<=180&&y>=(float)south&&y<=(float)north))throw new InvalidDataException();
        return new PointF(x,y);
    }
    static readonly UTF8Encoding Utf8=new UTF8Encoding(false,true);
    static string ReadName(BinaryReader r,byte[] buffer) {
        // BinaryWriter uses a variable-length byte count. Check it before
        // allocating strings from an untrusted or interrupted map file.
        int n=r.ReadByte();
        if(n>=128)n=(n&127)|(r.ReadByte()<<7);
        if(n>buffer.Length)throw new InvalidDataException();
        for(int pos=0;pos<n;){
            int read=r.Read(buffer,pos,n-pos);
            if(read<1)throw new InvalidDataException();
            pos+=read;
        }
        string s=Utf8.GetString(buffer,0,n);
        if(s.Length>300)throw new InvalidDataException();
        return s;
    }
    public MetroMap(string path) {
        using(var fs=new FileStream(path,FileMode.Open,FileAccess.Read,FileShare.Read|FileShare.Delete,1<<17))
        using(var r=new BinaryReader(fs,Utf8)) {
            byte[] text=new byte[1200];
            if(fs.Length>450000000||fs.Length<64)throw new InvalidDataException();
            string format=ReadName(r,text);
            if(format!="Daymark Region 2")throw new InvalidDataException("This map format is unsupported.");
            var digest=r.ReadBytes(32);
            var offset=fs.Position;
            using(var sha=SHA256.Create())if(!sha.ComputeHash(fs).SequenceEqual(digest))throw new InvalidDataException("The local map is incomplete.");
            fs.Position=offset;
            built=new DateTime(r.ReadInt64(),DateTimeKind.Utc);
            regionLabel=ReadName(r,text);stateCode=ReadName(r,text);
            south=r.ReadDouble();west=r.ReadDouble();north=r.ReadDouble();east=r.ReadDouble();
            if(String.IsNullOrWhiteSpace(regionLabel)||regionLabel.Length>180||regionLabel.Any(char.IsControl)||
                stateCode.Length!=2||stateCode.Any(c=>c<'A'||c>'Z')||
                !(south>=-90&&north<=90&&south<north&&Math.Abs(west)<=180&&Math.Abs(east)<=180&&west!=east))
                throw new InvalidDataException("Invalid map region.");
            Addresses=new AddressIndex(stateCode);
            var names=new Dictionary<string,string>(StringComparer.Ordinal);
            var extra=new List<StreetSample>();
            int vertices=0;
            double best=double.MaxValue,cy=(north+south)/2,cx=(west+east+(west>east?360:0))/2;
            // Anchor the preview to a public road near the middle, even on islands.
            while(true){
                int kind=r.ReadByte();
                if(kind==0)break;
                if(kind==1){
                    string type=ReadName(r,text),name=ReadName(r,text);
                    if(names.TryGetValue(name,out var same))name=same;else if(names.Count<500000)names.Add(name,name);
                    int n=r.ReadInt32();
                    if(n<1||n>20000||(vertices+=n)>30000000||++features>3000000)throw new InvalidDataException();
                    var coords=new PointF[n];
                    for(int i=0;i<n;i++)coords[i]=Coord(r);
                    Streets.Add(type,name,coords);
                    if(name!=""&&n>1&&type!="water"&&type!="park"){
                        var p=coords[(n-1)/2];var q=coords[n/2];
                        Addresses.AddStreet(((double)p.Y+q.Y)*.5,((double)p.X+q.X)*.5,name);
                        SampleStreet(extra,name,coords);
                        double dy=cy-p.Y,dx=Math.Abs(cx-p.X);
                        dx=Math.Min(dx,360-dx);
                        double err=dx*dx+dy*dy;
                        if(err<best){best=err;focusLat=p.Y;focusLon=p.X;}
                    }
                } else if(kind==2){
                    if(++points>2500000)throw new InvalidDataException();
                    var p=Coord(r);
                    string number=ReadName(r,text),street=ReadName(r,text);
                    Addresses.Add(p.Y,p.X,number,street,ReadName(r,text),ReadName(r,text));
                    if(!String.IsNullOrWhiteSpace(street))Streets.AddHouseNumber(p,number);
                } else throw new InvalidDataException();
            }
            if(fs.Position!=fs.Length||features<2)throw new InvalidDataException();
            foreach(var sample in extra)Addresses.AddStreet(sample.Lat,sample.Lon,sample.Name);
        }
    }
}
