# Native order board integration tests

Build the web application first with `npm ci` and `npm run build` at the repository root. Use a shell with the Android SDK, JDK, Gradle and cached test dependencies available. From `apps/foodhub-play` run the integration suite.

```bash
./fixtures/run.sh
```

Set `FH_NEXT_BUILD` to use another checkout’s compiled `.next` directory. Its parent must contain the installed Node modules. Run `./fixtures/run.sh --api-only` with Python 3 to verify the fixture without Gradle. The Android test task runs offline with forced execution so a previously cached run cannot stand in for the login test.

The harness starts the production build on a temporary loopback port. Its Next process has a fresh environment, an in-memory repository, generated disposable login data and no outbound platform connections. The shell passes fixture values to the test process automatically. Do not supply account details. No test control endpoint is installed in the application. A private Unix socket controls the synthetic records. The temporary site and disposable files are removed on exit.

| Control | Result |
| --- | --- |
| `empty` | Clear all synthetic orders and simulated outages |
| `seed` | Insert one new marketplace order |
| `accepted`, `ready`, `completed`, `cancelled` | Change the same marketplace order |
| `direct` | Add one unseen direct kitchen order and one new website order |
| `offline`, `expired` | Simulate HTTP 503 or 401 on the platform order feed |
| `relay-down` | Simulate one relay reporting an error on the screens route |
| `online` | Restore the normal endpoints |

The checks exercise staff sign-in, local session handling and order reads. The synthetic rows are inserted directly into the server’s test repository. Production order intake, merchant connections, physical alert sounds and Play installation require independent verification.
