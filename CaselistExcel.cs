using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.RegularExpressions;
using System.Xml;

// Reuse the bounded local OOXML reader, protected-cell checks and styling
// support. The renderer gets candidate headers, never the workbook contents.
internal static partial class MileageExcel
{
    public sealed class CaseColumn
    {
        public string col {get;set;}
        public string label {get;set;}
        public bool formula {get;set;}
        public string key {get;set;}
    }
    public sealed class CaseHeader
    {
        public string sheet {get;set;}
        public int header {get;set;}
        public int first {get;set;}
        public int end {get;set;}
        public bool caseLoad {get;set;}
        public int pendingFirst {get;set;}
        public int pendingEnd {get;set;}
        public string sectionLabel {get;set;}
        public List<CaseColumn> columns {get;set;}
        internal int score;
    }
    public sealed class CaseField
    {
        public string col {get;set;}
        public string type {get;set;}
    }
    public sealed class CaseRequest
    {
        public string token {get;set;}
        public string month {get;set;}
        public int copy {get;set;}
        public string sheet {get;set;}
        public int header {get;set;}
        public int first {get;set;}
        public bool caseLoad {get;set;}
        public int end {get;set;}
        public int pendingFirst {get;set;}
        public int pendingEnd {get;set;}
        public CaseField[] fields {get;set;}
        public string[][] rows {get;set;}
        public string[][] pending {get;set;}
    }
    static readonly Regex CaseWords=new Regex(@"\b(name|client|consumer|phone|address|case|member|dob|id|contact|county|caseload|caselist|record|recipient|person|individual|birth|email|account)\b",RegexOptions.IgnoreCase|RegexOptions.CultureInvariant);

    public static List<CaseHeader> DescribeCase(byte[] bytes)
    {
        return CaseHeaders(new Package(bytes));
    }

    static string CaseHeadingKey(string text)
    {
        return Regex.Replace(text.ToLowerInvariant(), "[^a-z]", "")
            .Replace("cancellations","cancelations");
    }

    // These are suggestions for individual columns. Never infer a field from
    // a fixed position, since a missing or moved heading could shift a row.
    static string MonthlyRole(string label)
    {
        string key=CaseHeadingKey(label);
        if(Regex.IsMatch(key,@"^(client|person|individual|member|consumer|participant|customer)?(full)?name$"))return "name";
        if(Regex.IsMatch(key,@"^(residencelocation|(home|primary|full|residential|client)?address)$"))return "address";
        if(Regex.IsMatch(key,@"^(scheduled)?(appointment|visit|appt)dates?$"))return "appointmentDates";
        if(Regex.IsMatch(key,@"^(noshows?((and)?cancelations?)?|missedvisits?|cancelations?)$"))return "missed";
        if(Regex.IsMatch(key,@"^(outreach|followup)[a-z]*$"))return "outreach";
        if(Regex.IsMatch(key,@"^[a-z]+(appt|appointment)$"))return "secondary";
        return null;
    }

    static bool MonthlyCandidate(CaseHeader header)
    {
        var roles=new HashSet<string>(header.columns.Select(c=>c.key));
        return roles.Contains("name")&&roles.Contains("appointmentDates")&&
            (roles.Contains("missed")||roles.Contains("outreach")||roles.Contains("secondary"));
    }

    static string CaseColumnName(XmlElement cell)
    {
        string col=Regex.Match(cell.GetAttribute("r"),"^[A-Z]+").Value;
        Col(col);
        return col;
    }

    // Preprinted row numbers may be interrupted by empty lines. A column
    // with a mapped role can never be classified as a numbering column.
    static HashSet<string> NumberColumns(Package pkg,CaseHeader layout,List<XmlElement> rows)
    {
        var reserved=new HashSet<string>();
        int first=layout.columns.Where(c=>c.key!=null).Min(c=>Col(c.col));
        var counters=new Dictionary<string,List<int>>();
        foreach(var row in rows){
            if(Number(row.GetAttribute("r"))<=layout.header)continue;
            foreach(var cell in Children(row,"c")){
                string col=CaseColumnName(cell);
                if(Col(col)>=first||First(cell,"f")!=null)continue;
                string value=pkg.Value(cell);
                if(!Regex.IsMatch(value,@"^[0-9]{1,4}$"))continue;
                List<int> numbers;
                if(!counters.TryGetValue(col,out numbers))numbers=counters[col]=new List<int>();
                numbers.Add(Int32.Parse(value,Inv));
            }
        }
        foreach(var pair in counters){
            var field=layout.columns.FirstOrDefault(c=>c.col==pair.Key);
            if(field!=null&&CaseWords.IsMatch(field.label))continue;
            var numbers=pair.Value;
            if(numbers.Count>=2&&numbers[0]==1&&numbers.Skip(1).Select((n,i)=>n>numbers[i]||n==1).All(valid=>valid))
                reserved.Add(pair.Key);
        }
        foreach(var col in layout.columns)
            if(col.key==null&&Regex.IsMatch(CaseHeadingKey(col.label),@"^(staff(name)?|worker|assignedworker|casemanager|assignee|employee(name)?|number|no|index|rownumber)$"))
                reserved.Add(col.col);
        return reserved;
    }

    static bool BodyRow(XmlElement row,HashSet<string> columns)
    {
        return !On(row.GetAttribute("hidden"))&&
            Children(row,"c").Where(c=>columns.Contains(CaseColumnName(c))).Take(2).Count()==2;
    }

    // Infer the contiguous, preformatted area only. A sparse workbook can
    // still be configured by explicitly selecting its row ranges.
    static int FormattedEnd(List<XmlElement> rows,int first,HashSet<string> columns)
    {
        int last=first-1;
        foreach(var row in rows){
            int n=Number(row.GetAttribute("r"));
            if(n<first)continue;
            if(n!=last+1||n>=first+500||!BodyRow(row,columns))break;
            last=n;
        }
        return last<first?0:last;
    }

    static void DescribeMonthly(Package pkg,CaseHeader header,List<XmlElement> rows,List<int[]> hidden)
    {
        var reserved=NumberColumns(pkg,header,rows);
        header.columns.RemoveAll(c=>reserved.Contains(c.col));
        var columns=new HashSet<string>(header.columns.Select(c=>c.col));
        var body=new HashSet<int>(rows.Where(r=>BodyRow(r,columns)).Select(r=>Number(r.GetAttribute("r"))));
        int divider=0;
        // Check the entire sheet below the headings, including rows and
        // columns that would not be written in the current export.
        foreach(var row in rows){
            int n=Number(row.GetAttribute("r"));
            if(n<=header.header)continue;
            bool numbered=Children(row,"c").Any(c=>reserved.Contains(CaseColumnName(c))&&Regex.IsMatch(pkg.Value(c),@"^[0-9]{1,4}$"));
            foreach(var cell in Children(row,"c")){
                if(First(cell,"f")!=null)throw Bad("The monthly list contains a formula. Choose a blank copy.");
                string value=pkg.Value(cell);
                if(String.IsNullOrWhiteSpace(value))continue;
                string col=CaseColumnName(cell);
                if(reserved.Contains(col)&&Regex.IsMatch(value,@"^[0-9]{1,4}$"))continue;
                // A divider is a single title, never a regular client row.
                int k=Col(col);
                if(!numbered&&divider==0&&n>header.first&&n<header.header+1200&&!On(row.GetAttribute("hidden"))&&
                   !hidden.Any(h=>h[0]<=k&&k<=h[1])&&value.Length<=160){
                    value=Regex.Replace(value,@"\s+"," ").Trim();
                    var field=header.columns.FirstOrDefault(c=>c.col==col);
                    bool sparse=Children(row,"c").Count()==1;
                    bool named=Regex.IsMatch(CaseHeadingKey(value),@"(pending|waitlist|waitinglist|onhold|unscheduled|referrals)$")&&
                        (!body.Contains(n)||field!=null&&field.key=="appointmentDates");
                    bool titleRow=sparse&&body.Contains(n-1)&&body.Contains(n+1)&&
                        field!=null&&field.key!="name"&&field.key!="address"&&value.Any(Char.IsLetter)&&
                        value.All(ch=>Char.IsLetter(ch)||" &-/".Contains(ch));
                    if(value.Length<=80&&(named||titleRow)){
                        divider=n;header.sectionLabel=value;
                        continue;
                    }
                }
                throw Bad("This monthly list contains existing entries. Choose a blank copy with all client rows empty.");
            }
        }
        header.caseLoad=true;
        if(divider>0){
            header.end=divider-1;
            header.pendingFirst=divider+1;
            header.pendingEnd=FormattedEnd(rows,header.pendingFirst,columns);
        }else header.end=FormattedEnd(rows,header.first,columns);
        header.score+=10000;
    }

    static List<CaseHeader> CaseHeaders(Package pkg)
    {
        var result=new List<CaseHeader>();
        foreach(var name in pkg.paths.Keys){
            var grid=new Grid(pkg,name);
            var all=Children(First(grid.sheet,"sheetData"),"row").ToList();
            var hidden=Children(First(grid.sheet,"cols"),"col").Where(c=>On(c.GetAttribute("hidden")))
                .Select(c=>new[]{ Number(c.GetAttribute("min")), Number(c.GetAttribute("max")) }).ToList();
            var candidates=new List<CaseHeader>();
            foreach(var row in all.Take(50)){
                int r=Number(row.GetAttribute("r"));
                if(r>500||On(row.GetAttribute("hidden")))continue;
                var cols=new List<CaseColumn>();
                int score=0;
                foreach(var c in Children(row,"c")){
                    if(First(c,"f")!=null)continue;
                    string label=Regex.Replace(pkg.Value(c),@"\s+"," ").Trim();
                    if(label.Length==0||label.Length>160||!label.Any(Char.IsLetter))continue;
                    string col=CaseColumnName(c);
                    int k=Col(col);
                    if(hidden.Any(h=>h[0]<=k&&k<=h[1]))continue;
                    cols.Add(new CaseColumn{col=col,label=label,key=MonthlyRole(label)});
                    if(CaseWords.IsMatch(label))score+=10;
                    if(cols.Count>128)break;
                }
                if(cols.Count<2||cols.Count>128)continue;
                candidates.Add(new CaseHeader{sheet=name,header=r,first=r+1,score=score+cols.Count,columns=cols});
            }
            if(candidates.Count==0)continue;
            var monthly=candidates.FirstOrDefault(MonthlyCandidate);
            if(monthly!=null){
                DescribeMonthly(pkg,monthly,all,hidden);
                result.Add(monthly);
                continue;
            }
            // A title row may contain several separate labels. Offer
            // alternate heading rows on multi-section forms, and allow
            // nonstandard column names on an otherwise blank table.
            var ranked=candidates.OrderByDescending(c=>c.score).ToList();
            var headings=ranked.Where(c=>c.score>c.columns.Count).Take(5).ToList();
            if(headings.Count==0)headings.Add(ranked[0]);
            foreach(var best in headings){
                int last=best.header;
                foreach(var row in all){
                    int r=Number(row.GetAttribute("r"));
                    if(r<best.first)continue;
                    if(r>last+1||r>best.first+499||On(row.GetAttribute("hidden")))break;
                    if(Children(row,"c").Count()<2)break;
                    last=r;
                }
                best.end=last>=best.first?last:0;
                foreach(var col in best.columns)
                    col.formula=First(grid.Cell(col.col,best.first),"f")!=null;
                result.Add(best);
            }
        }
        if(result.Count==0)throw Bad("Choose a blank caselist with a row of column headings such as Name, Phone and Address near the top.");
        return result.OrderByDescending(c=>c.score).ToList();
    }

    static int ValidateCaseRanges(CaseRequest req,CaseHeader layout,int active,int pending)
    {
        if(!req.caseLoad&&!layout.caseLoad){
            if(pending>0)throw Bad("This worksheet does not have a separate pending section.");
            return 0;
        }
        // Existing linked monthly templates may use the original request
        // shape. They must still match the workbook's detected boundaries.
        if(!req.caseLoad&&req.first!=layout.first)throw Bad("Check the first client row on this template.");
        int end=req.caseLoad?req.end:layout.end;
        int next=req.caseLoad?req.pendingFirst:layout.pendingFirst;
        int last=req.caseLoad?req.pendingEnd:layout.pendingEnd;
        if(end<req.first||end>req.first+499)
            throw Bad("Choose between 1 and 500 rows in the first section.");
        bool second=next!=0||last!=0;
        if(second&&(next<=end||next>layout.header+1200||last<next||last>next+499||last>layout.header+1200))
            throw Bad("Place the second section after the first. Use up to 500 rows and stay within 1,200 rows of the headings.");
        if(layout.pendingFirst>0&&(end>=layout.pendingFirst-1||(second&&next<layout.pendingFirst)))
            throw Bad("The selected rows would cross the section divider. Leave the divider in place.");
        if(active>end-req.first+1||pending>(second?last-next+1:0))
            throw Bad("The selected clients exceed the available rows. Review the sections or select fewer clients for this copy.");
        return next;
    }

    // For a manually configured table, protect unused values in both
    // designated sections. Calculated columns remain part of the template.
    static void CheckTableRegions(Package pkg,Grid grid,CaseHeader layout,CaseRequest req,HashSet<string> mapped)
    {
        var numbers=new HashSet<string>(layout.columns.Where(c=>!mapped.Contains(c.col)&&
            Regex.IsMatch(CaseHeadingKey(c.label),@"^(row|rowno|rownumber|index|no|number)$")).Select(c=>c.col));
        foreach(var row in Children(First(grid.sheet,"sheetData"),"row")){
            int n=Number(row.GetAttribute("r"));
            if(!(n>=req.first&&n<=req.end)&&!(n>=req.pendingFirst&&n<=req.pendingEnd))continue;
            foreach(var c in Children(row,"c")){
                string col=CaseColumnName(c);
                if(First(c,"f")!=null){
                    if(mapped.Contains(col))throw Bad("A selected monthly column contains a formula. Leave that column blank.");
                    continue;
                }
                string value=pkg.Value(c);
                if(String.IsNullOrWhiteSpace(value)||numbers.Contains(col)&&Regex.IsMatch(value,@"^\d{1,4}$"))continue;
                throw Bad("A selected monthly section already contains entries. Choose a blank copy or adjust the row ranges.");
            }
        }
    }

    public static byte[] FillCase(byte[] source,CaseRequest req)
    {
        if(req==null)throw Bad("Choose clients to include in this copy.");
        var active=req.rows??new string[0][];
        var pending=req.pending??new string[0][];
        long count=active.LongLength+pending.LongLength;
        if(req.fields==null||req.fields.Length==0||req.fields.Length>128||
           count==0||count>500||req.header<1||req.header>500||req.first<=req.header||
           req.first>req.header+100||count*req.fields.Length>30000)
            throw Bad("Check your fields, client count and starting row. Export up to 500 clients and 30,000 cells per copy.");
        var pkg=new Package(source);
        var layout=CaseHeaders(pkg).SingleOrDefault(c=>c.sheet==req.sheet&&c.header==req.header);
        if(layout==null)throw Bad("Review the selected worksheet again.");
        int pendingFirst=ValidateCaseRanges(req,layout,active.Length,pending.Length);
        var grid=new Grid(pkg,layout.sheet);
        var formats=new Formats(pkg);
        var columns=new HashSet<string>();
        foreach(var field in req.fields)
            if(field==null||!layout.columns.Any(c=>c.col==field.col)||!columns.Add(field.col)||
               (field.type!="text"&&field.type!="date"&&field.type!="number"))
                throw Bad("Check the caselist column settings.");
        if(req.caseLoad&&!layout.caseLoad)CheckTableRegions(pkg,grid,layout,req,columns);
        var wrap=new List<XmlElement>();
        WriteCaseRows(pkg,grid,formats,req.fields,active,req.first,layout.caseLoad||req.caseLoad,wrap);
        if(pending.Length>0)WriteCaseRows(pkg,grid,formats,req.fields,pending,pendingFirst,true,wrap);
        formats.Save();
        WrapCaseCells(pkg,grid,wrap);
        pkg.Replace(grid.path,grid.sheet);
        return pkg.Save();
    }

    static void WriteCaseRows(Package pkg,Grid grid, Formats formats, CaseField[] fields,
                              string[][] rows, int n, bool caseLoad,List<XmlElement> wrap)
    {
        foreach(var row in rows){
            if(row==null||row.Length!=fields.Length||row.All(String.IsNullOrWhiteSpace))
                throw Bad("A client has no data for the selected columns. Review the selection.");
            for(int j=0;j<row.Length;j++){
                var field=fields[j];
                var value=(row[j]??"").Trim();
                // Check even empty inputs. Never combine a client with existing
                // values from a different person in a mapped column.
                var cell=grid.Target(field.col,n);
                if(value.Length==0)continue;
                if(value.Length>8000||Regex.IsMatch(value,@"[\x00-\x08\x0B\x0C\x0E-\x1F]"))
                    throw Bad("A caselist entry is too long or contains unsupported control characters.");
                if(field.type=="date"){
                    DateTime date;
                    if(!DateTime.TryParseExact(value,"yyyy-MM-dd",Inv,DateTimeStyles.None,out date)||
                       date<new DateTime(pkg.epoch1904?1904:1900,1,1))throw Bad("Check the dates on row "+n+".");
                    int days=(date-new DateTime(pkg.epoch1904?1904:1899,pkg.epoch1904?1:12,pkg.epoch1904?1:31)).Days;
                    if(!pkg.epoch1904&&date>=new DateTime(1900,3,1))days++;
                    formats.Set(cell,days,true);
                }else if(field.type=="number"){
                    decimal valueNumber;
                    if(value.Length>16||!Decimal.TryParse(value,NumberStyles.AllowDecimalPoint|NumberStyles.AllowLeadingSign,Inv,out valueNumber))
                        throw Bad("Check the numbers on row "+n+".");
                    formats.Set(cell,valueNumber,false);
                }else{
                    // Inline text preserves leading zeros and prevents user input
                    // beginning with '=', '+' or '@' from becoming a formula.
                    cell.SetAttribute("t","inlineStr");
                    value=value.Replace("\r\n","\n").Replace('\r','\n');
                    var t=Insert(Insert(cell,"is",First(cell,"extLst")),"t");
                    t.InnerText=Regex.Replace(value,@"_x[0-9A-Fa-f]{4}_",m=>"_x005F_"+m.Value.Substring(1));
                    if((caseLoad||value.Contains("\n"))&&FitCaseText(grid,cell,field.col,value))wrap.Add(cell);
                }
            }
            n++;
        }
    }

    // Create the standard style part only for a plain workbook that has
    // none. Existing formats, including date styles added above, stay intact.
    static XmlElement CaseStyles(Package pkg)
    {
        if(pkg.Has(Styles))return pkg.Read(Styles);
        var rels=pkg.Read("xl/_rels/workbook.xml.rels");
        var types=pkg.Read("[Content_Types].xml");
        var links=Children(rels,"Relationship").ToList();
        if(links.Any(e=>e.GetAttribute("Type")==Rel+"/styles")||
           Children(types,"Override").Any(e=>e.GetAttribute("PartName")=="/"+Styles))
            throw Bad("The workbook has a missing or unusual style file. Save it as a standard Excel workbook and retry.");
        int id=1;
        while(links.Any(e=>e.GetAttribute("Id")=="rId"+id.ToString(Inv)))id++;
        var link=Insert(rels,"Relationship");
        link.SetAttribute("Id","rId"+id.ToString(Inv));
        link.SetAttribute("Type",Rel+"/styles");
        link.SetAttribute("Target","styles.xml");
        var part=Insert(types,"Override");
        part.SetAttribute("PartName","/"+Styles);
        part.SetAttribute("ContentType","application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml");
        pkg.Replace("xl/_rels/workbook.xml.rels",rels);
        pkg.Replace("[Content_Types].xml",types);
        var doc=new XmlDocument { XmlResolver=null };
        doc.LoadXml("<styleSheet xmlns='"+SS+@"'>
          <fonts count='1'><font><sz val='11'/><name val='Calibri'/></font></fonts>
          <fills count='2'><fill><patternFill patternType='none'/></fill><fill><patternFill patternType='gray125'/></fill></fills>
          <borders count='1'><border/></borders>
          <cellStyleXfs count='1'><xf numFmtId='0' fontId='0' fillId='0' borderId='0'/></cellStyleXfs>
          <cellXfs count='1'><xf numFmtId='0' fontId='0' fillId='0' borderId='0' xfId='0'/></cellXfs>
          <cellStyles count='1'><cellStyle name='Normal' xfId='0' builtinId='0'/></cellStyles>
        </styleSheet>");
        return doc.DocumentElement;
    }

    // A shared format can also be used on unrelated cells or sheets. Only
    // cells that actually need wrapping receive the cloned style.
    static void WrapCaseCells(Package pkg,Grid grid,List<XmlElement> cells)
    {
        if(cells.Count==0)return;
        var styles=CaseStyles(pkg);
        var xfs=First(styles,"cellXfs");
        var original=Children(xfs,"xf").ToList();
        int count=original.Count;
        var cache=new Dictionary<int,int>();
        foreach(var cell in cells){
            string raw=cell.GetAttribute("s");
            if(raw=="")raw=((XmlElement)cell.ParentNode).GetAttribute("s");
            if(raw==""){
                int k=Col(CaseColumnName(cell));
                foreach(var col in Children(First(grid.sheet,"cols"),"col"))
                    if(Number(col.GetAttribute("min"))<=k&&k<=Number(col.GetAttribute("max")))raw=col.GetAttribute("style");
            }
            int index=0,dest;
            if((raw!=""&&!Int32.TryParse(raw,NumberStyles.None,Inv,out index))||index>=original.Count)
                throw Bad("A caselist cell has an invalid style. Save a fresh blank workbook.");
            if(!cache.TryGetValue(index,out dest)){
                var xf=original[index];
                var existing=First(xf,"alignment");
                dest=index;
                if(existing==null||!On(existing.GetAttribute("wrapText"))||On(existing.GetAttribute("shrinkToFit"))||
                   xf.HasAttribute("applyAlignment")&&!On(xf.GetAttribute("applyAlignment"))){
                    var clone=(XmlElement)xf.CloneNode(true);
                    var alignment=First(clone,"alignment")??Insert(clone,"alignment",First(clone,"protection")??First(clone,"extLst"));
                    alignment.SetAttribute("wrapText","1");
                    alignment.RemoveAttribute("shrinkToFit");
                    clone.SetAttribute("applyAlignment","1");
                    xfs.InsertBefore(clone,First(xfs,"extLst"));
                    dest=count++;
                }
                cache.Add(index,dest);
            }
            if(index!=dest)cell.SetAttribute("s",dest.ToString(Inv));
        }
        if(count!=original.Count){
            xfs.SetAttribute("count",count.ToString(Inv));
            pkg.Replace(Styles,styles);
        }
    }

    // Estimate wrapping at the template's column width. Grow each row only
    // when a cell needs more height than the template or a previous field.
    static bool FitCaseText(Grid grid,XmlElement cell,string column,string value)
    {
        int k=Col(column);
        double width=8.43,defaultHeight=0;
        var defaults=First(grid.sheet,"sheetFormatPr");
        if(defaults!=null){
            double w;
            if(Double.TryParse(defaults.GetAttribute("defaultColWidth"),NumberStyles.AllowDecimalPoint,Inv,out w)&&w>0)width=w;
            Double.TryParse(defaults.GetAttribute("defaultRowHeight"),NumberStyles.AllowDecimalPoint,Inv,out defaultHeight);
        }
        foreach(var col in Children(First(grid.sheet,"cols"),"col")){
            double specified;
            if(Number(col.GetAttribute("min"))<=k&&k<=Number(col.GetAttribute("max"))&&
               Double.TryParse(col.GetAttribute("width"),NumberStyles.AllowDecimalPoint,Inv,out specified)&&specified>0)
                width=specified;
        }
        int capacity=Math.Max(1,(int)(Math.Min(255,width)*0.85));
        int lines=0;
        foreach(string paragraph in value.Split('\n')){
            int start=0;
            lines++;
            while(paragraph.Length-start>capacity){
                int split=paragraph.LastIndexOf(' ',start+capacity,capacity);
                start=split>start?split+1:start+capacity;
                lines++;
            }
        }
        if(lines==1)return false;
        var row=(XmlElement)cell.ParentNode;
        double was;
        if(!Double.TryParse(row.GetAttribute("ht"),NumberStyles.AllowDecimalPoint,Inv,out was))was=defaultHeight;
        int needed=Math.Min(409,lines*16);
        if(needed<=was)return true;
        row.SetAttribute("ht",needed.ToString(Inv));
        row.SetAttribute("customHeight","1");
        return true;
    }
}
