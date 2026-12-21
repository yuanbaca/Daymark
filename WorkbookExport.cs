using System;
using System.IO;
using System.Threading.Tasks;
using System.Windows.Forms;

sealed partial class Daymark
{
    // One short-lived, read-only snapshot, bound to the unlocked session and chosen month.
    // The WebView sees a random handle and form layout, never paths or file bytes.
    byte[] excelBytes;
    string excelToken,excelPeriod;
    void ForgetWorkbook(string token=null)
    {
        if(token!=null&&token!=excelToken)return;
        excelToken=null;
        excelPeriod=null;
        excelBytes=null;
    }
    void CheckWorkbookSession(int version)
    {
        if(vault.Locked||version!=sessionVersion)throw new DaymarkVault.Notice("Daymark was locked.");
    }
    static byte[] ReadWorkbook(string path)
    {
        CheckLocal(path);
        if(!String.Equals(Path.GetExtension(path),".xlsx",StringComparison.OrdinalIgnoreCase))
            throw new DaymarkVault.Notice("Choose a local Excel workbook (.xlsx).");
        using(var file=new FileStream(path,FileMode.Open,FileAccess.Read,FileShare.Read))
        {
            if(file.Length==0||file.Length>MileageExcel.Limit)throw new DaymarkVault.Notice("Choose a blank workbook up to 12 MB.");
            var bytes=new byte[(int)file.Length];
            int pos=0;
            while(pos<bytes.Length)
            {
                int n=file.Read(bytes,pos,bytes.Length-pos);
                if(n==0)throw new EndOfStreamException();
                pos+=n;
            }
            return bytes;
        }
    }
    static void WriteWorkbook(string path,byte[] content)
    {
        CheckLocal(path);
        if(!String.Equals(Path.GetExtension(path),".xlsx",StringComparison.OrdinalIgnoreCase))
            throw new DaymarkVault.Notice("Save your copy as a new .xlsx file.");
        try
        {
            using(var output=new FileStream(path,FileMode.CreateNew,FileAccess.Write,FileShare.None))
                output.Write(content,0,content.Length);
        }
        catch(IOException) when(File.Exists(path))
        {
            throw new DaymarkVault.Notice("Could not save this copy. Choose an unused filename and check free space. Existing files are protected.");
        }
    }
    async Task<string> ExcelCommand(bool select,string text,int version)
    {
        await Task.Yield();
        CheckWorkbookSession(version);
        try
        {
            if(select)
            {
                ForgetWorkbook();
                using(var picker=new OpenFileDialog{
                    Title="Select a blank local mileage workbook",
                    Filter="Excel workbook (*.xlsx)|*.xlsx",DefaultExt="xlsx",Multiselect=false,
                    CheckFileExists=false,CheckPathExists=false,RestoreDirectory=true,DereferenceLinks=false,
                    InitialDirectory=Environment.GetFolderPath(Environment.SpecialFolder.UserProfile)
                })
                {
                    if(picker.ShowDialog(this)!=DialogResult.OK)return "";
                    CheckWorkbookSession(version);
                    string path=picker.FileName;
                    var result=await Task.Run(()=>{
                        var bytes=ReadWorkbook(path);
                        return new {bytes,info=MileageExcel.Describe(bytes,text)};
                    });
                    CheckWorkbookSession(version);
                    excelBytes=result.bytes;
                    excelPeriod=text;
                    excelToken=Guid.NewGuid().ToString("N");
                    return json.Serialize(new {token=excelToken,result.info});
                }
            }
            var req=json.Deserialize<MileageExcel.Report>(text);
            if(req==null||excelToken==null||req.token!=excelToken||excelPeriod==CaseForm)
                throw new DaymarkVault.Notice("Please reopen the blank workbook.");
            byte[] data=excelBytes;
            string period=excelPeriod;
            var content=await Task.Run(()=>MileageExcel.Render(data,period,req));
            CheckWorkbookSession(version);
            if(excelToken!=req.token)return "";
            using(var picker=new SaveFileDialog{
                Title="Save a new unencrypted mileage workbook",
                Filter="Excel workbook (*.xlsx)|*.xlsx",DefaultExt="xlsx",AddExtension=true,
                FileName=(req.lines!=null?"Daymark-Trips-":"Daymark-Mileage-")+period+".xlsx",
                OverwritePrompt=false,RestoreDirectory=true,DereferenceLinks=false,
                InitialDirectory=Environment.GetFolderPath(Environment.SpecialFolder.UserProfile)
            })
            {
                if(picker.ShowDialog(this)!=DialogResult.OK)return "";
                CheckWorkbookSession(version);
                if(excelToken!=req.token)return "";
                WriteWorkbook(picker.FileName,content);
                ForgetWorkbook();
                return "saved";
            }
        }
        catch(InvalidDataException ex)
        {
            if(ex.Message.Length>200)throw new DaymarkVault.Notice("Check the blank workbook and selected month.");
            throw new DaymarkVault.Notice(ex.Message);
        }
        catch(DaymarkVault.Notice){throw;}
        catch
        {
            throw new DaymarkVault.Notice(select?"Cannot read that file. Close it in Excel and choose an unencrypted local .xlsx template.":"Could not create the Excel copy. Check your entries and choose a new local filename.");
        }
    }
}
