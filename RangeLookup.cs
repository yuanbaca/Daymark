using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using System.Threading;

// Public Census segments are separate from the public street map and private
// planner. Build once per map load. No query, label or result is cached.
internal sealed partial class AddressIndex {
    readonly Dictionary<string,List<StreetRanges.Segment>> rangeRoads = new Dictionary<string,List<StreetRanges.Segment>>();
    readonly Dictionary<string,List<string>> rangeVariants = new Dictionary<string,List<string>>();
    internal int RangeCount {get;private set;}
    internal int RangeFiles {get;private set;}
    internal bool RangeWarning {get;private set;}
    double minLat,maxLat,minLon,maxLon;
    internal void LoadRanges(string folder,double south,double west,double north,double east,Action<string> checkLocal) {
        minLat=south; minLon=west; maxLat=north; maxLon=east;
        const int MaxSegments=1800000;
        try {
            checkLocal(folder);
            if(!Directory.Exists(folder))return;
            string prefix="Census2025-"+stateCode+"-";
            var paths=Directory.EnumerateFiles(folder,prefix+"?????.zip").Take(65).OrderBy(p=>p,StringComparer.Ordinal).ToArray();
            if(paths.Length>64)RangeWarning=true;
            foreach(var path in paths.Take(64)){
                string id=Path.GetFileNameWithoutExtension(path).Substring(prefix.Length);
                if(!Regex.IsMatch(id,@"\A[0-9]{5}\z"))continue;
                // Never keep any part of a damaged or over-budget file.
                var pending=new Dictionary<string,List<StreetRanges.Segment>>();
                int count=0;
                try {
                    checkLocal(path);
                    StreetRanges.Read(path,id,segment=>{
                        if(!segment.Intersects(south,west,north,east))return;
                        string key=Key(segment.Name);
                        if(key.Length==0)return;
                        if(++count+RangeCount>MaxSegments || pending.Count>=300000)throw new InvalidDataException();
                        if(!pending.TryGetValue(key,out var group))pending.Add(key,group=new List<StreetRanges.Segment>());
                        group.Add(segment);
                    },CancellationToken.None);
                }catch(Exception e) when(!(e is OutOfMemoryException)) {RangeWarning=true;continue;}
                if(count==0)continue;
                foreach(var pair in pending){
                    if(rangeRoads.TryGetValue(pair.Key,out var prior))prior.AddRange(pair.Value);
                    else{
                        rangeRoads.Add(pair.Key,pair.Value);
                        var core=VariantKey(pair.Key);
                        if(!rangeVariants.TryGetValue(core,out var names))rangeVariants.Add(core,names=new List<string>());
                        names.Add(pair.Key);
                    }
                }
                RangeCount+=count;RangeFiles++;
            }
        }catch(Exception e) when(!(e is OutOfMemoryException)){RangeWarning=true;}
    }
    bool RangeInside(double lat,double lon)=>lat>=minLat&&lat<=maxLat&&
        (minLon<=maxLon?lon>=minLon&&lon<=maxLon:lon>=minLon||lon<=maxLon);
    bool KnownRangeStreet(string key)=>rangeRoads.ContainsKey(key)||
        (rangeVariants.TryGetValue(VariantKey(key),out var candidates)&&candidates.Any(v=>CompatibleStreet(key,v)));
    partial void AddRangeResults(string query,List<object> results) {
        // A range has ZIPs, not a reliably verifiable city. Never substitute
        // ZIP centroids, nearest addresses or a different postal code.
        if(RangeCount==0)return;
        bool found=ParseLookup(query,rangeRoads.ContainsKey,out var number,out var key,out _,out var zip,out var problem);
        if(!found&&problem==UnknownRoad)
            found=ParseLookup(query,KnownRangeStreet,out number,out key,out _,out zip,out _);
        if(!found||zip.Length!=5||!int.TryParse(number,out var n)||n<=0)return;
        var names=new List<string>();
        if(rangeRoads.ContainsKey(key))names.Add(key);
        if(rangeVariants.TryGetValue(VariantKey(key),out var variants))
            names.AddRange(variants.Where(v=>v!=key&&CompatibleStreet(key,v)));
        var shown=new List<Point>();
        foreach(var name in names)foreach(var s in rangeRoads[name]){
            if(s.Zip!=zip||!s.TryPoint(n,out var y,out var x)||!RangeInside(y,x))continue;
            var p=new Point(y,x);
            if(shown.Any(q=>q.Distance(p)<0.0001))continue;
            shown.Add(p);
            string reason=(key==name?"":"Check the street name and direction. ")+
                "Estimated from a Census street range. Move the crosshair to the actual entrance before saving.";
            results.Add(Result(p,number+" "+s.Name,"",s.Zip,false,"range",reason));
            if(results.Count>=Limit)return;
        }
    }
}
