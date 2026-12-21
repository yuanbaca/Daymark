using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

// Only the worker copied from the currently installed updater runs this path.
// The install directory is always its direct parent. No archive, argument or
// release note can choose another destination, file list or command line.
internal static class Installer
{
    const string Prefix = ".daymark-work-";
    const string FolderError = "Use an extracted Daymark folder on a writable local drive outside linked or cloud folders.";
    const FileAttributes UnsafeFlags = FileAttributes.ReparsePoint | FileAttributes.Offline |
        (FileAttributes)(0x40000 | 0x80000 | 0x100000 | 0x400000);
    static readonly string[] Locks = {
        @"Local\DaymarkVisitPlanner", @"Local\DaymarkOfflineMapUpdate", @"Local\DaymarkProgramUpdate"
    };

    [DllImport("kernel32.dll",CharSet=CharSet.Unicode,ExactSpelling=true,SetLastError=true)]
    static extern bool CreateDirectoryW(string path, IntPtr security);

    static void LocalFolder(string path)
    {
        if (String.IsNullOrEmpty(path) || !Regex.IsMatch(path,@"^[A-Za-z]:\\.") ||
            path.IndexOf(':',2)>=0 || Path.GetFullPath(path)!=path)
            throw new IOException(FolderError);
        string current=path.Substring(0,3);
        var type=new DriveInfo(current).DriveType;
        if(type!=DriveType.Fixed && type!=DriveType.Removable)throw new IOException(FolderError);
        foreach(string part in path.Substring(3).Split('\\')){
            if(part=="" || part.TrimEnd(' ','.')!=part || part.IndexOfAny(Path.GetInvalidFileNameChars())>=0)
                throw new IOException(FolderError);
            current=Path.Combine(current,part);
            if((File.GetAttributes(current)&(FileAttributes.Directory|UnsafeFlags))!=FileAttributes.Directory)
                throw new IOException(FolderError);
        }
    }
    static bool SafeFile(string path,bool optional=false)
    {
        FileAttributes flags;
        try { flags=File.GetAttributes(path); }
        catch(FileNotFoundException) when(optional){return false;}
        if((flags&(UnsafeFlags|FileAttributes.Directory))!=0)throw new IOException(FolderError);
        return true;
    }

    static string InstallRoot(string work,out string token)
    {
        LocalFolder(work);
        var name=Path.GetFileName(work);
        if(!name.StartsWith(Prefix,StringComparison.Ordinal) ||
           !Guid.TryParseExact(name.Substring(Prefix.Length),"N",out var id) ||
           name.Length!=Prefix.Length+32)throw new IOException(FolderError);
        token=id.ToString("N");
        var root=Path.GetDirectoryName(work);
        LocalFolder(root);
        return root;
    }

    static void Identical(Stream a,Stream b)
    {
        var x=new byte[65536];
        var y=new byte[65536];
        for(;;) {
            var n=a.Read(x,0,x.Length);
            if(n==0)break;
            for(int off=0;off<n;) {
                int m=b.Read(y,off,n-off);
                if(m<=0)throw new InvalidDataException("The program files changed during the update.");
                off+=m;
            }
            for(int i=0;i<n;i++)if(x[i]!=y[i])throw new InvalidDataException("The program files changed during the update.");
        }
        if(b.ReadByte()!=-1)throw new InvalidDataException("The program files changed during the update.");
    }

    static void Release(Stack<Mutex> locks)
    {
        while(locks.Count>0)using(var mutex=locks.Pop())mutex.ReleaseMutex();
    }
    static Stack<Mutex> Acquire()
    {
        var timer=Stopwatch.StartNew();
        var held=new Stack<Mutex>();
        while(timer.ElapsedMilliseconds<30000){
            try {
                foreach(var name in Locks){
                    var m=new Mutex(true,name,out var first);
                    if(!first){m.Dispose();break;}
                    held.Push(m);
                }
                if(held.Count==Locks.Length)return held;
            } finally {
                if(held.Count!=Locks.Length)Release(held);
            }
            Thread.Sleep(200);
        }
        throw new IOException("Close Daymark and the map updater, then retry the update. No program files were replaced.");
    }

    // Put Daymark.exe in place last. Each replacement stays on the same
    // volume. Originals are saved before the first change, including on a
    // failed install, so recovery does not depend on another download.
    static void Commit(string root,string stage,string backup,ZipArchive zip)
    {
        var files=new List<string>();
        var originals=new HashSet<string>();
        foreach(string n in SignedPackage.Files.OrderBy(f=>f=="Daymark.exe")){
            var dest=Path.Combine(root,n);
            if(SafeFile(dest,true)){
                using(new FileStream(dest,FileMode.Open,FileAccess.ReadWrite,FileShare.None)){}
                originals.Add(n);
            }else if(n=="MapUpdater.exe")continue;
            SafeFile(Path.Combine(stage,n));
            files.Add(n);
        }
        if(!CreateDirectoryW(backup,IntPtr.Zero))throw new IOException("Could not create a backup. Check folder permissions and free disk space.");
        LocalFolder(backup);
        foreach(var n in originals){
            string old=Path.Combine(root,n),saved=Path.Combine(backup,n);
            using(var input=File.OpenRead(old))
            using(var output=new FileStream(saved,FileMode.CreateNew,FileAccess.Write,FileShare.None)){
                input.CopyTo(output);
                output.Flush(true);
            }
        }
        var changed=new Stack<string>();
        try {
            foreach(string n in files){
                LocalFolder(stage);
                string target=Path.Combine(root,n),file=Path.Combine(stage,n);
                SafeFile(file);
                if(originals.Contains(n)){
                    SafeFile(target);
                    File.Replace(file,target,null);
                }else File.Move(file,target);
                changed.Push(n);
            }
            // The package handle has remained open for read only since before
            // signature verification. Check the bytes actually installed.
            foreach(string n in files){
                var path=Path.Combine(root,n);
                SafeFile(path);
                using(var a=zip.GetEntry(n).Open())
                using(var b=File.OpenRead(path))Identical(a,b);
            }
        }
        catch(Exception cause){
            bool incomplete=false;
            while(changed.Count>0){
                var n=changed.Pop();
                try {
                    LocalFolder(stage);
                    LocalFolder(backup);
                    var path=Path.Combine(root,n);
                    if(!originals.Contains(n)){
                        if(SafeFile(path,true))File.Delete(path);
                        continue;
                    }
                    var saved=Path.Combine(backup,n);
                    SafeFile(saved);
                    var restore=Path.Combine(stage,n);
                    File.Copy(saved,restore,false);
                    if(SafeFile(path,true))File.Replace(restore,path,null);
                    else File.Move(restore,path);
                }catch { incomplete=true; }
            }
            if(incomplete)throw new IOException("Automatic restoration was incomplete. Before opening Daymark, restore the program files from "+backup+".",cause);
            throw new IOException("Update stopped. The previous program files were restored. Check available disk space and close any programs using these files.",cause);
        }
    }

    static void Apply(string work,string root,string token,Version expected,string key)
    {
        if(expected==null||expected.Build<0||expected.Revision!=-1)throw new InvalidDataException("The target version is invalid.");
        string original=Path.Combine(root,"DaymarkUpdater.exe"),worker=Path.Combine(work,"Apply.exe");
        string planner=Path.Combine(root,"Daymark.exe"),package=Path.Combine(work,"update.zip");
        SafeFile(worker);SafeFile(original);SafeFile(planner);SafeFile(package);
        using(var a=File.OpenRead(original))
        using(var b=File.OpenRead(worker))Identical(a,b);
        var info=FileVersionInfo.GetVersionInfo(planner);
        var current=new Version(info.FileMajorPart,info.FileMinorPart,info.FileBuildPart);
        var backup=Path.Combine(root,"Daymark-backup-"+current+"-"+token);
        var stage=Path.Combine(work,"verified");
        using(var locked=new FileStream(package,FileMode.Open,FileAccess.Read,FileShare.Read)){
            SignedPackage.Stage(package,stage,current,expected,key);
            try {
                using(var zip=new ZipArchive(locked,ZipArchiveMode.Read,true))
                    Commit(root,stage,backup,zip);
            } finally {
                try {
                    LocalFolder(stage);
                    foreach(var n in SignedPackage.Files){
                        var path=Path.Combine(stage,n);
                        if(SafeFile(path,true))File.Delete(path);
                    }
                    Directory.Delete(stage,false);
                }catch { /* A locked temp file is safer than recursive deletion. */ }
            }
        }
    }

    public static int Run(Version expected,string publicKeyXml)
    {
        bool installed=false;
        try {
            var work=AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
            var root=InstallRoot(work,out var token);
            if(!String.Equals(Assembly.GetEntryAssembly().Location,Path.Combine(work,"Apply.exe"),StringComparison.OrdinalIgnoreCase))
                throw new IOException(FolderError);
            var held=Acquire();
            try { Apply(work,root,token,expected,publicKeyXml); }
            finally { Release(held); }
            installed=true;
            using(var child=Process.Start(new ProcessStartInfo(Path.Combine(root,"Daymark.exe"),"--finish-update "+token){
                WorkingDirectory=root, UseShellExecute=false
            }))if(child==null)throw new IOException();
            return 0;
        }catch(Exception e){
            var message=installed?"The update was installed, but Windows could not restart Daymark. Open Daymark.exe manually.":
                (e is IOException||e is InvalidDataException?e.Message:"Daymark could not finish the update. Check folder access and try again.");
            MessageBox.Show(message,"Daymark update",MessageBoxButtons.OK,MessageBoxIcon.Warning);
            return 1;
        }
    }
}
