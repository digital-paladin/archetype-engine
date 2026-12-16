# Training session templates

Paul logs a session by filling a form. Coach agents (Abawe-Bot, Traceur, or any client with a System credential) push that day's template as JSON. The app shows the prescription next to each input. A filled session can be rendered back to the plain-text shape the coaches already read.

Logging a session does not award XP. This route never writes `character_stats` and never clears a quest.

Thursday is a rest day. The app does not assign the sample, or any library template, to a Thursday on its own. A template is stored for Thursday only when a client sends that date.

## What Paul runs once

Apply this migration before the routes are used. Railway deploys the backend from `main` and does not run SQL. Apply it only after you confirm:

`supabase/migrations/019_training_logs.sql`

It creates `training_templates` and `training_logs`. It does not alter existing tables. Open PR #53 uses `018_training_checkins.sql`, so this file is `019`.

```bash
node backend/scripts/apply-migration.js supabase/migrations/019_training_logs.sql
```

The API uses the Supabase keys already set on the backend. No new environment variables.

The tables are granted to `service_role` only. The browser talks to these routes, not to the Data API. Row level security is still owner-scoped (`auth.uid() = user_id`) for the day a grant is added.

## Auth

Same as the other System routes. `Authorization: Bearer <token>`.

- Player session (login token or personal API key): full access.
- Service credential (`sys_…`, scope `system`): full access to these paths. A service key cannot call routes outside `/api/system`.

A template created with a service key is `source: "agent"`. A template created with a player session is `source: "user"`. The built-in sample is not a row. Its key is `sample:rings-metcon`.

## Template JSON

`definition` is the session. `sessionDate` null means a reusable library template.

```json
{
  "title": "RINGS + MetCon",
  "location": "TTI",
  "sessionDate": "2026-12-02",
  "painSites": [
    { "id": "wrist", "label": "wrist" },
    { "id": "elbow", "label": "elbow" },
    { "id": "foot", "label": "foot" }
  ],
  "includeRpe": true,
  "includeDuration": true,
  "blocks": [
    {
      "id": "ring-hang",
      "kind": "exercise",
      "name": "Ring hang",
      "prescription": { "type": "sets_seconds", "sets": 2, "seconds": 20 },
      "rest": "60s",
      "regression": null,
      "perSet": ["holdSeconds"],
      "perExercise": []
    },
    {
      "id": "ring-dips",
      "kind": "exercise",
      "name": "Ring dips",
      "prescription": { "type": "sets_reps", "sets": 3, "reps": 5 },
      "rest": "90-120s",
      "regression": "assisted 3x3-5",
      "perSet": ["reps"],
      "perExercise": ["assistLb"]
    },
    {
      "id": "tuck-l-sit",
      "kind": "exercise",
      "name": "Tuck L-sit",
      "prescription": { "type": "sets_max", "sets": 3, "targetMinSeconds": 20, "targetMaxSeconds": 30 },
      "rest": "60s",
      "regression": "5-10s",
      "perSet": ["holdSeconds"],
      "perExercise": []
    }
  ]
}
```

Prescription `type` is `sets_reps`, `sets_seconds`, or `sets_max`. Per-set inputs are `reps`, `holdSeconds`, `assistLb`, and `load`. `assistLb` and `load` can instead be `perExercise` (one number for the block). Pain scores are integers 0–10. RPE is an integer 1–10. Duration is whole minutes.

Other block kinds:

- `retest` — `{ id, kind, name, lines: [{ id, label, input: "count"|"seconds", unit }] }`
- `circuit` — `{ id, kind, name, restBetween, moves: [{ id, label, count, assistLb, suffix }] }`
- `finisher` — `{ id, kind, name, durationMinutes }` and the log stores a done checkbox

`GET` always includes the sample (rings, MetCon, Gate 1, neck finisher, wrist/elbow/foot). It is not written to the database until Paul saves a copy.

## API

| Method | Path | Effect |
|---|---|---|
| `POST` | `/api/system/training-templates` | Create. `201` the first time, `200` with `idempotentReplay: true` when `idempotencyKey` repeats. A repeat returns the stored template and does not apply the new body. |
| `POST` | `/api/system/training-templates/fork` | Save Paul's edit of a coach or sample template. Does not update the parent. |
| `PATCH` | `/api/system/training-templates/:id` | Update a `user` template. `409 agent_template_immutable` for a coach row. |
| `GET` | `/api/system/training-templates?date=YYYY-MM-DD` | Sample, templates for that day and the library, and logs for that day. |
| `POST` | `/api/system/training-logs` | Upsert a draft or a submitted session by `idempotencyKey`. |
| `GET` | `/api/system/training-logs/:id` | One log, including `plainText`. |
| `GET` | `/api/system/training-logs/:id/text` | `text/plain` export. |

`xp`, `xpReward`, and `xpApplied` on any of these bodies are `400`. Nothing here pays experience.

### Create

```json
{
  "idempotencyKey": "agent:rings:2026-12-02",
  "definition": { "title": "RINGS + MetCon", "location": "TTI", "sessionDate": "2026-12-02", "painSites": [], "includeRpe": true, "includeDuration": true, "blocks": [] }
}
```

`idempotencyKey` is 1–140 characters. Service callers are stored as `source: "agent"`. Player callers are `source: "user"`.

`thursdayRestDay` is true when `sessionDate` is a Thursday. The row is still stored. The app will not invent a second row.

### Fork (edit without touching the coach original)

```json
{
  "parentKey": "agent:rings:2026-12-02",
  "mode": "day",
  "sessionDate": "2026-12-02",
  "definition": { }
}
```

`mode` is `day` or `library`. A day copy is stored under `day-copy:<parentKey>:<sessionDate>`. A library copy is stored under `library:<parentKey>` with `sessionDate: null`. Saving again updates that user row only.

`parentKey: "sample:rings-metcon"` forks the built-in sample. `GET` still returns the original sample.

`PATCH` on an agent id:

```json
{ "success": false, "error": "agent_template_immutable", "message": "Coach templates are not edited in place. Save your own version or a copy for this day." }
```

### Log

```json
{
  "idempotencyKey": "session:sample:rings-metcon:2026-12-02",
  "templateKey": "sample:rings-metcon",
  "templateId": null,
  "sessionDate": "2026-12-02",
  "status": "draft",
  "definition": { },
  "responses": {
    "painBefore": { "wrist": 1, "elbow": 0, "foot": null },
    "painAfter": { "wrist": null, "elbow": null, "foot": null },
    "rpe": 7,
    "durationMinutes": 55,
    "notes": "",
    "blocks": { }
  }
}
```

`status` `submitted` the first time returns `201`. A later post with the same key updates the row (`200`). A submitted log cannot go back to `draft` (`409`).

The response `log.plainText` is the coach export. Empty inputs stay as `__`.

```
RINGS + MetCon – TTI, Wed Dec 2    Pain before: wrist 1 elbow 0 foot __
Ring hang 2x20s  rest 60s  hold s: 20 18
...
Pain after: wrist __ elbow __ foot __
Intensity (RPE): 7
Duration min: 55
Notes:
```

`checkin` is present only on submit:

```json
{ "linked": false, "reason": "quest_not_found", "questId": null, "xpApplied": [] }
```

`xpApplied` is always `[]`.

## Check-in hook

On submit, if an active daily quest already exists with idempotency key `grokbot-daily-YYYY-MM-DD-training-checkin` and an objective id `logged`, that objective is marked done. The quest stays `active`. It is not cleared, so its stored XP is not paid.

The hook does not create that quest. Thursday is not given a check-in by this feature.

Open PR #53 adds `POST /api/system/training-checkin` and migration `018`. This branch does not call that route and does not depend on that migration. After #53 is merged, a follow-up can also send pain scores to that route. Until then, pain lives on the training log. See the TODO in `backend/src/services/trainingCheckinHook.ts`.

## UI

Health tab, first card. Paul picks the date and template, fills the inputs, and can save a draft. Drafts are stored on the phone (`localStorage`) and on the server, and the newer one is restored after a reload.

Edit template can rename a block, change sets / reps / seconds / the target range / rest / the regression note, and turn reps, hold seconds, assist, and load on or off. He can add, remove, and reorder blocks (Up/Down, and drag on a desktop pointer). Pain sites, retest lines, circuit moves, and finishers edit the same way. Numbers already entered stay on blocks and sets that still exist.

Editing a coach template or the sample offers **Save today's copy** and **Save my version**. Neither overwrites the coach row. Editing his own copy offers **Save changes**.
