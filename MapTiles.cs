using System;
using System.Diagnostics;
using System.IO;
using System.Text.RegularExpressions;
using System.Threading.Tasks;

sealed partial class Daymark
{
    Task<MetroMap> currentMap;
    bool usingUpdate;
    bool mapUpdating;
    static string mapRoot=>Path.Combine(Root,"Maps");
    bool mapFallback;
    static string SelectedPath(){
        CheckLocal(mapRoot);
        if(!Directory.Exists(mapRoot))return null;
        var active=Path.Combine(mapRoot,"active.txt");
        CheckLocal(active);
        if(!File.Exists(active))return null;
        if(new FileInfo(active).Length>64)throw new InvalidDataException();
        string id=File.ReadAllText(active).Trim();
        if(!Regex.IsMatch(id,@"\A(?:[A-Z]{2}|[0-9]{5}|Multi[A-Z]{2})\z"))
            throw new InvalidDataException();
        var path=Path.Combine(mapRoot,id+".dmap");
        CheckLocal(path);
        return path;
    }
    static MetroMap OpenMap(string path){
        var m=new MetroMap(path);
        m.Addresses.LoadRanges(mapRoot,m.south,m.west,m.north,m.east,CheckLocal);
        return m;
    }
    MetroMap LoadMap(){
        usingUpdate=false;
        mapFallback=false;
        try {
            var path=SelectedPath();
            if(path==null)return null;
            var m=OpenMap(path);
            usingUpdate=true;
            return m;
        } catch {
            mapFallback=true;
            return null;
        }
    }
    async Task<string> MapTile(string id) {
        var s=id.Split('/');
        if(s.Length!=3||!int.TryParse(s[0],out int z)||!int.TryParse(s[1],out int x)||!int.TryParse(s[2],out int y)
            ||z<0||z>19||x<0||x>=(1<<z)||y<0||y>=(1<<z))throw new InvalidDataException();
        var map=await currentMap;
        if(map==null)throw new DaymarkVault.Notice("Choose an offline map in Settings first.");
        return await Task.Run(()=>map.Streets.Tile(z,x,y));
    }
    // Only one leg at a time. No addresses, identifiers, trip cache or network.
    readonly System.Threading.SemaphoreSlim routeSlot=new System.Threading.SemaphoreSlim(1,1);
    async Task<string> RoadMiles(string text,int session){
        if(!loaded||text.Length>220)throw new InvalidDataException();
        var pair=json.Deserialize<double?[]>(text);
        if(pair==null||pair.Length!=4)throw new InvalidDataException();
        foreach(var n in pair)if(!n.HasValue||Double.IsNaN(n.Value)||Double.IsInfinity(n.Value))throw new InvalidDataException();
        var task=currentMap;
        var m=await task;
        if(m==null)return "null";
        for(int i=0;i<4;i+=2){
            double lat=pair[i].Value,lon=pair[i+1].Value;
            if(Math.Abs(lat)>90||Math.Abs(lon)>180||lat<m.south||lat>m.north||
               (m.west<=m.east?(lon<m.west||lon>m.east):(lon<m.west&&lon>m.east)))return "null";
        }
        await routeSlot.WaitAsync();
        try {
            if(vault.Locked||session!=sessionVersion||task!=currentMap)return "null";
            var miles=await Task.Run(()=>m.Streets.EstimateMiles(pair[0].Value,pair[1].Value,pair[2].Value,pair[3].Value));
            return task==currentMap&&miles>=0&&miles<30000?json.Serialize(miles.Value):"null";
        } finally { routeSlot.Release(); }
    }
    async Task<string> MapInfo(){
        var m=await currentMap;
        return json.Serialize(new { ready=m!=null,updated=usingUpdate,built=m?.built.ToLocalTime().ToString("MMM d, yyyy"),
            rangeCount=m?.Addresses.RangeCount??0,rangeFiles=m?.Addresses.RangeFiles??0,rangeWarning=m?.Addresses.RangeWarning??false,
            features=m?.features,points=m?.points,region=m?.regionLabel,stateCode=m?.stateCode,
            south=m?.south,west=m?.west,north=m?.north,east=m?.east,focusLat=m?.focusLat,focusLon=m?.focusLon,fallback=mapFallback });
    }
    async Task<string> Lookup(string address){
        if(String.IsNullOrWhiteSpace(address)||address.Length>500)throw new ArgumentException();
        var m=await currentMap;
        if(m==null)throw new DaymarkVault.Notice("Choose an offline map in Settings before looking up addresses.");
        return await Task.Run(()=>m.Addresses.Lookup(address));
    }
    // The only process with map download code has a dedicated window and no arguments.
    async Task<string> UpdateMap(){
        if(programUpdating)throw new DaymarkVault.Notice("Finish the program update first.");
        if(mapUpdating)throw new DaymarkVault.Notice("A map update is already open.");
        mapUpdating=true;
        try{
            var dir=AppDomain.CurrentDomain.BaseDirectory;
            var helper=Path.Combine(dir,"MapUpdater.exe");
            CheckLocal(helper);
            if(!File.Exists(helper))throw new DaymarkVault.Notice("MapUpdater.exe is missing. Extract the full Windows package first.");
            using(var p=Process.Start(new ProcessStartInfo(helper){WorkingDirectory=dir, UseShellExecute=false})){
                await Task.Run(()=>p.WaitForExit());
                if(p.ExitCode==2)return "";
                if(p.ExitCode!=0)throw new DaymarkVault.Notice("The map update did not finish. Try again in Settings.");
            }
            MetroMap next;
            try{
                next=await Task.Run(()=>OpenMap(SelectedPath()));
            }catch{throw new DaymarkVault.Notice("Could not open the selected map. Choose another map or download it again.");}
            currentMap=Task.FromResult(next);
            usingUpdate=true;
            mapFallback=false;
            return await MapInfo();
        } finally { mapUpdating=false; }
    }
}
