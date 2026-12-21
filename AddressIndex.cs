using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

// Read-only after the map is built. Contains public OSM features only. Neither
// queries nor their results are retained here, in logs or in the map files.
internal sealed partial class AddressIndex
{
    struct Point
    {
        public double Y, X;
        public Point(double y, double x) { Y = y; X = x; }
        public bool Valid => Math.Abs(Y) <= 90 && Math.Abs(X) <= 180;
        // Local squared distance in km. Longitudes can cross 180 in Alaska.
        public double Distance(Point b)
        {
            var dx = Math.IEEERemainder(X - b.X, 360) * 111.32 * Math.Cos((Y + b.Y) * Math.PI / 360.0);
            var dy = (Y - b.Y) * 111.32;
            return dx * dx + dy * dy;
        }
    }
    sealed class Area
    {
        public string Name, Key;
        double first, sx, sy;
        int count;
        public void Include(Point p)
        {
            if (count == 0) first = p.X;
            sx += Math.IEEERemainder(p.X - first, 360);
            sy += p.Y;
            count++;
        }
        public Point Center => new Point(sy / count, Math.IEEERemainder(first + sx / count, 360));
    }
    struct House
    {
        public Point P;
        public string Number;
        public Area City, Zip;
        public bool Shared;
    }
    sealed class Street
    {
        public string Name;
        public Parts Parts;
        public readonly List<House> Houses = new List<House>();
        public readonly List<Point> Ways = new List<Point>();
    }
    readonly Dictionary<string, Street> roads = new Dictionary<string, Street>();
    // Alternate spellings, omitted directions or missing suffixes are
    // useful for locating a street by hand. Never auto-place these.
    readonly Dictionary<string, List<Street>> alternates = new Dictionary<string, List<Street>>();
    readonly Dictionary<string, Area> cities = new Dictionary<string, Area>();
    readonly Dictionary<string, Area> postcodes = new Dictionary<string, Area>();
    int count;
    const int Limit = 4;
    static readonly string[] MileNames = ("ZERO ONE TWO THREE FOUR FIVE SIX SEVEN EIGHT NINE TEN ELEVEN TWELVE THIRTEEN FOURTEEN FIFTEEN SIXTEEN SEVENTEEN EIGHTEEN NINETEEN TWENTY").Split(' ');
    static readonly Dictionary<string, string> Words = new Dictionary<string, string> {
        {"EAST","E"}, {"WEST","W"}, {"NORTH","N"}, {"SOUTH","S"},
        {"NORTHEAST","NE"}, {"NORTHWEST","NW"}, {"SOUTHEAST","SE"}, {"SOUTHWEST","SW"},
        {"ROAD","RD"}, {"AVENUE","AVE"}, {"AV","AVE"}, {"STREET","ST"}, {"SAINT","ST"},
        {"DRIVE","DR"}, {"LANE","LN"}, {"COURT","CT"}, {"CIRCLE","CIR"}, {"MOUNT","MT"},
        {"BOULEVARD","BLVD"}, {"HIGHWAY","HWY"}, {"PARKWAY","PKWY"}, {"TRAIL","TRL"},
        {"TERRACE","TER"}, {"PLACE","PL"}, {"SQUARE","SQ"}, {"CRESCENT","CRES"},
        {"TOWNSHIP","TWP"}, {"TWSP","TWP"}, {"HEIGHTS","HTS"}, {"EXPRESSWAY","EXPY"},
        {"BOUL","BLVD"}, {"BLV","BLVD"}, {"PKY","PKWY"}, {"PKWAY","PKWY"}, {"PARKWY","PKWY"},
        {"AVEN","AVE"}, {"AVN","AVE"}, {"STR","ST"}, {"DRV","DR"}, {"TERR","TER"},
        {"PLAZA","PLZ"}, {"JUNCTION","JCT"}, {"CROSSING","XING"}, {"CENTER","CTR"},
        {"POINT","PT"}, {"HOLLOW","HOLW"}, {"COVE","CV"}, {"MANOR","MNR"},
        {"RIDGE","RDG"}, {"GROVE","GRV"}, {"FALLS","FLS"}, {"VALLEY","VLY"}, {"VIEW","VW"},
        {"TURNPIKE","TPKE"}, {"FREEWAY","FWY"}, {"PLAIN","PLN"}, {"BEND","BND"}, {"LANDING","LNDG"},
        {"ESTATES","ESTS"}, {"GARDENS","GDNS"}, {"WOODS","WDS"}, {"LAKE","LK"}, {"FORT","FT"},
        {"TRACE","TRCE"}, {"SPRINGS","SPGS"}, {"SPRING","SPG"}, {"VILLAGE","VLG"}
    };
    static readonly string[] Ordinals = (" FIRST SECOND THIRD FOURTH FIFTH SIXTH SEVENTH EIGHTH NINTH TENTH ELEVENTH TWELFTH THIRTEENTH FOURTEENTH FIFTEENTH SIXTEENTH SEVENTEENTH EIGHTEENTH NINETEENTH TWENTIETH").Split(' ');
    static readonly string[] Tens=("  TWENTY THIRTY FORTY FIFTY SIXTY SEVENTY EIGHTY NINETY").Split(' ');
    static readonly HashSet<string> Directions = new HashSet<string>("N S E W NE NW SE SW".Split(' '));
    static readonly HashSet<string> Types = new HashSet<string>(("RD AVE ST DR LN CT CIR BLVD HWY PKWY TRL TER PL SQ CRES EXPY PLZ JCT XING CTR PT HOLW CV LOOP MNR RDG GRV FLS VLY VW TPKE FWY PLN BND LNDG ESTS GDNS WDS LK TRCE SPGS SPG VLG WAY PIKE WALK ROW PATH RUN PASS PARK MALL").Split(' '));
    internal static string Key(string value)
    {
        if(String.IsNullOrWhiteSpace(value))return "";
        var b = new StringBuilder(value.Length);
        foreach (char c in value)
        {
            if (char.IsLetterOrDigit(c)) b.Append(char.ToUpperInvariant(c));
            else if (c != '.' && c != '\'' && c != '\u2019') b.Append(' ');
        }
        string[] tokens = b.ToString().Split(new [] {' '}, StringSplitOptions.RemoveEmptyEntries);
        for (int i = 0; i < tokens.Length; i++)
        {
            if (Words.TryGetValue(tokens[i], out var word)) tokens[i] = word;
            if (tokens[i] == "MILE" && i != 0)
            {
                int n = Array.IndexOf(MileNames, tokens[i - 1]);
                if (n > 0) tokens[i - 1] = n.ToString(CultureInfo.InvariantCulture);
            }
        }
        return string.Join(" ", tokens);
    }
    // Literal road identity is kept apart from the key used for reviewing
    // approximate spelling, missing suffixes, and numbered street names.
    struct Parts
    {
        public string Core, Direction, Type;
        public Parts(string key)
        {
            var words=key.Split(' ');
            int lo=0,hi=words.Length;
            Type=Direction="";
            if (hi-lo>2 && Paired(words[hi-2],words[hi-1])) {
                Direction=words[hi-2]+words[hi-1];hi-=2;
            } else if (hi-lo>1 && Directions.Contains(words[hi-1])) Direction=words[--hi];
            if (hi-lo>1 && Types.Contains(words[hi-1])) Type=words[--hi];
            if (hi-lo>2 && Paired(words[0],words[1])) {
                Direction=words[0]+words[1]+Direction;lo=2;
            } else if (hi-lo>1 && Directions.Contains(words[0])) Direction=words[lo++]+Direction;
            for (int i=lo;i<hi;i++) {
                int n=Array.IndexOf(Ordinals,words[i]);
                if (n>0) {
                    int tens=i>lo&&n<10?Array.IndexOf(Tens,words[i-1]):-1;
                    if(tens>1) { words[i-1]="";n+=tens*10; }
                    words[i]=n.ToString(CultureInfo.InvariantCulture);
                }
                else if (words[i].Length>2 && char.IsDigit(words[i][0]))
                    words[i]=OrdinalNumber.Replace(words[i],"$1");
            }
            Core=Fold(string.Concat(words.Skip(lo).Take(hi-lo)));
        }
        static bool Paired(string a,string b) => (a=="N"||a=="S")&&(b=="E"||b=="W");
        public bool Compatible(Parts other) =>
            Core==other.Core && (Type==""||other.Type==""||Type==other.Type) &&
            (Direction==""||other.Direction==""||Direction==other.Direction);
    }
    static readonly Regex OrdinalNumber=new Regex(@"^([0-9]{1,4})(?:ST|ND|RD|TH)$");
    static string Fold(string value)
    {
        try {
            return new string(value.Normalize(NormalizationForm.FormD)
                .Where(c=>CharUnicodeInfo.GetUnicodeCategory(c)!=UnicodeCategory.NonSpacingMark).ToArray());
        } catch(ArgumentException) { return value; }
    }
    static readonly Regex ZipCode = new Regex(@"^[0-9]{5}(?:[- ][0-9]{4})?$", RegexOptions.Compiled);
    static readonly Regex Number = new Regex(@"^[0-9]{1,8}(?:-[0-9]{1,6})?[a-zA-Z]?$", RegexOptions.Compiled);
    // STE can be part of a locality name as well as a suite number.
    static readonly Regex Unit = new Regex(@"(?<=[\s,])(?:(?:APT|APARTMENT|UNIT|STE|SUITE|BLDG|BUILDING|FLOOR|FL(?=\.?\s*#?\d{1,3}\b)|ROOM|RM)\b\.?\s*#?|#)\s*(?:[A-Z]|[A-Z]{0,3}[0-9][A-Z0-9-]{0,11})\b");
    static readonly Regex Country = new Regex(@"[\s,]+(?:USA|US|U\.S\.(?:A\.?)?|UNITED STATES(?: OF AMERICA)?)$");
    static readonly Regex EndZip = new Regex(@"[\s,]+([0-9]{5})(?:[- ][0-9]{4})?$");
    static readonly Dictionary<string, string> States = StateLookup();
    readonly string stateCode;
    static Dictionary<string,string> StateLookup()
    {
        var states = new Dictionary<string,string>(StringComparer.Ordinal);
        foreach (var entry in new[] {
            "AL Alabama", "AK Alaska", "AZ Arizona", "AR Arkansas", "CA California",
            "CO Colorado", "CT Connecticut", "DE Delaware", "DC District of Columbia",
            "FL Florida", "GA Georgia", "HI Hawaii", "ID Idaho", "IL Illinois", "IN Indiana",
            "IA Iowa", "KS Kansas", "KY Kentucky", "LA Louisiana", "ME Maine", "MD Maryland",
            "MA Massachusetts", "MI Michigan", "MN Minnesota", "MS Mississippi", "MO Missouri",
            "MT Montana", "NE Nebraska", "NV Nevada", "NH New Hampshire", "NJ New Jersey",
            "NM New Mexico", "NY New York", "NC North Carolina", "ND North Dakota",
            "OH Ohio", "OK Oklahoma", "OR Oregon", "PA Pennsylvania", "RI Rhode Island",
            "SC South Carolina", "SD South Dakota", "TN Tennessee", "TX Texas", "UT Utah",
            "VT Vermont", "VA Virginia", "WA Washington", "WV West Virginia", "WI Wisconsin",
            "WY Wyoming"
        }) {
            var code = entry.Substring(0,2);
            states.Add(code,code);
            states.Add(Key(entry.Substring(3)),code);
        }
        return states;
    }
    public AddressIndex(string stateCode)
    {
        if (string.IsNullOrWhiteSpace(stateCode) || stateCode.Length > 80 ||
            !States.TryGetValue(Key(stateCode), out var code))
            throw new ArgumentException("Choose a US state or the District of Columbia.", nameof(stateCode));
        this.stateCode = code;
    }

    // This receives only the locality after the street was identified. "Ct"
    // at the end of a court or "NE" as a street direction must stay intact.
    bool LocalState(ref string locality)
    {
        for (int start=0; start<locality.Length; ) {
            if (States.TryGetValue(locality.Substring(start),out var code)) {
                if (code != stateCode) return false;
                locality = start == 0 ? "" : locality.Substring(0,start-1);
                return true;
            }
            int next = locality.IndexOf(' ',start);
            if (next < 0) break;
            start = next+1;
        }
        return true;
    }

    Street Road(string name)
    {
        if (string.IsNullOrWhiteSpace(name) || name.Length > 160) return null;
        var key = Key(name);
        if (key.Length == 0) return null;
        if (!roads.TryGetValue(key, out var road))
        {
            if (roads.Count >= 300000) throw new InvalidDataException("Too many street names in the map.");
            roads[key] = road = new Street { Name = name.Trim(), Parts = new Parts(key) };
            if (!alternates.TryGetValue(road.Parts.Core,out var related))
                alternates[road.Parts.Core] = related = new List<Street>();
            related.Add(road);
        }
        return road;
    }
    static Area Locality(Dictionary<string, Area> items, string name, Point p)
    {
        if (string.IsNullOrWhiteSpace(name) || name.Length > 80) return null;
        string key = Key(name);
        if (key.Length == 0) return null;
        if (!items.TryGetValue(key, out var place))
        {
            if (items.Count >= 100000) throw new InvalidDataException("Too many locations in the map.");
            items[key] = place = new Area { Name = name.Trim(), Key = key };
        }
        place.Include(p);
        return place;
    }
    static readonly Regex Fraction = new Regex(@"^[0-9]{1,8} (?:1/2|1/4|3/4)$");
    public void Add(double lat, double lon, string number, string street, string city, string zip)
    {
        var p = new Point(lat, lon);
        if (!p.Valid || string.IsNullOrWhiteSpace(number) || number.Length > 160) return;
        // One tagged feature can serve multiple numbers. Preserve that
        // uncertainty. Never split a range or round a fractional address.
        if (number.Contains(";")) {
            var parts=number.Split(';');
            if (parts.Length<=16)
                foreach(string part in parts) AddHouse(p,part,street,city,zip,true);
        } else AddHouse(p,number,street,city,zip,false);
    }
    void AddHouse(Point p,string number,string street,string city,string zip,bool shared)
    {
        number = number.Trim().ToUpperInvariant();
        if (number.Length>16||(!Number.IsMatch(number)&&!Fraction.IsMatch(number))) return;
        var road = Road(street);
        if (road == null) return;
        if (++count > 3000000) throw new InvalidDataException("Too many addresses in the map.");
        zip = (zip ?? "").Trim();
        road.Houses.Add(new House { P = p, Number = number, City = Locality(cities, city, p), Shared = shared,
            Zip = ZipCode.IsMatch(zip) ? Locality(postcodes, zip.Substring(0, 5), p) : null });
    }
    public void AddStreet(double lat, double lon, string name)
    {
        var p = new Point(lat, lon);
        if (!p.Valid) return;
        var road = Road(name);
        if (road == null || road.Ways.Count >= 256) return;
        // Keep actual way points rather than putting a marker at an average
        // position, which could end up off the street or between two towns.
        foreach (var pt in road.Ways) if (pt.Distance(p) < 0.04) return;
        road.Ways.Add(p);
    }
    internal static string VariantKey(string key) => new Parts(key).Core;
    internal static bool CompatibleStreet(string a,string b) => new Parts(a).Compatible(new Parts(b));
    const string UnknownRoad="That street isn't in the selected map. Check its spelling or try another map.";
    const string DifferentState="The address appears to be in another state. Check the state or switch maps.";
    const string CheckInput="Use a street number and name, then a city or ZIP. Separate the city with a comma.";
    // The street predicate can be supplied by another offline index.
    // Do not strip a state-like street suffix such as CT or NE.
    internal bool ParseLookup(string input, Func<string,bool> knownStreet, out string number,
        out string streetKey, out string cityKey, out string zip, out string problem)
    {
        number=streetKey=cityKey=zip="";
        problem=CheckInput;
        if (String.IsNullOrWhiteSpace(input)||input.Length>500) return false;
        string text=input.ToUpperInvariant().Trim(' ', ',', '\t', '\r', '\n')
            .Replace('\r',',').Replace('\n',',').Replace('\u00a0',' ')
            .Replace('\u2011','-').Replace('\u2013','-');
        text=Country.Replace(Unit.Replace(text," ").TrimEnd(' ',','),"").TrimEnd(' ',',');
        var zipMatch=EndZip.Match(text);
        if (zipMatch.Success) {
            zip=zipMatch.Groups[1].Value;
            text=text.Substring(0,zipMatch.Index).TrimEnd(' ',',');
        }
        var parts=text.Split(',').Select(s=>s.Trim()).Where(s=>s.Length!=0).ToArray();
        int fields=parts.Length;
        bool explicitState=false;
        if (fields>1 && States.TryGetValue(Key(parts[fields-1]),out var state)) {
            if (state!=stateCode) { problem=DifferentState; return false; }
            fields--;
            explicitState=true;
        }
        if (fields==0||fields>2) return false;
        if (fields==2) {
            cityKey=Key(parts[1]);
            if (!explicitState && !LocalState(ref cityKey)) { problem=DifferentState; return false; }
        }
        var first=parts[0].Split((char[])null,StringSplitOptions.RemoveEmptyEntries);
        if(first.Length==0)return false;
        int skip=0;
        var candidate=first[0].TrimStart('#');
        if (first.Length>1 && Number.IsMatch(candidate) && first[1]!="MILE") {
            number=candidate;
            skip=1;
            if (first.Length>2 && Fraction.IsMatch(number+" "+first[1])) {
                number+=" "+first[1];skip++;
            }
        }
        string key=Key(String.Join(" ",first.Skip(skip)));
        if(key.Length==0)return false;
        problem=UnknownRoad;
        for(int i=key.Length;i>0;i=key.LastIndexOf(' ',i-1)) {
            string name=key.Substring(0,i);
            if (knownStreet(name)) {
                if (i<key.Length) {
                    cityKey=key.Substring(i+1);
                    if(!explicitState && !LocalState(ref cityKey)) { problem=DifferentState;return false; }
                }
                streetKey=name;problem="";
                return true;
            }
            if(fields>1)break;
        }
        return false;
    }
    bool KnownStreet(string key)
    {
        if(roads.ContainsKey(key))return true;
        var parts=new Parts(key);
        return alternates.TryGetValue(parts.Core,out var names) && names.Any(v=>parts.Compatible(v.Parts));
    }
    object Result(Point p, string label, string city, string zip, bool exact, string kind,string reason)
    {
        string display=label+(city.Length>0?", "+city:"")+", "+stateCode+(zip.Length>0?" "+zip:"");
        if (!exact) display+=string.Format(CultureInfo.InvariantCulture,
            " ({0}{1:F5}, {2:F5})", kind=="street"?"street only, ":"",p.Y,p.X);
        return new { matchedAddress=display,exact,kind,reason,coordinates=new { x=p.X,y=p.Y },
            addressComponents=new{state=stateCode,city,zip} };
    }
    static bool Agrees(Area place, string query) => place == null || query.Length == 0 || place.Key == query;
    static bool Verified(Area place, string query) => query.Length == 0 || place?.Key == query;
    static bool Verified(House h, string city, string zip) =>
        (city.Length > 0 || zip.Length > 0) && Verified(h.City, city) && Verified(h.Zip, zip);
    static string Town(string key)
    {
        foreach (var prefix in new[]{"CITY OF ","VLG OF ","TWP OF ","CHARTER TWP OF ","TOWN OF "})
            if(key.StartsWith(prefix,StringComparison.Ordinal))key=key.Substring(prefix.Length);
        foreach (var suffix in new[]{" CHARTER TWP"," TWP"," VLG"," CITY"})
            if(key.EndsWith(suffix,StringComparison.Ordinal))key=key.Substring(0,key.Length-suffix.Length);
        return Fold(key).Replace(" ","");
    }
    partial void AddRangeResults(string query,List<object> results);
    partial void AddSpellingSuggestions(string query,List<object> results);
    sealed class Hit
    {
        public Street Street;
        public House House;
        public int Score;
        public double Distance;
        public string Reason;
    }
    const string CheckCity="The city differs from the map. Check the mailing city and confirm the pin.";
    const string CheckZip="The ZIP differs from the map. Check the ZIP and confirm the pin.";
    const string CheckStreet="The street name or direction is different. Check the street and confirm the pin.";
    const string Incomplete="The map is missing part of the location. Confirm the pin before using it.";
    const string NeedLocation="Include a city or ZIP to narrow the search.";
    const string Multiple="More than one location could match. Check the pin.";
    const string SharedNumber="Several house numbers share this point. Check the entrance.";
    static Hit Candidate(Street road,House h,bool alternate,string city,string zip,Area area)
    {
        var a=new Hit{Street=road,House=h,Distance=area==null?0:h.P.Distance(area.Center)};
        bool sameCity=city.Length!=0&&h.City?.Key==city;
        bool sameZip=zip.Length!=0&&h.Zip?.Key==zip;
        if (!Agrees(h.City,city)) {
            if (!Agrees(h.Zip,zip)||(!sameZip&&Town(h.City.Key)!=Town(city))) return null;
            a.Score=2;a.Reason=CheckCity;
        } else if(!Agrees(h.Zip,zip)) {
            if(!sameCity)return null;
            a.Score=3;a.Reason=CheckZip;
        } else if(!Verified(h,city,zip)) {
            if(city.Length==0&&zip.Length==0) {
                a.Score=1;a.Reason=NeedLocation;
            } else if(!sameCity&&!sameZip) {
                // An unlabelled number on a distant segment of a repeated
                // street name should not lead the user out of their region.
                if(area!=null&&a.Distance>900)return null;
                a.Score=4;a.Reason=Incomplete;
            } else {
                a.Score=1;a.Reason=Incomplete;
            }
        }
        if(h.Shared) {a.Score=Math.Max(a.Score,1);a.Reason=SharedNumber;}
        if(alternate) {
            if(a.Score>1)return null;
            a.Score+=1;a.Reason=CheckStreet;
        }
        return a;
    }
    public string Lookup(string query)
    {
        var results=new List<object>();
        // A city beginning in North, South, East or West can otherwise
        // be mistaken for an omitted direction on a variant street name.
        bool found=ParseLookup(query,roads.ContainsKey,out var number,out var name,out var city,out var zip,out var problem);
        if(!found&&problem==UnknownRoad)
            found=ParseLookup(query,KnownStreet,out number,out name,out city,out zip,out problem);
        Street direct=null;
        var variants=new List<Street>();
        if(found) {
            roads.TryGetValue(name,out direct);
            var parts=new Parts(name);
            if(alternates.TryGetValue(parts.Core,out var related))
                variants.AddRange(related.Where(v=>v!=direct&&parts.Compatible(v.Parts)));
            if(direct!=null)variants.Insert(0,direct);
            postcodes.TryGetValue(zip,out var postal);cities.TryGetValue(city,out var town);
            var area=postal??town;
            var candidates=new List<Hit>();
            if(number.Length>0)foreach(var road in variants)foreach(House h in road.Houses) {
                if (number!=h.Number) continue;
                var hit=Candidate(road,h,road!=direct,city,zip,area);
                if(hit!=null)candidates.Add(hit);
            }
            bool verified=candidates.Any(v=>v.Score==0);
            var hits=new List<Hit>();
            foreach(var h in candidates.OrderBy(v=>v.Score).ThenBy(v=>v.Distance)) {
                // A supplied ZIP or city can rule out other fully tagged
                // houses. Missing tags never resolve that ambiguity.
                if(verified&&(!Agrees(h.House.City,city)||!Agrees(h.House.Zip,zip)))continue;
                if(hits.Any(v=>v.Street==h.Street&&v.House.City==h.House.City&&v.House.Zip==h.House.Zip&&
                               v.House.P.Distance(h.House.P)<0.000004&&v.House.Shared==h.House.Shared))continue;
                hits.Add(h);
                if(hits.Count==Limit)break;
            }
            foreach (var hit in hits) {
                var h=hit.House;
                bool exact=hits.Count==1&&hit.Score==0;
                results.Add(Result(h.P,h.Number+" "+hit.Street.Name,h.City?.Name??"",h.Zip?.Name??"",
                    exact,"address",exact?"":hit.Reason??Multiple));
            }
        }
        if(results.Count==0&&problem!=DifferentState&&problem!=CheckInput) {
            AddRangeResults(query,results);
            if(results.Count==0)AddSpellingSuggestions(query,results);
        }
        if(results.Count==0&&found) {
            foreach(var road in variants) {
                Nearby(results,road,number,city,zip,road!=direct);
                if(results.Count!=0)break;
            }
            problem="The street is mapped, but no matching location was found. Check the number, city and ZIP.";
        }
        return new JavaScriptSerializer().Serialize(new { result=new { addressMatches=results, reason=results.Count==0?problem:"" } });
    }
    void Nearby(List<object> results, Street road, string number, string city, string zip,bool alternate)
    {
        postcodes.TryGetValue(zip, out var postal);
        cities.TryGetValue(city, out var town);
        var area = postal ?? town;
        var shown = new List<Point>();
        int wanted;
        bool numeric=int.TryParse(number,out wanted);
        // Present the street only. Number order is useful for orientation,
        // not proof of where a particular building stands.
        double Rank(House h)
        {
            if (numeric && int.TryParse(h.Number, out var n)) return Math.Abs(n - wanted);
            return area == null ? 0 : h.P.Distance(area.Center);
        }
        bool NearbyHouse(House h) =>
            (city.Length!=0&&h.City?.Key==city&&Agrees(h.Zip,zip)) ||
            (zip.Length!=0&&h.Zip?.Key==zip&&Agrees(h.City,city));
        string reason=alternate?"Similar street only. Check the name and place the pin by hand.":
            number.Length==0?"Street only. Include the house number or place the pin by hand.":
            "Street only. The house number couldn't be verified. Place the pin by hand.";
        foreach (var h in road.Houses.Where(NearbyHouse).OrderByDescending(a=>Verified(a,city,zip)).ThenBy(Rank))
        {
            if (shown.Any(p => p.Distance(h.P) < 1)) continue;
            shown.Add(h.P);
            results.Add(Result(h.P, road.Name, h.City?.Name ?? "", h.Zip?.Name ?? "", false, "street",reason));
            if (results.Count >= Limit) return;
        }
        if (results.Count!=0 || (area==null && (city.Length!=0 || zip.Length!=0))) return;
        foreach (var point in road.Ways.OrderBy(p => area == null ? 0 : p.Distance(area.Center)))
        {
            if (area != null && point.Distance(area.Center) > 225) break;
            if (shown.Any(p => p.Distance(point) < 1)) continue;
            shown.Add(point);
            results.Add(Result(point, road.Name, "", "", false, "street",reason));
            if (results.Count >= Limit) return;
        }
    }
}
