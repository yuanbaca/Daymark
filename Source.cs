// The file picker grants read-only access to one CSV. The renderer receives
// an opaque per-user token, never a general-purpose open-file operation.
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

sealed partial class Daymark
{
    static readonly byte[] SourcePurpose = Encoding.UTF8.GetBytes("Daymark.selected-csv.v1");
    static readonly UTF8Encoding SourceEncoding = new UTF8Encoding(false, true);
    const int SourceLimit = 8000000;

    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, ExactSpelling=true, SetLastError=true)]
    static extern uint QueryDosDeviceW(string name, StringBuilder target, int length);

    const string LocalFileNotice = "Choose a file in a local folder outside shared, linked or cloud storage.";
    const FileAttributes RemoteFlags = FileAttributes.Offline | FileAttributes.ReparsePoint |
        (FileAttributes)(0x40000 | 0x80000 | 0x100000 | 0x400000); // Recall on open, pinned, unpinned, recall on access.

    // Check the device before probing metadata. Reject substituted drive letters,
    // shortcuts, junctions and placeholders before descending into a directory.
    // This also runs on each recheck of a link saved by an earlier version.
    static void CheckLocal(string path)
    {
        try {
            if (string.IsNullOrEmpty(path) || !Regex.IsMatch(path, @"^[A-Za-z]:[\\/]") ||
                path.IndexOf(':',2)>=0) throw new InvalidDataException();
            var device = new StringBuilder(1024);
            // In a restricted Windows app container, object namespace queries
            // can return access denied for the system drive itself. Require
            // the OS drive-type check in both environments.
            if (QueryDosDeviceW(path.Substring(0,2), device, device.Capacity)==0) {
                if (Marshal.GetLastWin32Error()!=5) throw new InvalidDataException();
            } else if (!Regex.IsMatch(device.ToString(), @"^\\Device\\HarddiskVolume[0-9]+\z", RegexOptions.IgnoreCase|RegexOptions.CultureInvariant))
                throw new InvalidDataException();
            string current = path.Substring(0,2) + @"\";
            var type = new DriveInfo(current).DriveType;
            if (type != DriveType.Fixed && type != DriveType.Removable) throw new InvalidDataException();
            path = path.Replace('/','\\').TrimEnd('\\');
            foreach (var name in new[]{"OneDrive","OneDriveCommercial","OneDriveConsumer"}) {
                var sync = Environment.GetEnvironmentVariable(name);
                if (!string.IsNullOrWhiteSpace(sync) &&
                    (path + @"\").StartsWith(sync.TrimEnd('\\') + @"\",StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException();
            }
            if (path.Length==2) return;
            var parts = path.Substring(3).Split('\\');
            for (int i=0; i<parts.Length; i++) {
                var part = parts[i];
                if (part.Length==0 || part.TrimEnd(' ','.')!=part || part.IndexOfAny(Path.GetInvalidFileNameChars())>=0 ||
                    Regex.IsMatch(part, @"^(?:con|conin\$|conout\$|prn|aux|nul|(?:com|lpt)[0-9\u00b9\u00b2\u00b3]) *(?:\.|$)|^(?:OneDrive|Dropbox|iCloudDrive|Google Drive)(?: - .*|$)|\.lnk$",
                        RegexOptions.IgnoreCase|RegexOptions.CultureInvariant))
                    throw new InvalidDataException();
                current = Path.Combine(current,part);
                bool last = i==parts.Length-1;
                FileAttributes flags;
                try { flags = File.GetAttributes(current); }
                catch(FileNotFoundException) when (last) { return; } // New export or app folder.
                if ((flags & RemoteFlags)!=0 || (!last && (flags & FileAttributes.Directory)==0))
                    throw new InvalidDataException();
            }
        } catch { throw new DaymarkVault.Notice(LocalFileNotice); }
    }

    static string SourcePath(string path, bool once=false)
    {
        CheckLocal(path);
        string ext=Path.GetExtension(path).ToLowerInvariant();
        if (ext!=".csv" && !(once && (ext==".txt" || ext==".tsv")))
            throw new DaymarkVault.Notice(once ? "Choose a CSV, TXT or TSV file." : "Choose a CSV file.");
        return Path.GetFullPath(path);
    }

    static string SourceToken(string path)
    {
        return Convert.ToBase64String(ProtectedData.Protect(SourceEncoding.GetBytes(SourcePath(path)),
            SourcePurpose, DataProtectionScope.CurrentUser));
    }

    static string SourceResult(object result)
    {
        return new JavaScriptSerializer { MaxJsonLength = 22000000 }.Serialize(result);
    }

    static string ReadSelectedSource(string token, bool once=false)
    {
        try
        {
            if (string.IsNullOrWhiteSpace(token) || token.Length > 131072) throw new InvalidDataException();
            // For one-time imports, the path comes solely from the native file picker.
            string path = once ? SourcePath(token,true) : SourcePath(SourceEncoding.GetString(ProtectedData.Unprotect(
                Convert.FromBase64String(token), SourcePurpose, DataProtectionScope.CurrentUser)));
            // Saving from Excel can replace the directory entry while a handle is open.
            var initial = File.GetLastWriteTimeUtc(path);
            byte[] content;
            using (var stream = new FileStream(path, FileMode.Open, FileAccess.Read,
                FileShare.ReadWrite | FileShare.Delete, 16384, FileOptions.SequentialScan))
            {
                if (stream.Length > SourceLimit) return SourceResult(new { error = "Choose a CSV up to 8 MB." });
                content = new byte[(int)stream.Length];
                int used = 0;
                while (used < content.Length)
                {
                    int n = stream.Read(content, used, content.Length - used);
                    if (n <= 0) throw new IOException();
                    used += n;
                }
                if (stream.Length != used) throw new IOException();
            }
            CheckLocal(path);
            var current = new FileInfo(path);
            if (current.Length != content.Length || current.LastWriteTimeUtc != initial)
                return SourceResult(new { error = "The CSV changed while being read. Save the file, then check again." });
            string name = Path.GetFileName(path), csv = SourceEncoding.GetString(content);
            return once ? SourceResult(new { name, csv }) : SourceResult(new { token, name, csv });
        }
        catch (DaymarkVault.Notice notice) { return SourceResult(new { error = notice.Message }); }
        catch (DecoderFallbackException)
        {
            return SourceResult(new { error = "Save the spreadsheet as CSV UTF-8, then try again." });
        }
        catch (FileNotFoundException)
        {
            return SourceResult(new { error = "This CSV is missing. If it moved or was renamed, select the file again." });
        }
        catch (DirectoryNotFoundException)
        {
            return SourceResult(new { error = "The CSV folder is unavailable. Reconnect the drive or select a different file." });
        }
        catch (UnauthorizedAccessException)
        {
            return SourceResult(new { error = "You no longer have permission to read this CSV. Select a readable copy." });
        }
        catch (IOException)
        {
            return SourceResult(new { error = "The CSV may be busy or offline. Save it, close Excel if necessary, then check again." });
        }
        catch
        {
            return SourceResult(new { error = "The saved link cannot be opened. Select the CSV again." });
        }
    }

    async Task<string> SourceCommand(string command, string text)
    {
        string token = text;
        bool sheet = command=="mileageTemplate";
        bool once = command=="sourceImport" || sheet;
        int sessionId = sessionVersion;
        if (command == "sourcePick" || once)
        {
            await Task.Yield();
            if (vault.Locked || sessionId!=sessionVersion) throw new DaymarkVault.Notice("Daymark was locked.");
            using (var picker = new OpenFileDialog {
                Title = sheet ? "Choose a blank company mileage CSV" : once ? "Import from this PC" : "Link a local CSV for read-only checks",
                Filter = once && !sheet ? "CSV or plain text (*.csv, *.tsv, *.txt)|*.csv;*.tsv;*.txt" : "CSV spreadsheet (*.csv)|*.csv",
                CheckFileExists = false, CheckPathExists = false, Multiselect = false, RestoreDirectory = true,
                DereferenceLinks = false, InitialDirectory=Root
            })
            {
                if (picker.ShowDialog(this) != DialogResult.OK) return "";
                if (vault.Locked || sessionId!=sessionVersion) throw new DaymarkVault.Notice("Daymark was locked.");
                token = sheet ? SourcePath(picker.FileName) : once ? picker.FileName : SourceToken(picker.FileName);
            }
        }
        else if (command != "sourceRead") throw new ArgumentException();
        var read = Task.Run(() => ReadSelectedSource(token,once));
        if (await Task.WhenAny(read, Task.Delay(12000)) != read)
            return SourceResult(new { error = "The CSV took too long to open. Check the drive and try again." });
        return await read;
    }
}
