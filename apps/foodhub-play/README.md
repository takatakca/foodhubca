# FoodHub · Android

Native Java candidate for the restaurant order board. The Google Play application identifier is `ca.foodhub.app`. Candidate 1.2.1 (4) was built from the published HTTP contract because the Java project used for 1.2.0 was unavailable here. The sibling kitchen-tablet project has a different package and installation path.

## Build and test

Use JDK 21, Gradle 8.13, Android platform 36 and build tools 35.0.0. Java source and target compatibility are 17. Build the repository's web application with Node 22 or newer, then run these commands from this directory.

```sh
gradle :app:assemblePreview :app:assembleRelease :app:bundleRelease :app:lintDebug :app:testDebugUnitTest
./fixtures/run.sh --api-only
./fixtures/run.sh
```

The first Gradle pass downloads test dependencies. The isolated fixture run enables the two HTTP integration tests and reruns the native UI with generated data. See [the fixture guide](fixtures/README.md). Android-rendered test images appear under `app/build/evidence`. Only fixture data is eligible for capture.

## Behavior

- Staff sign-in uses a username and emergency password, followed by confirmation through the current-user endpoint. No browser or pairing step. Only the configured FoodHub HTTPS origin receives requests in the application. Session state stays in memory and is cleared on logout or expiry.
- Orders are read from the staff-scoped platform, website and direct kitchen feeds. The platform feed uses the web kitchen's 48-hour window. Foreground polling repeats 15 seconds after a read completes. A malformed ticket or unavailable feed produces a warning while readable orders remain visible.
- Relay availability is reported separately. Neither a healthy relay nor a successful login establishes receipt of an order. There is no auto-accept, printing, billing, payment or store routing action. The chime is foreground only. Keep partner order devices operating.
- Launch, sign-in and the board use one FoodHub vector mark. The interface supports English and French. The package contains no merchant-specific branding.

## Release boundary

The non-debuggable Preview build has the separate application ID `ca.foodhub.app.preview`. Its local test signature cannot update a Play installation. The production bundle is unsigned. Before any Play submission, reconcile features with the original Java source, confirm the next unused version code in the existing release console and use the authorized upload signer. Verify sign-in on an actual device with the operator entering their own credentials. Check a naturally arriving order against its correct destination and verify that the closed ticket leaves the board. Record only anonymized results.

Signed Codex FoodHub Android · Work · 12 December 2026, 22:44 EST
