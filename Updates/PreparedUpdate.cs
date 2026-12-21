using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Threading;

// A download is never an executable. Only the currently installed updater
// is copied to the worker path. It independently verifies the signed ZIP again.
internal sealed class PreparedUpdate : IDisposable
{
    const string FolderError = "Use an extracted Daymark folder on a writable local drive outside linked or cloud folders.";
    const FileAttributes UnsafeFlags = FileAttributes.ReparsePoint | FileAttributes.Offline |
        (FileAttributes)(0x40000 | 0x80000 | 0x100000 | 0x400000);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, ExactSpelling=true)]
    static extern bool CreateDirectoryW(string path, IntPtr security);

    public Version Version { get; }
    public string Folder { get; }
    readonly object gate = new object();
    readonly string updater, zip, worker;
    FileStream package;
    bool workerCreated, finished;

    PreparedUpdate(string root, Version expected)
    {
        Version = expected;
        updater = Path.Combine(root,"DaymarkUpdater.exe");
        Folder = Path.Combine(root,".daymark-work-"+Guid.NewGuid().ToString("N"));
        zip = Path.Combine(Folder,"update.zip");
        worker = Path.Combine(Folder,"Apply.exe");
    }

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

    static void SafeFile(string path)
    {
        if((File.GetAttributes(path)&(UnsafeFlags|FileAttributes.Directory))!=0)
            throw new IOException(FolderError);
    }

    public static PreparedUpdate Create(string root, Version installed, Version expected,
        string publicKey, Action<string,CancellationToken> download, CancellationToken cancel)
    {
        cancel.ThrowIfCancellationRequested();
        if(download==null)throw new ArgumentNullException(nameof(download));
        if(installed==null || installed.Build<0 || expected==null || expected.Build<0 ||
            expected.Revision!=-1 || expected<=installed)
            throw new InvalidDataException("Choose a newer Daymark release.");
        root=root?.TrimEnd('\\');
        LocalFolder(root);
        var result=new PreparedUpdate(root,expected);
        SafeFile(result.updater);
        if(!CreateDirectoryW(result.Folder,IntPtr.Zero))
            throw new IOException("Could not create the update folder. Check disk space and folder permissions.");
        try {
            LocalFolder(result.Folder);
            download(result.zip,cancel);
            cancel.ThrowIfCancellationRequested();
            LocalFolder(result.Folder);
            SafeFile(result.zip);
            // Hold the verified archive read-only while the planner remains open.
            result.package=File.OpenRead(result.zip);
            string stage=Path.Combine(result.Folder,"check");
            SignedPackage.Stage(result.zip,stage,installed,expected,publicKey);
            LocalFolder(stage);
            foreach(var name in SignedPackage.Files){
                string file=Path.Combine(stage,name);
                SafeFile(file);
                File.Delete(file);
            }
            Directory.Delete(stage,false);
            cancel.ThrowIfCancellationRequested();
            return result;
        } catch {
            result.Dispose();
            throw;
        }
    }

    public void Start()
    {
        lock(gate){
            if(finished)throw new ObjectDisposedException(nameof(PreparedUpdate));
            try {
                LocalFolder(Folder);
                SafeFile(zip);
                SafeFile(updater);
                using(var source=File.OpenRead(updater)){
                    using(var dest=new FileStream(worker,FileMode.CreateNew,FileAccess.Write,FileShare.None)){
                        workerCreated=true;
                        source.CopyTo(dest);
                        dest.Flush(true);
                    }
                    LocalFolder(Folder);
                    SafeFile(worker);
                    using(var copy=File.OpenRead(worker)){
                        // Keep the worker read-only through process creation.
                        source.Position=0;
                        var a=new byte[65536];
                        var b=new byte[a.Length];
                        int n;
                        while((n=source.Read(a,0,a.Length))>0){
                            int pos=0;
                            while(pos<n){
                                int read=copy.Read(b,pos,n-pos);
                                if(read==0)throw new InvalidDataException("The updater changed.");
                                pos+=read;
                            }
                            for(int i=0;i<n;i++)if(a[i]!=b[i])throw new InvalidDataException("The updater changed.");
                        }
                        if(copy.ReadByte()!=-1)throw new InvalidDataException("The updater changed.");
                        var info=new ProcessStartInfo(worker,"--apply "+Version){
                            WorkingDirectory=Folder,UseShellExecute=false
                        };
                        using(var child=Process.Start(info))if(child==null)throw new IOException("Could not start the update.");
                        finished=true;
                    }
                }
            } catch {
                Dispose();
                throw;
            } finally {
                package?.Dispose();
                package=null;
            }
        }
    }

    public void Dispose()
    {
        lock(gate){
            if(finished)return;
            finished=true;
            package?.Dispose();
            package=null;
            try {
                LocalFolder(Folder);
                if(workerCreated){SafeFile(worker);File.Delete(worker);}
                if(File.Exists(zip)){SafeFile(zip);File.Delete(zip);}
                Directory.Delete(Folder,false);
            } catch { /* Never follow a link or remove unrecognized files. */ }
        }
    }
}
