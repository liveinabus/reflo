# Local Android and browser sync

Use an Android emulator with synthetic houses. The local build has a separate package and SQLite database from the regular Reflo app. Sync runs only when you tap **Sync**.

## Start the local services

From the repository root in PowerShell, with Docker running and Node 24 or newer installed:

```powershell
docker compose up -d --build
Set-Location web
npm.cmd ci
npm.cmd run dev
```

Open [Houses](http://127.0.0.1:5173/) in the desktop browser. The API is published on loopback at port 8787. PostgreSQL uses a private Compose network and a named volume that persists across container recreation and `docker compose down`.

## Build and configure the components

- **Web** — Run `npm.cmd run build` in `web` to produce the static site in `web/dist`. Set `VITE_REFLO_API_URL` before starting Vite or building the site to select an API base URL. The default is `http://127.0.0.1:8787`. Run `npm.cmd run preview` to serve the built site locally on port 4173.
- **API** — Run `docker build -t reflo-sync-api ./sync` from the repository root to build the API image independently. At runtime, supply `DATABASE_URL` with a PostgreSQL connection string and publish the API port only on loopback for this proof. Set `REFLO_WEB_ORIGINS` to a comma-separated list of exact browser origins when using a different local web address.
- **PostgreSQL** — Use the Compose database or set `DATABASE_URL` to a PostgreSQL instance reachable from the API container and run `docker compose up -d --build --no-deps api`. The API initializes its tables on startup.

## Android

In another PowerShell terminal, start an emulator and run these commands from `mobile`. Use the Android SDK's `platform-tools\adb.exe` if `adb` is missing from PATH.

```powershell
npm.cmd ci
$env:REFLO_LOCAL_SYNC_BUILD = '1'
$env:EXPO_PUBLIC_REFLO_SYNC_URL = 'http://127.0.0.1:8787'
adb reverse tcp:8787 tcp:8787
npx.cmd expo run:android --variant release --no-bundler
```

Use a checkout without a generated `android` directory so Expo generates the test package. The release variant embeds the JavaScript bundle for offline restarts. The local test configuration permits HTTP to emulator loopback.

## Repeat the checks

1. Save a synthetic named house with a pin, example URL, note, visit status, and a road score of zero. Tap **Sync**, then **Refresh** in the browser. Confirm exactly one matching house with all the details. Repeat with a blank score if testing both states.
2. Change the browser note and save it. Tap **Sync** in Android and reopen that house to see the browser note.
3. Run `adb reverse --remove tcp:8787` to disconnect Android from the API. Edit the note on Android, force-stop and reopen the app, and verify the edit is still there. From the repository root, set `$env:REFLO_DROP_FIRST_UPLOAD_RESPONSE = '1'` and run `docker compose up -d --force-recreate api`. Restore the reverse mapping and tap **Sync**. The first upload commits and loses its response. Refresh the browser to see the edit. Tap **Sync** again and verify the record and its revision stay the same. To inspect revisions, open [the local records endpoint](http://127.0.0.1:8787/api/houses). Run `Remove-Item Env:REFLO_DROP_FIRST_UPLOAD_RESPONSE` and recreate the API again to resume normal operation.
4. Disconnect Android again. Edit the same note on both surfaces. Restore the reverse mapping and tap **Sync**. Confirm Android reports a conflict and retains its local note across restart. Refresh the browser and verify it still shows the independently saved server note.

The proof keeps conflicts pending on Android and leaves the server version in the browser.
