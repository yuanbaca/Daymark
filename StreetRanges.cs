using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Text;
using System.Threading;

// County TIGER/Line ADDRFEAT only. No extraction, network calls or query state.
// The consumer stages results until the whole archive has passed validation.
internal static class StreetRanges
{
    const int MiB = 1024 * 1024, MaxRows = 2000000, MaxVertices = 12000000;
    const int MaxShapeVertices = 65536;
    static InvalidDataException Bad() => new InvalidDataException(
        "This is not a complete 2025 Census street-range file for the selected county. Choose the original county ZIP.");

    internal sealed class Segment
    {
        public readonly string Name, Zip;
        public readonly int From, To;
        readonly int parity; // -1 both, 0 even, 1 odd
        readonly double[] xy;
        readonly double length;

        internal Segment(string name, string zip, int from, int to, int parity, double[] points, double distance)
        {
            Name=name; Zip=zip; From=from; To=to; this.parity=parity;
            xy=points; length=distance;
        }

        internal bool Intersects(double south,double west,double north,double east)
        {
            if(!Valid(west,south) || !Valid(east,north) || south>north)return false;
            if(west>east)east+=360;
            double center=(west+east)*.5;
            if(xy.Length==2) {
                double x=center+Math.IEEERemainder(xy[0]-center,360);
                return x>=west && x<=east && xy[1]>=south && xy[1]<=north;
            }
            for(int i=2;i<xy.Length;i+=2) {
                double y=xy[i-1],dy=xy[i+1]-y;
                if((y<south && xy[i+1]<south)||(y>north && xy[i+1]>north))continue;
                // Put the midpoint in the copy of the world nearest the box.
                // Clip to the latitude band, then compare longitude intervals.
                double dx=LongitudeStep(xy,i);
                double low=0,high=1;
                if(dy!=0) {
                    double a=(south-y)/dy,b=(north-y)/dy;
                    low=Math.Max(0,Math.Min(a,b));
                    high=Math.Min(1,Math.Max(a,b));
                }
                double middle=xy[i-2]+dx*(low+high)*.5;
                if(Math.Abs(Math.IEEERemainder(middle-center,360))<=
                    (east-west+Math.Abs(dx)*(high-low))*.5+1e-12)return true;
            }
            return false;
        }

        // Estimate on the road centerline. Addresses are not evenly spaced in
        // reality. This is never an entrance or a verified building position.
        public bool TryPoint(int number, out double lat, out double lon)
        {
            lat=lon=0;
            if (number < Math.Min(From,To) || number > Math.Max(From,To) ||
                (parity >= 0 && (number & 1) != parity)) return false;
            double fraction = From==To ? .5 : (double)(number-From)/(To-From);
            double remaining=length*fraction;
            for(int i=2;i<xy.Length;i+=2) {
                double leg=Length(xy,i);
                if(leg>0 && remaining<=leg) {
                    double t=remaining/leg;
                    lat=xy[i-1]+t*(xy[i+1]-xy[i-1]);
                    lon=Math.IEEERemainder(xy[i-2]+t*LongitudeStep(xy,i),360);
                    return true;
                }
                remaining-=leg;
            }
            lon=xy[xy.Length-2]; lat=xy[xy.Length-1];
            return true;
        }
    }
    static double LongitudeStep(double[] xy,int i) => Math.IEEERemainder(xy[i]-xy[i-2],360);
    static double Length(double[] xy, int i)
    {
        double x=LongitudeStep(xy,i)*Math.Cos((xy[i+1]+xy[i-1])*Math.PI/360.0);
        double y=xy[i+1]-xy[i-1];
        return Math.Sqrt(x*x+y*y);
    }
    static int Big(byte[] b,int at) =>
        (b[at]<<24) | (b[at+1]<<16) | (b[at+2]<<8) | b[at+3];
    static int Int(byte[] b,int at) => BitConverter.ToInt32(b,at);
    static void Fill(Stream stream,byte[] buffer,int size)
    {
        for(int offset=0;offset<size;) {
            int n=stream.Read(buffer,offset,size-offset);
            if(n<=0)throw Bad();
            offset+=n;
        }
    }

    // Bound the central directory before ZipArchive materializes its entries.
    // Standard county files fit ordinary non-spanned ZIP32.
    static void CheckDirectory(Stream stream)
    {
        if(stream.Length<22 || stream.Length>256L*MiB)throw Bad();
        int size=(int)Math.Min(stream.Length,65535+22);
        var end=new byte[size]; stream.Position=stream.Length-size; Fill(stream,end,size);
        stream.Position=0;
        for(int i=size-22;i>=0;i--) {
            if(Int(end,i)!=0x06054b50 || i+22+BitConverter.ToUInt16(end,i+20)!=size)continue;
            int files=BitConverter.ToUInt16(end,i+10);
            int bytes=Int(end,i+12),offset=Int(end,i+16);
            if(Int(end,i+4)!=0 || files<2 || files>32 || files!=BitConverter.ToUInt16(end,i+8)
                || bytes<files*46 || bytes>65536 || offset<0 || (long)offset+bytes!=stream.Length-size+i)throw Bad();
            return;
        }
        throw Bad();
    }

    public static int Read(string path, string countyId, Action<Segment> accept, CancellationToken token)
    {
        token.ThrowIfCancellationRequested();
        if(accept==null)throw new ArgumentNullException(nameof(accept));
        if(countyId==null || countyId.Length!=5)throw Bad();
        foreach(char c in countyId)if(c<'0'||c>'9')throw Bad();
        if(string.IsNullOrWhiteSpace(path) || path.StartsWith(@"\\",StringComparison.Ordinal) ||
            path.StartsWith("//",StringComparison.Ordinal))throw Bad();
        string local=Path.GetFullPath(path);
        if(local.Length<3 || local[1]!=':' || local.IndexOf(':',2)>=0 ||
            new DriveInfo(Path.GetPathRoot(local)).DriveType==DriveType.Network)throw Bad();
        using(var file=new FileStream(local,FileMode.Open,FileAccess.Read,FileShare.Read)) {
            CheckDirectory(file);
            using(var zip=new ZipArchive(file,ZipArchiveMode.Read)) {
                string stem="tl_2025_"+countyId+"_addrfeat";
                ZipArchiveEntry shapes=null,records=null;
                if(zip.Entries.Count>32)throw Bad();
                foreach(var entry in zip.Entries) {
                    if(!entry.FullName.StartsWith(stem+".",StringComparison.OrdinalIgnoreCase) ||
                       entry.FullName.Length>100 || entry.Length<0 || entry.Length>512L*MiB)throw Bad();
                    switch(entry.FullName.Substring(stem.Length).ToLowerInvariant()) {
                        case ".shp": if(shapes!=null)throw Bad(); shapes=entry; break;
                        case ".dbf": if(records!=null)throw Bad(); records=entry; break;
                        // Standard sidecars are neither parsed nor extracted.
                        case ".shx": case ".prj": case ".cpg": case ".shp.iso.xml": case ".shp.ea.iso.xml":
                        case ".shp.xml": case ".dbf.xml": case ".xml": case ".qix": case ".sbn": case ".sbx": break;
                        default: throw Bad();
                    }
                }
                if(shapes==null || records==null || shapes.Length<100 || records.Length<65)throw Bad();
                using(var geometry=new BufferedStream(shapes.Open(),65536))
                using(var data=new BufferedStream(records.Open(),65536)) {
                    return ReadRows(geometry,shapes.Length,data,records.Length,accept,token);
                }
            }
        }
    }

    struct Column
    {
        public int Start, Width;
        public string Text(byte[] row)
        {
            int n=Width;
            while(n>0 && row[Start+n-1]==32)n--;
            return Encoding.UTF8.GetString(row,Start,n).Trim();
        }
        public int Number(byte[] row)
        {
            int n=0,i=Start,end=Start+Width;
            while(i<end && row[i]==32)i++;
            while(end>i && row[end-1]==32)end--;
            if(i==end || end-i>8)return -1;
            for(;i<end;i++){
                int digit=row[i]-'0';
                if(digit<0 || digit>9)return -1;
                n=n*10+digit;
            }
            return n;
        }
        public static Column Get(Dictionary<string,Column> fields,string name,int max)
        {
            Column field;
            if(!fields.TryGetValue(name,out field)||field.Width>max)throw Bad();
            return field;
        }
    }
    sealed class Side
    {
        readonly Column from,to,zip,parity;
        public Side(Dictionary<string,Column> fields,string key)
        {
            from=Column.Get(fields,key+"FROMHN",12);
            to=Column.Get(fields,key+"TOHN",12);
            zip=Column.Get(fields,"ZIP"+key,5);
            parity=Column.Get(fields,"PARITY"+key,1);
        }
        public int Emit(byte[] row,string name,double[] coords,double length,Action<Segment> accept,Dictionary<int,string> zips)
        {
            int a=from.Number(row),b=to.Number(row);
            int postcode=zip.Number(row);
            if(a<=0 || b<=0 || zip.Width!=5 || postcode<=0)return 0;
            for(int i=zip.Start;i<zip.Start+5;i++)if(row[i]<'0'||row[i]>'9')return 0;
            int step;
            switch((char)row[parity.Start]) {
                case 'E': step=0; break;
                case 'O': step=1; break;
                case 'B': step=-1; break;
                case 'U': case ' ': step=((a&1)==(b&1))?(a&1):-1;break;
                default:return 0;
            }
            if(step>=0 && ((a&1)!=step || (b&1)!=step))return 0;
            string postal;
            if(!zips.TryGetValue(postcode,out postal))
                zips[postcode]=postal=Encoding.ASCII.GetString(row,zip.Start,5);
            accept(new Segment(name,postal,a,b,step,coords,length));
            return 1;
        }
    }

    static int ReadRows(Stream shp,long shapeBytes,Stream dbf,long dbfBytes,Action<Segment> accept,CancellationToken token)
    {
        var header=new byte[100];
        Fill(shp,header,100);
        if(Big(header,0)!=9994 || Big(header,24)*2L!=shapeBytes ||
           Int(header,28)!=1000 || Int(header,32)!=3)throw Bad();
        CheckBounds(header,36);

        Fill(dbf,header,32);
        int rows=Int(header,4),prefix=BitConverter.ToUInt16(header,8),width=BitConverter.ToUInt16(header,10);
        long tail=dbfBytes-prefix-(long)rows*width;
        if(header[0]!=3 || rows<0 || rows>MaxRows || prefix<65 || prefix>8193 || (prefix-33)%32!=0 ||
           width<2 || width>4096 || tail<0 || tail>1 || shapeBytes<100+12L*rows)throw Bad();
        var fields=new Dictionary<string,Column>(StringComparer.OrdinalIgnoreCase);
        int offset=1;
        for(int i=0;i<(prefix-33)/32;i++) {
            Fill(dbf,header,32);
            int n=0;while(n<11 && header[n]!=0)n++;
            string field=Encoding.ASCII.GetString(header,0,n).Trim();
            if(n==0 || header[16]==0 || fields.ContainsKey(field))throw Bad();
            if(header[11]=='C')fields.Add(field,new Column{Start=offset,Width=header[16]});
            offset+=header[16];
        }
        if(offset!=width || dbf.ReadByte()!=13)throw Bad();
        var road=Column.Get(fields,"FULLNAME",100);
        var left=new Side(fields,"L");
        var right=new Side(fields,"R");
        // These pools last only for this public county archive.
        var zips=new Dictionary<int,string>();
        var names=new Dictionary<string,string>(StringComparer.Ordinal);

        byte[] row=new byte[width],payload=new byte[1024];
        long used=100;
        int emitted=0,totalPoints=0;
        for(int record=1;record<=rows;record++) {
            token.ThrowIfCancellationRequested();
            Fill(dbf,row,width);
            if(row[0]!=' ' && row[0]!='*')throw Bad();
            Fill(shp,header,8);
            long bytes=Big(header,4)*2L;
            used+=8+bytes;
            if(Big(header,0)!=record || bytes<4 || bytes>44+20*MaxShapeVertices || used>shapeBytes)throw Bad();
            if(bytes>payload.Length)Array.Resize(ref payload,Math.Max(2*payload.Length,(int)bytes));
            Fill(shp,payload,(int)bytes);
            int type=Int(payload,0);
            if(type==0 && bytes==4)continue;
            if(type!=3 || bytes<64)throw Bad();
            CheckBounds(payload,4);
            int parts=Int(payload,36),points=Int(payload,40);
            if(parts<1 || points<parts || points>MaxShapeVertices ||
               bytes!=44+4*parts+16*points || Int(payload,44)!=0)throw Bad();
            totalPoints+=points;
            if(totalPoints>MaxVertices)throw Bad();
            for(int part=1;part<parts;part++) {
                int pos=Int(payload,44+4*part);
                if(pos<=Int(payload,40+4*part) || pos>=points)throw Bad();
            }
            // Don't bridge disjoint parts or assign a deleted record's shape
            // to the next live address range.
            if(parts!=1 || row[0]=='*')continue;
            string name=road.Text(row);
            if(string.IsNullOrWhiteSpace(name) || name.IndexOf('\uFFFD')>=0)continue;
            bool clean=true;foreach(char c in name)if(char.IsControl(c)){clean=false;break;}
            if(!clean)continue;
            double[] coords=new double[2*points];
            Buffer.BlockCopy(payload,48,coords,0,16*points);
            double length=0;
            for(int i=0;i<coords.Length;i+=2) {
                if(!Valid(coords[i],coords[i+1]))throw Bad();
                if(i!=0)length+=Length(coords,i);
            }
            string shared;
            if(names.TryGetValue(name,out shared))name=shared;
            else if(names.Count<100000)names.Add(name,name);
            emitted+=left.Emit(row,name,coords,length,accept,zips);
            emitted+=right.Emit(row,name,coords,length,accept,zips);
        }
        token.ThrowIfCancellationRequested();
        if(used!=shapeBytes || shp.ReadByte()!=-1 || (tail==1 && dbf.ReadByte()!=26) || dbf.ReadByte()!=-1)throw Bad();
        return emitted;
    }
    static bool Valid(double x,double y) => Math.Abs(x)<=180 && Math.Abs(y)<=90;
    static void CheckBounds(byte[] bytes,int offset)
    {
        double west=BitConverter.ToDouble(bytes,offset),south=BitConverter.ToDouble(bytes,offset+8);
        double east=BitConverter.ToDouble(bytes,offset+16),north=BitConverter.ToDouble(bytes,offset+24);
        if(!Valid(west,south) || !Valid(east,north) || west>east || south>north)throw Bad();
    }
}
