# No data loss: design and verification

## How a message travels

```
simulator ──QoS 1──▶ broker ──QoS 1, persistent session──▶ MqttService ──▶ IngestionService ──▶ PostgreSQL
                       │                                        │                                   │
                       │  keeps unacknowledged and              │  PUBACK sent only after          │ unique indexes:
                       │  offline messages per session          │  the transaction commits          │ redelivery = no-op
                                                                 ▼
                                                     LiveEventsService ──SSE──▶ console (after commit only)
```

| Failure | What happens | Why nothing is lost |
| --- | --- | --- |
| API stopped / crashed | The broker queues the messages for the `vitalink-api` session (`clean: false`, QoS 1). | They are delivered when the API reconnects with the same client id. A message being stored at crash time was not acknowledged, so it is delivered again. |
| PostgreSQL down or slow | The message being stored is retried with exponential back-off (250 ms → 5 s max). | Its PUBACK is withheld; mqtt.js handles one incoming message at a time, so the next ones wait in the broker (back-pressure), not in API memory. |
| Broker connection lost | mqtt.js reconnects every 2 s and the session resumes. | Unacknowledged messages are redelivered by the broker. |
| Duplicate message | `INSERT … ON CONFLICT DO NOTHING` on `(device_id, measured_at, sequence)` for vitals and `(alert_id, state)` for alarms. | The second copy is ignored and not pushed to the console again. |
| Simulator restart (sequence back to 1) | The timestamp is part of the unique key, so reused sequence numbers are stored. A restart is detected (sequence lower, time later): the console configuration is sent to the monitor again, and the alarms it raised before restarting are closed (the restarted monitor forgot them and would never clear them; it raises them again if the condition persists). | — |
| Malformed message | Stored in `rejected_messages` with the reason, then acknowledged. | Retrying could never succeed; the payload is kept for investigation. |

Ordering of `raised` / `cleared` alarm messages does not matter: the alarm row is upserted from whichever arrives, inside the same transaction as the raw event.

## Measured on the real stack (2026-12-17)

Gap check: for each monitor, consecutive stored measurements must have consecutive `sequence` values
(`GET /api/monitors/:id/gaps` runs the same check).

| Test | Result |
| --- | --- |
| API stopped 15 s, restarted | `session present: true`, ~77 messages per monitor redelivered, **0 missing**. |
| API stopped 3.5 min | 908 messages per monitor (4 540 in all) redelivered, **0 missing**. |
| PostgreSQL stopped 20 s | HTTP answers the generic error in 1 s; ingestion retried 8 times then caught up (max delay 23 s), **0 missing**. |
| Second process with the same client id (found with the e2e test) | The broker moved the session to the newcomer. Fixed: tests run with `MQTT_ENABLED=false`. |
| Simulator container restarted | Reconnected, resubscribed, sequence reset stored. **1 message per monitor lost**: published by the fresh broker ~200 ms before our resubscription (see limits). |
| Broker offline queue, 15 min (separate `mosquitto_sub` session, ~23 500 messages) | Delivered on reconnect except **3 to 6 isolated messages per monitor (~0.1 %)**. The online API stored those same sequences, so the broker's offline queue (or the test client) dropped them. |

## Known limits

- **Broker without persistence.** The simulator's broker keeps sessions in memory: if *it* restarts, our session is gone and the
  messages published before we resubscribe are lost (1 per monitor in the test). A production broker would persist sessions
  (e.g. Mosquitto `persistence true`). The loss is visible: the gap check reports it as a restart with `missing: 1`.
- **Single consumer.** The persistent session belongs to one client id, so one API instance consumes. Scaling out would use
  MQTT 5 shared subscriptions (`$share/…`) with one session per instance.
- **Long outages.** Over a 15 min offline session the simulator's broker delivered ~99.9 % of the queued messages. The
  rare drops are not recoverable from the consumer side, but the gap check makes them visible (`missing` count per period).
- **Throughput.** One insert per message (25 messages/s in all) is far below PostgreSQL limits. At a larger scale, batching
  inserts (acknowledging a batch after its commit) would be the next step.
