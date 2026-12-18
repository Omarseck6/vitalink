# VitaLink: real-time vital signs monitoring

VitaLink stores the measurements of 5 simulated bedside monitors (SpO2 and temperature, 5 messages
per second each) without losing any, and shows them live to the care team: overview of the unit,
patient detail with charts, alarm sound, acknowledgement, thresholds and start/stop commands.

Built on the provided starter: **NestJS 12** API, **Angular 22** web app, **PostgreSQL 17**, and the
MQTT monitor simulator. Code and technical docs are in English; the user interface is in French.

- [Quick start](#quick-start)
- [What is implemented](#what-is-implemented)
- [Architecture](#architecture)
- [No data loss](#no-data-loss)
- [Data model](#data-model)
- [REST and real-time API](#rest-and-real-time-api)
- [Front end](#front-end)
- [Tests](#tests)
- [Choices and trade-offs](#choices-and-trade-offs)
- [Next steps](#next-steps)

## Quick start

### Everything in Docker (one command)

Requirement: **Docker** with Docker Compose.

```bash
docker compose up --build
```

Open http://localhost:8000. Compose builds the API and the web app, and starts them after PostgreSQL
and the simulator are healthy. nginx serves the console and proxies `/api`, including the live
stream, to the API. The database schema is created by the API at startup (Drizzle migrations).
Change the port with `WEB_PORT=9000 docker compose up --build`.

### Development (live reload)

Requirements: **Node.js 24+** (npm 11) and **Docker**.

```bash
cp .env.example .env               # default values work as is
npm ci
docker compose up -d db simulator  # only PostgreSQL + monitor simulator (MQTT broker included)
npm run dev                        # API (port 3000) + web (port 4200), with live reload
```

Open http://localhost:4200.

> The API in Docker uses its own MQTT session (`vitalink-api-docker`), so it can run next to an API
> started with `npm run dev` without taking over its session. Both store into the same database,
> and duplicates are ignored. Run only one of them for a clean setup.

| Service | Address |
| --- | --- |
| Web app | http://localhost:8000 in Docker, http://localhost:4200 in development (both proxy `/api` to the API) |
| API | http://localhost:3000/api/health in development (in Docker: through the web app, http://localhost:8000/api/health) |
| PostgreSQL | `localhost:5432` (starter / starter / starter) |
| MQTT broker | `mqtt://localhost:1883` |
| Simulator status | http://localhost:8080/monitors |

Other commands:

| Command | What it does |
| --- | --- |
| `npm test` | Unit and integration tests, API then web |
| `npm run test:e2e` | API end-to-end test (HTTP, real PostgreSQL) |
| `npm run lint` | Lint (oxlint, type-aware) |
| `npm run build` | Production build of the API and the web app |
| `npm run check-env` | Checks Node, Docker, database, broker and incoming data |

> On Windows, `npm run check-env` reports `npm not found` even when npm works: the starter script
> spawns `npm` without a shell. Every other check is valid.

To try the alarms, change a monitor's scenario on the simulator (documented in
[`docs/SIMULATEUR.md`](docs/SIMULATEUR.md)), or lower a threshold from the console: MON-002
(desaturation), MON-004 (fever) and MON-005 (hypothermia) raise alarms on their own.

## What is implemented

| Requirement | Where |
| --- | --- |
| MQTT ingestion of the 5 monitors, PostgreSQL storage, no loss on API restart, slow DB, broker disconnect, duplicates | `apps/api/src/monitoring/mqtt`, `ingestion`, `persistence`, [docs/RESILIENCE.md](docs/RESILIENCE.md) |
| REST: monitors with latest values, paginated history over a period, active and past alarms, commands | `apps/api/src/monitoring/api` |
| Real-time push (SSE), technical errors never shown to users | `live/`, `common/all-exceptions.filter.ts` |
| Dashboard of the 5 monitors, live (5 updates/s), alarms with icon + text, all states (loading, no data, sensor disconnected, stopped, connection lost) | `apps/web/src/app/pages/dashboard` |
| Thresholds and start/stop panel, with a preview before applying | `shared/monitor-settings.component.ts` |
| Alarm sound: critical loop, technical sound, priority, "Couper le son 2 min", "Activer le son", visible sound state | `apps/web/src/app/sound` |
| Patient detail: 1 min / 15 min / 1 h, live follow, hover cursor, alarm markers, threshold lines, threshold preview on the chart, alarm timeline, event journal, acknowledgement with a mandatory reason | `apps/web/src/app/pages/patient` |
| Test proving a message received twice is stored once | `ingestion.service.spec.ts` ("stores a message received twice only once") |
| Bonus: 60 s curve per monitor, acknowledgement by a caregiver, missing-message detection with `sequence` | dashboard sparklines, `POST /api/alarms/:id/acknowledgement`, `GET /api/monitors/:id/gaps` |
| Bonus: `docker compose up` for everything | `docker-compose.yml`, `apps/api/Dockerfile`, `apps/web/Dockerfile`, `apps/web/nginx.conf` |

## Architecture

```mermaid
flowchart LR
  subgraph Docker
    SIM[Monitor simulator<br/>5 monitors, 200 ms] -- QoS 1 --> BROKER[(MQTT broker)]
    DB[(PostgreSQL)]
  end
  subgraph API [NestJS API]
    MQTT[MqttService<br/>persistent session,<br/>ack after commit] --> ING[IngestionService<br/>validate, dedupe,<br/>detect restarts]
    ING --> REPO[Repositories<br/>Drizzle ORM]
    ING --> LIVE[LiveEvents]
    REST[REST controllers] --> REPO
    REST -- commands --> MQTT
    LIVE --> SSE[SSE /api/stream]
  end
  BROKER -- QoS 1 --> MQTT
  MQTT -- commands --> BROKER
  REPO --> DB
  subgraph Web [Angular console]
    STORE[MonitoringStore<br/>signals] --> PAGES[Dashboard / Patient]
    SOUND[AlarmSoundService]
  end
  SSE -- vitals, alarms, config --> STORE
  REST <-- HTTP /api --> STORE
  STORE --> SOUND
```

**API** (`apps/api/src`)

- `monitoring/mqtt`: one MQTT client, subscribed to `monitors/+/vitals` and `monitors/+/alerts`. It
  also publishes commands.
- `monitoring/ingestion`: parses and validates each message, stores it in a transaction, then
  publishes it to the live stream. It also detects a monitor restart (sequence back to 1): it sends
  the console configuration again and closes the alarms the monitor forgot.
- `monitoring/persistence`: Drizzle repositories (measurements, alarms, monitors and commands).
- `monitoring/api`: REST controllers, query validation (class-validator) and JSON views.
- `monitoring/live`: an in-process event bus and the SSE endpoint.
- `database`: Drizzle schema, generated SQL migrations (`apps/api/drizzle`), applied at startup.

**Web** (`apps/web/src/app`)

- `core`: API client, `LiveStreamService` (SSE with a watchdog), `MonitoringStore` (signals, live
  state of the unit), pure status functions, French formatting.
- `sound`: a pure sound policy (which sound, muted until when) and the service that plays it.
- `pages/dashboard`, `pages/patient`, `shared`, `layout`: standalone components, signals, new
  control flow, `OnPush`, zoneless.

## No data loss

The detailed design and the failure tests are in **[docs/RESILIENCE.md](docs/RESILIENCE.md)**. In
short:

1. **Persistent MQTT session**: fixed client id, `clean: false`, QoS 1. While the API is down, the
   broker keeps the messages and delivers them on reconnection.
2. **Acknowledge after commit**: the PUBACK of a message is sent only after its database
   transaction has committed. A crash in between means the broker sends it again.
3. **Idempotent writes**: unique keys `(device_id, measured_at, sequence)` for measurements and
   `(alert_id, state)` for alarm events, with `ON CONFLICT DO NOTHING`. A redelivered or duplicated
   message is a no-op, and it is not pushed to the screen twice.
4. **Slow or down database**: the message is retried with exponential back-off (250 ms to 5 s). The
   next messages wait in the broker, not in API memory (back-pressure).
5. **Push after commit**: the screen only shows what is stored.
6. **Visible gaps**: `GET /api/monitors/:id/gaps` checks that sequence numbers are consecutive and
   tells a real gap from a simulator restart. The console shows the count of missing messages.

Measured on the real stack: the API was stopped for 15 s and for 3.5 min, and PostgreSQL for 20 s.
In each case **0 measurements were missing**. The remaining limit is the simulator's broker, which
does not persist sessions: if the broker itself restarts, about 1 message per monitor is lost, and
the gap check reports it.

## Data model

```mermaid
erDiagram
  monitors ||--o{ measurements : "device_id"
  monitors ||--o{ alarms : "device_id"
  alarms ||--o{ alarm_events : "alert_id"
  monitors ||--o{ commands : "device_id"
  monitors {
    text device_id PK
    text patient_id
    text scenario
    bool sending
    bool spo2_enabled
    bool temperature_enabled
    jsonb thresholds "desired configuration"
  }
  measurements {
    bigserial id PK
    text device_id
    int sequence
    timestamptz measured_at "unique with device_id, sequence"
    timestamptz received_at
    float8 spo2 "null when not sent"
    float8 temperature
  }
  alarms {
    text alert_id PK
    text type "threshold or technical"
    text parameter
    timestamptz raised_at
    timestamptz cleared_at
    timestamptz acknowledged_at
    text acknowledged_by
    text acknowledgement_reason
  }
  alarm_events {
    bigserial id PK
    text alert_id "unique with state"
    text state "raised or cleared"
    jsonb payload
  }
  commands {
    bigserial id PK
    jsonb payload
    text status "sent or failed"
  }
```

Five tables:

- `measurements` is the raw, append-only log: one row per vitals message.
- `alarm_events` keeps every raw alarm message. `alarms` is the current state of each alarm, upserted
  in the same transaction: it can be built from either message, in any order.
- `monitors.thresholds` and the sending flags are the configuration the console asked for. They are
  sent to a monitor again after it restarts.
- `commands` is the audit log of what was sent, and when.
- `rejected_messages` keeps malformed payloads, with the reason, for investigation.

## REST and real-time API

All routes are under `/api`. Errors return a generic French message and a `correlationId`; the
details only go to the server logs.

| Route | Purpose |
| --- | --- |
| `GET /monitors` | All monitors, with configuration, latest measurement and active alarms |
| `GET /monitors/:id` | One monitor |
| `GET /monitors/:id/measurements?from&to&limit&cursor` | Raw history over a period, keyset pagination |
| `GET /monitors/:id/series?from&to&bucketSeconds` | Min / average / max per time bucket, for the 15 min and 1 h charts |
| `GET /monitors/:id/gaps?from&to` | Missing sequence numbers and restarts |
| `GET /monitors/:id/commands` | Last commands sent (event journal) |
| `POST /monitors/:id/commands` | `start`, `stop`, `set-parameters`, `set-threshold`, `remove-threshold`, `set-scenario`; returns the new configuration (202) |
| `GET /alarms?status=active\|cleared\|all&deviceId&limit&cursor` | Active and past alarms, newest first |
| `POST /alarms/:alertId/acknowledgement` | `{ acknowledgedBy, reason, comment? }`; 409 if already acknowledged |
| `GET /health` | Database and broker status |
| `GET /stream` (SSE) | Events `vitals`, `alarm`, `monitor`, `broker`, `restart`, and a heartbeat every 2 s |

**Why SSE rather than WebSocket**: the flow is one-way (server to screen), and commands are plain
REST calls. SSE runs over HTTP through the dev proxy with no extra library, and the browser
reconnects on its own.

## Front end

- **Data flow**: a REST snapshot, then SSE events. Vitals arrive 25 times per second in all; they are
  buffered and applied once per animation frame. After a reconnection, the snapshot is reloaded,
  because events may have been missed.
- **Lost connection**: the API sends a heartbeat every 2 s. After 6 s of silence, the console shows
  "connexion perdue" and reconnects on its own. This check is needed because a dead connection
  behind a proxy is not always closed. Values that stop arriving for more than 3 s are greyed out
  ("frozen").
- **Monitor states**: critical alarm, technical alarm, silent, stopped, no data, stable. They are
  computed by pure functions and sorted by urgency. Each state has its own icon and text, never
  only a colour.
- **Alarm sound** (`sound-policy.ts`): only one sound at a time, critical before technical. A
  critical alarm loops until it is acknowledged or cleared. "Couper le son 2 min" stops the sound
  but keeps the alarm on screen; a new alarm restarts the sound at once; after 2 min, the sound
  resumes if the alarm is still active. Browsers block autoplay, so the header shows "Activer le
  son" until the user clicks it.
- **Patient detail**: hand-made SVG charts. It shows the threshold zones and lines, the draft
  thresholds as dotted lines, the alarm bands and start markers, and a min/max band per bucket. A
  cursor is shared by both charts and works with the mouse or the arrow keys. A text description of
  each chart is given to screen readers. The impact of a draft threshold is computed on the
  displayed period, e.g. "l'alarme se serait déclenchée à 14:31:30 au lieu de 14:30:25".
- **Accessibility**: keyboard navigation, visible focus, native `<dialog>`, `role="alert"` on alarms,
  `prefers-reduced-motion`, and contrast of at least 4.5:1 on state colours.

## Tests

```bash
npm test            # API: 72 tests, web: 33 tests
npm run test:e2e    # API with a real PostgreSQL, MQTT disabled
```

- **API**: message parsing and validation; command validation; ingestion (duplicates stored once,
  out-of-order alarm events, restart detection, alarms closed on restart); repositories against
  PGlite, an in-memory PostgreSQL that runs the real migrations (pagination, series, gaps,
  acknowledgement once only); MQTT acknowledgement after commit and retry; reconciliation of the
  configuration.
- **Web**: sound policy (priority, mute, new alarm during mute, expiry), sound service, threshold
  draft (validation, only changed values sent), chart maths, event journal, and the shell.

## Choices and trade-offs

- **Drizzle ORM + node-postgres**: typed SQL that stays close to PostgreSQL (`date_bin`, window
  functions, `ON CONFLICT`), and versioned SQL migrations. PGlite runs the same migrations in tests,
  without Docker.
- **One insert per message**: simple and enough for 25 messages/s. Batching would raise throughput,
  but would delay the acknowledgement and complicate the retry logic.
- **Storage key `(device_id, measured_at, sequence)` rather than `sequence` alone**: the simulator
  resets its sequence when it restarts, and the timestamp tells the two series apart.
- **Desired configuration stored in the API**: the simulator forgets its thresholds when it restarts,
  so the API sends them again. The console is the source of truth.
- **Alarms come from the monitor, not from the API**: the API stores and displays the monitor's
  alarms and does not compute its own. The draft threshold preview is the only place where the
  console evaluates thresholds.
- **No chart library**: two time series with threshold zones, markers and a shared cursor take a few
  hundred lines of SVG. That code stays accessible (text description, keyboard) and fully under
  control.
- **One API instance**: the persistent MQTT session belongs to one client id. Scaling out would need
  MQTT 5 shared subscriptions and one session per instance.
- **No authentication**: out of scope. The acknowledging caregiver types their name, and it is
  remembered on the workstation.

## Next steps

1. Authentication and roles, so the person who acknowledges comes from the session rather than a
   typed name.
2. A broker with persistence (e.g. Mosquitto `persistence true`), to close the last data loss case
   (broker restart).
3. Measurement retention: partition `measurements` by day, keep the raw data for N days, keep
   aggregates longer.
4. Browser end-to-end tests (Playwright) for the alarm flow: raised, sound, mute, acknowledged,
   cleared.
5. Alarm escalation when an alarm stays unacknowledged, and per-patient threshold presets.
