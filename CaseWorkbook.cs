using System;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;

sealed partial class Daymark
{
    // A user-selected local blank, distinct from CSV permissions. A template
    // link cannot silently follow a changed or replaced file.
    static readonly byte[] CasePurpose = Encoding.UTF8.GetBytes("Daymark.caselist.v1");
    const string CaseForm = "case";
    static string CaseDigest(byte[] bytes)
    {
        using (var h=SHA256.Create())return Convert.ToBase64String(h.ComputeHash(bytes));
    }

    static string CaseLink(string path,byte[] bytes)
    {
        return Convert.ToBase64String(ProtectedData.Protect(SourceEncoding.GetBytes(CaseDigest(bytes)+"\n"+path),
            CasePurpose,DataProtectionScope.CurrentUser));
    }

    static string[] OpenCaseLink(string link)
    {
        try {
            if(link.Length>131072)throw new FormatException();
            var parts=SourceEncoding.GetString(ProtectedData.Unprotect(Convert.FromBase64String(link),
                CasePurpose,DataProtectionScope.CurrentUser)).Split('\n');
            if(parts.Length!=2)throw new FormatException();
            return parts;
        }
        catch {throw new DaymarkVault.Notice("Choose the local blank caselist again.");}
    }

    async Task<string> CaseCommand(bool select,string text,int version)
    {
        await Task.Yield();
        CheckWorkbookSession(version);
        try {
            if(select) {
                ForgetWorkbook();
                string path,expected=null;
                if(String.IsNullOrEmpty(text)){
                    using(var picker=new OpenFileDialog{
                        Title="Choose a blank local caselist",
                        Filter="Excel workbook (*.xlsx)|*.xlsx",DefaultExt="xlsx",Multiselect=false,
                        CheckFileExists=false,CheckPathExists=false,RestoreDirectory=true,DereferenceLinks=false,
                        InitialDirectory=Environment.GetFolderPath(Environment.SpecialFolder.UserProfile)
                    }){
                        if(picker.ShowDialog(this)!=DialogResult.OK)return "";
                        CheckWorkbookSession(version);
                        path=picker.FileName;
                    }
                } else {
                    var pair=OpenCaseLink(text);
                    path=pair[1];expected=pair[0];
                }
                var result=await Task.Run(()=>{
                    var bytes=ReadWorkbook(path);
                    if(expected!=null&&expected!=CaseDigest(bytes))
                        throw new DaymarkVault.Notice("Your template changed. Review it and select the blank again.");
                    return new {bytes,info=MileageExcel.DescribeCase(bytes),link=expected==null?CaseLink(path,bytes):text};
                });
                CheckWorkbookSession(version);
                excelBytes=result.bytes;
                excelPeriod=CaseForm;
                excelToken=Guid.NewGuid().ToString("N");
                return json.Serialize(new {token=excelToken,result.info,result.link,name=Path.GetFileName(path)});
            }
            var req=json.Deserialize<MileageExcel.CaseRequest>(text);
            if(req==null||excelToken==null||req.token!=excelToken||excelPeriod!=CaseForm)
                throw new DaymarkVault.Notice("Please reopen the blank caselist.");
            byte[] data=excelBytes;
            var content=await Task.Run(()=>MileageExcel.FillCase(data,req));
            CheckWorkbookSession(version);
            if(excelToken!=req.token)return "";
            using(var picker=new SaveFileDialog{
                Title="Save a new unencrypted caselist",
                Filter="Excel workbook (*.xlsx)|*.xlsx",DefaultExt="xlsx",AddExtension=true,
                FileName="Daymark-Caselist-"+(System.Text.RegularExpressions.Regex.IsMatch(req.month??"", @"^[1-9][0-9]{3}-(0[1-9]|1[0-2])\z")?req.month:DateTime.Now.ToString("yyyy-MM-dd"))+(req.copy>0?"-Copy-"+req.copy.ToString():"")+".xlsx",
                OverwritePrompt=false,RestoreDirectory=true,DereferenceLinks=false,
                InitialDirectory=Environment.GetFolderPath(Environment.SpecialFolder.UserProfile)
            }){
                if(picker.ShowDialog(this)!=DialogResult.OK)return "";
                CheckWorkbookSession(version);
                if(excelToken!=req.token)return "";
                WriteWorkbook(picker.FileName,content);
                ForgetWorkbook();
                return "saved";
            }
        }
        catch(InvalidDataException ex) {
            if(ex.Message.Length>200)throw new DaymarkVault.Notice("Check the blank caselist and your selection.");
            throw new DaymarkVault.Notice(ex.Message);
        }
        catch(DaymarkVault.Notice){throw;}
        catch {
            throw new DaymarkVault.Notice(select?"Cannot read the template. Close Excel and choose an unencrypted local .xlsx blank.":"Could not create the Excel copy. Check your entries and choose a new local filename.");
        }
    }
}
