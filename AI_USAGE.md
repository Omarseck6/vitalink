# AI usage

## Tools

- **Claude Code** (Anthropic, Claude Opus model), in the Claude desktop app, with its terminal, file
  and built-in browser tools. It was the only AI tool used.

## What it was used for

| Area | Use |
| --- | --- |
| Environment | Checking the local setup (Node, Docker, Git identity, GitHub CLI) and the starter, and running the simulator. |
| Design | Reading the brief and the Figma mockups, and proposing a visual direction (layout, states, accessibility rules) before any code. |
| Back end | Drafting the ingestion pipeline, the schema and migrations, the repositories and the REST/SSE endpoints, following the no-data-loss design I chose: persistent session, acknowledge after commit, idempotent keys. |
| Front end | Drafting the Angular components, the store, the sound policy and the SVG charts. |
| Tests | Writing unit and integration tests, and running the failure scenarios on the real stack (API stopped, database stopped, simulator restarted), with SQL checks of the stored sequences. |
| Verification | Driving the app in a browser to check every state (alarm, mute, acknowledgement, lost connection, stopped monitor, phone width). |
| Docs | Drafting this file, the README and `docs/RESILIENCE.md`. |

How I worked with it: I asked for a plan before each part, and I reviewed every change before it was
committed. I kept the commits small, one per part. I checked each claim against the running system
rather than trusting the explanation; most of the corrections below came from those checks.

## Proposals corrected or refused

### 1. Refused: an audio "unlock" trick that could silence a critical alarm

Browsers block sound until the user interacts with the page. To unlock audio, the first version of
`AlarmSoundService.enable()` played each sound and paused it right away. On review, this had a race.
If a critical alarm was already active, `enable()` started the loop, then the "unlock" code paused
the same audio element a moment later. The result could be an active critical alarm with no sound.

I refused the trick. `enable()` now only records that the user has interacted with the page. The
sound itself is driven by a single effect that follows the pure `sound-policy` functions. The policy
and the service are covered by tests (priority, mute, a new alarm during a mute, expiry).

### 2. Corrected: alarms stuck "active" after a simulator restart

The first ingestion design trusted the monitor to always send `cleared` after `raised`. I restarted
the simulator during testing, then checked the database: several alarms had been "active" for more
than 2 hours, and the console kept ringing for them. A restarted monitor forgets its alarms, so it
never clears them.

Fix: the API detects a restart (the sequence goes back while time moves forward). It then closes the
alarms raised before the restart, sends the console configuration (thresholds, parameters, sending
on/off) to the monitor again, and the journal shows a "Moniteur redémarré" event. Tests cover this, including a
restart that happens while the API is down.

### 3. Corrected: lost connection detected after 25 s instead of a few seconds

The first version relied on the browser's `EventSource` error event. Through the Angular dev proxy,
a dead connection was not closed. When I stopped the API, the console took about 25 s to show
"connexion perdue". After an HTTP 502, `EventSource` also gave up for good. I measured both cases.

Fix: the API now sends a heartbeat every 2 s. A watchdog in the browser declares the connection lost
after 6 s of silence (measured: 5.9 s) and reconnects. After a reconnection, the snapshot is
reloaded (measured: 3.8 s after the API restarts).

### Smaller corrections found by testing

- The SQL for `/series` grouped by an expression with bound parameters, which PostgreSQL rejects.
  The API answered 500. It now groups by the first column.
- With the database down, HTTP calls hung. I added connection and query timeouts: users now get the
  generic error in about 1 s.
- The e2e test used the API's MQTT client id and took over its persistent session. MQTT is now
  disabled in that test.
- The 60 s sparkline drew a straight line across missing data. The line now breaks when samples are
  more than 1 s apart.
