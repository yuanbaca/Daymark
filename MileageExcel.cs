using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Xml;

// A narrow Excel template editor. No Excel process, file extraction, formula
// evaluation or network requests. Mileage and caselist templates use separate, scoped writers.
internal static partial class MileageExcel
{
    const string SS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
    const string Rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    const string Book = "xl/workbook.xml";
    const string Styles = "xl/styles.xml";
    public const int Limit = 12 * 1024 * 1024;
    static readonly CultureInfo Inv = CultureInfo.InvariantCulture;
    static InvalidDataException Bad(string message) { return new InvalidDataException(message); }

    static IEnumerable<XmlElement> Children(XmlNode parent, string tag)
    {
        if (parent == null) yield break;
        foreach (XmlNode n in parent.ChildNodes)
        {
            var e = n as XmlElement;
            if (e != null && e.LocalName == tag && e.NamespaceURI == parent.NamespaceURI) yield return e;
        }
    }

    static XmlElement First(XmlNode p, string tag) { return Children(p, tag).FirstOrDefault(); }
    static XmlElement Insert(XmlNode parent, string tag, XmlNode before = null)
    {
        var node = parent.OwnerDocument.CreateElement(parent.Prefix, tag, parent.NamespaceURI);
        parent.InsertBefore(node, before);
        return node;
    }

    sealed class Package
    {
        readonly Dictionary<string, byte[]> files = new Dictionary<string, byte[]>(StringComparer.OrdinalIgnoreCase);
        readonly List<string> strings = new List<string>();
        public readonly XmlElement book;
        public readonly Dictionary<string, string> paths = new Dictionary<string, string>();
        public readonly bool epoch1904;

        public Package(byte[] data)
        {
            if (data == null || data.Length == 0 || data.Length > Limit) throw Bad("Select a blank Excel workbook up to 12 MB.");
            using (var src = new MemoryStream(data, false))
            using (var zip = new ZipArchive(src, ZipArchiveMode.Read))
            {
                if (zip.Entries.Count > 1500) throw Bad("This workbook has too many parts.");
                long remaining = 48L * 1024 * 1024;
                foreach (var part in zip.Entries)
                {
                    string key = part.FullName;
                    if (key.Length > 512 || key.StartsWith("/") || key.Contains("\\") || key.Contains(":") ||
                        key.Split('/').Contains("..") || files.ContainsKey(key))
                        throw Bad("Unexpected or duplicate workbook parts.");
                    if (Regex.IsMatch(key, @"(^|/)(vbaProject|macrosheets|externalLinks|activeX|embeddings|_xmlsignatures|connections\.xml|queryTables)([./]|$)", RegexOptions.IgnoreCase))
                        throw Bad("Use a plain blank .xlsx without macros, signatures or linked data.");
                    if (part.Length > 16 * 1024 * 1024 || part.Length > remaining) throw Bad("The uncompressed workbook is too large.");
                    remaining -= part.Length;
                    var bytes = new byte[(int)part.Length];
                    using (var input = part.Open())
                    {
                        int pos = 0, count;
                        while (pos < bytes.Length && (count = input.Read(bytes, pos, bytes.Length - pos)) > 0) pos += count;
                        if (pos != bytes.Length || input.ReadByte() != -1) throw Bad("The workbook is damaged.");
                    }
                    files.Add(key, bytes);
                }
            }

            var types = Read("[Content_Types].xml");
            if (!Children(types, "Override").Any(o => o.GetAttribute("PartName") == "/" + Book &&
                o.GetAttribute("ContentType") == "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"))
                throw Bad("Choose a standard .xlsx workbook.");
            book = Read(Book);
            if (book.NamespaceURI != SS || book.LocalName != "workbook") throw Bad("Please save this workbook in Excel Workbook (.xlsx) format.");
            var prop = First(book, "workbookPr");
            epoch1904 = prop != null && On(prop.GetAttribute("date1904"));
            var rels = Children(Read("xl/_rels/workbook.xml.rels"), "Relationship")
                .Where(r => r.GetAttribute("Type") == Rel + "/worksheet" && r.GetAttribute("TargetMode") != "External")
                .ToDictionary(r => r.GetAttribute("Id"), r => r.GetAttribute("Target"));
            foreach (var sheet in Children(First(book, "sheets"), "sheet"))
            {
                string target;
                if ((sheet.HasAttribute("state") && sheet.GetAttribute("state") != "visible") ||
                    !rels.TryGetValue(sheet.GetAttribute("id", Rel), out target)) continue;
                target = target.StartsWith("/") ? target.Substring(1) : "xl/" + target;
                if (!target.StartsWith("xl/worksheets/", StringComparison.Ordinal) || !files.ContainsKey(target))
                    throw Bad("A worksheet could not be located.");
                paths.Add(sheet.GetAttribute("name"), target);
            }
            if (paths.Count == 0 || paths.Count > 64) throw Bad("Select a workbook with 1 to 64 visible worksheets.");
            if (Has("xl/sharedStrings.xml"))
                foreach (var si in Children(Read("xl/sharedStrings.xml"), "si")) strings.Add(Rich(si));
        }

        public bool Has(string key) { return files.ContainsKey(key); }
        public XmlElement Read(string key)
        {
            byte[] part;
            if (!files.TryGetValue(key, out part)) throw Bad("This file is missing part of the workbook.");
            var doc = new XmlDocument { XmlResolver = null, PreserveWhitespace = true };
            var settings = new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null, MaxCharactersInDocument = 16 * 1024 * 1024 };
            using (var stream = new MemoryStream(part, false))
            {
                using (var check = XmlReader.Create(stream, settings))
                {
                    int nodes = 0;
                    while (check.Read())
                        if (check.Depth > 128 || ++nodes > 500000) throw Bad("This worksheet is too complex for a Daymark template.");
                }
                stream.Position = 0;
                using (var reader = XmlReader.Create(stream, settings)) doc.Load(reader);
            }
            return doc.DocumentElement;
        }

        public void Replace(string key, XmlElement root)
        {
            using (var ms = new MemoryStream())
            {
                using (var writer = XmlWriter.Create(ms, new XmlWriterSettings { Encoding = new UTF8Encoding(false), Indent = false }))
                    root.OwnerDocument.Save(writer);
                files[key] = ms.ToArray();
            }
        }

        public void DiscardChain()
        {
            if (!files.Remove("xl/calcChain.xml")) return;
            var rels = Read("xl/_rels/workbook.xml.rels");
            foreach (var r in Children(rels, "Relationship").Where(e => e.GetAttribute("Type") == Rel + "/calcChain").ToArray()) rels.RemoveChild(r);
            Replace("xl/_rels/workbook.xml.rels", rels);
            var types = Read("[Content_Types].xml");
            foreach (var t in Children(types, "Override").Where(e => e.GetAttribute("PartName") == "/xl/calcChain.xml").ToArray()) types.RemoveChild(t);
            Replace("[Content_Types].xml", types);
        }

        public byte[] Save()
        {
            // Excel will refresh cached formula results when the copy is opened.
            var calc = First(book, "calcPr");
            if (calc == null)
            {
                var after = new HashSet<string> { "oleSize", "customWorkbookViews", "pivotCaches", "smartTagPr", "smartTagTypes",
                    "webPublishing", "fileRecoveryPr", "webPublishObjects", "extLst" };
                calc = Insert(book, "calcPr", book.ChildNodes.OfType<XmlElement>().FirstOrDefault(e => after.Contains(e.LocalName)));
            }
            calc.SetAttribute("fullCalcOnLoad", "1");
            calc.SetAttribute("forceFullCalc", "1");
            calc.SetAttribute("calcMode", "auto");
            Replace(Book, book);
            using (var ms = new MemoryStream())
            {
                using (var zip = new ZipArchive(ms, ZipArchiveMode.Create, true))
                    foreach (var part in files)
                        using (var output = zip.CreateEntry(part.Key).Open()) output.Write(part.Value, 0, part.Value.Length);
                return ms.ToArray();
            }
        }

        static string Rich(XmlElement e)
        {
            if (e == null) return "";
            return String.Concat(e.GetElementsByTagName("t", SS).Cast<XmlElement>().Where(x => x.ParentNode.LocalName != "rPh").Select(x => x.InnerText));
        }

        public string Value(XmlElement c)
        {
            if (c == null) return "";
            string kind = c.GetAttribute("t");
            if (kind == "inlineStr") return Rich(First(c, "is"));
            var v = First(c, "v");
            if (v == null) return "";
            if (kind != "s") return v.InnerText;
            int idx;
            if (!int.TryParse(v.InnerText, out idx) || idx < 0 || idx >= strings.Count) throw Bad("A shared text value is invalid.");
            return strings[idx];
        }
    }


    static bool On(string s) { return s == "1" || s == "true"; }
    static int Col(string text)
    {
        if (String.IsNullOrEmpty(text) || text.Length > 3) throw Bad("Use an Excel column letter such as B.");
        int n = 0;
        foreach (char ch in text)
        {
            if (ch < 'A' || ch > 'Z') throw Bad("Use an Excel column letter such as B.");
            n = 26 * n + ch - 'A' + 1;
        }
        if (n > 16384) throw Bad("That column is outside the worksheet.");
        return n;
    }

    static int Number(string s)
    {
        int n;
        if (!Int32.TryParse(s, NumberStyles.None, Inv, out n) || n < 1 || n > 1048576) throw Bad("Invalid worksheet row.");
        return n;
    }

    static int[] Address(string refName)
    {
        int i = 0;
        while (i < refName.Length && refName[i] >= 'A' && refName[i] <= 'Z') i++;
        return new[] { Col(refName.Substring(0, i)), Number(refName.Substring(i)) };
    }

    sealed class Grid
    {
        public readonly XmlElement sheet;
        public readonly string path;
        readonly Package pkg;
        readonly XmlElement data;
        readonly Dictionary<int, XmlElement> rows;
        readonly List<int[]> merges = new List<int[]>();
        readonly List<int[]> arrays = new List<int[]>();
        readonly List<int[]> hidden = new List<int[]>();
        Formats locked;

        public Grid(Package pkg, string name)
        {
            this.pkg = pkg;
            if (String.IsNullOrEmpty(name) || !pkg.paths.TryGetValue(name, out path)) throw Bad("Select a visible worksheet.");
            sheet = pkg.Read(path);
            data = First(sheet, "sheetData");
            if (sheet.NamespaceURI != SS || data == null) throw Bad("This worksheet is not supported.");
            var protection = First(sheet, "sheetProtection");
            if (protection != null && On(protection.GetAttribute("sheet"))) locked = new Formats(pkg);
            rows = Children(data, "row").ToDictionary(r => Number(r.GetAttribute("r")));
            foreach (var m in Children(First(sheet, "mergeCells"), "mergeCell")) AddRange(merges, m.GetAttribute("ref"));
            foreach (XmlElement formula in data.GetElementsByTagName("f", SS))
                if (formula.HasAttribute("ref") && formula.GetAttribute("t") != "shared") AddRange(arrays, formula.GetAttribute("ref"));
            foreach (var col in Children(First(sheet, "cols"), "col"))
                if (On(col.GetAttribute("hidden"))) hidden.Add(new[] { Number(col.GetAttribute("min")), Number(col.GetAttribute("max")) });
        }

        static void AddRange(List<int[]> target, string reference)
        {
            var range = reference.Replace("$", "").Split(':');
            if (range.Length == 2) target.Add(Address(range[0]).Concat(Address(range[1])).ToArray());
        }

        public XmlElement Cell(string column, int n)
        {
            XmlElement row;
            if (!rows.TryGetValue(n, out row)) return null;
            string id = column + n.ToString(Inv);
            return Children(row, "c").SingleOrDefault(c => c.GetAttribute("r") == id);
        }

        public XmlElement Target(string column, int n, bool allowFormula = false)
        {
            int k = Col(column);
            if (n < 1 || n > 1048576) throw Bad("Invalid worksheet row.");
            string id = column + n.ToString(Inv);
            if (hidden.Any(h => k >= h[0] && k <= h[1])) throw Bad("Column " + column + " is hidden. Check your columns.");
            foreach (var a in merges)
                if (k >= a[0] && k <= a[2] && n >= a[1] && n <= a[3] && (k != a[0] || n != a[1]))
                    throw Bad(id + " is inside a merged cell. Choose its top-left cell instead.");
            foreach (var a in arrays)
                if (k >= a[0] && k <= a[2] && n >= a[1] && n <= a[3])
                    throw Bad(id + " belongs to a formula range. Check your columns.");
            XmlElement row;
            if (!rows.TryGetValue(n, out row))
            {
                row = Insert(data, "row", Children(data, "row").FirstOrDefault(r => Number(r.GetAttribute("r")) > n));
                row.SetAttribute("r", n.ToString(Inv));
                rows.Add(n, row);
            }
            if (On(row.GetAttribute("hidden"))) throw Bad("Row " + n + " is hidden. Check your row range.");
            var cell = Cell(column, n);
            if (cell == null)
            {
                var next = Children(row, "c").FirstOrDefault(c => Address(c.GetAttribute("r"))[0] > k);
                cell = Insert(row, "c", next ?? First(row, "extLst"));
                cell.SetAttribute("r", id);
                row.RemoveAttribute("spans");
                ExpandDimension(column, n);
            }
            if (locked != null) locked.CheckWritable(cell);
            var f = First(cell, "f");
            var v = First(cell, "v");
            if (First(cell, "is") != null || (f != null ? !allowFormula : (v != null && v.InnerText.Length != 0)))
                throw Bad(id + " already contains a value or formula. Check the columns or use a blank copy.");
            if (f != null)
            {
                if (f.HasAttribute("t") && f.GetAttribute("t") != "normal") throw Bad(id + " contains a shared or array formula.");
                cell.RemoveChild(f);
                pkg.DiscardChain();
            }
            if (v != null) cell.RemoveChild(v);
            cell.RemoveAttribute("t");
            return cell;
        }

        void ExpandDimension(string column, int n)
        {
            var area = First(sheet, "dimension");
            if (area == null || !area.HasAttribute("ref")) return;
            var refs = area.GetAttribute("ref").Replace("$", "").Split(':');
            var tl = Address(refs[0]);
            var br = Address(refs[refs.Length - 1]);
            int k = Col(column);
            if (k >= tl[0] && k <= br[0] && n >= tl[1] && n <= br[1]) return;
            string start = k < tl[0] ? column : Regex.Match(refs[0], "^[A-Z]+").Value;
            string end = k > br[0] ? column : Regex.Match(refs[refs.Length - 1], "^[A-Z]+").Value;
            area.SetAttribute("ref", start + Math.Min(n, tl[1]).ToString(Inv) + ":" + end + Math.Max(n, br[1]).ToString(Inv));
        }
    }

    static XmlElement Style(XmlElement styles, XmlElement cell)
    {
        int index = 0;
        if (cell.HasAttribute("s") && !Int32.TryParse(cell.GetAttribute("s"), NumberStyles.None, Inv, out index)) throw Bad("Invalid cell style.");
        var xf = Children(First(styles, "cellXfs"), "xf").ElementAtOrDefault(index);
        if (xf == null) throw Bad("A cell style could not be located.");
        return xf;
    }

    sealed class Formats
    {
        readonly Package pkg;
        readonly XmlElement styles, formats;
        readonly Dictionary<XmlElement, int> dateStyles = new Dictionary<XmlElement, int>();
        bool changed;
        public Formats(Package p)
        {
            pkg = p;
            if (p.Has(Styles))
            {
                styles = p.Read(Styles);
                formats = First(styles, "cellXfs");
            }
        }

        public void CheckWritable(XmlElement cell)
        {
            if (cell == null) throw Bad("A required form cell is missing.");
            var protection = First(cell.ParentNode.ParentNode.ParentNode, "sheetProtection");
            if (protection == null || !On(protection.GetAttribute("sheet"))) return;
            var protect = First(Style(styles, cell), "protection");
            if (protect == null || (protect.GetAttribute("locked") != "0" && protect.GetAttribute("locked") != "false"))
                throw Bad(cell.GetAttribute("r") + " is a protected cell.");
        }

        // Preserve borders, shading, alignment and protection. Clone a shared
        // style only when the date needs an actual Excel date number format.
        public void Set(XmlElement cell, decimal value, bool isDate)
        {
            if (isDate)
            {
                if (formats == null) throw Bad("Choose a workbook with cell formatting or preprinted dates.");
                var xf = Style(styles, cell);
                int fid;
                Int32.TryParse(xf.GetAttribute("numFmtId"), out fid);
                var custom = Children(First(styles, "numFmts"), "numFmt").FirstOrDefault(e => e.GetAttribute("numFmtId") == fid.ToString(Inv));
                bool dateFormat = (fid >= 14 && fid <= 17) || fid == 22 || (custom != null && Regex.IsMatch(custom.GetAttribute("formatCode"), @"[dDyY]"));
                if (!dateFormat)
                {
                    int dest;
                    if (!dateStyles.TryGetValue(xf, out dest))
                    {
                        dest = Children(formats, "xf").Count();
                        var clone = (XmlElement)xf.CloneNode(true);
                        clone.SetAttribute("numFmtId", "14");
                        clone.SetAttribute("applyNumberFormat", "1");
                        formats.InsertBefore(clone, First(formats, "extLst"));
                        formats.SetAttribute("count", (dest + 1).ToString(Inv));
                        dateStyles.Add(xf, dest);
                        changed = true;
                    }
                    cell.SetAttribute("s", dest.ToString(Inv));
                }
            }
            cell.RemoveAttribute("t");
            var v = First(cell, "v") ?? Insert(cell, "v", First(cell, "extLst"));
            v.InnerText = value.ToString(Inv);
        }

        public void Save() { if (changed) pkg.Replace(Styles, styles); }
    }


    public static byte[] Fill(byte[] source, string sheetName, string dateColumn, string milesColumn, int firstRow, int lastRow,
                              bool byDay, Dictionary<string, decimal> trips)
    {
        dateColumn = (dateColumn ?? "").Trim().ToUpperInvariant();
        milesColumn = (milesColumn ?? "").Trim().ToUpperInvariant();
        Col(milesColumn);
        if (dateColumn.Length != 0 || !byDay) Col(dateColumn);
        if (firstRow < 1 || lastRow < firstRow || lastRow > 1048576 || dateColumn == milesColumn)
            throw Bad("Check your date and mileage columns and row range.");
        if (trips == null || trips.Count == 0 || trips.Count > 31) throw Bad("Select at least one mileage day in one month.");
        var pkg = new Package(source);
        var sheet = new Grid(pkg, sheetName);
        var formats = new Formats(pkg);
        var epoch = new DateTime(1904, 1, 1);
        int next = firstRow, month = 0;
        foreach (var trip in trips.OrderBy(t => t.Key, StringComparer.Ordinal))
        {
            DateTime day;
            if (!DateTime.TryParseExact(trip.Key, "yyyy-MM-dd", Inv, DateTimeStyles.None, out day) || day < epoch)
                throw Bad("A mileage date is invalid.");
            int key = day.Year * 100 + day.Month;
            if (month != 0 && key != month) throw Bad("Export a single month at a time.");
            month = key;
            if (trip.Value < 0 || trip.Value > 99999) throw Bad("Check the daily mileage amounts.");
            int row = byDay ? firstRow + day.Day - 1 : next++;
            if (row > lastRow) throw Bad("The selected rows do not cover every mileage day. Check the range.");
            if (dateColumn.Length != 0)
            {
                decimal serial = pkg.epoch1904 ? (day - epoch).Days : (decimal)day.ToOADate();
                formats.Set(sheet.Target(dateColumn, row), serial, true);
            }
            formats.Set(sheet.Target(milesColumn, row), trip.Value, false);
        }
        formats.Save();
        pkg.Replace(sheet.path, sheet.sheet);
        return pkg.Save();
    }

    // Only form layout is passed back to the planner, never arbitrary cell contents.
    public static object Inspect(byte[] source)
    {
        var pkg = new Package(source);
        var sheets = new List<object>();
        foreach (var name in pkg.paths.Keys)
        {
            var doc = pkg.Read(pkg.paths[name]);
            var rows = Children(First(doc, "sheetData"), "row").Take(120).ToArray();
            string date = "", miles = "";
            int header = 0, score = 0;
            foreach (var r in rows.Take(60))
            {
                string dc = "", mc = "";
                int options = 0;
                foreach (var c in Children(r, "c").Take(128))
                {
                    if (First(c, "f") != null) continue;
                    var value = pkg.Value(c);
                    if (value.Length > 120 || value.Length == 0) continue;
                    value = Regex.Replace(value.ToLowerInvariant(), @"[^a-z]+", " ").Trim();
                    string col = Regex.Match(c.GetAttribute("r"), "^[A-Z]+").Value;
                    if (Regex.IsMatch(value, @"^(trip date|date|travel date|date of travel|service date|day|visit date)$") &&
                        (dc.Length == 0 || value != "day")) dc = col;
                    if (Regex.IsMatch(value, @"^(?:total |daily |trip |business |total business |driven |travel |reimbursable )?(?:mileage|miles|mi)(?: traveled| driven| for day)?$"))
                    {
                        mc = col;
                        options++;
                    }
                }
                int rank = (dc != "" ? 1 : 0) + (mc != "" ? 2 : 0);
                if (rank > score)
                {
                    score = rank;
                    date = dc;
                    miles = options > 1 ? "" : mc;
                    header = Number(r.GetAttribute("r"));
                }
            }
            int first = header + 1, last = header + 31;
            bool byDay = false;
            if (date != "")
            {
                int fixedDays = 0;
                foreach (var r in rows)
                {
                    int n = Number(r.GetAttribute("r"));
                    if (n < first || n > last) continue;
                    var d = Children(r, "c").FirstOrDefault(c => c.GetAttribute("r") == date + n.ToString(Inv));
                    if (d != null && (First(d, "f") != null || pkg.Value(d) == (n - header).ToString(Inv))) fixedDays++;
                }
                if (fixedDays >= 7) { byDay = true; date = ""; }
            }
            if (miles != "")
            {
                foreach (var r in rows)
                {
                    int n = Number(r.GetAttribute("r"));
                    if (n <= first || n > last) continue;
                    var c = Children(r, "c").FirstOrDefault(v => v.GetAttribute("r") == miles + n.ToString(Inv));
                    if (c != null && First(c, "f") != null) { last = n - 1; break; }
                }
            }
            sheets.Add(new { name, date, miles, first, last, byDay, score });
        }
        return new { sheets };
    }
}
