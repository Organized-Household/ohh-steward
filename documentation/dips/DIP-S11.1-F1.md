# DIP — S11.1 fix 1: local notifications only on iPhone (no push entitlement)

| Field | Value |
|---|---|
| Story | Fix to S11.1 Local notifications (Jira STEW-122), found by the first iPhone preview build after batch 3, Dec 14, 2026. |
| DIP ID | DIP-S11.1-F1 |
| Author | Persona 5 (Forge v3) |
| Date | 2026-12-14 |
| Readiness | For the reviewer. |
| Sources | EAS iOS build 7508e887 (Dec 14, errored: "Provisioning profile ... doesn't include the Push Notifications capability" and "... doesn't include the aps-environment entitlement"); `expo-notifications` config plugin (`plugin/build/withNotificationsIOS.js`, option `enableRemoteNotifications`, default true); `npx expo config --type introspect` before and after |

## What happened
- S11.1 added the `expo-notifications` plugin with no options. On iPhone it then adds the `aps-environment` entitlement (push, through Apple's servers) by default.
- The owner chose local notifications only ("For notifications I want the local notification, not push"). The ad-hoc provisioning profile has no Push Notifications capability, so the iPhone build failed. The Android build finished.

## Decisions (no blocking questions)
- **D-1.** Set the plugin's own option `enableRemoteNotifications: false` in `apps/mobile/app.json`. Checked with `expo config --type introspect`: iOS entitlements go from `{ aps-environment: development }` to `{}`. Local notifications don't need that entitlement.
- **D-2.** No change to Apple credentials, the provisioning profile or EAS settings. Turning on push in Apple's portal would add a capability the owner didn't ask for.
- **D-3.** The app config is part of the fingerprint, so both runtimes change: after merge, both phones need a new preview build (started under the owner's standing word, Dec 14).

## Tests
- `local-notifications.test.ts`: `app.json` lists `expo-notifications` with `enableRemoteNotifications: false`, so push can't come back by accident.

## Phone taps
- Install the new iPhone build; a budget reminder still shows as a local notification (batch-3 taps, S11.1).
