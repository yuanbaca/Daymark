# Windows x64 build. Run node bundle.js before invoking this script.
[CmdletBinding()]
param([string]$PackagePath = "$env:USERPROFILE\.nuget\packages\microsoft.web.webview2\1.0.3967.48")
$ErrorActionPreference='Stop'
$PackagePath=(Resolve-Path -LiteralPath $PackagePath).Path
$framework=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$dotnet=(Get-Command dotnet.exe).Source
$sdk=& $dotnet --list-sdks | Where-Object { $_ -match '^\d+\.\d+\.\d+ ' } | Select-Object -Last 1
if ($sdk -notmatch '^(\S+) \[(.+)\]$') { throw 'A stable .NET SDK is required.' }
$compiler=Join-Path $Matches[2] "$($Matches[1])\Roslyn\bincore\csc.dll"
$lib=Join-Path $PackagePath 'lib\net462'
$html=Join-Path $PSScriptRoot 'daymark.html'
if (!(Test-Path -LiteralPath $html)) { throw 'Run node bundle.js first.' }
if ((Get-Item -LiteralPath $html).Length -gt 2000000) { throw 'UI exceeds the WebView2 navigation limit.' }
$out=Join-Path $PSScriptRoot 'dist'
$null=New-Item -ItemType Directory -Path $out -Force
$references=@('mscorlib','System','System.Core','System.Windows.Forms','System.Drawing','System.Security','System.Web.Extensions','System.Net.Http','System.Xml','System.Data','System.Runtime.Serialization','System.IO.Compression')
$flags=@('-nologo','-noconfig','-nostdlib+','-platform:x64','-target:winexe','-optimize+','-deterministic+','-utf8output','-codepage:65001')
$common=@("-win32manifest:$PSScriptRoot\app.manifest","-win32icon:$PSScriptRoot\daymark.ico")
foreach ($name in $references) { $common += "-reference:$framework\$name.dll" }
$feed=@()
$channel=Join-Path $PSScriptRoot 'Daymark-Channel.txt'
if (Test-Path -LiteralPath $channel) {
    $repository=[IO.File]::ReadAllText($channel)
    if ($repository -cnotmatch '\A(?!.*\.\.)(?![^/]*--)[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?/[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}(?:\r?\n)?\z') {throw 'Use a single owner/repository in Daymark-Channel.txt.'}
    $feed+="-resource:$channel,Daymark-Channel.txt"
}
$web=@()
foreach ($part in 'Core','WinForms') {
    $dll=Join-Path $lib "Microsoft.Web.WebView2.$part.dll"
    Copy-Item -LiteralPath $dll -Destination $out -Force
    $web+="-reference:$dll"
}
Copy-Item -LiteralPath "$PackagePath\runtimes\win-x64\native\WebView2Loader.dll" -Destination $out -Force
foreach ($name in 'LICENSE','NOTICE') {
    Copy-Item -LiteralPath "$PackagePath\$name.txt" -Destination "$out\WebView2-$name.txt" -Force
}
$sources=@('AddressIndex','CaselistExcel','CaseWorkbook','DataRemoval','Daymark','MapTiles','MetroMap','MileageExcel','ProgramUpdates','RangeLookup','RoadMileage','Roads','Source','StreetRanges','TripMileage','TypoLookup','Vault','WorkbookExport') | ForEach-Object { Join-Path $PSScriptRoot "$_.cs" }
& $dotnet $compiler @flags "-out:$out\Daymark.exe" "-resource:$html,daymark.html" @common @web @feed @sources "$PSScriptRoot\Updates\GitHubFeed.cs" "$PSScriptRoot\Updates\SignedPackage.cs" "$PSScriptRoot\Updates\PreparedUpdate.cs" "-resource:$PSScriptRoot\Updates\Public.xml,Public.xml"
if ($LASTEXITCODE) { throw 'Planner build failed.' }
& $dotnet $compiler @flags @common "-out:$out\MapUpdater.exe" "-resource:$PSScriptRoot\Regions.tsv,Regions.tsv" "$PSScriptRoot\MapUpdater.cs" "$PSScriptRoot\Pbf.cs" "$PSScriptRoot\MapBuilder.cs" "$PSScriptRoot\StreetRanges.cs"
if ($LASTEXITCODE) { throw 'Map updater build failed.' }
& $dotnet $compiler @flags @common @feed "-out:$out\DaymarkUpdater.exe" "-resource:$PSScriptRoot\Updates\Public.xml,Public.xml" "$PSScriptRoot\Updates\Updater.cs" "$PSScriptRoot\Updates\Installer.cs" "$PSScriptRoot\Updates\GitHubFeed.cs" "$PSScriptRoot\Updates\SignedPackage.cs"
if ($LASTEXITCODE) { throw 'Program updater build failed.' }
foreach ($file in 'Map-Data.txt','Start-Here.txt','Visit-Template.csv') {
    Copy-Item -LiteralPath "$PSScriptRoot\$file" -Destination $out -Force
}
Write-Output "Built Daymark in $out"
