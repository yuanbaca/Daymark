using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Cache;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;

// No account, addresses or planner data are sent. Release metadata is
// untrusted. The updater must authenticate the ZIP before using its contents.
internal sealed class GitHubFeed
{
    const string ChannelName = "Daymark-Channel.txt";
    // Avoid following links or opening placeholders that could cause a
    // background cloud download when the user is just looking at Settings.
    const FileAttributes Unavailable = FileAttributes.ReparsePoint | FileAttributes.Offline |
        (FileAttributes)(0x40000 | 0x80000 | 0x100000 | 0x400000);
    const int MaxMetadata = 1024 * 1024;
    const int MaxPackage = 128 * 1024 * 1024;
    const int MaxRedirects = 3;
    readonly Uri asset;
    public Version Version { get; }
    public string Notes { get; }
    public long Bytes { get; }

    GitHubFeed(Version version, string notes, long size, string name, string repo)
    {
        Version = version;
        Notes = notes;
        Bytes = size;
        asset = new Uri("https://github.com/" + repo + "/releases/download/v" + version + "/" + name);
    }

    // The publisher may embed a single owner/repository line in both EXEs.
    // An unconfigured build can instead use a local file beside the EXEs.
    // No arbitrary host, URL, branch, credentials or command is accepted.
    static bool ValidRepo(string repo) =>
        repo != null && repo.Length <= 140 && !repo.Contains("..") &&
        Regex.IsMatch(repo, @"\A(?![^/]*--)[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?/[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}\z");

    internal static string ReadChannel(Stream file)
    {
        if (file == null || file.Length == 0 || file.Length > 145) return null;
        var buffer = new byte[146];
        int n = 0, count;
        while (n < buffer.Length && (count = file.Read(buffer,n,buffer.Length-n)) > 0) n += count;
        if (n == buffer.Length) return null;
        int start = n >= 3 && buffer[0] == 0xEF && buffer[1] == 0xBB && buffer[2] == 0xBF ? 3 : 0;
        if (n > start && buffer[n-1] == '\n') {
            n--;
            if (n > start && buffer[n-1] == '\r') n--;
        }
        var repo = Encoding.ASCII.GetString(buffer,start,n-start);
        return ValidRepo(repo) ? repo : null;
    }

    internal static string Channel()
    {
        try {
            using (var embedded = typeof(GitHubFeed).Assembly.GetManifestResourceStream(ChannelName))
                if (embedded != null) return ReadChannel(embedded);
            var folder = AppDomain.CurrentDomain.BaseDirectory;
            if (!Regex.IsMatch(folder,@"\A[A-Za-z]:\\")) return null;
            var root = Path.GetPathRoot(folder);
            var drive = new DriveInfo(root).DriveType;
            if (drive != DriveType.Fixed && drive != DriveType.Removable) return null;
            string path = root;
            foreach (string part in Path.Combine(folder,ChannelName).Substring(root.Length).Split('\\')) {
                path = Path.Combine(path,part);
                if ((File.GetAttributes(path) & Unavailable) != 0) return null;
            }
            using (var file = File.OpenRead(path)) return ReadChannel(file);
        } catch (Exception ex) when (ex is IOException || ex is UnauthorizedAccessException ||
                                     ex is ArgumentException || ex is System.Security.SecurityException) {
            return null;
        }
    }

    static IOException InvalidFeed() =>
        new IOException("GitHub did not return a valid stable Daymark release. Try again later.");

    static object Field(Dictionary<string,object> record, string key)
    {
        return record != null && record.TryGetValue(key, out var value) ? value : null;
    }

    internal static GitHubFeed Parse(byte[] bytes, string repo)
    {
        if (!ValidRepo(repo) || bytes == null || bytes.Length == 0 || bytes.Length > MaxMetadata) throw InvalidFeed();
        Dictionary<string,object> root;
        try {
            var json = new JavaScriptSerializer { MaxJsonLength = MaxMetadata, RecursionLimit = 24 };
            var text = new UTF8Encoding(false,true).GetString(bytes);
            root = json.DeserializeObject(text) as Dictionary<string,object>;
        } catch (Exception ex) when (ex is ArgumentException || ex is InvalidOperationException ||
                                     ex is FormatException || ex is OverflowException) {
            throw InvalidFeed();
        }
        var tag = Field(root,"tag_name") as string;
        if (!false.Equals(Field(root,"draft")) || !false.Equals(Field(root,"prerelease")) ||
            tag == null || !Regex.IsMatch(tag, @"\Av[0-9]{1,5}\.[0-9]{1,5}\.[0-9]{1,5}\z") ||
            !System.Version.TryParse(tag.Substring(1),out var version) || tag != "v" + version ||
            version.Major >= 65535 || version.Minor >= 65535 || version.Build >= 65535)
            throw InvalidFeed();
        var expected = "Daymark-" + version + "-Update-x64.zip";
        var assets = Field(root,"assets") as object[];
        if (assets == null) throw InvalidFeed();
        int size = 0;
        foreach (var raw in assets) {
            var entry = raw as Dictionary<string,object>;
            if (!expected.Equals(Field(entry,"name"))) continue;
            if (size != 0 || !"uploaded".Equals(Field(entry,"state")) ||
                !(Field(entry,"size") is int n) || n <= 0 || n > MaxPackage) throw InvalidFeed();
            size = n;
        }
        if (size == 0) throw new IOException("This release has no Daymark Windows x64 package yet. Check again later.");
        var notes = Field(root,"body") as string ?? "";
        // Plain text only. Drop bidirectional overrides and other control codes.
        notes = Regex.Replace(notes, @"[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F\u202A-\u202E\u2066-\u2069]", "").Trim();
        if (notes.Length > 4096) notes = notes.Substring(0,4096) + "...";
        return new GitHubFeed(version,notes,size,expected,repo);
    }

    internal Uri AssetUrl => asset;

    internal static bool AllowedCdn(Uri uri)
    {
        return uri != null && uri.IsAbsoluteUri && uri.Scheme == Uri.UriSchemeHttps &&
            uri.IsDefaultPort && uri.UserInfo.Length == 0 && uri.Fragment.Length == 0 &&
            (uri.Host == "release-assets.githubusercontent.com" ||
             uri.Host == "objects.githubusercontent.com" ||
             uri.Host == "github-releases.githubusercontent.com");
    }

    internal static IOException StatusError(int code, bool metadata)
    {
        if (code == 404) return new IOException(metadata ?
            "No public Daymark release is available yet. You can keep using this version." :
            "The package is no longer available. Check for updates again.");
        if (code == 403 || code == 429)
            return new IOException("GitHub has denied the request or reached its request limit. Try again in an hour.");
        return new IOException("GitHub could not provide the update (HTTP " + code + "). Try again later.");
    }

    internal static void Transfer(Stream source, Stream output, long expected, Action<int> report, CancellationToken token)
    {
        bool metadata = expected == 0;
        long limit = metadata ? MaxMetadata : expected;
        if (limit <= 0 || limit > MaxPackage) throw InvalidFeed();
        var buffer = new byte[65536];
        int last = -1;
        long count = 0;
        for (;;) {
            token.ThrowIfCancellationRequested();
            int received = source.Read(buffer,0,buffer.Length);
            if (received == 0) break;
            count += received;
            if (count > limit) throw new IOException("The update response was larger than expected. Download stopped.");
            output.Write(buffer,0,received);
            if (report != null) {
                int percent = (int)(count * 100 / limit);
                if (last != percent) { report(percent); last = percent; }
            }
        }
        token.ThrowIfCancellationRequested();
        if (!metadata && count != expected)
            throw new IOException("The update download was incomplete. Please try again.");
    }

    static void Fetch(Uri start, Stream output, long expected, Action<int> report, CancellationToken cancel)
    {
        // Only the fixed API URL and our constructed download URL are ever used
        // for the first request. API redirects and repository moves are refused.
        bool metadata = expected == 0;
        var uri = start;
        using (var deadline = CancellationTokenSource.CreateLinkedTokenSource(cancel)) {
            deadline.CancelAfter(metadata ? TimeSpan.FromSeconds(30) : TimeSpan.FromMinutes(20));
            try {
                for (int redirects = 0;; redirects++) {
                    deadline.Token.ThrowIfCancellationRequested();
                    var request = WebRequest.CreateHttp(uri);
                    request.Method = "GET";
                    request.UserAgent = "Daymark-Windows-Updater";
                    request.Accept = metadata ? "application/vnd.github+json" : "application/octet-stream";
                    request.AllowAutoRedirect = false;
                    request.Proxy = null;
                    request.Credentials = null;
                    request.CookieContainer = null;
                    request.AutomaticDecompression = DecompressionMethods.None;
                    request.CachePolicy = new RequestCachePolicy(RequestCacheLevel.BypassCache);
                    request.Timeout = request.ReadWriteTimeout = metadata ? 15000 : 45000;
                    using (deadline.Token.Register(request.Abort))
                    using (var response = (HttpWebResponse)request.GetResponse()) {
                        int code = (int)response.StatusCode;
                        if (!metadata && (code == 301 || code == 302 || code == 303 || code == 307 || code == 308)) {
                            string where = response.Headers[HttpResponseHeader.Location];
                            if (redirects >= MaxRedirects || string.IsNullOrWhiteSpace(where) ||
                                !Uri.TryCreate(uri,where,out var next) || !AllowedCdn(next))
                                throw new IOException("The package download was redirected outside the permitted GitHub release locations.");
                            uri = next;
                            continue;
                        }
                        if (code != 200) throw StatusError(code,metadata);
                        long size = response.ContentLength;
                        if (response.Headers[HttpResponseHeader.ContentRange] != null ||
                            (metadata ? size > MaxMetadata : size >= 0 && size != expected))
                            throw new IOException("The GitHub response size did not match. Check for updates again.");
                        using (var stream = response.GetResponseStream())
                            Transfer(stream,output,expected,report,deadline.Token);
                        return;
                    }
                }
            } catch (Exception ex) when (ex is WebException || deadline.IsCancellationRequested) {
                var web = ex as WebException;
                using (var response = web?.Response as HttpWebResponse) {
                    cancel.ThrowIfCancellationRequested();
                    if (deadline.IsCancellationRequested || web?.Status == WebExceptionStatus.Timeout)
                        throw new IOException("The connection to GitHub timed out. Try again later.");
                    if (response != null) throw StatusError((int)response.StatusCode,metadata);
                    throw new IOException("Could not reach GitHub. Check your internet connection or use a signed local update.");
                }
            }
        }
    }

    public static GitHubFeed Check(CancellationToken cancel)
    {
        cancel.ThrowIfCancellationRequested();
        var repo = Channel();
        if (repo == null) throw new IOException("Online updates are not set up. You can open a signed ZIP instead.");
        var latest = new Uri("https://api.github.com/repos/" + repo + "/releases/latest");
        using (var response = new MemoryStream()) {
            Fetch(latest,response,0,null,cancel);
            return Parse(response.ToArray(),repo);
        }
    }

    public void Download(string newFile, Action<int> reportPercent, CancellationToken cancel)
    {
        cancel.ThrowIfCancellationRequested();
        var file = new FileStream(newFile,FileMode.CreateNew,FileAccess.Write,FileShare.None,65536,FileOptions.SequentialScan);
        try {
            using (file) {
                Fetch(asset,file,Bytes,reportPercent,cancel);
                file.Flush(true);
            }
        } catch {
            try { File.Delete(newFile); } catch { /* Remains in caller's private staging folder. */ }
            throw;
        }
    }
}
