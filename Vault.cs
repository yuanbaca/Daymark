using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;

// The unpinned format stays compatible with Daymark 0.1 (a CurrentUser DPAPI
// blob). The pinned format is a versioned header, random salt and a DPAPI
// blob requiring PIN-derived extra entropy. No separate PIN verifier is kept.
internal sealed class DaymarkVault : IDisposable
{
    internal sealed class Notice : Exception {
        internal Notice(string message) : base(message) {}
    }

    const int SaltSize = 16;
    const ulong Iterations = 600000;
    const DataProtectionScope Scope = DataProtectionScope.CurrentUser;
    static readonly byte[] Header = Encoding.ASCII.GetBytes("DAYMARK-PIN-01:");
    static readonly UTF8Encoding Utf8 = new UTF8Encoding(false,true);
    readonly string path, backup;
    byte[] expected, salt, key;
    int failures;
    long nextTry;
    bool unusable;
    internal bool Enabled => salt != null;
    internal bool Locked => Enabled && key == null;
    internal long Revision { get; private set; }

    internal DaymarkVault(string file)
    {
        path = file;
        backup = path + ".bak";
        expected = ReadIfPresent(path);
        if (expected == null && (File.Exists(backup) || File.Exists(path + ".tmp")))
            throw new InvalidDataException("The main data file is missing. Preserve the files and follow the recovery guide.");
        salt = SaltOf(expected);
    }

    static byte[] ReadIfPresent(string file)
    {
        try { return File.ReadAllBytes(file); }
        catch (FileNotFoundException) { return null; }
    }

    static byte[] SaltOf(byte[] bytes)
    {
        if (bytes == null || !bytes.Take(Header.Length).SequenceEqual(Header)) return null;
        if (bytes.Length <= Header.Length + SaltSize) throw new InvalidDataException("Incomplete Daymark data file.");
        return bytes.Skip(Header.Length).Take(SaltSize).ToArray();
    }

    static bool Same(byte[] a,byte[] b) => a==null ? b==null : b!=null && a.SequenceEqual(b);
    static void Wipe(byte[] a) { if (a!=null) Array.Clear(a,0,a.Length); }

    [DllImport("bcrypt.dll", CharSet=CharSet.Unicode)]
    static extern int BCryptOpenAlgorithmProvider(out IntPtr handle, string id, string implementation, uint flags);
    [DllImport("bcrypt.dll")]
    static extern int BCryptDeriveKeyPBKDF2(IntPtr handle, byte[] password, int passwordLength,
        byte[] salt, int saltLength, ulong iterations, [Out] byte[] output, int length, uint flags);
    [DllImport("bcrypt.dll")]
    static extern int BCryptCloseAlgorithmProvider(IntPtr handle,uint flags);

    // Use Windows CNG so key derivation also runs at native speed on .NET Framework.
    static byte[] Derive(string pin,byte[] salt)
    {
        if (pin == null || pin.Length<6 || pin.Length>12 || pin.Any(c=>c<'0' || c>'9'))
            throw new Notice("Use a PIN with 6 to 12 digits.");
        const uint HmacFlag = 0x00000008;
        if (BCryptOpenAlgorithmProvider(out IntPtr h,"SHA256",null,HmacFlag)!=0)
            throw new CryptographicException("Unable to open Windows CNG.");
        var password = Utf8.GetBytes(pin);
        var result = new byte[32];
        try {
            if (BCryptDeriveKeyPBKDF2(h,password,password.Length,salt,salt.Length,Iterations,result,result.Length,0)!=0) {
                Wipe(result);
                throw new CryptographicException("Unable to derive the protection key.");
            }
            return result;
        }
        finally { Wipe(password); BCryptCloseAlgorithmProvider(h,0); }
    }

    static byte[] Seal(byte[] plaintext,byte[] salt,byte[] key)
    {
        if ((salt==null)!=(key==null)) throw new InvalidOperationException();
        byte[] blob = ProtectedData.Protect(plaintext,key,Scope);
        if (salt==null) return blob;
        byte[] output = new byte[Header.Length+SaltSize+blob.Length];
        Header.CopyTo(output,0);
        salt.CopyTo(output,Header.Length);
        blob.CopyTo(output,Header.Length+SaltSize);
        return output;
    }

    static byte[] Open(byte[] blob,byte[] salt,byte[] key)
    {
        if ((salt==null)!=(key==null) || !Same(SaltOf(blob),salt)) throw new InvalidDataException();
        if (salt!=null) {
            int offset=Header.Length+SaltSize;
            byte[] data=new byte[blob.Length-offset];
            Buffer.BlockCopy(blob,offset,data,0,data.Length);
            blob=data;
        }
        return ProtectedData.Unprotect(blob,key,Scope);
    }

    void EnsureCurrent()
    {
        if (unusable || !Same(expected,ReadIfPresent(path))) {
            unusable=true;
            throw new IOException("Local data changed outside Daymark. Reopen the app.");
        }
    }

    internal string Read()
    {
        if (Locked) throw new Notice("Unlock Daymark first.");
        EnsureCurrent();
        if (expected==null) return null;
        byte[] plain=Open(expected,salt,key);
        try { return Utf8.GetString(plain); }
        finally { Wipe(plain); }
    }

    static void Stage(string temp,byte[] data)
    {
        // Unlink an abandoned temp first. Creating a new entry avoids truncating
        // another file through an unexpected hard link at the temporary name.
        File.Delete(temp);
        using (var f=new FileStream(temp,FileMode.CreateNew,FileAccess.Write,FileShare.None)) {
            f.Write(data,0,data.Length);
            f.Flush(true);
        }
    }

    internal void Save(string value)
    {
        if (Locked) throw new Notice("Unlock Daymark first.");
        EnsureCurrent();
        byte[] plain=Utf8.GetBytes(value);
        try {
            var newData=Seal(plain,salt,key);
            Stage(path+".tmp",newData);
            if (expected!=null) File.Replace(path+".tmp",path,backup);
            else File.Move(path+".tmp",path);
            expected=newData;
            Revision++;
        }
        finally { Wipe(plain); }
    }

    byte[] Authenticate(string pin)
    {
        long now=Stopwatch.GetTimestamp();
        if (now<nextTry) {
            var seconds=(int)Math.Ceiling((nextTry-now)/(double)Stopwatch.Frequency);
            throw new Notice("Please wait " + seconds + " seconds before trying again.");
        }
        EnsureCurrent();
        byte[] candidate=Derive(pin,salt);
        try {
            Wipe(Open(expected,salt,candidate));
            failures=0;
            nextTry=0;
            return candidate;
        } catch (CryptographicException) {
            Wipe(candidate);
            int seconds=Math.Min(30,1<<Math.Min(failures++,5));
            nextTry=Stopwatch.GetTimestamp()+seconds*Stopwatch.Frequency;
            throw new Notice("Could not unlock. Check your PIN and Windows account. Try again in " + seconds +
                (seconds==1?" second.":" seconds."));
        } catch { Wipe(candidate); throw; }
    }

    internal void Unlock(string pin)
    {
        if (Locked) key=Authenticate(pin);
    }

    internal void Lock()
    {
        if (!Enabled) throw new Notice("Set a PIN before locking Daymark.");
        Dispose();
    }

    // PIN changes and selective removals must commit a matched pair. Ordinary
    // Save would rotate the previous, unsanitized primary into the backup.
    void ReplacePair(byte[] main,byte[] copy,byte[] oldBackup)
    {
        try {
            Stage(path+".tmp",main);
            Stage(backup+".tmp",copy);
            EnsureCurrent();
            if (!Same(oldBackup,ReadIfPresent(backup))) throw new IOException("Backup changed.");
            if (oldBackup==null) File.Move(backup+".tmp",backup);
            else File.Replace(backup+".tmp",backup,null);
            try { File.Replace(path+".tmp",path,null); }
            catch {
                RestoreBackup(oldBackup);
                throw;
            }
            expected=main;
            Revision++;
        }
        finally {
            // A successful commit already consumed both temporary files.
            try { File.Delete(path+".tmp"); File.Delete(backup+".tmp"); } catch { }
        }
    }

    void RestoreBackup(byte[] oldBackup)
    {
        try {
            if (oldBackup==null) File.Delete(backup);
            else {
                Stage(backup+".tmp",oldBackup);
                if (File.Exists(backup)) File.Replace(backup+".tmp",backup,null);
                else File.Move(backup+".tmp",backup);
            }
        } catch { unusable=true; }
    }

    internal void SetPin(string current,string next)
    {
        if (Locked) throw new Notice("Unlock Daymark first.");
        if (expected==null) throw new Notice("Save your preferences before setting a PIN.");
        EnsureCurrent();
        if (Enabled) Wipe(Authenticate(current));
        if (next==null || (next.Length==0 && !Enabled)) throw new Notice("Enter a new PIN.");
        byte[] newSalt=null, newKey=null, plain=null, previous=null;
        try {
            if (next.Length>0) {
                newSalt=new byte[SaltSize];
                using (var rng=RandomNumberGenerator.Create()) rng.GetBytes(newSalt);
                newKey=Derive(next,newSalt);
            }
            plain=Open(expected,salt,key);
            byte[] oldBackup=ReadIfPresent(backup);
            if (oldBackup!=null) previous=Open(oldBackup,salt,key);
            byte[] nextMain=Seal(plain,newSalt,newKey);
            byte[] nextBackup=Seal(previous??plain,newSalt,newKey);
            // Verify both new copies before changing either existing file.
            Wipe(Open(nextMain,newSalt,newKey));
            Wipe(Open(nextBackup,newSalt,newKey));
            ReplacePair(nextMain,nextBackup,oldBackup);
            Wipe(key);
            salt=newSalt;
            key=newKey;
            newKey=null;
        }
        finally {
            Wipe(plain); Wipe(previous); Wipe(newKey);
        }
    }

    internal void VerifyRemovalPin(string pin)
    {
        if (Locked) throw new Notice("Unlock Daymark first.");
        if (Enabled) Wipe(Authenticate(pin));
        else if (pin!="") throw new Notice("No PIN is set for this planner.");
    }

    internal void ReplacePrivate(string value)
    {
        if (Locked) throw new Notice("Unlock Daymark first.");
        EnsureCurrent();
        if (expected==null || string.IsNullOrWhiteSpace(value)) throw new InvalidDataException();
        byte[] plain=Utf8.GetBytes(value);
        try {
            var previous=ReadIfPresent(backup);
            var main=Seal(plain,salt,key);
            var copy=Seal(plain,salt,key);
            Wipe(Open(main,salt,key));
            Wipe(Open(copy,salt,key));
            ReplacePair(main,copy,previous);
        }
        finally { Wipe(plain); }
    }

    // This is file deletion, not secure erasure of disk sectors or OS backups.
    // Delete the primary last so an interrupted operation can still be retried.
    internal void RemoveAll()
    {
        if (Locked) throw new Notice("Unlock Daymark first.");
        EnsureCurrent();
        var previous=ReadIfPresent(backup);
        File.Delete(path+".tmp");
        File.Delete(backup+".tmp");
        File.Delete(backup);
        try { File.Delete(path); }
        catch {
            if (previous!=null) RestoreBackup(previous);
            throw;
        }
        Dispose();
        expected=null;
        salt=null;
        failures=0;
        nextTry=0;
    }

    public void Dispose() { Wipe(key); key=null; Revision++; }

}
