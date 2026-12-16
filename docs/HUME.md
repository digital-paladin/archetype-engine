# Hume Health system handoff

Hume owns body composition. A weekly scan pays **Warrior +15** (`recovery-wearable-hume-scan`) once per ISO week in America/Chicago. Oura still owns sleep and readiness. Google Health still owns steps and workouts. Heart rate and HRV never pay XP. Hume Band steps and sleep are stored for display and never pay XP.

The +15 scan and the +25 monthly trend use the same dedupe keys as a Fitbit or Google sync (`wearable:hume-scan:YYYY-Www` and `wearable:hume-trend:YYYY-MM`). Posting a scan and later syncing cannot pay the same week twice. The scan is outside the 40/day passive cap, which covers sleep, readiness adherence, and steps only. A full passive day does not shrink the 15, and the 15 does not shrink that cap. The award date has to be today in Chicago or at most 3 Chicago calendar days earlier. Older scans are stored and pay nothing.

The monthly trend is unchanged and still runs on the wearable sync, not on these POST routes. It reads `leanMassLb` (or fat mass). `skeletalMuscleMassLb` is a fallback only when lean mass was never stored.

Railway does not run SQL. Do not apply the migration to production until the owner confirms.

```bash
node backend/scripts/apply-migration.js supabase/migrations/020_hume_system_api.sql
```

Open PRs #53 and #54 already use `018` and `019`. This file is `020`. It only adds columns and one new table.

## Auth

`Authorization: Bearer sys_…` with scope `system`, or a normal player session. The key can call `/api/system/*` only. `GET` or `POST /api/daily-metrics` stays `403 service_key_scope`.

`idempotencyKey` is 1–200 characters and cannot contain a newline. A repeat returns the original row and does not apply the second body. `xp` on a request is ignored.

## POST /api/system/body-composition

Stores one scan, then asks the existing scan awarder. `201` the first time, `200` with `idempotentReplay: true` when the key repeats. A replay still reports the weekly award (`xp: 0`, `replay: true`, `previouslyAwarded: 15` when that week was already paid).

```json
{
  "idempotencyKey": "hume-body:2026-11-09T15:00:00.000Z",
  "source": "hume",
  "measuredAt": "2026-11-09T15:00:00.000Z",
  "fasted": true,
  "weightLb": 180,
  "bodyFatPct": 20,
  "skeletalMuscleMassLb": 50,
  "leanMassLb": 120,
  "leanMassPct": 72,
  "fatMassLb": 36,
  "bmi": 24,
  "visceralFatIndex": 8,
  "subcutaneousFatLb": 28,
  "subcutaneousFatPct": 16,
  "agRatioPct": 0.9,
  "androidFatLb": 4,
  "gynoidFatLb": 6,
  "bodyWaterPct": 55,
  "bmrKcal": 1700
}
```

`leanMassLb` is not skeletal muscle. Both can be sent. Labels (`leanMassLabel`, and the same pattern for the other new fields) are optional single-line strings.

```json
{
  "success": true,
  "idempotentReplay": false,
  "reading": { "id": "…", "leanMassLb": 120, "skeletalMuscleMassLb": 50 },
  "xpApplied": {
    "metric": "hume-scan",
    "xp": 15,
    "replay": false,
    "reason": null,
    "dedupeKey": "wearable:hume-scan:2026-W46",
    "activityType": "recovery-wearable-hume-scan",
    "className": "Warrior",
    "awardDate": "2026-11-09",
    "previouslyAwarded": null,
    "countsTowardPassiveCap": false
  }
}
```

`reason` is `outside_window`, `hume_source`, `no_proof`, or `duplicate` when nothing new is paid. The idempotency key counts as the app record, so a Hume `source` inside the window has proof.

`GET /api/system/body-composition` and `GET /api/body-composition` return the new fields. The character sheet shows them on the existing composition block. `GET /api/body-composition` is player-session only.

## PATCH /api/system/body-composition/:id

Field-level correction. `idempotencyKey` is required and identifies the correction, not the row. The row's own key does not change. A second request with the same correction key returns the row as it is now and the original `changes`, and ignores the new body.

```json
{
  "idempotencyKey": "fix-measured-at",
  "reason": "screenshot was Monday",
  "measuredAt": "2026-11-09T18:00:00.000Z"
}
```

Absent keys stay. A present `null` clears a nullable field. The change is appended to `edits` (`idempotencyKey`, `reason`, `changes`, `previous`, `at`, `source`). If the corrected `measuredAt` falls in an unpaid ISO week inside the 3-day window, that week is paid. An earlier week that was already paid is not clawed back.

## POST /api/system/hume-daily

One Band day. `date` is `YYYY-MM-DD`. If `date` is omitted, `bandLastDate` is used. `readAt` is required. `source` defaults to `hume`.

Steps and `sleepMin` stay on `hume_daily_readings`. They are not written to `daily_journal_entries.sleep_hours` and they do not call the wearable awarder. `hrBpm`, `hrvMs`, and `spo2Pct`, when present, are copied to `resting_hr`, `hrv_ms`, `spo2_pct`, and `vitals_source`. The response is `xpApplied: []`.

```json
{
  "idempotencyKey": "hume-daily:2026-11-09",
  "date": "2026-11-09",
  "readAt": "2026-11-09T18:00:00.000Z",
  "bandLastDate": "2026-11-09",
  "steps": 20000,
  "sleepMin": 480,
  "hrBpm": 55,
  "hrvMs": 42.5,
  "stress": 18,
  "bpCategory": "Example",
  "bpSystolicMmhg": 118,
  "bpDiastolicMmhg": 76,
  "spo2Pct": 98,
  "healthScore": 80,
  "healthScoreMax": 100,
  "healthScoreLabel": "Example",
  "healthScoreConfidencePct": 90,
  "bodyCompositionGrade": "B",
  "recovery": 70,
  "strain": 12,
  "metabolicCapacity": 40,
  "momentum": 5,
  "lifeAddedWeekDays": 0.5,
  "lifeAddedOverallDays": 12,
  "paceOfAging": 0.9,
  "biologicalAgeYears": 30,
  "chronologicalAgeYears": 40,
  "sourceNote": "humeHandoffVersion 1; healthReportPeriod 2026-11-03/2026-11-09",
  "healthReportPeriod": "2026-11-03/2026-11-09",
  "nutritionLoggedInHume": false,
  "notes": "synthetic fixture"
}
```

```json
{
  "success": true,
  "idempotentReplay": false,
  "xpApplied": [],
  "journalVitalsMirrored": true,
  "reading": { "id": "…", "steps": 20000, "sleepMin": 480, "hrBpm": 55 }
}
```

`GET /api/system/hume-daily` lists newest day first. Optional `date=YYYY-MM-DD` and `limit` (1–200, default 50).

## PATCH /api/system/hume-daily/:id

Same correction rules as the scan route. A changed heart rate, HRV, or SpO2 is mirrored again. `xpApplied` stays `[]`. A replay does not mirror a second time.

## Nightly YAML

The nightly file is YAML. Parse it first. `mapHumeHandoff` in `backend/src/domain/humeHandoff.ts` maps the parsed object onto the two request bodies. It does not post and does not award XP. Suggested keys: `hume-daily:<bandLastDate>` and `hume-body:<bodyUpdated>`.

| YAML key | Endpoint field |
|---|---|
| `humeHandoffVersion` | `POST /api/system/hume-daily` `sourceNote` (`humeHandoffVersion <value>`) |
| `readAt` | `readAt` |
| `bandLastDate` | `date` and `bandLastDate` |
| `bodyUpdated` | `POST /api/system/body-composition` `measuredAt` |
| `healthReportPeriod` | `healthReportPeriod`, and it is also appended to `sourceNote` |
| `band.steps` | `steps` (display only) |
| `band.sleepMin` | `sleepMin` (display only) |
| `band.hrBpm` | `hrBpm`, mirrored to `resting_hr` |
| `band.hrvMs` | `hrvMs`, mirrored to `hrv_ms` |
| `band.stress` | `stress` |
| `band.bpCategory` | `bpCategory` |
| `band.bpSystolicMmhg` | `bpSystolicMmhg` |
| `band.bpDiastolicMmhg` | `bpDiastolicMmhg` |
| `band.spo2Pct` | `spo2Pct`, mirrored to `spo2_pct` |
| `scores.healthScore` | `healthScore` |
| `scores.healthScoreMax` | `healthScoreMax` |
| `scores.healthScoreLabel` | `healthScoreLabel` |
| `scores.healthScoreConfidencePct` | `healthScoreConfidencePct` |
| `scores.bodyCompositionGrade` | `bodyCompositionGrade` |
| `scores.recovery` | `recovery` |
| `scores.strain` | `strain` |
| `scores.metabolicCapacity` | `metabolicCapacity` |
| `scores.momentum` | `momentum` |
| `scores.lifeAddedWeekDays` | `lifeAddedWeekDays` |
| `scores.lifeAddedOverallDays` | `lifeAddedOverallDays` |
| `scores.paceOfAging` | `paceOfAging` |
| `scores.biologicalAgeYears` | `biologicalAgeYears` |
| `scores.chronologicalAgeYears` | `chronologicalAgeYears` |
| `body.*` | the same field name on `POST /api/system/body-composition` |
| `nutritionLoggedInHume` | `nutritionLoggedInHume` |
| `notes` | `notes` on both bodies when both are posted |

There is no daily body when `bandLastDate` or `readAt` is missing. There is no scan body when `body` or `bodyUpdated` is missing. Post the daily body even when there is no scan. Post the scan only when `bodyUpdated` is present. The scan route is what can pay the weekly 15. The daily route never does.

`body.leanMassLb` maps to `leanMassLb`. `body.skeletalMuscleMassLb` maps to `skeletalMuscleMassLb`. Do not copy skeletal muscle into lean mass.

## What this does not do

- It does not apply the migration.
- It does not claw back a scan award when a correction moves `measuredAt` out of the week that was paid.
- It does not pay the monthly +25 trend from POST. The sync path still does, using the same rows.
- It does not show Band steps, sleep, or daily scores on the character sheet. The sheet already showed a scan, and the new scan fields are on that block.
- It does not parse YAML itself. The caller parses the file and posts the two JSON bodies.
