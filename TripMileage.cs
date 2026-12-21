using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Xml;
using System.Text.RegularExpressions;

// Layout of a monthly trip report. No embedded company workbook.
// Only the chosen month receives entries. Shared odometer formulas are expanded
// before adding a direct-distance fallback, without touching sheet protection.
internal static partial class MileageExcel
{
    public sealed class Line
    {
        public string date {get;set;}
        public string from {get;set;}
        public string to {get;set;}
        public decimal? miles {get;set;}
        public decimal? start {get;set;}
        public decimal? stop {get;set;}
        public decimal? commute {get;set;}
        public decimal? allocated {get;set;}
        public string program {get;set;}
    }
    public sealed class Report
    {
        public string token {get;set;}
        public string sheet {get;set;}
        public string dateColumn {get;set;}
        public string milesColumn {get;set;}
        public int firstRow {get;set;}
        public int lastRow {get;set;}
        public bool byDay {get;set;}
        public Dictionary<string,decimal> trips {get;set;}
        public List<Line> lines {get;set;}
        public bool replaceCommute {get;set;}
    }
    static string PeriodSheet(string period)
    {
        DateTime date;
        if(!DateTime.TryParseExact(period+"-01","yyyy-MM-dd",Inv,DateTimeStyles.None,out date))
            throw Bad("Select a valid month in the mileage log.");
        return date.ToString("MMM",Inv);
    }
    // Derive monthly report rows from the heading pair, distance formulas
    // and two matching subtotal ranges. Never infer a field from the title.
    // Two matching features reserve the form for strict validation, even if
    // the remaining feature has been damaged or the sheet already has data.
    const int MaxTripFirst=100, MaxTripRows=500;
    static bool TripHeadings(Package p,Grid g,int first)
    {
        return p.Value(g.Cell("A",first-2)).Trim().Equals("Date",StringComparison.OrdinalIgnoreCase)&&
            p.Value(g.Cell("B",first-1)).Trim().Equals("From",StringComparison.OrdinalIgnoreCase)&&
            p.Value(g.Cell("C",first-1)).Trim().Equals("To",StringComparison.OrdinalIgnoreCase);
    }
    static string Driven(int n){return "E"+n+"-D"+n;}
    static string Net(int n){return "SUM(F"+n+"-G"+n+"-I"+n+")";}
    static int FindTripFirst(Package p,Grid g)
    {
        var firsts=new HashSet<int>();
        for(int n=5;n<=MaxTripFirst+MaxTripRows;n++){
            var sum=Regex.Match(FormulaText(g.Cell("H",n)),@"\ASUM\(H([1-9][0-9]{0,2}):H([1-9][0-9]{0,2})\)\z");
            if(!sum.Success)continue;
            int a=int.Parse(sum.Groups[1].Value,Inv),b=int.Parse(sum.Groups[2].Value,Inv);
            if(a<=b&&b==n-1&&FormulaText(g.Cell("I",n))=="SUM(I"+a+":I"+b+")")firsts.Add(a);
        }
        int found=0;
        for(int n=4;n<=MaxTripFirst;n++){
            bool labels=TripHeadings(p,g,n);
            bool distances=FormulaText(g.Cell("F",n))==Driven(n)&&FormulaText(g.Cell("H",n))==Net(n);
            if(!(labels&&distances||firsts.Contains(n)&&(labels||distances)))continue;
            if(found!=0)throw Bad("More than one trip table matches this worksheet.");
            found=n;
        }
        return found;
    }
    static bool IsTrip(Package p)
    {
        return p.paths.ContainsKey("Jan")&&FindTripFirst(p,new Grid(p,"Jan"))!=0;
    }
    static int TripTotalRow(Grid g,int first)
    {
        int found=0;
        for(int n=first+1;n<=first+MaxTripRows;n++){
            if(FormulaText(g.Cell("H",n))!="SUM(H"+first+":H"+(n-1)+")"||
                FormulaText(g.Cell("I",n))!="SUM(I"+first+":I"+(n-1)+")")continue;
            if(found!=0)throw Bad("More than one mileage subtotal matches this trip list.");
            found=n;
        }
        if(found==0)throw Bad("Check the mileage subtotals. Use a blank form with up to "+MaxTripRows+" trip rows.");
        return found;
    }
    static int TripRateRow(Grid g,int total)
    {
        int found=0;
        for(int n=total+1;n<=total+100;n++){
            if(FormulaText(g.Cell("E",n))!="H"+total||FormulaText(g.Cell("F",n))!="SUM(H"+total+"*D"+n+")"||
                FormulaText(g.Cell("F",n+2))!="SUM(F"+n+":F"+(n+1)+")")continue;
            if(found!=0)throw Bad("More than one rate calculation matches this trip list.");
            found=n;
        }
        if(found==0)throw Bad("The mileage rate calculation has changed. Choose the original blank form.");
        return found;
    }
    static decimal Numeric(Package p,XmlElement c)
    {
        decimal value;
        if(c==null||!decimal.TryParse(p.Value(c),NumberStyles.Float,Inv,out value))throw Bad("Check the year and rate on the original blank mileage form.");
        return value;
    }
    static string FormulaText(XmlElement cell)
    {
        var f=First(cell,"f");
        return f==null?"":f.InnerText.Replace(" ","").Replace("$","").ToUpperInvariant();
    }
    static bool FormulaGroup(Grid g,string col,int n,int lastRow,string formula,Dictionary<string,int> shared)
    {
        var cell=g.Cell(col,n);
        var f=First(cell,"f");
        if(f==null)return false;
        if(f.GetAttribute("t")=="shared")
        {
            string key=col+":"+f.GetAttribute("si");
            if(f.InnerText=="")
            {
                int last;
                return shared.TryGetValue(key,out last)&&n<=last;
            }
            var parts=f.GetAttribute("ref").Split(':');
            int end;
            if(parts[0]!=col+n||parts.Length>2||!parts.Last().StartsWith(col)||
                !int.TryParse(parts.Last().Substring(1),out end)||end<n||end>lastRow)return false;
            shared[key]=end;
        }
        else if(f.HasAttribute("t")&&f.GetAttribute("t")!="normal")return false;
        return FormulaText(cell)==formula;
    }

    sealed class TripForm
    {
        public readonly Grid grid;
        public readonly int start,total,rateRow;
        public int Count { get { return total-start; } }
        public readonly decimal rate;
        public readonly decimal? preset;
        public readonly List<int> noOdo=new List<int>();
        public TripForm(Package p,string period)
        {
            string sheet=PeriodSheet(period);
            if(!p.paths.ContainsKey(sheet))throw Bad("The selected month is missing from this workbook.");
            var jan=new Grid(p,"Jan");
            start=FindTripFirst(p,jan);
            if(start==0)throw Bad("Check the trip headings and formulas on the January sheet.");
            int periodRow=start-3;
            var first=DateTime.FromOADate((double)Numeric(p,jan.Cell("I",periodRow))+(p.epoch1904?1462:0));
            if(first.Month!=1||first.Year.ToString("0000",Inv)!=period.Substring(0,4))
                throw Bad("This mileage workbook covers "+first.Year+". Choose a matching year in the mileage log.");
            var g=grid=new Grid(p,sheet);
            int month=int.Parse(period.Substring(5),Inv);
            if(month!=1&&FormulaText(g.Cell("I",periodRow))!="EOMONTH(JAN!I"+periodRow+","+(month-1)+")")
                throw Bad("The worksheet period has changed. Check the original mileage template.");
            total=TripTotalRow(g,start);
            rateRow=TripRateRow(g,total);
            var adjustment=g.Cell("F",rateRow+1);
            if(!TripHeadings(p,g,start)||!String.IsNullOrEmpty(p.Value(adjustment)))
                throw Bad("The monthly mileage report layout or totals have changed. Choose the original blank form.");
            rate=decimal.Round(Numeric(p,g.Cell("D",rateRow)),8);
            if(rate<=0||rate>=100||First(g.Cell("D",rateRow),"f")!=null)throw Bad("Check the mileage rate in the blank form.");
            var groups=new Dictionary<string,int>();
            var formats=new Formats(p);
            for(int n=start;n<total;n++)
            {
                if(!FormulaGroup(g,"F",n,total-1,Driven(n),groups)||!FormulaGroup(g,"H",n,total-1,Net(n),groups))
                    throw Bad("Check the formulas in row "+n+". Choose a blank, unmodified month.");
                foreach(char ch in "ABCDEGIJ")
                {
                    var c=g.Cell(ch.ToString(),n);
                    if(c==null) continue;
                    if(First(c,"f")!=null||!String.IsNullOrEmpty(p.Value(c)))
                    {
                        if(n==start&&ch=='G'&&First(c,"f")==null&&First(c,"v")!=null&&
                           (!c.HasAttribute("t")||c.GetAttribute("t")=="n"))
                        {
                            preset=Amount(Numeric(p,c));
                            continue; // Always ask before clearing a preset deduction.
                        }
                        throw Bad(sheet+" already has an entry in "+ch+n+". Choose a workbook with a blank month.");
                    }
                }
                var e=g.Cell("E",n);
                if(e==null)noOdo.Add(n);
                else try{formats.CheckWritable(e);}catch(System.IO.InvalidDataException){noOdo.Add(n);}
            }
        }
    }
    public static object Describe(byte[] source,string period)
    {
        var p=new Package(source);
        if(!IsTrip(p))return Inspect(source);
        var form=new TripForm(p,period);
        return new {trip=true,sheet=PeriodSheet(period),firstRow=form.start,rowCount=form.Count,rate=form.rate,preset=form.preset,noOdo=form.noOdo};
    }
    static void Label(Grid grid,string column,int row,string text)
    {
        if(String.IsNullOrWhiteSpace(text))return;
        if(text.Length>60||text.Any(Char.IsControl))throw Bad("Use a short, single-line label.");
        var c=grid.Target(column,row);
        var v=First(c,"v");
        if(v!=null)c.RemoveChild(v);
        c.SetAttribute("t","inlineStr");
        Insert(Insert(c,"is",First(c,"extLst")),"t").InnerText=text.Trim();
    }
    static void Cache(XmlElement c,decimal number)
    {
        var v=First(c,"v")??Insert(c,"v",First(c,"extLst"));
        v.InnerText=number.ToString(Inv);
    }
    static decimal Amount(decimal? value,decimal max=9999.9m)
    {
        decimal n=value??0m;
        if(n<0||n>max||Decimal.Round(n,1)!=n)throw Bad("Use nonnegative miles with at most one decimal place.");
        return n;
    }

    public static byte[] Render(byte[] source,string period,Report request)
    {
        if(request==null)throw Bad("Review the mileage report before exporting.");
        var pkg=new Package(source);
        if(!IsTrip(pkg))
        {
            if(request.lines!=null||request.trips==null||request.trips.Keys.Any(k=>!k.StartsWith(period+"-",StringComparison.Ordinal)))
                throw Bad("Check your selected month and mileage entries.");
            return Fill(source,request.sheet,request.dateColumn,request.milesColumn,request.firstRow,request.lastRow,request.byDay,request.trips);
        }
        var form=new TripForm(pkg,period);
        var g=form.grid;
        var entries=request.lines;
        if(entries==null||entries.Count==0||entries.Count>form.Count)throw Bad("Select 1 to "+form.Count+" trip rows for this copy.");
        if(form.preset.HasValue&&!request.replaceCommute)throw Bad("Review the existing commute deduction on the first trip row.");
        var fmt=new Formats(pkg);
        if(form.preset.HasValue)
        {
            var c=g.Cell("G",form.start);
            fmt.CheckWritable(c);
            c.RemoveChild(First(c,"v"));
        }
        // Expand only if changing one of the shared distance formulas. H remains intact.
        if(entries.Where((entry,index)=>entry!=null&&!entry.start.HasValue&&
            First(g.Cell("F",form.start+index),"f").GetAttribute("t")=="shared").Any())
        {
            for(int i=form.start;i<form.total;i++)
            {
                var cell=g.Cell("F",i);
                var f=First(cell,"f");
                if(f.GetAttribute("t")!="shared")continue;
                fmt.CheckWritable(cell);
                f.RemoveAll();
                f.InnerText=Driven(i);
            }
        }
        decimal reimbursed=0,allocated=0;
        int n=form.start;
        DateTime previous=DateTime.MinValue;
        foreach(var line in entries)
        {
            DateTime day;
            if(line==null||!DateTime.TryParseExact(line.date,"yyyy-MM-dd",Inv,DateTimeStyles.None,out day)||
               day.ToString("yyyy-MM",Inv)!=period||day<previous||!line.miles.HasValue)
                throw Bad("Check the dates and miles in this report.");
            previous=day;
            decimal distance=Amount(line.miles),commute=Amount(line.commute),other=Amount(line.allocated);
            if(commute+other>distance)throw Bad("Deductions exceed distance on row "+n+".");
            if(line.start.HasValue!=line.stop.HasValue||
                (line.start.HasValue&&Amount(line.stop,9999999.9m)-Amount(line.start,9999999.9m)!=distance))
                throw Bad("Odometer readings must match the distance on row "+n+".");
            fmt.Set(g.Target("A",n),(decimal)day.ToOADate()-(pkg.epoch1904?1462:0),true);
            Label(g,"B",n,line.from);
            Label(g,"C",n,line.to);
            var total=g.Cell("F",n);
            if(line.start.HasValue)
            {
                if(form.noOdo.Contains(n))throw Bad("The stop reading is protected on row "+n+". Use distance only for this row.");
                fmt.Set(g.Target("D",n),line.start.Value,false);
                fmt.Set(g.Target("E",n),line.stop.Value,false);
            }
            else
            {
                // No invented odometer readings. Preserve the subtraction when both are later entered.
                fmt.CheckWritable(total);
                var f=First(total,"f");
                f.RemoveAll();
                f.InnerText="IF(COUNT(D"+n+":E"+n+")=2,E"+n+"-D"+n+","+distance.ToString(Inv)+")";
            }
            Cache(total,distance);
            if(line.commute.HasValue)fmt.Set(g.Target("G",n),commute,false);
            if(line.allocated.HasValue)fmt.Set(g.Target("I",n),other,false);
            Label(g,"J",n,line.program);
            decimal net=distance-commute-other;
            Cache(g.Cell("H",n),net);
            reimbursed+=net;
            allocated+=other;
            n++;
        }
        Cache(g.Cell("H",form.total),reimbursed);
        Cache(g.Cell("I",form.total),allocated);
        Cache(g.Cell("E",form.rateRow),reimbursed);
        Cache(g.Cell("F",form.rateRow),reimbursed*form.rate);
        Cache(g.Cell("F",form.rateRow+2),reimbursed*form.rate);
        fmt.Save();
        // Select just this month. Leaving the original tab selected can cause
        // edits to be applied to multiple grouped worksheets in Excel.
        var view=First(First(pkg.book,"bookViews"),"workbookView");
        if(view!=null)
        {
            int tab=Children(First(pkg.book,"sheets"),"sheet").TakeWhile(x=>x.GetAttribute("name")!=PeriodSheet(period)).Count();
            view.SetAttribute("activeTab",tab.ToString(Inv));
            foreach(string path in pkg.paths.Values)
            {
                var sheet=path==g.path?g.sheet:pkg.Read(path);
                var state=First(First(sheet,"sheetViews"),"sheetView");
                if(state==null)continue;
                if(path==g.path)state.SetAttribute("tabSelected","1");
                else if(state.HasAttribute("tabSelected"))
                {
                    state.RemoveAttribute("tabSelected");
                    pkg.Replace(path,sheet);
                }
            }
        }
        pkg.Replace(g.path,g.sheet);
        return pkg.Save();
    }
}
