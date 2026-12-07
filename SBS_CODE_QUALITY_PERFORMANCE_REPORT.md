# Airport SBS Code Quality & Performance Assessment

**Assessment date:** 2026-12-07  
**Scope:** `Frontend_code`, `Kiosk_Server`, and `Kiosk_backend`  
**Review mode:** Read-only source inspection. No application code was changed. No hardware, production database, or external service was contacted. No benchmark was run. DCS integration is out of scope.

## Executive summary

The project is a three-process React/Node.js/MySQL system:

- The React kiosk UI serves passenger and operator/admin screens.
- `Kiosk_Server` is the central Express API, backed by MySQL, with Socket.IO status reporting and SSE ad-update notifications.
- `Kiosk_backend` is the local kiosk service for serial scale/scanner communication, a RealSense health check, and Modbus LED control.

The active passenger path combines multiple communications styles: REST for flights, baggage persistence and periodic scale reads; Socket.IO for scanner data and (on the ad screen) scale updates; SSE for ad changes; and a separate camera service URL for dimension detection. There are also alternative/legacy pages and services in the repository, so the declared folder structure is broader than the active runtime.

The most concrete performance opportunities are:

1. Replace synchronous file reads, hashing and file deletion in central ad APIs with streaming/asynchronous filesystem operations and precomputed metadata.
2. Stop polling the scale over HTTP on `HomePage` when the edge service already broadcasts scale readings over Socket.IO. Keep one measurement channel per page.
3. Decouple `BaggageCheckPage` camera polling from weight state updates; its effect is restarted by weight changes.
4. Reduce repeated state updates and timer ticks in the passenger flow.
5. Add bounded/paginated list APIs. The baggage history route currently returns every row, and selected queries use `SELECT *`.
6. Avoid the edge service making four HTTP requests to itself every five seconds when it already imports the services that provide those readings; add a timeout and single-flight guard to the central status post.
7. Bound and measure Modbus writes and scanner event processing before tuning intervals or queue behavior.

These are source-based opportunities, not measured speedups. The deployed database schema is absent, so index recommendations must wait for schema review and `EXPLAIN` results. The actual camera measurement service is not in this repository, and physical hardware operation was not verified.

## 1. Existing architecture and dependencies

```mermaid
flowchart LR
  Passenger[Passenger] --> UI[React kiosk UI]
  Operator[Operator / admin] --> UI

  UI -->|Login, flights, ads, baggage record| Central[Kiosk_Server Express API]
  Central --> MySQL[(MySQL via mysql2 pool)]
  Central -->|Ad updates| SSE[SSE]
  Central -->|Kiosk status dashboard| CentralSocket[Socket.IO]

  UI -->|Weight / scanner socket / LED requests| Edge[Kiosk_backend Express + Socket.IO]
  Edge -->|SerialPort| Scale[Scale]
  Edge -->|SerialPort| Scanner[Barcode scanner]
  Edge -->|Modbus TCP coils| PLC[Modbus controller / LED device]
  UI -->|POST /api/detection; separate camera URL| Camera[External camera measurement service]
  Edge -->|HTTP health request| RS[RealSense health endpoint]
  RS --> CameraDevice[Intel RealSense device]

  Edge -->|Periodic device status + API key| Central
```

### Runtime ownership and main path

- [Frontend_code/src/App.js](Frontend_code/src/App.js) defines routes for `/`, `/ad_player`, `/home`, `/admin/dashboard`, `/baggageCheckPage`, `/maintenance`, and `/admin`.
- [Frontend_code/src/pages/LoginPage.jsx](Frontend_code/src/pages/LoginPage.jsx) supports kiosk/admin login and can attempt kiosk auto-login using `REACT_APP_*` configuration.
- [Frontend_code/src/pages/AdPlayerPage.jsx](Frontend_code/src/pages/AdPlayerPage.jsx) loads kiosk ads from the central API, consumes central SSE notifications, and opens a Socket.IO connection for scale updates.
- [Frontend_code/src/pages/HomePage.jsx](Frontend_code/src/pages/HomePage.jsx) loads flights from the central API, listens for scanner events over Socket.IO, polls weight over REST, calls the configured camera service once a stable weight is detected, validates configured airline limits and posts a baggage check to the central API.
- [Kiosk_Server/server.js](Kiosk_Server/server.js) mounts the central routes, static uploads, Socket.IO and in-memory active-kiosk status store. [Kiosk_Server/db.js](Kiosk_Server/db.js) creates a MySQL promise pool.
- [Kiosk_backend/index.js](Kiosk_backend/index.js) is the local active entry point. It starts serial scale/scanner services, mounts config and LED routes, serves device APIs, and periodically posts status centrally.
- [Kiosk_backend/light.js](Kiosk_backend/light.js) communicates with a Modbus TCP endpoint to set LED coils.

The edge frontend/backend boundary is not uniform: `AdPlayerPage` consumes Socket.IO scale events, while `HomePage` and the separate `BaggageCheckPage` poll REST endpoints for weight. The codebase contains a second central serial-service implementation under `Kiosk_Server/services`; it is not started by `Kiosk_Server/server.js`. Do not assume both implementations are active simultaneously.

The RealSense Python file reports device status to stdout. The HTTP health service expected by `Kiosk_backend/services/realsenseService.js` and the measurement API called by the frontend are not implemented in the inspected repository.

## 2. Code quality and maintainability

### Findings

| Priority | Evidence | Current implementation and issue | Incremental recommendation | Expected benefit / verification |
|---|---|---|---|---|
| P1 | [HomePage.jsx](Frontend_code/src/pages/HomePage.jsx), 1,320 lines; [BaggageCheckPage.jsx](Frontend_code/src/pages/BaggageCheckPage.jsx), 751 lines; [AdPlayerPage.jsx](Frontend_code/src/pages/AdPlayerPage.jsx), 636 lines | Passenger pages combine routing/state, hardware events, polling, business validation and large UI trees. This increases the chance that unrelated UI state changes rerender hardware-flow content and makes fixes hard to isolate. | Extract small behavior-preserving hooks for scale subscription/polling, camera request lifecycle, flight lookup and baggage validation. Keep screen layout and business behavior unchanged. Extract only after tests capture current behavior. | Lower change risk and easier profiling; compare screen behavior and React Profiler commits before/after. |
| P1 | [BaggageCheckPage.jsx](Frontend_code/src/pages/BaggageCheckPage.jsx) and [HomePage.jsx](Frontend_code/src/pages/HomePage.jsx) | Both implement weight/dimension measurement and baggage checks, but use different camera endpoints and polling strategies. They are separate routes, so this is not automatically dead code; the intended production path needs confirmation. | Identify which route is canonical. If both are required, share stable API/state helpers while retaining their distinct page behavior. Otherwise deprecate only after route and kiosk-flow verification. | Reduces duplicated bug fixes without accidentally removing a supported route; test both entry paths and persistence. |
| P2 | [LoginPage.jsx](Frontend_code/src/pages/LoginPage.jsx), [Admin.jsx](Frontend_code/src/pages/Admin.jsx), [AdminLogin.jsx](Frontend_code/src/pages/AdminLogin.jsx), [App.js](Frontend_code/src/App.js) | Admin sign-in exists in the combined login page and two separate admin pages. `App.js` routes `/admin` to `Admin.jsx`; `AdminLogin.jsx` is not imported by the active router. The unused implementation writes a different local-storage token key. | Confirm and document the intended login route, then consolidate only after checking bookmarked URLs and stored-token compatibility. | Fewer divergent login flows; verify kiosk and admin login and expected redirect behavior. |
| P2 | [PageTimeoutSettings.jsx](Frontend_code/src/pages/PageTimeoutSettings.jsx), [setteings.jsx](Frontend_code/src/pages/setteings.jsx), [Timer.jsx](Frontend_code/src/components/Timer.jsx) | Timeout configuration and timeout display behavior exist in overlapping components/pages. | Search actual route and component imports before removing anything; make one shared API/data contract if the screens overlap. | Less duplicate maintenance; test saved timeout values and timeout navigation. |
| P2 | [Kiosk_backend/config.js](Kiosk_backend/config.js), [middleware/cors.js](Kiosk_backend/middleware/cors.js), [middleware/errorHandler.js](Kiosk_backend/middleware/errorHandler.js), [middleware/rateLimiter.js](Kiosk_backend/middleware/rateLimiter.js), [routes/diagnosticsRoutes.js](Kiosk_backend/routes/diagnosticsRoutes.js), [routes/healthRoutes.js](Kiosk_backend/routes/healthRoutes.js), [routes/realtimeRoutes.js](Kiosk_backend/routes/realtimeRoutes.js) | These configuration, middleware and diagnostic modules exist, but the active [index.js](Kiosk_backend/index.js) does not wire most of them. `package.json` lists middleware-related dependencies that are not used in that entry point. | Decide which modules are intended runtime features; mount and test required ones, or clearly mark/remove dead modules in a later cleanup. Do not mount diagnostics blindly because they expose system detail and can be expensive. | Less confusion between intended and running behavior; verify the active route map and middleware order. |
| P2 | [Kiosk_Server/services/scaleService.js](Kiosk_Server/services/scaleService.js), [Kiosk_Server/services/scannerService.js](Kiosk_Server/services/scannerService.js), [Kiosk_Server/services/kioskStatusService.js](Kiosk_Server/services/kioskStatusService.js), [Kiosk_Server/routes/kioskStatusRoutes.js](Kiosk_Server/routes/kioskStatusRoutes.js) | Central service files include a second serial/status implementation and duplicate status route module, while the central `server.js` actively mounts `routes/kioskStatus.js` and does not initialize those central serial services. | Document active versus legacy modules. Remove or adapt only after confirming executable packaging and consumers. | Easier onboarding and fewer false assumptions during incident response; verify startup imports and packaged entry points. |
| P2 | [Frontend_code/src/App.test.js](Frontend_code/src/App.test.js), [Kiosk_backend/package.json](Kiosk_backend/package.json), [Kiosk_backend/tests/basic.test.js](Kiosk_backend/tests/basic.test.js), [Kiosk_Server/package.json](Kiosk_Server/package.json) | The frontend test still expects the CRA “learn react” link. The kiosk backend test script is a placeholder that exits with failure; its test imports `../server`, which is not present in the listed source tree. Central package metadata has no test script. | Start with behavioral tests around current API contracts and pure validation/helpers. Fix test wiring before refactoring. | Provides regression protection; run targeted tests and confirm test scripts exercise active entry points. |

### Naming, documentation and dependency notes

- Names such as `setteings.jsx`, `MenageAds.jsx`, and mixed `kiosk_id`/`kioskId` conventions make code search and API-contract work harder. Normalize naming incrementally without changing wire contracts unexpectedly.
- There is no root-level architecture/runbook documentation in the inspected source listing.
- The frontend manifest contains many UI/visualization dependencies; some are likely screen-specific and may already be lazy-loaded by route. Measure actual build chunks before removing packages or changing import style.
- `Kiosk_backend` lists Python libraries for camera-related work, but the Python script inspected only queries RealSense status and prints JSON. The measurement implementation is not present, so dependency purpose/weight cannot be confirmed.

## 3. Frontend performance findings

### F-01 — HomePage HTTP scale polling duplicates existing Socket.IO stream

- **File / function:** [HomePage.jsx:445–534](Frontend_code/src/pages/HomePage.jsx#L445); scale producer [Kiosk_backend/services/scaleService.js:26–36](Kiosk_backend/services/scaleService.js#L26).
- **Current implementation:** `HomePage` issues `GET /api/weight` every second, with an in-flight guard and 900 ms abort. The scale service already emits `weight_update` events when serial readings arrive.
- **Problem:** Every kiosk session adds repeated HTTP work and frontend state updates, while maintaining a separate WebSocket channel elsewhere. It can add latency versus a pushed reading and waste requests when the scale sample rate differs.
- **Recommendation:** Use the existing authenticated/validated Socket.IO scale event for the Home measurement flow if its lifecycle and kiosk routing are correct. Retain a low-frequency REST fallback only if measurements demonstrate a need.
- **Expected benefit:** Fewer periodic HTTP requests and less duplicate transport/state work; no performance gain is asserted until measured.
- **Test:** Record request count per 10-minute session and event-to-state latency before/after; simulate disconnect and verify fallback/error UI.

### F-02 — Weight updates trigger frequent React renders

- **File / function:** [HomePage.jsx:445–530](Frontend_code/src/pages/HomePage.jsx#L445).
- **Current implementation:** Each successful one-second weight poll calls `setCurrentWeight` and `setWeightStable`; reading changes can reset camera-related state as well.
- **Problem:** The entire large `HomePage` function component can rerender for each sample, even when displayed weight or stability does not materially change. Child sections may also rerender if passed fresh objects/functions.
- **Recommendation:** Keep the sensor reading in a ref for logic and update rendered state only when rounded/display value or stability changes; memoize only measured expensive children and stabilize props where profiling supports it.
- **Expected benefit:** Fewer React commits and less work per sensor update.
- **Test:** Use React Profiler with a simulated 1 Hz / realistic scale stream; compare commit count and render duration while asserting identical capture/navigation behavior.

### F-03 — 200 ms measurement timer updates UI more often than its display resolution

- **File / function:** [HomePage.jsx:616–682](Frontend_code/src/pages/HomePage.jsx#L616).
- **Current implementation:** A 200 ms interval runs capture validation and updates `measurementCountdown`; the visible value is an integer countdown in seconds.
- **Problem:** Up to five state updates/renders per second can occur although the UI countdown has one-second granularity.
- **Recommendation:** Drive countdown presentation from elapsed-time boundaries (or a 1-second interval) and keep the final capture guard based on a deadline/ref so the 2-second minimum does not regress.
- **Expected benefit:** Fewer timer callbacks and React renders without changing the user-visible countdown.
- **Test:** Fake-timer tests for countdown start, reset, capture lock and invalid measurement interruption; profile callback/render counts.

### F-04 — Alternate baggage page restarts camera polling on every weight state change

- **File / function:** [BaggageCheckPage.jsx:151–199](Frontend_code/src/pages/BaggageCheckPage.jsx#L151), [BaggageCheckPage.jsx:203–271](Frontend_code/src/pages/BaggageCheckPage.jsx#L203).
- **Current implementation:** Weight is fetched every second. The object/dimension-poll effect depends on `[currentWeight, weightStable]`; each changed weight can tear down and recreate its five-second interval. It also schedules a delayed state update through `timeoutId`.
- **Problem:** Dimension requests can recur more often than the intended five-second interval, abort/restart while state changes, and complicate timeout cleanup. The timer may be repeatedly cleared/recreated, making the “no bag” signal inconsistent.
- **Recommendation:** Give polling a stable lifecycle independent of sample state. Read current values through refs in the callback or trigger one camera request when the weight becomes stable, matching the main page’s one-shot approach if behavior is equivalent.
- **Expected benefit:** Fewer camera/network requests and predictable cleanup.
- **Test:** With mocked weight transitions, assert the dimension endpoint call count and timing; unmount during a request and confirm no delayed state update occurs.

### F-05 — Camera request may occupy the passenger flow for up to 60 seconds

- **File / function:** [HomePage.jsx:540–612](Frontend_code/src/pages/HomePage.jsx#L540).
- **Current implementation:** Stable weight triggers `POST` to the configured camera endpoint with a 60-second abort timeout. The effect does not retain an abort controller for cleanup when the page unmounts.
- **Problem:** A slow or unreachable camera can leave the measurement UI waiting for up to one minute; requests can complete after navigation. The camera service is outside this repository, so actual processing time is unknown.
- **Recommendation:** Instrument the camera service first, then set a timeout based on measured p95 plus a safety margin. Abort on unmount or when the bag/session is invalidated. Present an explicit retry/manual-recovery state if the business flow requires it.
- **Expected benefit:** Faster failure feedback and less orphaned work; do not lower timeout until camera latency is measured.
- **Test:** Mock success, timeout, non-2xx, malformed response, bag removal and unmount; record p50/p95/p99 camera duration at the service.

### F-06 — Ad page has multiple media/cache work paths to profile

- **File / functions:** [AdPlayerPage.jsx:181–243](Frontend_code/src/pages/AdPlayerPage.jsx#L181), [AdPlayerPage.jsx:246–280](Frontend_code/src/pages/AdPlayerPage.jsx#L246), [AdPlayerPage.jsx:372–407](Frontend_code/src/pages/AdPlayerPage.jsx#L372), [utils/videoCache.js](Frontend_code/src/utils/videoCache.js).
- **Current implementation:** Ad list loads on mount; SSE triggers additional loads; active videos are fetched and cached in the background; the page also resolves a cached blob before playback. `compareAds` checks ad IDs, not other metadata.
- **Problem:** Ad changes can start overlapping list requests if notifications arrive rapidly. Background video downloads and playback resolution compete for bandwidth/storage. Same-ID metadata changes may not update the cached list due to ID-only comparison (a correctness/cache invalidation risk).
- **Recommendation:** Debounce/coalesce SSE refreshes and guard in-flight loads; compare a stable revision/hash when available; cap concurrent video downloads and cache size based on measured kiosk storage/network.
- **Expected benefit:** Less duplicate API/download work and more predictable ad refresh.
- **Test:** Emit a burst of SSE updates and verify one fetch; update metadata with unchanged ID and verify cache/player refresh; test offline playback and cache eviction.

### F-07 — Heavy static frontend assets and generated build footprint

- **Evidence:** Read-only file-size measurement: `Frontend_code/public` contains 21 files totaling about **3.80 MiB**; the largest are `default-ad.png` (~1.92 MB) and `images/swathi.png` (~1.49 MB). The checked-in `build` directory is about **11.53 MiB**, including source maps.
- **Problem:** Large raster files increase initial transfer and decode cost; publishing source maps increases deployment size and may expose source. The build directory has changing hashed chunks, which complicates artifact/release consistency.
- **Recommendation:** Optimize large image formats/resolution for kiosk display targets, lazy-load non-critical logos, and disable public source maps for production deployment unless operationally required. Build once in CI and deploy immutable artifacts rather than maintaining hand-copied output.
- **Expected benefit:** Lower transfer/decode time and smaller deployed artifact; actual impact depends on screen/network and must be measured.
- **Test:** Compare Lighthouse/Web Vitals and cold-cache page load on the target kiosk network; inspect production asset map and ensure no unintended maps.

### F-08 — API failure handling can mask repeated issues

- **File / function:** [AdPlayerPage.jsx:181–243](Frontend_code/src/pages/AdPlayerPage.jsx#L181), [HomePage.jsx:332–352](Frontend_code/src/pages/HomePage.jsx#L332), [HomePage.jsx:800–821](Frontend_code/src/pages/HomePage.jsx#L800).
- **Current implementation:** Ad loading catches request failures and may silently fall back to default ads. Flight loading catches and shows a manual-entry message. Baggage saving maps any failure to a generic modal.
- **Problem:** UI resilience is useful, but a generic fallback can hide repeated API errors from operators; diagnostic detail and correlation IDs are not consistently surfaced.
- **Recommendation:** Preserve user-friendly fallbacks while reporting structured, non-sensitive error category, operation, request ID and duration to a centralized logger/telemetry endpoint.
- **Expected benefit:** Faster diagnosis without exposing internals to passengers.
- **Test:** Force central API unavailable, malformed response and timeout; verify fallback UX plus one structured error event per failure.

## 4. Node.js backend and API performance findings

### F-09 — Synchronous ad-file IO blocks the central event loop

- **File / functions:** [adController.js:44–46](Kiosk_Server/controllers/adController.js#L44), [adController.js:178–180](Kiosk_Server/controllers/adController.js#L178), [adController.js:247–251](Kiosk_Server/controllers/adController.js#L247), [adController.js:324–345](Kiosk_Server/controllers/adController.js#L324), [adController.js:424–430](Kiosk_Server/controllers/adController.js#L424).
- **Current implementation:** Metadata and sync endpoints synchronously stat, read and hash each entire file. Upload reads the completed upload into memory for hashing. Download/delete use synchronous existence/unlink operations.
- **Problem:** While a synchronous filesystem operation runs, Node cannot service other requests or Socket.IO/SSE events. Large or concurrent media operations can increase tail latency and memory use.
- **Recommendation:** Use asynchronous `fs.promises` operations; stream hashing for large files; persist computed hash/size at upload and reuse metadata instead of rehashing on reads. Stream file responses and make deletion async.
- **Expected benefit:** Better event-loop responsiveness and bounded memory for media operations.
- **Test:** Concurrently exercise ad metadata/upload/download with active API requests; compare event-loop delay and p95/p99 request latency before/after using representative media sizes.

### F-10 — Ad reads and list APIs return unbounded results

- **File / functions:** [adController.js:19–60](Kiosk_Server/controllers/adController.js#L19), [adController.js:93–112](Kiosk_Server/controllers/adController.js#L93), [adController.js:158–205](Kiosk_Server/controllers/adController.js#L158), [adController.js:348–402](Kiosk_Server/controllers/adController.js#L348), [baggageController.js:88–99](Kiosk_Server/controllers/baggageController.js#L88), [flightController.js:6–12](Kiosk_Server/controllers/flightController.js#L6).
- **Current implementation:** Ad and baggage list endpoints have no pagination. Baggage history uses `SELECT *`; flight model selects all flight rows. Some ad endpoints load all matching rows and then process each media file.
- **Problem:** Response size, DB work and event-loop media work grow with table size. No upper bound protects the server from large result sets.
- **Recommendation:** Add backward-compatible pagination (cursor/keyset for time-ordered records is suitable to evaluate), explicit projected columns, documented maximum page size, and stable ordering. Keep existing unpaginated contracts only during a versioned migration window if clients depend on them.
- **Expected benefit:** Bounded memory/response payload and improved large-table response time.
- **Test:** Load representative large datasets; assert page size caps, stable continuation, response bytes, DB rows read and p95 latency.

### F-11 — Ad metadata/sync work scales linearly with number and size of media files

- **File / function:** [adController.js:19–60](Kiosk_Server/controllers/adController.js#L19), [adController.js:154–205](Kiosk_Server/controllers/adController.js#L154).
- **Current implementation:** `getAdsForKiosk` optionally runs synchronous metadata/hash work for every ad under `Promise.all`; `getAdsForSync` iterates through all matching ads and recalculates hashes from files.
- **Problem:** `Promise.all` does not make synchronous filesystem operations non-blocking. Work and response time increase with total media size and ad count even when files have not changed.
- **Recommendation:** Store hash, size and mtime on upload; use the stored values for sync, recomputing only when metadata indicates a change. Process bounded batches and return only deltas.
- **Expected benefit:** Fewer bytes read and less CPU/event-loop work per kiosk refresh.
- **Test:** Measure bytes read and response time for unchanged and changed media sets at increasing counts; assert unchanged assets are not rehashed.

### F-12 — Periodic central status job can overlap and has no request timeout

- **File / function:** [Kiosk_backend/index.js:136–176](Kiosk_backend/index.js#L136), [Kiosk_backend/index.js:181–182](Kiosk_backend/index.js#L181).
- **Current implementation:** Every five seconds, `sendKioskStatus` rereads the config file synchronously, makes four Axios requests to the local backend APIs, then posts to the central server. No Axios timeout or in-flight guard is configured.
- **Problem:** If one request stalls beyond the interval, repeated runs can overlap and multiply socket/HTTP work. It also makes four local HTTP round trips despite these local service values being imported in the entry module. A central outage can hold open pending requests.
- **Recommendation:** Build the status snapshot from service getters already imported by the active entry point (while preserving the API contract), add a bounded timeout to the central post, and skip/coalesce a tick while a previous send is active. Load or refresh config on change rather than rereading synchronously each tick.
- **Expected benefit:** Fewer local requests, bounded outstanding work and predictable recovery after central outages.
- **Test:** Simulate slow central responses and measure maximum in-flight jobs; verify status cadence remains bounded and resumes after recovery.

### F-13 — Per-kiosk status memory store and dashboard snapshots do not scale horizontally

- **File / function:** [Kiosk_Server/server.js:122–143](Kiosk_Server/server.js#L122), [routes/kioskStatus.js:5–56](Kiosk_Server/routes/kioskStatus.js#L5).
- **Current implementation:** Active kiosk status is stored in a process-local `Map`, expires after five seconds, and a Socket.IO connection receives a full snapshot.
- **Problem:** Restart or multiple server instances lose/diverge status; full snapshots grow with kiosk count. This is a scalability/availability limitation rather than an observed latency measurement.
- **Recommendation:** For multi-instance deployment, use a shared short-TTL store or database-backed status snapshot and Socket.IO rooms/pub-sub. Keep one-instance behavior until scale requirements justify the added dependency.
- **Expected benefit:** Consistent status across restarts/instances and controlled fan-out.
- **Test:** Restart and multi-instance tests with synthetic kiosks; compare snapshot size and dashboard update latency.

### F-14 — MySQL pool and query/index tuning is constrained by missing schema

- **File / function:** [db.js:17–25](Kiosk_Server/db.js#L17), [baggageController.js:70–99](Kiosk_Server/controllers/baggageController.js#L70), [flightModel.js:4–13](Kiosk_Server/models/flightModel.js#L4), [adController.js](Kiosk_Server/controllers/adController.js).
- **Current implementation:** The central pool uses a connection limit of 10 and unlimited waiting queue (`queueLimit: 0`). Baggage stats aggregate across the table; baggage history filters optionally by `kiosk_id` and orders by `created_at`; ad queries filter by kiosk/global and order by creation time; selected lookups use `SELECT *`.
- **Problem:** Under overload, an unlimited wait queue can increase memory and request latency. Full-table aggregate/list work may become expensive. Actual missing indexes cannot be proven from source alone.
- **Recommendation:** Capture pool wait/active counts and query timings; set a deliberate queue bound and overload response after traffic measurements. Obtain schema and run `EXPLAIN ANALYZE` on real query shapes before proposing indexes. Evaluate covering/projection columns and (only if schema/plan supports it) composite keys for kiosk/time ordering.
- **Expected benefit:** Early overload control and index decisions based on query plans, not guesses.
- **Test:** Capture baseline query plans and pool metrics on production-like data; run concurrent reads/writes and verify bounded queueing and no connection leaks.

### F-15 — Flight and configuration endpoints repeat broad reads or fan out writes

- **File / functions:** [flightModel.js:4–13](Kiosk_Server/models/flightModel.js#L4), [flightController.js:63–82](Kiosk_Server/controllers/flightController.js#L63), [configController.js:19–34](Kiosk_Server/controllers/configController.js#L19), [HomePage.jsx:332–352](Frontend_code/src/pages/HomePage.jsx#L332).
- **Current implementation:** The flight list is fetched for Home and admin use; the flight-number lookup uses `SELECT *`; saving a configuration object launches one database query per property with `Promise.all`.
- **Problem:** Broad reads move unnecessary columns; repeated flight lists can duplicate work. Per-key concurrent updates are not an atomic settings save and can contend for pool connections on larger payloads.
- **Recommendation:** Project only required flight fields, cache read-mostly flight configuration with explicit invalidation on admin changes if measured useful, and batch settings writes in a transaction or multi-row upsert.
- **Expected benefit:** Fewer transferred columns and DB round trips, consistent config updates.
- **Test:** Count requests/SQL calls through a session; verify cache invalidation after edits and atomic configuration update behavior.

### F-16 — Error handling and timeouts are inconsistent

- **File / functions:** [Kiosk_backend/index.js:141–176](Kiosk_backend/index.js#L141), [Kiosk_Server/services/flightInfoService.js](Kiosk_Server/services/flightInfoService.js), [Kiosk_Server/controllers/flightController.js:5–14](Kiosk_Server/controllers/flightController.js#L5), [Kiosk_Server/server.js:196–216](Kiosk_Server/server.js#L196).
- **Current implementation:** Some outbound Axios calls have timeouts (the kiosk login config update and RealSense health call), but the periodic status request and central external airline/airport fetches do not show bounded timeouts. Central API controllers return several different error shapes and often log raw errors.
- **Problem:** A stalled external dependency can hold work open; inconsistent error responses make retries and client behavior harder to control. Existing diagnostics/error middleware in the edge folder is not wired into the main entry point.
- **Recommendation:** Set explicit per-service timeouts, classify retryable versus permanent errors, standardize JSON error envelopes and request IDs, and do not retry non-idempotent writes without an idempotency strategy.
- **Expected benefit:** Bounded resource usage and simpler operational diagnosis.
- **Test:** Simulate refused, slow, malformed and 5xx responses; verify timeout duration, bounded retries and stable response shape.

### F-17 — No graceful shutdown path for long-lived resources

- **File / entry points:** [Kiosk_Server/server.js:219](Kiosk_Server/server.js#L219), [Kiosk_backend/index.js:179–184](Kiosk_backend/index.js#L179), [Kiosk_backend/services/scaleService.js](Kiosk_backend/services/scaleService.js), [Kiosk_backend/services/scannerService.js](Kiosk_backend/services/scannerService.js), [Kiosk_backend/light.js](Kiosk_backend/light.js).
- **Current implementation:** The servers start listeners and timers; serial ports, Socket.IO, MySQL pool and Modbus connection are not coordinated by visible SIGTERM/SIGINT cleanup.
- **Problem:** Process restarts can leave pending requests or hardware state unclear, delay shutdown, and complicate supervised deploys.
- **Recommendation:** Add ordered shutdown: stop accepting requests and new intervals, await/abort bounded tasks, close sockets/serial ports/Modbus, then end DB pool. Preserve hardware safe-state behavior by explicit product decision.
- **Expected benefit:** Predictable restarts and fewer orphaned resources.
- **Test:** Send SIGTERM while clients and hardware mocks are active; assert clean exit within the supervisor grace period and successful restart.

## 5. Database optimization opportunities and limits

The repository includes MySQL access code but **no SQL schema, migration, index, or seed-schema files**. The production schema, MySQL version, triggers, constraints and existing indexes could not be verified. Therefore this assessment does not assert that a particular index is missing.

### Query shapes to benchmark first

1. **Baggage history:** `SELECT * FROM baggage_checks WHERE kiosk_id = ? ORDER BY created_at DESC`, or all records ordered by `created_at`, in [baggageController.js:88–99](Kiosk_Server/controllers/baggageController.js#L88). Add pagination and select explicit columns. Then inspect `EXPLAIN ANALYZE`; a kiosk/time composite index may be useful depending on the actual schema and plan.
2. **Baggage statistics:** Full-table `COUNT`/`SUM(CASE...)` aggregate in [baggageController.js:70–85](Kiosk_Server/controllers/baggageController.js#L70). Measure table size and query time first. Indexes do not automatically make a full-table aggregate cheap.
3. **Ad lookup and sort:** Kiosk/global filter and ordering in [adController.js:19–60](Kiosk_Server/controllers/adController.js#L19) and [adController.js:348–402](Kiosk_Server/controllers/adController.js#L348). `OR kiosk_id IS NULL` and sorting should be evaluated with real plans and realistic global/kiosk ad distributions.
4. **Flight reads:** List-all and flight-number lookup in [flightModel.js:4–13](Kiosk_Server/models/flightModel.js#L4) and [flightController.js:63–82](Kiosk_Server/controllers/flightController.js#L63). Flight tables may be small, but exact cardinality is unknown.

### Data consistency affects query optimization

[baggageController.js:30–51](Kiosk_Server/controllers/baggageController.js#L30) writes one JSON `status` column, while [baggageController.js:70–79](Kiosk_Server/controllers/baggageController.js#L70) aggregates `status_weight`/`status_volume`. Inspect deployed schema/triggers before changing either representation. Also, the main frontend baggage payload does not include kiosk identity, so records may be stored with `NULL` kiosk IDs ([HomePage.jsx:776–813](Frontend_code/src/pages/HomePage.jsx#L776), [baggageController.js:37–39](Kiosk_Server/controllers/baggageController.js#L37)).

### Transactions and idempotency

Kiosk deletion uses a transaction in [kioskController.js:65–91](Kiosk_Server/controllers/kioskController.js#L65), while baggage insertion is a single insert and ad upload/delete coordinates a filesystem change with a DB operation without a transaction spanning both systems. Add a durable idempotency key for baggage writes if client retries can create duplicates. Use a staged/compensating media workflow for file/DB consistency rather than assuming a filesystem and MySQL transaction can be atomic.

## 6. Hardware communication and real-time performance

### A. Scale

- **Evidence:** [Kiosk_backend/services/scaleService.js:26–36](Kiosk_backend/services/scaleService.js#L26), [scaleService.js:39–57](Kiosk_backend/services/scaleService.js#L39), [scaleService.js:67–132](Kiosk_backend/services/scaleService.js#L67).
- **Current behavior:** Serial data is parsed into a current weight. Each valid sample broadcasts both `scale_status` and `weight_update`. A monitor checks for missing data every two seconds and marks the scale offline after five seconds. Reconnect checks run every five seconds after some errors.
- **Bottlenecks/risks:** A high sample frequency creates Socket.IO events and frontend updates for every sample. Events use `io.emit`, not a per-kiosk room. If the configured port is absent on initial startup, setup logs and returns without scheduling retry. No actual serial latency or sample rate was measured.
- **Recommendation:** Preserve raw sample precision at the service, but emit at a deliberate rate or on meaningful change for UI consumers; target rooms by kiosk if multi-kiosk sockets share the server. Ensure missing-at-startup retries and use bounded backoff.
- **Expected benefit:** Lower event/render load and more reliable recovery.
- **Test:** Feed a synthetic serial stream at expected maximum rate; measure sample-to-UI delay, event rate, reconnect time, and behavior with missing/disconnected port.

### B. Barcode scanner

- **Evidence:** [Kiosk_backend/services/scannerService.js:29–65](Kiosk_backend/services/scannerService.js#L29), [scannerService.js:72–145](Kiosk_backend/services/scannerService.js#L72).
- **Current behavior:** It lists ports, connects to the configured name, buffers chunks until newline, ignores duplicate barcodes within two seconds, parses the code and emits `scan_start`/`barcode_data`; reconnect uses a fixed five-second delay.
- **Bottlenecks/risks:** The buffer has no explicit maximum if a device never sends a delimiter. Event callbacks can process scans asynchronously; bursts need a defined queue/backpressure policy. The frontend emits `trigger_scan`, but this service does not define a matching Socket.IO listener, so that UI action is not verified as operational. Actual scan-to-UI latency is not measured.
- **Recommendation:** Add a maximum line length and explicit malformed-input handling; queue scans serially or cap concurrent processing; add jittered backoff and observable connected state. Either implement/verify the trigger event or treat the scanner as continuous input.
- **Expected benefit:** Predictable memory and event behavior under malformed input, bursts and reconnects.
- **Test:** Simulate split chunks, missing terminators, oversized barcode, duplicate scans, rapid scans, disconnect/reconnect; timestamp scan receipt and UI display.

### C. RealSense camera

- **Evidence:** [Kiosk_backend/services/realsenseService.js:6–41](Kiosk_backend/services/realsenseService.js#L6), [Kiosk_backend/realsense_status.py](Kiosk_backend/realsense_status.py), [HomePage.jsx:540–612](Frontend_code/src/pages/HomePage.jsx#L540).
- **Current behavior:** Node requests a configurable health URL with a three-second timeout. The frontend requests a separate detection API and waits up to 60 seconds. The Python script checks device metadata and prints JSON.
- **Bottlenecks/risks:** No camera frame/image acquisition or measurement implementation is present to profile. Health and measurement service URLs/contracts are separate. On health failure, Node returns an empty object, obscuring explicit offline/error reason.
- **Recommendation:** Instrument camera queue time, capture time, frame processing and serialization in the actual measurement service; make health status distinguish disabled/offline/error. Do not optimize frame resolution or algorithm until that service is inspected and profiled.
- **Expected benefit:** Identifies whether delay is camera capture, processing, network or UI wait.
- **Test:** Camera-service contract tests and hardware simulator first; then collect per-stage timing on representative hardware. Hardware presence is unverified.

### D. Modbus LED

- **Evidence:** [Kiosk_backend/light.js:32–108](Kiosk_backend/light.js#L32), [light.js:112–148](Kiosk_backend/light.js#L112), [light.js:202–236](Kiosk_backend/light.js#L202).
- **Current behavior:** A promise queue serializes coil writes. The optional blinking endpoint schedules writes every 500 ms using `setInterval`; status calls set coils, and the Modbus connection is created on demand.
- **Bottlenecks/risks:** The interval can enqueue another write every 500 ms even if the previous Modbus operation is slower, causing an unbounded queue under slow/failing hardware. There is no visible explicit Modbus request timeout or backoff/reconnect policy. LED API latency was not measured.
- **Recommendation:** Measure write duration; implement a single-flight blink loop that waits for each write before scheduling the next and skips stale states. Set a bounded Modbus timeout and reconnect/backoff policy. Avoid writing coils when the desired state is already confirmed.
- **Expected benefit:** Bounded pending work and more deterministic indicator updates.
- **Test:** Use a Modbus simulator that delays/errors writes; assert queue depth remains bounded, final state is correct and service recovers. Do not assume physical PLC model or connectivity.

## 7. User journey bottleneck map

| Stage | Current processing | Bottleneck / uncertainty | Improvement and measurement |
|---|---|---|---|
| Kiosk startup | Local Node starts serial services and HTTP server; config is read from disk. | Scale initial missing-port path does not retry; no startup readiness endpoint is mounted. | Measure startup-to-ready and per-device-ready times; separate process health from hardware readiness. |
| Login | React posts login to central API; kiosk login may trigger a central-to-edge config post. | Config update adds a network operation in login request handling in [kioskController.js](Kiosk_Server/controllers/kioskController.js) and `kioskLoginService`; its five-second timeout may affect login latency. | Record login DB duration and config-provisioning duration separately; consider moving nonessential provisioning off the critical response path only after behavior review. |
| Advertisement display | Central ad query, SSE connection, media download/cache and browser decode. | Sync file hashing blocks central event loop; large public image assets; refresh bursts can repeat list loads. | Precompute metadata, coalesce refreshes, optimize image delivery; measure cold-cache FCP/LCP and media load. |
| Barcode scan | Serial input → parse → Socket.IO event → UI matching. | Trigger event mismatch; buffer/queue behavior and event latency not instrumented. | Device simulator timestamps and event contract tests; add bounded scanner queue. |
| Weight measurement | `HomePage` HTTP poll each second; scale service also emits Socket.IO. | Duplicate channel and repeated state updates. | Prefer one push channel; measure sample-to-stable decision time, request count and render count. |
| Dimension measurement | One-shot `POST /api/detection` after stable reading in Home; other page polls `/api/baggage/measure`. | Camera service is outside repository; up to 60-second UI wait; alternate route restarts polling. | Instrument full camera request stages; standardize one route’s lifecycle after confirming product behavior. |
| Validation | Compare configured flight limit with weight and dimension sum. | Flight list is loaded on page mount; dimensions are requested as configured service response. | Cache only if flight admin changes invalidate it; profile the camera-to-validation gap. |
| Record save | Central MySQL insert then navigate back to ad page. | No client idempotency; kiosk ID may be omitted; generic error handling. | Add idempotency and authenticated kiosk attribution; measure DB write duration and duplicate retry behavior. |
| Result display | Returns to ad page after save; UI state/result behavior varies between routes. | Flow’s exact completion UX and outcome retention should be verified before optimization. | E2E test each supported route with slow/error API simulation. |

Parallel work should be limited to independent requests with no shared hardware/session state. For example, initial flight configuration can be prefetched alongside ad loading if the user flow needs it; do not parallelize multiple camera captures or duplicate scale reads.

## 8. Duplicate, unused and unverified code

Confirmed by source/import inspection:

- `App.js` routes `/admin` to `Admin.jsx`; `AdminLogin.jsx` exists separately but is not imported by the route table.
- `HomePage.jsx` and `BaggageCheckPage.jsx` are separate measurement/record flows with different camera API calls. Do not delete either until intended kiosk routes and callers are confirmed.
- Central serial services in `Kiosk_Server/services/scaleService.js` and `scannerService.js` are not started by `Kiosk_Server/server.js`; the local `Kiosk_backend` starts its own hardware services.
- `Kiosk_Server/routes/kioskStatusRoutes.js` is another status router; the active central `server.js` mounts `routes/kioskStatus.js`.
- The active `Kiosk_backend/index.js` does not mount its health/diagnostic/realtime route modules or its standalone rate-limit/error-handler/CORS middleware. Several diagnostic modules therefore should not be assumed available at runtime.
- The camera measurement service is not present in any of the three folders.
- The source tree has no database schema/migrations, deployment Docker files, or automated benchmark harness.

Recommended cleanup order: document active entry points and routes first; add tests; then remove dead/legacy code only after checking imports, packaging scripts and external deployment commands.

## 9. Priority implementation plan

### P0 — Establish a measurable, reproducible baseline

1. Select the canonical passenger measurement route(s) and document active backend entry points.
2. Add API contract tests and hardware simulators for weight, scanner, camera and Modbus responses.
3. Add request IDs and timing spans at frontend request boundaries, Express middleware, MySQL calls, serial events and Modbus writes.
4. Capture baseline p50/p95/p99, event-loop delay, DB pool wait and frontend render counts.

**Benefit:** Avoids optimizing the wrong path and protects existing behavior.  
**Risk/dependency:** Test services must emulate the real camera protocol and serial formats.

### P1 — Remove highest-confidence repeated/blocking work

1. Convert central media metadata/hash/file operations to async/streaming and reuse hashes stored at upload.
2. Coalesce ad SSE refresh fetches and cap concurrent media downloads.
3. Use one scale data channel on HomePage; remove redundant HTTP polling only after Socket.IO contract/disconnect tests pass.
4. Stabilize `BaggageCheckPage` polling lifecycle and eliminate 200 ms render ticks where one-second display resolution is sufficient.
5. Add HTTP timeouts/single-flight protection to the periodic kiosk status sender.

**Benefit:** Targets event-loop blocking, repeated network requests, and repeated UI work.  
**Risk/dependency:** Preserve offline fallback, measurement stability thresholds and ad refresh behavior.

### P2 — Bound API and database work

1. Add pagination and explicit field projections to baggage/ad history.
2. Inspect deployed DDL and run `EXPLAIN ANALYZE`; only then add/change indexes.
3. Instrument MySQL pool queue, active connection count and query time; set bounded queue/load shedding based on traffic.
4. Reconcile baggage status fields, kiosk identity and retry/idempotency behavior before schema migration.
5. Batch system configuration writes transactionally if the endpoint receives multi-key updates.

**Benefit:** Bounds response size and DB work as records grow; protects tail latency during bursts.  
**Risk/dependency:** API contract changes require frontend/admin compatibility and a reviewed migration/backfill.

### P3 — Improve device resilience and maintainability

1. Add bounded scanner buffers, serial startup retry/backoff, reconnect metrics and deterministic event queue policy.
2. Make Modbus blink/write operations single-flight and timeout-bounded; add a simulator test.
3. Define graceful shutdown across HTTP, Socket.IO, timers, serial devices, Modbus and MySQL.
4. Consolidate only confirmed duplicate helpers/pages; document unmounted/legacy modules.
5. Optimize image assets and production source-map/deployment behavior after cold-cache measurements.

**Benefit:** Better long-running stability and clearer ownership, without rewriting the architecture.  
**Risk/dependency:** Safe LED state on process shutdown and hardware retry cadence require operator/product decisions.

## 10. Performance measurement plan

No latency, throughput, memory, CPU or hardware measurements are claimed in this report.

| Area | Metric / method |
|---|---|
| API latency | Add middleware timing by route/method/status; aggregate p50/p95/p99 and request volume. Exclude health checks and report cold/warm separately. |
| Frontend navigation | Measure browser Navigation Timing, LCP, INP and route transition time on the actual kiosk; test cold cache and warm cache. |
| React rendering | Use React Profiler around HomePage, ad player and admin list; record commit counts/durations under realistic scale events and UI state changes. |
| Node event loop | Enable `monitorEventLoopDelay` and event-loop utilization; correlate with synchronous media operations and concurrent upload/ad refresh load. |
| CPU/memory | Sample process RSS/heap and CPU under representative sessions, ad download, camera latency and long-running soak. Track growth, not just snapshots. |
| MySQL | Record query name, duration, rows, pool acquisition wait; run `EXPLAIN ANALYZE` using production-like schema/data. Do not log personal query values. |
| Scanner | Timestamp serial byte/line receipt, parse completion, Socket.IO emission, browser receipt and UI selection. Report distribution and dropped/duplicate counts. |
| Scale | Timestamp serial sample, backend event emission, browser receipt and stable-weight decision; track sample cadence and disconnect recovery. |
| Camera | Add service-side queue/capture/inference/serialization timings plus client request duration and timeout/error counts. |
| Modbus | Record enqueue-to-write duration, result/failure and queue depth using simulator then physical device; do not log every successful blink at info level indefinitely. |
| Reliability | Run 24–72-hour soak with simulated intermittent network/device failures; check heap trend, timer/socket/port counts, queue depth, restart recovery and lost/duplicate records. |

### Suggested benchmark scenarios

1. Baseline single kiosk, cold/warm ad cache, normal scale input.
2. Several simulated kiosks reporting status concurrently.
3. Large baggage history and advertisement catalog.
4. Slow central API and MySQL query; verify bounded timeout/queue.
5. Slow camera response and device disconnect/reconnect.
6. Large video upload/download concurrent with passenger activity.
7. Modbus writes slower than the current 500 ms blink tick.

Use the same dataset, hardware profile, build and test environment before and after each change. Report observed p50/p95/p99 and error rate; do not present expected qualitative benefits as measured results.

## 11. Risks and dependencies

- Database recommendations depend on actual deployed DDL, MySQL version, row counts, index definitions and query plans, none of which are in the repository.
- Camera latency and frame-processing costs cannot be assessed until the separate measurement service source and hardware are available.
- Removing HTTP scale polling depends on confirming Socket.IO connectivity, room/identity routing and recovery semantics on each kiosk.
- The current source has alternative/legacy paths and checked-in build/executable artifacts; determine which artifacts are deployed before cleanup.
- Timing and log instrumentation must avoid recording passenger/barcode payloads and should have bounded cardinality/storage.
- Any change to polling cadence, stability thresholds, timeout limits, or LED output behavior can affect baggage acceptance UX or hardware safety. Keep behavior unchanged until tests and operator acceptance confirm the change.

## 12. Assessment outcome

- **Architecture:** Functional separation into React UI, central data/admin API, and local hardware service is visible, but active versus legacy modules and measurement contracts need documentation.
- **Highest-confidence performance bottlenecks:** synchronous central ad file hashing/reads; unbounded list payloads; duplicate scale transport on Home; alternate baggage page polling lifecycle; periodic status sender without timeout/single-flight; UI timer/state update frequency.
- **Database:** MySQL access patterns are identifiable, but index gaps cannot be asserted without schema and `EXPLAIN` output.
- **Hardware:** Serial/Modbus code paths are visible; device connection, throughput and latency were not tested.
- **Implementation approach:** Profile and add contract/simulator tests first, then make small targeted changes in P1/P2 order. Do not rewrite the stack.

