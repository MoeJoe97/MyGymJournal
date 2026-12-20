# iOS Simulator builds with Capacitor and Codemagic

## What is included

The web application remains Vite + vanilla JavaScript. Capacitor 9 packages wrap the same production bundle from `dist/`; the native project is under `ios/App/`. There is no remote website URL configured as the app runtime. `npx cap sync ios` copies each new web build into the iOS project before compilation. The native project uses Capacitor's Swift Package Manager integration; it does not need CocoaPods for the current dependency set.

The selected reverse-domain identifier is `com.moejoe97.mygymjournal`. It is a syntactically valid project identifier, but confirm ownership and finalize it before registering the app with Apple. Changing it later affects the iOS bundle identifier and Apple app registration.

## Trigger a simulator build

1. Open the connected MyGymJournal repository in Codemagic and select **Start new build**.
2. Choose the `feature/capacitor-ios` branch (or the branch containing this workflow) and the **MyGymJournal iOS Simulator** workflow.
3. Start the build. `codemagic.yaml` installs the lockfile dependencies, builds Vite, synchronizes the local assets, resolves Swift packages, builds an unsigned Simulator `.app`, then packages it as `MyGymJournal-iOS-Simulator.zip`.
4. When the build completes, open the build page's **Artifacts** section and download the ZIP. It contains an iOS Simulator app bundle, not a signed IPA and not an App Store/TestFlight upload.

The current workflow does not use signing certificates, provisioning profiles, App Store Connect credentials, or Apple Developer Program membership. The downloaded simulator app is primarily useful for Simulator installation and QA; the developer does not need a local Mac to trigger or retrieve the build.

## Native compatibility notes

- `src/pwa.js` detects Capacitor's native runtime and returns before registering a Service Worker or exposing browser-install events. The existing Service Worker and PWA update/install behavior remain active in regular browsers. Capacitor loads the bundled files directly, so the native app does not depend on the deployed Vercel site or a Service Worker.
- Authentication remains Firebase's existing Web SDK email/password flow and `Auth.Persistence.LOCAL`; no provider or Firebase rule was changed. WKWebView has a separate app data store from Safari/PWA, so users should expect to sign in separately. Firebase auth state is expected to persist in the installed app's WebKit storage, but must be verified on a real iPhone and across app relaunches.
- The app currently has no OAuth popup/redirect provider flow. Those flows and email action links that must return to the app need a deliberate iOS callback / Universal Links design and Firebase configuration. Do not assume the `capacitor://localhost` origin works as a Firebase authorized web domain. No production Firebase configuration was changed for this integration.
- Firestore's existing `enablePersistence({ synchronizeTabs: true })` setup and memory fallback are unchanged. Its browser IndexedDB persistence is separate from Safari's cache. Firestore persistence may fail and fall back to memory in a WebKit environment; the app's existing UID-scoped IndexedDB drafts and pending-operation recovery remain the application's offline-workout recovery path and must be exercised in the native build.
- The app's IndexedDB records live in the installed app's WebKit data container. They are not a substitute for Firestore synchronization or a guaranteed backup: low-storage cleanup, uninstall/reinstall, WebKit data loss, or app-data clearing can remove local drafts. iOS can suspend the app promptly in the background; do not rely on background JavaScript for synchronization. Pending operations should reconcile when the app is foregrounded and connectivity returns.
- IndexedDB availability, Firebase auth persistence, Firestore reconnection, user switching/account isolation, and workout recovery after termination are not proven by a successful simulator compilation. Verify them on a physical iPhone before relying on native offline recovery.

## Before TestFlight

A paid Apple Developer Program membership is required for TestFlight distribution. Before that stage, finalize the bundle identifier, create/register the App ID, configure signing and provisioning in Codemagic, add the required Firebase authentication domains/callback handling if auth flows change, and configure App Store Connect distribution. This simulator workflow intentionally does none of those steps.

## Validation

The repository checks are `npm run test:unit`, `npm run build`, `npm run test:production-shell`, and `npm run test:capacitor`. The last check confirms the app identity, local Vite output directory, native project and synchronized entry point, and native-only PWA bypass. The iOS Simulator compile itself runs on Codemagic's macOS runner; this Linux workspace cannot compile or launch Xcode projects.

## Manual iPhone verification checklist

- Install and open the native build; confirm the bundled app launches in airplane mode and does not load the deployed website.
- Sign in, force-quit and relaunch, then confirm authentication persistence; sign out and switch accounts to check account isolation.
- Create, edit, and delete workouts offline; force-quit/relaunch while offline; reconnect and confirm pending operations reconcile once without duplicate workouts or lost edits.
- Confirm Firestore history, metrics/charts, rest timers, and Tabata behavior after connectivity returns.
- Background and resume the app during a pending sync; verify it recovers on foreground without depending on background execution.
- On the existing web deployment, verify Service Worker registration, offline shell, update prompt, and install behavior remain unchanged.
