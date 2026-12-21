using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

// Only the bundled public key can authorize a package. No file paths, commands
// or key material are taken from release notes, archive metadata or manifest.
internal static class SignedPackage
{
    public static readonly string[] Files = {
        "Daymark.exe", "DaymarkUpdater.exe", "MapUpdater.exe",
        "Microsoft.Web.WebView2.Core.dll", "Microsoft.Web.WebView2.WinForms.dll",
        "WebView2Loader.dll", "WebView2-LICENSE.txt", "WebView2-NOTICE.txt",
        "Start-Here.txt"
    };
    const string Manifest = "Daymark.manifest", Signature = "Daymark.sig";
    const string BadPackage = "This is not a valid Daymark Windows update. Use the original signed ZIP.";
    const string BadSignature = "Daymark could not verify the publisher signature. The update was rejected.";
    const string LocalOnly = "Use a downloaded ZIP and an installation folder on a local drive outside linked or cloud folders.";
    const long MB = 1024L * 1024L;
    const FileAttributes BadFlags = FileAttributes.ReparsePoint | FileAttributes.Offline |
        (FileAttributes)(0x40000 | 0x80000 | 0x100000 | 0x400000);
    static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);

    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, ExactSpelling=true, SetLastError=true)]
    static extern bool CreateDirectoryW(string path, IntPtr security);

    static void LocalPath(string path, bool newFolder)
    {
        if (string.IsNullOrEmpty(path) || !Regex.IsMatch(path, @"^[A-Za-z]:\\") ||
            path.IndexOf(':', 2) >= 0 || Path.GetFullPath(path) != path)
            throw new InvalidDataException(LocalOnly);
        string dir = path.Substring(0, 3);
        var type = new DriveInfo(dir).DriveType;
        if (type != DriveType.Fixed && type != DriveType.Removable)
            throw new InvalidDataException(LocalOnly);
        foreach (var part in path.Substring(3).Split('\\')) {
            if (part.Length == 0 || part.TrimEnd(' ', '.') != part || part.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0)
                throw new InvalidDataException(LocalOnly);
            dir = Path.Combine(dir, part);
            if (newFolder && dir == path) {
                if (File.Exists(dir) || Directory.Exists(dir))
                    throw new IOException("A staging folder already exists. Retry the update.");
                return;
            }
            var flags = File.GetAttributes(dir);
            if ((flags & BadFlags) != 0 || ((flags & FileAttributes.Directory) != 0) != (dir != path))
                throw new InvalidDataException(LocalOnly);
        }
    }

    // Bound the central directory before ZipArchive allocates its entry list.
    // Release packages are small, single-disk archives without ZIP64 or comments.
    static void CheckContainer(FileStream file)
    {
        if (file.Length < 22 || file.Length > 512 * MB) throw new InvalidDataException(BadPackage);
        file.Position = file.Length - 22;
        using (var reader = new BinaryReader(file, Utf8, true)) {
            if (reader.ReadUInt32() != 0x06054b50 || reader.ReadUInt32() != 0 ||
                reader.ReadUInt16() != Files.Length + 2 || reader.ReadUInt16() != Files.Length + 2)
                throw new InvalidDataException(BadPackage);
            long size = reader.ReadUInt32(), offset = reader.ReadUInt32();
            if (size > 65536 || offset + size != file.Length - 22 || reader.ReadUInt16() != 0)
                throw new InvalidDataException(BadPackage);
        }
        file.Position = 0;
    }

    static Dictionary<string,ZipArchiveEntry> Entries(ZipArchive zip)
    {
        var allowed = new HashSet<string>(Files, StringComparer.Ordinal) { Manifest, Signature };
        var result = new Dictionary<string,ZipArchiveEntry>(StringComparer.Ordinal);
        long total = 0;
        foreach (var entry in zip.Entries) {
            string name = entry.FullName;
            if (!allowed.Remove(name)) throw new InvalidDataException(BadPackage);
            int attr = entry.ExternalAttributes, unixType = (attr >> 16) & 0xf000;
            long max = name == Manifest ? 4096 : name == Signature ? 1024 : 64 * MB;
            if ((attr & 0x410) != 0 || (unixType != 0 && unixType != 0x8000) ||
                entry.Length < 1 || entry.Length > max || entry.CompressedLength < 1 ||
                entry.CompressedLength > 512 * MB || (total += entry.Length) > 640 * MB)
                throw new InvalidDataException(BadPackage);
            result.Add(name,entry);
        }
        if (allowed.Count != 0) throw new InvalidDataException(BadPackage);
        return result;
    }

    static byte[] SmallEntry(ZipArchiveEntry entry)
    {
        var bytes = new byte[(int)entry.Length];
        using (var input = entry.Open()) {
            for (int pos = 0; pos < bytes.Length;) {
                int n = input.Read(bytes,pos,bytes.Length-pos);
                if (n <= 0) throw new InvalidDataException(BadPackage);
                pos += n;
            }
            if (input.ReadByte() != -1) throw new InvalidDataException(BadPackage);
        }
        return bytes;
    }

    static Version Verify(byte[] bytes, byte[] signature, string publicKeyXml, string[] hashes)
    {
        var options = new CspParameters(24) { Flags = CspProviderFlags.CreateEphemeralKey | CspProviderFlags.NoPrompt };
        using (var rsa = new RSACryptoServiceProvider(options)) {
            rsa.PersistKeyInCsp = false;
            rsa.FromXmlString(publicKeyXml);
            if (!rsa.PublicOnly || rsa.KeySize < 2048 || signature.Length * 8 != rsa.KeySize ||
                !rsa.VerifyData(bytes,signature,HashAlgorithmName.SHA256,RSASignaturePadding.Pkcs1))
                throw new InvalidDataException(BadSignature);
        }
        var lines = Utf8.GetString(bytes).Split('\n');
        const string prefix = "Daymark v";
        if (lines.Length != Files.Length + 2 || lines[lines.Length-1] != "" ||
            !lines[0].StartsWith(prefix, StringComparison.Ordinal) ||
            !Version.TryParse(lines[0].Substring(prefix.Length), out var version) ||
            version.Build < 0 || version.Revision != -1 || lines[0] != prefix + version.ToString(3))
            throw new InvalidDataException(BadPackage);
        for (int i=0; i<Files.Length; i++) {
            var line = lines[i+1];
            if (line.Length != 66 + Files[i].Length || line.Substring(64) != "  " + Files[i] ||
                !Regex.IsMatch(line.Substring(0,64), @"\A[0-9a-f]{64}\z")) throw new InvalidDataException(BadPackage);
            hashes[i] = line.Substring(0,64);
        }
        return version;
    }

    static void WriteVerified(ZipArchiveEntry entry, string temp, string expected, byte[] buffer)
    {
        using (var input=entry.Open())
        using (var output=new FileStream(temp,FileMode.CreateNew,FileAccess.Write,FileShare.None,65536,FileOptions.SequentialScan))
        using (var hash=SHA256.Create()) {
            long left = entry.Length;
            while (left > 0) {
                int n = input.Read(buffer,0,(int)Math.Min(buffer.Length,left));
                if (n <= 0) throw new InvalidDataException(BadPackage);
                hash.TransformBlock(buffer,0,n,buffer,0);
                output.Write(buffer,0,n);
                left -= n;
            }
            if (input.ReadByte() != -1) throw new InvalidDataException(BadPackage);
            hash.TransformFinalBlock(buffer,0,0);
            string actual = BitConverter.ToString(hash.Hash).Replace("-","").ToLowerInvariant();
            if (actual != expected) throw new InvalidDataException("An update file failed verification. Download a fresh signed package.");
            output.Flush(true);
        }
    }

    // Authenticated release metadata only. The package and its contents must
    // be checked again by Stage before installation, even from the same path.
    public static Version Inspect(string zipPath, string publicKeyXml)
    {
        LocalPath(zipPath,false);
        using (var file=new FileStream(zipPath,FileMode.Open,FileAccess.Read,FileShare.Read)) {
            CheckContainer(file);
            using (var zip=new ZipArchive(file,ZipArchiveMode.Read,true,Utf8)) {
                var entries=Entries(zip);
                return Verify(SmallEntry(entries[Manifest]),SmallEntry(entries[Signature]),publicKeyXml,new string[Files.Length]);
            }
        }
    }

    public static Version Stage(string zipPath, string newDirectory, Version currentVersion, Version expectedVersion, string publicKeyXml)
    {
        LocalPath(zipPath,false);
        LocalPath(newDirectory,true);
        if (currentVersion == null || currentVersion.Build < 0) throw new InvalidDataException("Installed version unavailable. Reopen Daymark.");
        using (var file=new FileStream(zipPath,FileMode.Open,FileAccess.Read,FileShare.Read)) {
            CheckContainer(file);
            using (var zip=new ZipArchive(file,ZipArchiveMode.Read,true,Utf8)) {
                var entries=Entries(zip);
                var hashes=new string[Files.Length];
                var version=Verify(SmallEntry(entries[Manifest]),SmallEntry(entries[Signature]),publicKeyXml,hashes);
                if (expectedVersion != null && version != expectedVersion)
                    throw new InvalidDataException("The signed package does not match the selected release.");
                if (version <= currentVersion)
                    throw new InvalidDataException("This update must be newer than the installed Daymark version.");

                string temp=Path.Combine(newDirectory,"pending.tmp");
                var buffer=new byte[131072];
                // Create exclusively. Never overwrite or clean up a preexisting folder.
                if (!CreateDirectoryW(newDirectory,IntPtr.Zero))
                    throw new IOException("Could not create a fresh update folder. Check disk space and folder permissions.");
                try {
                    for (int i=0;i<Files.Length;i++) {
                        WriteVerified(entries[Files[i]],temp,hashes[i],buffer);
                        File.Move(temp,Path.Combine(newDirectory,Files[i]));
                    }
                    var info=FileVersionInfo.GetVersionInfo(Path.Combine(newDirectory,"Daymark.exe"));
                    if (info.FileMajorPart!=version.Major || info.FileMinorPart!=version.Minor ||
                        info.FileBuildPart!=version.Build || info.FilePrivatePart!=0)
                        throw new InvalidDataException("The program version does not match the signed release.");
                    return version;
                } catch {
                    try {
                        if ((File.GetAttributes(newDirectory) & BadFlags) == 0) {
                            File.Delete(temp);
                            foreach (string name in Files) File.Delete(Path.Combine(newDirectory,name));
                            Directory.Delete(newDirectory,false);
                        }
                    } catch { /* Do not hide the verification failure. */ }
                    throw;
                }
            }
        }
    }
}
