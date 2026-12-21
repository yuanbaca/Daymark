using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;

internal sealed partial class AddressIndex {
    // Index public street names only. Keep typed text and candidate results
    // on the stack for this request. No address history or corrections log.
    readonly object spellingLock=new object();
    volatile Dictionary<string,List<string>> spellingBuckets;
    static IEnumerable<string> SpellingKeys(string key){
        yield return "^"+key.Substring(0,2);
        yield return "$"+key.Substring(key.Length-2);
        // An internal transposition on a four-letter street changes both
        // two-letter anchors. Keep a short-name bucket for that case.
        if(key.Length==4)yield return "~"+key[0]+key[3];
    }
    Dictionary<string,List<string>> SpellingIndex(){
        if(spellingBuckets!=null)return spellingBuckets;
        lock(spellingLock){
            if(spellingBuckets!=null)return spellingBuckets;
            var buckets=new Dictionary<string,List<string>>();
            foreach(string street in alternates.Keys.Concat(rangeVariants.Keys).Distinct()){
                if(street.Length<4||street.Length>48)continue;
                foreach(var k in SpellingKeys(street)){
                    if(!buckets.TryGetValue(k,out var list))buckets.Add(k,list=new List<string>());
                    list.Add(street);
                }
            }
            return spellingBuckets=buckets;
        }
    }
    // One substitution, addition, omission or adjacent transposition. Permit
    // two errors on longer names. A number must never change in a correction.
    static int SpellingDistance(string a,string b,int budget,int i=0,int j=0){
        if(budget<0||Math.Abs((a.Length-i)-(b.Length-j))>budget)return 9;
        while(i<a.Length&&j<b.Length&&a[i]==b[j]){i++;j++;}
        if(i==a.Length||j==b.Length)return (a.Length-i)+(b.Length-j);
        if(budget==0)return 9;
        int best=SpellingDistance(a,b,budget-1,i+1,j+1);
        if(i+1<a.Length&&j+1<b.Length&&a[i]==b[j+1]&&a[i+1]==b[j])
            best=Math.Min(best,SpellingDistance(a,b,budget-1,i+2,j+2));
        best=Math.Min(best,SpellingDistance(a,b,budget-1,i+1,j));
        return 1+Math.Min(best,SpellingDistance(a,b,budget-1,i,j+1));
    }
    static int Similarity(string a,string b) {
        int shortest=Math.Min(a.Length,b.Length),budget=shortest>=9?2:1;
        if(shortest<4||Math.Abs(a.Length-b.Length)>budget||a.Length>48||b.Length>48)return 9;
        int distance=SpellingDistance(a,b,budget);
        if(distance>budget||!a.Where(char.IsDigit).SequenceEqual(b.Where(char.IsDigit)))return 9;
        return distance;
    }
    static bool SameStreetForm(Parts a,Parts b)=>
        a.Direction==b.Direction && (a.Type==b.Type||a.Type==""||b.Type=="");
    static string FixStreet(string input,string number,string wrongKey,string replacement) {
        // Replace only a precisely identified street span. Leave unit, number,
        // punctuation, city, state and postal code exactly as entered.
        var prefix=Regex.Match(input,@"^\s*#?"+Regex.Escape(number)+@"\s+",RegexOptions.IgnoreCase|RegexOptions.CultureInvariant);
        if(!prefix.Success||replacement.Any(char.IsControl)||replacement.Contains(","))return "";
        int start=prefix.Length;
        for(int i=start+1;i<=input.Length&&i-start<=170;i++){
            if(i<input.Length&&!Char.IsWhiteSpace(input[i])&&input[i]!=',')continue;
            if(Key(input.Substring(start,i-start))==wrongKey){
                var next=input.Substring(0,start)+replacement+input.Substring(i);
                return next.Length<=500?next:"";
            }
            if(i<input.Length&&input[i]==',')break;
        }
        return "";
    }
    partial void AddSpellingSuggestions(string query,List<object> results){
        var choices=new List<KeyValuePair<int,string>>();
        bool Related(string key){
            choices.Clear();
            // If the street exists, don't switch to a similarly named road
            // just because a house number is missing.
            if(KnownStreet(key)||KnownRangeStreet(key))return true;
            var input=new Parts(key);
            string core=input.Core;
            if(core.Length<4||core.Length>48)return false;
            var dict=SpellingIndex();
            var seen=new HashSet<string>();
            foreach(string prefix in SpellingKeys(core)){
                if(!dict.TryGetValue(prefix,out var group))continue;
                foreach(string name in group){
                    if(!seen.Add(name))continue;
                    int distance=Similarity(core,name);
                    if(distance>2||distance==0)continue;
                    if(alternates.TryGetValue(name,out var roadsHere))
                        foreach(var r in roadsHere)if(SameStreetForm(input,r.Parts))
                            choices.Add(new KeyValuePair<int,string>(distance,Key(r.Name)));
                    if(rangeVariants.TryGetValue(name,out var rangesHere))
                        foreach(var v in rangesHere)if(SameStreetForm(input,new Parts(v)))
                            choices.Add(new KeyValuePair<int,string>(distance,v));
                }
            }
            return choices.Count!=0;
        }
        if(!ParseLookup(query,Related,out var number,out var nameKey,out var city,out var zip,out _)||
            number.Length==0||(city.Length==0&&zip.Length==0))return;
        var shown=new List<Point>();
        if(choices.Count==0){
            if(city==""||!roads.TryGetValue(nameKey,out var street))return;
            foreach(var h in street.Houses){
                if(h.Number!=number||h.City==null||h.City.Key==city||
                    !Agrees(h.Zip,zip)||Similarity(city,h.City.Key)>2)continue;
                if(shown.Any(p=>p.Distance(h.P)<.000025))continue;
                shown.Add(h.P);
                results.Add(Result(h.P,number+" "+street.Name,h.City.Name,h.Zip?.Name??"",false,"spelling",
                    "The city is spelled differently on the map. Check the city and pin."));
                if(results.Count>=Limit)return;
            }
            return;
        }
        var ordered=choices.OrderBy(k=>k.Key).ThenBy(k=>k.Value,StringComparer.Ordinal).Select(k=>k.Value).Distinct().ToArray();
        foreach(var candidate in ordered){
            void Suggest(Point p,string street,string town,string postal,bool estimate){
                if(shown.Any(prior=>prior.Distance(p)<.000025)||results.Count>=Limit)return;
                shown.Add(p);
                var label=number+" "+street+(town==""?"":", "+town)+", "+stateCode+(postal==""?"":" "+postal);
                results.Add(new { matchedAddress=label, exact=false,kind=estimate?"rangeSpelling":"spelling",
                    reason=estimate?"Similar street name and estimated position. Verify both before saving.":"Similar street name. Check the spelling and confirm the pin.",
                    correctedAddress=FixStreet(query,number,nameKey,street),
                    coordinates=new{x=p.X,y=p.Y},addressComponents=new{state=stateCode,city=town,zip=postal} });
            }
            if(roads.TryGetValue(candidate,out var rd)){
                foreach(var h in rd.Houses){
                    if(h.Number!=number||!Verified(h,city,zip))continue;
                    Suggest(h.P,rd.Name,h.City?.Name??"",h.Zip?.Name??"",false);
                    if(results.Count>=Limit)return;
                }
            }
            if(results.Count==0&&zip.Length==5&&rangeRoads.TryGetValue(candidate,out var segments)&&
                int.TryParse(number,out var n)&&n>0)
                foreach(var s in segments){
                    if(s.Zip==zip&&s.TryPoint(n,out var y,out var x)&&RangeInside(y,x))Suggest(new Point(y,x),s.Name,"",zip,true);
                    if(results.Count>=Limit)return;
                }
        }
        // A spelling hint can still help when the requested building is
        // missing. Label only the local street, never a neighboring house.
        if(results.Count!=0)return;
        foreach(var key in ordered){
            if(!roads.TryGetValue(key,out var rd))continue;
            var nearby=rd.Houses.Where(h=>Verified(h,city,zip)).OrderBy(h=>
                int.TryParse(number,out var n)&&int.TryParse(h.Number,out var v)?Math.Abs(n-v):0).FirstOrDefault();
            if(nearby.Number==null)continue;
            var p=nearby.P;
            results.Add(new{ matchedAddress=rd.Name+(nearby.City!=null?", "+nearby.City.Name:"")+", "+stateCode+
                (nearby.Zip!=null?" "+nearby.Zip.Name:""),exact=false,kind="streetSpelling",
                reason="Similar street only. This house number was not found. Check the street and place the pin manually.",
                correctedAddress=FixStreet(query,number,nameKey,rd.Name),
                coordinates=new{x=p.X,y=p.Y},addressComponents=new{state=stateCode,city=nearby.City?.Name??"",zip=nearby.Zip?.Name??""} });
            if(results.Count>=Limit)return;
        }
    }
}
