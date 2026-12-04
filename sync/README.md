# Local Android and browser sync

Use an Android emulator with synthetic houses. The local build has a separate package and SQLite database from the regular Reflo app. Sync runs only when you tap **Sync**.

## PostgreSQL and browser

From the repository root in PowerShell, with Docker running and Node 24 or newer installed:

```powershell
docker run --name reflo-sync-db -d -e POSTGRES_PASSWORD=reflo_local -e POSTGRES_DB=reflo -p 127.0.0.1:55432:5432 postgres:17-alpine
docker exec reflo-sync-db pg_isready -U postgres -d reflo
Set-Location sync
npm.cmd ci
$env:DATABASE_URL = 'postgresql://postgres:reflo_local@127.0.0.1:55432/reflo'
npm.cmd start
```

Wait for `pg_isready` to report that PostgreSQL is accepting connections. On later runs, use `docker start reflo-sync-db` to reuse the synthetic database. Open [Houses](http://127.0.0.1:8787/) in the desktop browser. The browser and PostgreSQL bind to loopback.

## Android

In another PowerShell terminal, start an emulator and run these commands from `mobile`. Use the Android SDK's `platform-tools\adb.exe` if `adb` is missing from PATH.

```powershell
npm.cmd ci
$env:REFLO_LOCAL_SYNC_BUILD = '1'
$env:EXPO_PUBLIC_REFLO_SYNC_URL = 'http://127.0.0.1:8787'
adb reverse tcp:8787 tcp:8787
npx.cmd expo run:android --variant debugOptimized --no-bundler
```

Use a checkout without a generated `android` directory so Expo generates the test package. The optimized debug build includes the JavaScript bundle for offline restarts and allows the emulator's local HTTP connection.

## Repeat the checks

1. Save a synthetic named house with a pin, example URL, note, visit status, and a road score of zero. Tap **Sync**, then **Refresh** in the browser. Confirm exactly one matching house with all the details. Repeat with a blank score if testing both states.
2. Change the browser note and save it. Tap **Sync** in Android and reopen that house to see the browser note.
3. Run `adb reverse --remove tcp:8787` to disconnect Android from the API. Edit the note on Android, force-stop and reopen the app, and verify the edit is still there. Stop the API with Ctrl+C, set `$env:REFLO_DROP_FIRST_UPLOAD_RESPONSE = '1'`, and restart it against the same database. Restore the reverse mapping and tap **Sync**. The first upload commits and loses its response. Refresh the browser to see the edit. Tap **Sync** again and verify the record and its revision stay the same. To inspect revisions, open [the local records endpoint](http://127.0.0.1:8787/api/houses). Remove the environment flag before subsequent server runs.
4. Disconnect Android again. Edit the same note on both surfaces. Restore the reverse mapping and tap **Sync**. Confirm Android reports a conflict and retains its local note across restart. Refresh the browser and verify it still shows the independently saved server note.

The proof keeps conflicts pending on Android and leaves the server version in the browser. It provides no conflict-resolution action.
