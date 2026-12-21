# Daymark

Plan visits by area, offer clients a few times that work and see your day at a glance. Daymark is a Windows desktop planner that keeps your schedule on your PC.

## Get started

1. [Open the latest release](https://github.com/yuanbaca/Daymark/releases/latest) and download the file ending in **Windows-x64.zip**. This is the complete Windows app.
2. Extract the whole ZIP to a new folder on a local drive. Open **Daymark.exe**.
3. Choose **Start fresh** for an empty planner or **Start walkthrough** to practice with fictional visits. Ending practice discards sample changes.
4. Choose your working hours. Add a client or import a CSV. To find addresses and estimate mileage, choose an offline map for your area.

Keep all the extracted files together. See **Start-Here.txt** for setup, shortcuts, backup and recovery.

## Windows requirements

Daymark runs on 64-bit Windows. If it opens normally, you can skip these downloads. If a component is missing, use the matching Microsoft link below.

- [.NET Framework 4.8 Runtime](https://dotnet.microsoft.com/en-us/download/dotnet-framework/net48) — Choose **Download .NET Framework 4.8 Runtime**. If you already have 4.8.1, you're all set. Installation requires administrator access.
- [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/en-us/microsoft-edge/webview2/#download) — Choose **Evergreen Bootstrapper**. It can install for your Windows account if your organization allows it.

### Using a company laptop

Daymark and its updaters run with your usual Windows permissions. Daymark verifies the signature on each update ZIP. The Windows programs themselves are unsigned, so Windows may show a warning or your organization may block them.

Ask IT to approve Daymark before entering client information. If you see a security warning, share it with IT. For in-app updates, you need permission to replace program files and run the updater. IT can manage updates for you if the program folder is read-only.

## Plan your month

- Set **Plan for** to the month you want. Keep **Whole month** or choose a week. If the week is full, Daymark looks for the next week with room inside that month. Use **Proposed day** to try a particular date first.

- Compare ways to group nearby visits by distance, number of areas or visits per area.
- Pick an area and compare **Best fit**, **Next best** and **Backup** dates. Each option explains why it appears there. Open **Why this order?** to see what Daymark considered.
- Open **Proposed day** to see which areas are already booked. Blue means Area 1. A date with visits in several areas shows several colors. Gray dates are unavailable. **Clear** removes the proposed date for that area and month while keeping all appointments.
- Offer another day or time while you are on the phone. Choosing an area day leaves your calendar open until you book.
- In **Travel & spacing**, enter drive and parking minutes to see when a visit fits. At a shared location, check **Skip 15 min gap** to allow back-to-back visits. The number follows your usual buffer. Daymark checks both sides of the visit and keeps your usual gap everywhere else.
- Use **Preferences** to learn from visit history, repeat the same date and time each month or favor a particular weekday or time. You can turn these preferences off.
- Open an appointment to **Reschedule**, **Cancel visit**, record a **No-show** or **Mark seen**. Daymark asks about the next visit and shows a monthly check when the client’s attendance target is met.
- Review **Visit history** to see changes. Filter Clients by **Needs rebooking** to follow up on cancellations and no-shows.
- Record actual mileage or review an estimate. Check routes and travel times before you head out.

## Fill a blank Excel list

In **Clients → Caselist**, choose a blank .xlsx workbook. Check the suggested columns and rows, then save the template. Choose **Monthly list** to include appointment dates and monthly notes. You can use one section or set aside a second section for pending clients.

In a recognized monthly list, Daymark suggests the primary phone under the client's name unless there is a separate phone column. Bookings appear one per line with the date and start time. Choose **Dates only** to omit times. For an older monthly link, review and save your choices once before exporting.

To fill one cell with several details, use **Add field** beside the Excel heading. Choose the second detail and how to separate the values. Daymark remembers the setup on this PC. You can do this entirely offline.

Choose a month and clients, preview the rows and save a separate Excel copy. The original stays unchanged. Copies are unencrypted and may retain other worksheets, branding and author information. Keep them private.

## Choose your own map

Daymark starts without a region selected. Pick a US state or Washington, DC, then select your coverage. You can save maps for different areas and switch between them. Downloads use a state extract and can be large. You can also import a local extract. Address search and map browsing run offline. Coverage varies.

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), available under the [Open Database License](https://opendatacommons.org/licenses/odbl/1-0/). Extracts are provided by [Geofabrik](https://download.geofabrik.de/north-america/us.html). See **Map-Data.txt** for details.

## Check a location

When an exact match is missing, review a suggested spelling or paste a latitude and longitude pair. Check the pin before saving. To add an optional county street-range file, open **Settings → Offline map → Switch or update map → Improve address search**. Enter the ZIP with the address. A block estimate always needs your confirmation.

The county download requests a public file from the [US Census Bureau](https://www2.census.gov/geo/tiger/TIGER2025/ADDRFEAT/). You can also import the file locally. The provider sees the requested county and your IP address. Address searches stay on your PC.

## Privacy and updates

The saved planner and its automatic backup are encrypted for your Windows account. A PIN is optional. Calendar privacy can replace names with short codes and leave out addresses. Original spreadsheets, exports and copied text remain outside the planner’s protection. Keep them private.

In **Settings**, turn on **Check for updates when Daymark opens** and **Download and verify updates automatically**. Select **Check now** to try it right away. Otherwise, Daymark checks the latest stable GitHub release after you open and unlock the planner. These checks are optional.

When an update is ready, select **Update & restart**. Daymark saves the planner, verifies the package again, backs up the old program files and restarts. Choose **Later** to keep working. **Program updates** also lets you check manually or use a signed ZIP.

GitHub receives requests for the release and Windows update file, including your IP address. Daymark keeps client records, searches, schedules and map selections out of those requests. Map downloads are separate.

Please use fictional examples when reporting a problem. Keep real client details, exports, screenshots and backups out of public posts.

## Building and licensing

See [BUILD.md](BUILD.md) to build from source. Daymark's original source code is available under the [MIT license](LICENSE). Microsoft WebView2 and downloaded map data retain their own licenses. See [Map-Data.txt](Map-Data.txt) for map attribution.
