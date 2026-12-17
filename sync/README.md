# Local Android and browser sync

Use an Android emulator with synthetic houses. This proof uses a local Keycloak realm for OIDC authorization code with PKCE. The API verifies bearer tokens with jose and resolves workspace membership in PostgreSQL. Web uses oidc-client-ts. Android uses Expo AuthSession and SecureStore. Hosted provider selection is a follow-up.

## Start the local services

From the repository root in PowerShell, with Docker running and Node 24 or newer installed:

```powershell
docker compose -p reflo-i28 up -d --build
Set-Location web
npm.cmd ci
npm.cmd run dev
```

Open [Houses](http://127.0.0.1:5173/) and choose **Sign in**. Keycloak imports two synthetic invited users, `alice` with password `alice-reflo-test` and `bob` with password `bob-reflo-test`. Each has a separate workspace. The OIDC provider and API are published on loopback at ports 8080 and 8787. PostgreSQL uses a private network and persistent volume. Stop the test stack with `docker compose -p reflo-i28 down` to reuse the volume next time.

## Register, verify and recover a local tester account

1. Open Reflo in the browser, choose **Sign up**, and enter a new synthetic username and a unique address under `example.test`. Leave the signup tab open. In [Mailpit](http://127.0.0.1:8025/), open the verification message and follow its link in the same browser profile. Keycloak handles registration, verification and recovery. Mailpit catches mail locally and does not relay it.
2. Before granting access, sign in with the verified account and confirm the API returns 403 for workspace requests. A valid Keycloak account does not confer workspace access.
3. Complete the PostgreSQL bootstrap below, then open [Workspace admin](http://127.0.0.1:5173/admin) in a separate browser profile. Sign in as `operator` with password `operator-reflo-test`. Search for the tester's exact username or email and choose **Grant access** after their email is verified. The synthetic operator has no workspace membership. The API queries the user directory with a server-only service account with the Keycloak `view-users` role.

4. Sign in with the invited account on Android and in the browser. Save a synthetic house on Android, refresh the browser, and edit its note. Confirm the change reaches Android and the second tester cannot see the house.
5. Disconnect Android from the API and save an offline edit. Use **Forgot Password?** from the browser login page, open the newest reset message in Mailpit, and choose a new password. Reopening a consumed or expired link should require a fresh request. Reconnect Android and sign in with the new password under the original account, then check that the pending edit reaches the browser once.

The email catcher, bootstrap credentials and self-registration settings are for this loopback Compose stack. Keycloak data in this setup is disposable when its container is removed. PostgreSQL retains the old memberships and records in its local volume, so use the new Keycloak user ID when reprovisioning a tester. Hosted HTTPS, redirect configuration and real email delivery need separate validation.

## Bootstrap a local operator

Use the [Keycloak admin console](http://127.0.0.1:8080/admin/) with the Compose bootstrap credentials `reflo-local-admin` / `reflo-local-admin-test`. In the **reflo** realm, open **Users**, check that **Email verified** is on and copy the operator's user ID. Fresh imports give the synthetic `operator` account the ID `33333333-3333-4333-8333-333333333333`. An existing realm may have a different ID.

With the API running so the table exists, open PostgreSQL from the repository root.

```powershell
docker compose -p reflo-i28 exec db psql -U reflo -d reflo
```

Replace the example subject if your operator has a different user ID. Repeat this step for existing authorized operators migrating from the Keycloak role.

```sql
INSERT INTO reflo_operators (issuer, subject)
VALUES ('http://127.0.0.1:8080/realms/reflo', '33333333-3333-4333-8333-333333333333')
ON CONFLICT (issuer, subject) DO NOTHING;
```

PostgreSQL decides operator permissions independently of workspace membership. The previous Keycloak operator role grants no Reflo permissions. Remove the matching row to revoke operator access. The API checks the row on each admin request. After a role change, reload the browser so navigation reflects the current capabilities.

## Build and configure the components

- **Web** — Run `npm.cmd run build` in `web` to produce the static site in `web/dist`. Set `VITE_REFLO_API_URL` before starting Vite or building the site to select an API base URL. The default is `http://127.0.0.1:8787`. Run `npm.cmd run preview` to serve the built site locally on port 4173. Static hosts must serve `index.html` for client routes such as `/archived`, `/account` and `/admin`, while serving asset files normally. The Keycloak redirect remains the site root with its callback query parameters.
- **API** — Run `docker build -t reflo-sync-api ./sync` from the repository root to build the API image independently. Supply `DATABASE_URL`, `REFLO_OIDC_ISSUER` and, when needed, the internal signing-key URL in `REFLO_OIDC_JWKS`. Set `REFLO_WEB_ORIGINS` to a comma-separated list of exact browser origins when using different local web addresses. Compose seeds the test memberships using `REFLO_LOCAL_FIXTURES=1`.
- **PostgreSQL** — Use the Compose database or set `DATABASE_URL` to a PostgreSQL instance reachable from the API container. Start the OIDC service before using `docker compose -p reflo-i28 up -d --build --no-deps api`. The API initializes workspace tables on startup.

## Android

In another PowerShell terminal, start an emulator and run these commands from `mobile`. Use the Android SDK's `platform-tools\adb.exe` if `adb` is missing from PATH.

```powershell
npm.cmd ci
$env:REFLO_LOCAL_SYNC_BUILD = '1'
$env:EXPO_PUBLIC_REFLO_SYNC_URL = 'http://127.0.0.1:8787'
adb reverse tcp:8787 tcp:8787
adb reverse tcp:8080 tcp:8080
npx.cmd expo run:android --variant release --no-bundler
```

Use a checkout without a generated `android` directory so Expo generates the test package and its `reflo-sync-test://oidc` sign-in callback. The release variant embeds the JavaScript bundle for offline restarts. On Android, open **Sync → Sign in** and use the same test account as in the browser. The signed-in workspace uses its own database. Web and foreground Android renew two-minute access tokens through the existing Keycloak session. If the provider session ends, Android keeps that account’s houses and pending edits available offline and pauses sync until the same account signs back in. **Sign out** returns to the device-only database.

## Repeat the checks

1. Sign in as Alice on Android and in the browser. Save two synthetic houses on Android and refresh the browser. Edit a note in the browser, then reopen Android or use **Sync now** to see it there.
2. Open a second browser profile and sign in as Bob. Confirm Alice’s houses are absent. An unauthenticated GET to `/api/houses` returns 401. With Bob’s token, a PATCH to an Alice-only house ID returns 404. Submitting Alice’s revision-based operation as Bob returns a conflict with no server snapshot.
3. Leave the browser open and Android in the foreground for at least six minutes. Confirm both stay signed in. Background Android for more than two minutes, then reopen it and confirm sync resumes.
4. Force-stop Reflo and remove both loopback mappings with `adb reverse --remove tcp:8787` and `adb reverse --remove tcp:8080`. Relaunch, save a local edit under Alice, and wait more than two minutes. Force-stop and reopen. Confirm Alice’s local edit is still present. Restore both mappings and confirm the pending edit reaches the browser automatically.
5. To repeat the lost-response scenario, save an offline edit. Set `$env:REFLO_DROP_FIRST_UPLOAD_RESPONSE = '1'` and run `docker compose -p reflo-i28 up -d --force-recreate api` before restoring the API mapping. With a valid session, the upload commits and loses its response. Verify the browser shows one revision increment after retry. Clear the variable and recreate the API again.
6. To repeat conflict isolation, disconnect Android again. Edit the same Alice house on both surfaces and another Alice house only on Android. Reconnect. Verify each surface retains its version of the conflicted house and the unrelated edit reaches the browser.

Run the sync regression checks with `node --test tests/*.test.mjs` from `mobile` using Node 24 or newer.

## Check workspace access changes

1. Search for a newly registered, unverified tester in Workspace admin. Grant is disabled there and the API refuses a direct grant. After verification, find the account again and grant its private workspace.
2. Sign in on Android and save a synthetic house. In the operator profile, choose **Revoke access**. The tester's next sync and web requests receive HTTP 403 even while their token is valid. Android retains its local workspace records and queued edits.
3. Edit the house on Android while revoked. Restore access in the operator profile, then use **Sync now** on Android under the original account. Refresh the tester browser and verify the original house contains the edit once. A second tester remains in a separate workspace.
4. Access changes are recorded with their timestamp, issuer, tester subject and operator subject in PostgreSQL's `workspace_access_changes` table. Repeating an already applied grant or revocation leaves the workspace and change history intact.

## Check archive and restore

- On Android, open a house and choose **Archive house**. The map and active list hide it. Open **Settings → Archived houses**, select the house, and choose **Restore house**. Compare its pin and saved details with the original.
- With the API mapping removed and Reflo restarted, archive a synthetic house, then force-stop and relaunch. Check that the house is still archived. Restore the mapping and select **Archived houses** in the browser's **House view**. Repeat offline for restore and check the browser's **Active houses** view.
- To check a conflict, disconnect Android before archiving an active house. Edit that house's note in the browser, then reconnect Android. The Android archive and draft stay local with a conflict on the Sync page. The browser keeps the active server version with its updated note.

The proof keeps conflicts pending on Android and leaves the server version in the browser.
