# Local Android and browser sync

Use an Android emulator with synthetic houses. The local build has a separate package and SQLite database from the regular Reflo app. It syncs on launch, on foreground return, after saves, and when its local API becomes reachable again. Open **Sync** for progress and results or use **Sync now** to retry immediately.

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

1. Save two synthetic named houses. Include a pin, example URL, note, visit status, and road score of zero on one. Refresh the browser and verify the automatic save sync produced one row per house.
2. Save a new browser note while Android is force-stopped, then launch Android and verify the note. Repeat while Android is backgrounded and verify the new note when returning to the app.
3. Force-stop Reflo, run `adb reverse --remove tcp:8787`, then relaunch to disconnect Android from the API and close any reused connection. Save an edit, force-stop and reopen, and verify the edit survived. From the repository root, set `$env:REFLO_DROP_FIRST_UPLOAD_RESPONSE = '1'` and run `docker compose up -d --force-recreate api`. Restore the reverse mapping while Reflo is open. The upload commits and loses its response. Verify Android retries and the browser shows exactly one edit with one revision increment. You can also use **Sync now** during a retry delay. Inspect revisions in [the local records endpoint](http://127.0.0.1:8787/api/houses). Run `Remove-Item Env:REFLO_DROP_FIRST_UPLOAD_RESPONSE` and recreate the API to reset the simulation.
4. Repeat the disconnect procedure. Edit the same house on both surfaces and another house only on Android. Reconnect and verify the edited version remains visible on each surface for the conflict, while the other Android edit reaches the browser. Reopen the app and confirm the conflict and local note survive.

Run the coordinator regression checks with `node --test tests/syncCoordinator.test.mjs` from `mobile` using Node 24 or newer.

The proof keeps conflicts pending on Android and leaves the server version in the browser.
