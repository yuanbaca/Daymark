using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Text;

// Streaming OSM PBF reader for current (non-history) regional snapshots.
// https://wiki.openstreetmap.org/wiki/PBF_Format
internal static class Pbf
{
    const int MaxBlock = 32 * 1024 * 1024;
    static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);
    static InvalidDataException Bad() => new InvalidDataException("Invalid or incomplete OpenStreetMap extract.");

    // A slice never reads past its own protobuf message, even when the
    // underlying array is a larger buffer reused by the next file block.
    struct Slice
    {
        public readonly byte[] Data;
        public int At;
        public readonly int End;
        public Slice(byte[] data, int offset, int count) { Data=data; At=offset; End=offset+count; }
        public int Left => End-At;
        public ulong UInt()
        {
            ulong v=0;
            for (int shift=0; shift<=63; shift+=7) {
                if (At==End) throw Bad();
                byte b=Data[At++];
                if (shift==63 && b>1) throw Bad();
                v |= (ulong)(b & 127) << shift;
                if (b<128) return v;
            }
            throw Bad();
        }
        public int Small()
        {
            ulong n=UInt();
            if (n>int.MaxValue) throw Bad();
            return (int)n;
        }
        public uint Field()
        {
            ulong key=UInt();
            if (key<8 || key>uint.MaxValue) throw Bad();
            return (uint)key;
        }
        Slice Take(int n)
        {
            if (n>Left) throw Bad();
            var part=new Slice(Data,At,n);
            At+=n;
            return part;
        }
        public Slice Bytes() => Take(Small());
        public string Text()
        {
            var text=Bytes();
            if (text.Left>65535) throw Bad();
            return Utf8.GetString(Data,text.At,text.Left);
        }
        public Slice Numbers(uint field)
        {
            if ((field&7)==2) return Bytes();
            int start=At;
            UInt();
            return new Slice(Data,start,At-start);
        }
        public void Skip(uint field, int depth=0)
        {
            switch (field & 7) {
                case 0: UInt(); return;
                case 1: Take(8); return;
                case 2: Bytes(); return;
                case 3:
                    if (depth>=16) throw Bad();
                    for (;;) {
                        uint child=Field();
                        if ((child&7)==4) {
                            if ((field>>3)!=(child>>3)) throw Bad();
                            return;
                        }
                        Skip(child,depth+1);
                    }
                case 5: Take(4); return;
                default: throw Bad();
            }
        }
    }

    // Usually a single packed slice. Protobuf also allows repeated chunks
    // and individual unpacked values, even interleaved with other fields.
    struct Vector
    {
        Slice current;
        Queue<Slice> rest;
        public bool More => current.Left!=0;
        public void Append(Slice data)
        {
            if (data.Left==0) return;
            if (!More) { current=data; return; }
            if (rest==null) rest=new Queue<Slice>();
            if (rest.Count>=65536) throw Bad();
            rest.Enqueue(data);
        }
        public ulong Next()
        {
            ulong n=current.UInt();
            if (!More && rest!=null && rest.Count>0) current=rest.Dequeue();
            return n;
        }
        public long Delta(long prev) => checked(prev + Signed(Next()));
    }
    static long Signed(ulong n) => (long)(n>>1) ^ -(long)(n&1);

    static void Fill(Stream input, byte[] buffer, int count)
    {
        int p=0;
        while (p<count) {
            int n=input.Read(buffer,p,count-p);
            if (n==0) throw Bad();
            p+=n;
        }
    }
    static uint BigEndian(byte[] b, int i) =>
        ((uint)b[i]<<24) | ((uint)b[i+1]<<16) | ((uint)b[i+2]<<8) | b[i+3];

    // Framework DeflateStream expects a raw stream. Check the surrounding
    // RFC 1950 header, declared length and Adler-32 trailer ourselves.
    static Slice Inflate(Slice z, int length, ref byte[] output)
    {
        byte[] b=z.Data;
        int i=z.At;
        if (z.Left<8 || length<=0 || length>=MaxBlock || (b[i]&15)!=8 || b[i]>120 ||
            (b[i+1]&32)!=0 || ((b[i]<<8)+b[i+1])%31!=0) throw Bad();
        if (output.Length<length) output=new byte[Math.Min(MaxBlock,2*length)];
        using (var raw=new MemoryStream(b,i+2,z.Left-6,false))
        using (var d=new DeflateStream(raw,CompressionMode.Decompress)) {
            Fill(d,output,length);
            if (d.ReadByte()!=-1) throw Bad();
        }
        uint s1=1, s2=0;
        for (int p=0; p<length;) {
            int end=Math.Min(length,p+5552);
            while (p<end) { s1+=output[p++]; s2+=s1; }
            s1%=65521; s2%=65521;
        }
        if ((s2<<16 | s1)!=BigEndian(b,z.End-4)) throw Bad();
        return new Slice(output,0,length);
    }
    static Slice Unpack(Slice blob, ref byte[] output)
    {
        int length=-1;
        Slice data=default;
        bool compressed=false;
        while (blob.Left>0) {
            uint f=blob.Field();
            switch (f) {
                case 10: case 26:
                    if (data.Data!=null) throw Bad();
                    data=blob.Bytes(); compressed=f==26;
                    break;
                case 16: length=blob.Small(); break;
                default: blob.Skip(f); break;
            }
        }
        if (data.Data==null) throw new InvalidDataException("Use a raw or zlib-compressed .osm.pbf extract.");
        if (compressed) return Inflate(data,length,ref output);
        if (data.Left>=MaxBlock || (length!=-1 && length!=data.Left)) throw Bad();
        return data;
    }
    static void Header(Slice data)
    {
        bool schema=false;
        while (data.Left>0) {
            uint f=data.Field();
            if (f!=34) { data.Skip(f); continue; }
            string required=data.Text();
            if (required=="OsmSchema-V0.6") schema=true;
            else if (required!="DenseNodes" && required!="LocationsOnWays" && required!="Sort.Type_then_ID")
                throw new InvalidDataException("Unsupported required OSM feature: "+required.Substring(0,Math.Min(100,required.Length)));
        }
        if (!schema) throw Bad();
    }

    internal struct Position
    {
        public double Lat,Lon;
    }
    public static void Read(string path, Action<long,double,double,Dictionary<string,string>> node,
        Action<long[],Dictionary<string,string>> way, Action<int> percent)
    {
        Action<long[],Dictionary<string,string>,Position[]> receive=null;
        if(way!=null)receive=(ids,tags,locations)=>way(ids,tags);
        ReadLocated(path,node,receive,percent);
    }
    internal static void ReadLocated(string path, Action<long,double,double,Dictionary<string,string>> node,
        Action<long[],Dictionary<string,string>,Position[]> way, Action<int> percent)
    {
        var parser=new Block { Node=node, Way=way };
        byte[] input=new byte[65536], output=new byte[0];
        bool header=false, data=false;
        int last=0, blocks=0;
        long expanded=0;
        percent?.Invoke(0);
        using (var file=new FileStream(path,FileMode.Open,FileAccess.Read,FileShare.Read,131072,FileOptions.SequentialScan)) {
            while (file.Position<file.Length) {
                if (++blocks>200000) throw Bad();
                Fill(file,input,4);
                uint n=BigEndian(input,0);
                if (n==0 || n>=65536) throw Bad();
                Fill(file,input,(int)n);
                var h=new Slice(input,0,(int)n);
                string type=null;
                int size=0;
                while (h.Left>0) {
                    uint f=h.Field();
                    if (f==10) type=h.Text();
                    else if (f==24) size=h.Small();
                    else h.Skip(f);
                }
                if (string.IsNullOrEmpty(type) || size<=0 || size>MaxBlock+65536 || size>file.Length-file.Position) throw Bad();
                if (type!="OSMHeader" && type!="OSMData") { file.Position+=size; continue; }
                if (input.Length<size) input=new byte[Math.Min(MaxBlock+65536,2*size)];
                Fill(file,input,size);
                var block=Unpack(new Slice(input,0,size),ref output);
                expanded+=block.Left;
                if (expanded>8L*1024*1024*1024) throw Bad();
                if (type=="OSMHeader") {
                    if (header) throw Bad();
                    Header(block);
                    header=true;
                } else {
                    if (!header) throw Bad();
                    parser.Parse(block);
                    data=true;
                }
                int value=(int)(100*file.Position/file.Length);
                if (value!=last && value<100) percent?.Invoke(last=value);
            }
        }
        if (!header || !data) throw Bad();
        percent?.Invoke(100);
    }

    sealed class Block
    {
        public Action<long,double,double,Dictionary<string,string>> Node;
        public Action<long[],Dictionary<string,string>,Position[]> Way;
        readonly List<string> strings=new List<string>();
        readonly List<long> refs=new List<long>();
        long latOffset, lonOffset;
        int scale;
        public void Parse(Slice data)
        {
            // Groups may precede their string table or coordinate metadata.
            Slice fields=data;
            scale=100; latOffset=lonOffset=0; strings.Clear();
            while (fields.Left>0) {
                uint f=fields.Field();
                switch (f) {
                    case 10:
                        var table=fields.Bytes();
                        while (table.Left>0) {
                            uint field=table.Field();
                            if (field==10) {
                                if (strings.Count>=1000000) throw Bad();
                                strings.Add(table.Text());
                            } else table.Skip(field);
                        }
                        break;
                    case 136: scale=fields.Small(); break;
                    case 152: latOffset=unchecked((long)fields.UInt()); break;
                    case 160: lonOffset=unchecked((long)fields.UInt()); break;
                    default: fields.Skip(f); break;
                }
            }
            if (scale<=0 || strings.Count==0 || strings[0]!="") throw Bad();
            while (data.Left>0) {
                uint f=data.Field();
                if (f!=18) { data.Skip(f); continue; }
                var group=data.Bytes();
                while (group.Left>0) {
                    uint field=group.Field();
                    if (field==10 && Node!=null) Entity(group.Bytes(),false);
                    else if (field==18 && Node!=null) Dense(group.Bytes());
                    else if (field==26 && Way!=null) Entity(group.Bytes(),true);
                    else group.Skip(field);
                }
            }
        }
        void Tag(ref Dictionary<string,string> tags, ulong key, ulong val)
        {
            if (key==0 || key>=(ulong)strings.Count || val>=(ulong)strings.Count) throw Bad();
            if (tags==null) tags=new Dictionary<string,string>(StringComparer.Ordinal);
            if (tags.Count>=4096) throw Bad();
            tags[strings[(int)key]]=strings[(int)val];
        }
        Position Coordinates(long x, long y)
        {
            long a=checked(latOffset+scale*x), b=checked(lonOffset+scale*y);
            if (a < -90000000000L || a>90000000000L || b < -180000000000L || b>180000000000L) throw Bad();
            return new Position {Lat=a*1e-9,Lon=b*1e-9};
        }
        void Point(long id, long x, long y, Dictionary<string,string> tags)
        {
            var p=Coordinates(x,y);
            Node(id,p.Lat,p.Lon,tags);
        }
        void Dense(Slice fields)
        {
            Vector ids=default, lats=default, lons=default, kv=default;
            while (fields.Left>0) {
                uint f=fields.Field();
                switch (f) {
                    case 8: case 10: ids.Append(fields.Numbers(f)); break;
                    case 64: case 66: lats.Append(fields.Numbers(f)); break;
                    case 72: case 74: lons.Append(fields.Numbers(f)); break;
                    case 80: case 82: kv.Append(fields.Numbers(f)); break;
                    default: fields.Skip(f); break;
                }
            }
            long id=0,lat=0,lon=0;
            bool tagged=kv.More;
            while (ids.More) {
                id=ids.Delta(id); lat=lats.Delta(lat); lon=lons.Delta(lon);
                Dictionary<string,string> tags=null;
                if (tagged) {
                    ulong key;
                    while ((key=kv.Next())!=0) Tag(ref tags,key,kv.Next());
                }
                Point(id,lat,lon,tags);
            }
            if (lats.More || lons.More || kv.More) throw Bad();
        }
        void Entity(Slice fields, bool isWay)
        {
            Vector keys=default, vals=default, nodes=default, lats=default, lons=default;
            long id=0,lat=0,lon=0;
            int seen=0;
            while (fields.Left>0) {
                uint f=fields.Field();
                switch (f) {
                    case 8: id=Signed(fields.UInt()); seen|=1; break; // Way ID ignored.
                    case 16: case 18: keys.Append(fields.Numbers(f)); break;
                    case 24: case 26: vals.Append(fields.Numbers(f)); break;
                    case 64: case 66:
                        if (isWay) nodes.Append(fields.Numbers(f));
                        else if (f==64) { lat=Signed(fields.UInt()); seen|=2; }
                        else throw Bad();
                        break;
                    case 72: case 74:
                        if (isWay) lats.Append(fields.Numbers(f));
                        else if(f==72) { lon=Signed(fields.UInt()); seen|=4; }
                        else throw Bad();
                        break;
                    case 80: case 82:
                        if(isWay) lons.Append(fields.Numbers(f));
                        else fields.Skip(f);
                        break;
                    default: fields.Skip(f); break;
                }
            }
            if (seen!=(isWay?1:7)) throw Bad();
            Dictionary<string,string> tags=null;
            while (keys.More) Tag(ref tags,keys.Next(),vals.Next());
            if (vals.More) throw Bad();
            if (!isWay) { Point(id,lat,lon,tags); return; }
            refs.Clear();
            long prev=0;
            while (nodes.More) {
                if (refs.Count>=65536) throw Bad();
                refs.Add(prev=nodes.Delta(prev));
            }
            // LocationsOnWays snapshots can omit untagged shape nodes. Both
            // delta-coded coordinate columns must align with all references.
            Position[] locations=null;
            if(lats.More||lons.More){
                locations=new Position[refs.Count];
                long a=0,b=0;
                for(int i=0;i<locations.Length;i++){
                    if(!lats.More||!lons.More)throw Bad();
                    locations[i]=Coordinates(a=lats.Delta(a),b=lons.Delta(b));
                }
                if(lats.More||lons.More)throw Bad();
            }
            Way(refs.ToArray(),tags,locations);
        }
    }
}
