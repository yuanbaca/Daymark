using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.Serialization.Json;
using System.Security.Cryptography;
using System.Text;
using System.Xml;
using Fields = System.Collections.Generic.Dictionary<string,object>;

sealed partial class Daymark
{
    // The native side accepts only a one-use approval for the currently saved
    // planner. It never takes filenames, directory names or deletion patterns
    // from the renderer. No PIN or copy of the plaintext lives in the ticket.
    sealed class RemovalTicket
    {
        internal readonly string Token=Guid.NewGuid().ToString("N");
        internal readonly Stopwatch Age=Stopwatch.StartNew();
        internal int Session;
        internal long Revision;
        internal string Files;
    }
    RemovalTicket removal;
    const string RetryRemoval="Your saved data or session changed. Reopen Daymark and review your selection before removing data.";
    const string InvalidRemoval="Daymark could not confirm which data to remove. Please review your selection and try again.";

    // Check again at commit, including any abandoned temporary files. CheckLocal
    // rejects cloud storage and reparse points in any component of the path.
    string CheckRemovalFiles()
    {
        if (vault.Locked) throw new DaymarkVault.Notice("Unlock Daymark first.");
        if (!loaded || readFailed || writeFailed)
            throw new DaymarkVault.Notice("Load and save your planner before removing any data.");
        CheckLocal(Root);
        var files=new StringBuilder();
        using (var hash=SHA256.Create()) {
            foreach (var suffix in new[]{"",".bak",".tmp",".bak.tmp"}) {
                string file=DataFile+suffix;
                CheckLocal(file);
                files.Append('|');
                try {
                    if ((File.GetAttributes(file)&(FileAttributes.Directory|FileAttributes.ReadOnly))!=0)
                        throw new IOException();
                    // Preflight every existing file before changing any. The vault
                    // separately compares the primary against its in-memory copy.
                    using (var stream=new FileStream(file,FileMode.Open,FileAccess.ReadWrite,FileShare.None))
                        if (suffix!="") files.Append(Convert.ToBase64String(hash.ComputeHash(stream)));
                }
                catch (FileNotFoundException) { files.Append('-'); }
            }
        }
        return files.ToString();
    }

    // Wire format is PIN (empty when disabled), LF, exact string from the most
    // recent successful load/save. Send the replacement separately to stay
    // within the existing WebView message size bound for large planners.
    string PrepareRemoval(string text)
    {
        removal=null;
        int split=text?.IndexOf('\n')??-1;
        if (split<0 || split>12 || text.Length-split-1>20000000) throw new DaymarkVault.Notice(InvalidRemoval);
        var files=CheckRemovalFiles();
        string current=vault.Read();
        if (current==null || current!=text.Substring(split+1)) throw new DaymarkVault.Notice(RetryRemoval);
        ValidatePlanner(current,false);
        vault.VerifyRemovalPin(text.Substring(0,split));
        removal=new RemovalTicket { Session=sessionVersion, Revision=vault.Revision, Files=files };
        return removal.Token;
    }

    void RemoveData(bool all,string text)
    {
        var ticket=removal;
        removal=null;
        if (ticket==null || ticket.Session!=sessionVersion || ticket.Revision!=vault.Revision ||
            ticket.Age.Elapsed>TimeSpan.FromSeconds(60)) throw new DaymarkVault.Notice(RetryRemoval);
        if (text==null || (all ? text!=ticket.Token : !text.StartsWith(ticket.Token+"\n",StringComparison.Ordinal)))
            throw new DaymarkVault.Notice(InvalidRemoval);
        string next=null;
        if (!all) {
            next=text.Substring(ticket.Token.Length+1);
            ValidatePlanner(next,true);
        }
        if (CheckRemovalFiles()!=ticket.Files) throw new DaymarkVault.Notice(RetryRemoval);
        if (all) vault.RemoveAll();
        else vault.ReplacePrivate(next);
        // A queued autosave from the old session must not recreate deleted data.
        // The renderer starts a new session by loading the committed planner.
        loaded=false;
    }

    // Keep the envelope in sync with Session.payload(). Reject unparseable
    // records, missing collections, duplicate IDs or orphan appointments
    // before either the primary or the recovery copy can be touched.
    void ValidatePlanner(string data,bool replacement)
    {
        try {
            if (string.IsNullOrWhiteSpace(data) || data.Length>20000000) throw new InvalidDataException();
            var state=(Fields)json.DeserializeObject(data);
            // JavaScriptSerializer alone also accepts bare keys and single
            // quotes, which JSON.parse would reject on the next startup.
            byte[] bytes=new UTF8Encoding(false,true).GetBytes(data);
            try {
                using (var reader=JsonReaderWriterFactory.CreateJsonReader(bytes,XmlDictionaryReaderQuotas.Max))
                    while (reader.Read()) { }
            }
            finally { Array.Clear(bytes,0,bytes.Length); }
            int version=(int)state["version"];
            var settings=(Fields)state["settings"];
            var hours=(Fields)state["hours"];
            if ((version!=2 && (replacement || version!=1)) ||
                !(settings["mode"] is string) || (int)hours["duration"]<=0 || (int)hours["gap"]<0 ||
                (replacement && !(state["prefs"] is Fields))) throw new InvalidDataException();

            var visits=(object[])state["visits"];
            var blocks=(object[])state["blocks"];
            if (state.TryGetValue("sample",out var sample) && (bool)sample) {
                if (visits.Length!=0 || blocks.Length!=0 || state.ContainsKey("source") ||
                    state.ContainsKey("history")) throw new InvalidDataException();
                return;
            }
            if (!(state["targets"] is Fields) || !(state["active"] is int)) throw new InvalidDataException();
            var clients=new HashSet<string>();
            foreach (Fields item in visits) CheckRecord(item,clients);
            var ids=new HashSet<string>(clients);
            foreach (Fields item in blocks) CheckRecord(item,ids);
            if (replacement || state.ContainsKey("history"))
                foreach (Fields item in (object[])state["history"]) {
                    CheckRecord(item,ids);
                    if (!clients.Contains((string)item["ownerId"])) throw new InvalidDataException();
                }
            if (state.TryGetValue("source",out var source) && source!=null) {
                var link=(Fields)source;
                if (!(link["token"] is string) || !(link["links"] is object[])) throw new InvalidDataException();
            }
        }
        catch { throw new DaymarkVault.Notice(InvalidRemoval); }
    }

    static void CheckRecord(Fields item,HashSet<string> ids)
    {
        var id=(string)item["id"];
        if (string.IsNullOrWhiteSpace(id) || !ids.Add(id)) throw new InvalidDataException();
    }
}
