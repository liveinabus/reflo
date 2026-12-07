# Android preview phone test

The [issue #20 Android preview](https://expo.dev/accounts/liveinabus/projects/reflo/builds/da00f430-cc9c-4b8a-b350-3dd9d142654c) uses main commit `397a5e7334e289fb6b300a97f577ae62bbfbe451`, which includes PR #19. Open the build page on the phone and install the APK.

To reproduce the build from that commit, run these commands from `mobile` while signed in to the Reflo Expo project.

```powershell
npm.cmd ci
npx.cmd eas-cli@latest build --platform android --profile preview --non-interactive --no-wait
```

## Physical-phone checklist

- [ ] Save three to five named pins in one search area. Add a listing URL to at least one.
- [ ] Apply a visit status and minimum Access road score. Compare the map pins with the Houses rows. At a viewing or simulated stop, tap My location and open the saved house.
- [ ] Save a viewing note, change the status, and enter an access-road score or leave it blank if unknown.
- [ ] Turn on airplane mode with Wi-Fi off. Force-close and reopen Reflo. Open the house from Houses and verify the note, status, and score survived. Make one more edit offline, then force-close and reopen again to verify it.
- [ ] Record pass or fail for each step on issue #20. Capture specific friction in follow-up issues using synthetic examples or redacted screenshots.

The Pixel 7 emulator rehearsal used four synthetic houses and simulated GPS. It confirmed a listing URL saved, combined filters matched pins and rows, and My location displayed its dot. The viewing note, status, and score survived a restart in airplane mode, and a second offline edit survived another restart. Android reported no default network during the offline check.
