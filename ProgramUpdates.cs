using System;
using System.Diagnostics;
using System.IO;
using System.Threading;
using System.Threading.Tasks;

sealed partial class Daymark
{
    bool programUpdating, handedOff;
    PreparedUpdate prepared;
    CancellationTokenSource checking;
    static Version CurrentRelease() {
        var v=typeof(Daymark).Assembly.GetName().Version;
        return new Version(v.Major,v.Minor,v.Build);
    }
    static string UpdateKey(){
        using(var reader=new StreamReader(typeof(Daymark).Assembly.GetManifestResourceStream("Public.xml")))
            return reader.ReadToEnd().Trim();
    }
    bool ReadyToUpdate() => !IsDisposed && loaded && vault!=null && !vault.Locked &&
        !readFailed && !writeFailed && !mapUpdating && !programUpdating && !handedOff;

    void HandOff(){
        if(prepared==null || !ReadyToUpdate())
            throw new DaymarkVault.Notice("Save your planner and finish any map update before installing.");
        try {
            CheckLocal(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"DaymarkUpdater.exe"));
            prepared.Start();
            handedOff=true;
            prepared.Dispose();prepared=null;
        } catch {
            StopAutomaticUpdates();
            throw new DaymarkVault.Notice("Could not start the update. Check folder permissions and try again in Program updates.");
        }
    }
    void StopAutomaticUpdates(){
        var prior=checking;checking=null;
        if(prior!=null)prior.Cancel();
        prepared?.Dispose();prepared=null;
    }

    // Only a public release identifier and program archives travel through
    // this path. The renderer cannot supply a repository, URL, path or key.
    async Task<string> UpdateStatus(string mode,int version)
    {
        bool configured=false, available=false, ready=false;
        string latest="", error="";
        if(mode=="stop")StopAutomaticUpdates();
        if(loaded && vault!=null && !vault.Locked && version==sessionVersion) {
            string root=AppDomain.CurrentDomain.BaseDirectory;
            string helper=Path.Combine(root,"DaymarkUpdater.exe");
            configured=GitHubFeed.Channel()!=null && File.Exists(helper);
            bool download=mode=="download";
            if((mode=="check"||download) && configured && !readFailed && !writeFailed && !programUpdating) {
                StopAutomaticUpdates();
                var source=checking=new CancellationTokenSource();
                var token=source.Token;
                PreparedUpdate result=null;
                try {
                    var current=CurrentRelease();
                    var release=await Task.Run(()=>GitHubFeed.Check(token));
                    token.ThrowIfCancellationRequested();
                    if(version==sessionVersion && !vault.Locked && !IsDisposed) {
                        available=release.Version>current;
                        latest=release.Version.ToString();
                        if(download&&available) {
                            CheckLocal(helper);
                            var key=UpdateKey();
                            result=await Task.Run(()=>PreparedUpdate.Create(root,current,release.Version,key,
                                (file,cancel)=>release.Download(file,null,cancel),token));
                            token.ThrowIfCancellationRequested();
                            if(version==sessionVersion && !vault.Locked && !IsDisposed && !programUpdating){
                                prepared=result;result=null;
                                ready=true;
                            }
                        }
                    }
                } catch(OperationCanceledException) {
                    available=false;latest="";
                } catch {
                    error=available?"Could not download and verify the update. Try again in Program updates.":
                        "Could not check for updates. Try again in Program updates.";
                } finally {
                    if(checking==source)checking=null;
                    result?.Dispose();source.Dispose();
                }
            }
            if(prepared!=null){ready=available=true;latest=prepared.Version.ToString();}
        }
        return json.Serialize(new {configured,available,ready,version=latest,error});
    }

    // Manual review and offline ZIPs continue to use the existing updater.
    // The automatic path starts only after the UI has saved the planner.
    async Task<string> ProgramUpdates(string mode)
    {
        if(mode=="install"){
            if(prepared==null)throw new DaymarkVault.Notice("Check for updates again in Program updates.");
            HandOff();
            Close();
            return "";
        }
        bool review=mode=="review";
        if(programUpdating)throw new DaymarkVault.Notice("The program updater is already open.");
        if(mapUpdating)throw new DaymarkVault.Notice("Finish or cancel the map update first.");
        if(!loaded || readFailed || writeFailed || vault==null || vault.Locked)
            throw new DaymarkVault.Notice("Open and save your planner before checking for updates.");
        string folder=AppDomain.CurrentDomain.BaseDirectory;
        string helper=Path.Combine(folder,"DaymarkUpdater.exe");
        CheckLocal(helper);
        if(!File.Exists(helper))throw new DaymarkVault.Notice("DaymarkUpdater.exe is missing. Extract the full Windows package to a local folder.");
        programUpdating=true;
        try {
            Enabled=false;
            var start=new ProcessStartInfo(helper,review?"--planner-review":"--planner"){
                UseShellExecute=false, WorkingDirectory=folder
            };
            using(var child=Process.Start(start)) {
                if(child==null)throw new IOException();
                await Task.Run(()=>child.WaitForExit());
                if(IsDisposed || Disposing)return "";
                if(child.ExitCode==42) {
                    if(writeFailed || readFailed)
                        throw new DaymarkVault.Notice("Daymark stayed open because your last changes could not be saved. Resolve the save error before retrying.");
                    handedOff=true;
                    Enabled=true;
                    Close();
                    return "";
                }
                if(child.ExitCode!=0 && child.ExitCode!=2)
                    throw new DaymarkVault.Notice("The program updater stopped. Reopen Program updates to try again.");
                return "";
            }
        } catch(DaymarkVault.Notice) { throw; }
        catch { throw new DaymarkVault.Notice("Windows could not open the updater. Check the extracted program files and try again."); }
        finally {
            programUpdating=false;
            if(!IsDisposed && !Disposing){Enabled=true;BringToFront();Activate();}
        }
    }

    // A successful worker can still hold its own executable while this copy
    // starts. Only accept an opaque ID, never a caller-supplied path.
    static void FinishUpdate(string[] args)
    {
        if(args==null || args.Length!=2 || args[0]!="--finish-update" ||
            args[1]==null || args[1].Length!=32 || !Guid.TryParseExact(args[1],"N",out var id))return;
        var work=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,".daymark-work-"+id.ToString("N"));
        var helper=Path.Combine(work,"Apply.exe");
        var payload=Path.Combine(work,"update.zip");
        _=Task.Run(async ()=>{
            for(int i=0;i<30;i++){
                try {
                    CheckLocal(work);
                    if(!Directory.Exists(work))return;
                    CheckLocal(helper);
                    CheckLocal(payload);
                    File.Delete(helper);
                    CheckLocal(payload);
                    File.Delete(payload);
                    CheckLocal(work);
                    Directory.Delete(work,false);
                    return;
                } catch(IOException) { }
                catch(UnauthorizedAccessException) { }
                catch { return; } // Never follow links or block the planner.
                await Task.Delay(150).ConfigureAwait(false);
            }
        });
    }
}
