# Building Daymark for Windows

Use a Windows x64 machine with .NET Framework 4.8, a stable .NET SDK,
Node.js and Windows PowerShell 5.1 or newer. The desktop app needs the
Microsoft Edge WebView2 Runtime.

## Dependencies

Install the Microsoft.Web.WebView2 NuGet package at version 1.0.3967.48.
If this version is already in your default NuGet cache, skip the download
and omit the PackagePath argument below. Otherwise, run the following
from the project directory with the NuGet CLI installed.

```powershell
nuget.exe install Microsoft.Web.WebView2 -Version 1.0.3967.48 -Source https://api.nuget.org/v3/index.json -OutputDirectory .\packages -NonInteractive
```

## Compile

```powershell
node bundle.js
.\build.ps1 -PackagePath .\packages\Microsoft.Web.WebView2.1.0.3967.48
```

The first command assembles the HTML, CSS and JavaScript interface.
The second builds the desktop app and both update helpers in `dist`.
Keep the contents of that folder together. Keep the WebView2 license
and notice with the WebView2 components when distributing your build.

## Testing a fork

A build run on an existing Windows account can open the same planner as
an installed release. Use a separate Windows account or virtual machine
with fictional records when developing or testing changes.

The default update channel follows official releases. To build a fork
without the official feed, omit `Daymark-Channel.txt` before compiling
and keep any external channel file out of the output folder. The included
`Updates/Public.xml` is the public key for verifying official updates.
Only the maintainer can sign new official updates. Use a separate update
channel, verification key and workspace for independent distribution.

The MIT license applies to Daymark's source code. Third-party software
and map data have their own terms. See `Map-Data.txt` for attribution.
