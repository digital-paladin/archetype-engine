# Recent consumables

The Nutrition panel lists foods, drinks, and supplements the player has already logged. **Log again** writes a new row. **Pin to quick slots** saves that row as a pinned consume template. Neither action awards XP. There is no new table and no new migration.

The list reads `daily_journal_entries.food_log` through the existing `listJournalFoodDays` query. It does not update those rows.

## List

`GET /api/consume/recent?limit=20`

Requires the player session. `limit` defaults to 20 and must be an integer from 1 to 100.

Rows are grouped by item name: trim, lowercase, and collapse inner whitespace. `Test Brew` and `test  brew` are one item. Punctuation stays, so two different sizes stay distinct. Groups are newest first. Each group returns the last logged values and `timesLogged`.

| Field | Source |
|---|---|
| `itemName` | Display name on the newest row |
| `portion`, `serving` | Returned when the stored JSON already has `portion`, `portionLabel`, `serving`, or `servingSize`. Otherwise null |
| `calories`, `protein`, `waterOz` | Newest row |
| `caffeine`, `caffeineMg` | Newest row, both milligrams |
| `addedSugarG`, `totalSugarG`, `notes` | Newest row |
| `carbs`, `fat` | Returned when the stored JSON already has `carbs`/`carbsG` or `fat`/`fatG`. Otherwise null. The logger does not write these |
| `lastConsumedAt` | Newest `ts`, or `loggedAt` when `ts` is missing |
| `timesLogged` | Count of rows in the group |
| `entryId`, `date` | Id and journal day of the newest row, when the row has an id |
| `alcohol`, `supplements`, `dietFlags`, `buffValue` | Newest row, so a pin or re-log can copy them |

An empty history is `{ success: true, limit, items: [] }`. A missing session is `401`. A bad `limit` is `400` with `error: "invalid_recent"`.

## Log again

`POST /api/consume/recent/relog`

```json
{ "itemName": "Test brew", "idempotencyKey": "relog-1", "clientDate": "2026-12-06" }
```

`itemName` is matched with the same normalization as the list. `idempotencyKey` is required (1–200 characters). `clientDate` is optional `YYYY-MM-DD`. A `consumedAt` on the body is ignored. The new row's `consumedAt` and `loggedAt` are the server clock.

The handler copies the newest row's name, calories, protein, water, caffeine, added sugar, total sugar, alcohol, supplements, notes, and buff into `logConsumption`. That is the same diet-flag and status-effect path as `POST /api/consume`. Added sugar still flags `added-sugar` and applies Sugar Rush. Caffeine, alcohol, and known supplements do the same. The activity feed records the line with `xp: 0`. No XP history row is written.

The response matches a quick-slot consume closely: `{ entry, effectsApplied, hydration, protein, calories, idempotentReplay }`. `hydration` and `protein` include the amount just copied, the day total, the goal, and a percent. The toast uses that payload. Undo is the existing `POST /api/consume/:id/void` route (10 minutes from `loggedAt`).

A second request with the same idempotency key returns the first result, does not append another food-log row, and does not apply the dose again. An unknown name is `404` with `error: "not_found"`.

Carbs and fat are not copied. The consumption logger has no fields for them, and this change does not add any.

## Pin to quick slots

The button calls `POST /api/consume/templates` from the quick-slot template service.

- When the newest row has an id, the body is `{ entryId, date, label, pinned: true }`. The service copies that row.
- When it does not, the body is `{ label, pinned: true, payload }` built from the list item.

Saving a template does not log a consumption row. Logging the slot later still goes through `logConsumption`.

## Panel

The Recent section sits in the Nutrition logging panel, under quick slots and above today's consumption log. **Log again** shows the same kind of toast as a quick slot: fluid or protein added, hydration percent, protein percent, status effect names, and Undo for 5 seconds. The toast animation is skipped when the player prefers reduced motion.
