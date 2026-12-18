# Clean / dirty meal split

Logging a meal can take one optional tap: **clean**, **dirty**, or **flexible**. Skipping the tap logs the item the way it does today. The tap is the source of truth. Diet flags can suggest dirty. They never write the mark, and a later correction does not replace a tap.

Nothing in this split awards or removes XP.

## What counts

Only a line with a tap is a meal. Water, coffee, and a side logged without a tap are items. Two items plus one tap is one meal.

| Tap | Count |
|---|---|
| Clean | 1 clean |
| Dirty | 1 dirty |
| Flexible | 1 flexible, shown separately |
| Half meal, with one of those | 0.5 of that quality only |

A partly off plate (a clean plate with one dirty side) is one meal marked dirty and half, so it counts as 0.5 dirty. The other half is not added to clean. Portion ×0.5 on a quick slot is serving size. It does not change this weight.

Flexible means intentional fast carbs around a hard session, such as white rice or a sports drink. Those meals are listed on their own. The clean/dirty share is `clean / (clean + dirty)` and `dirty / (clean + dirty)`. Flexible is in neither side, so it is not junk and it does not make the clean share look better.

## Week and month

The week is the main view. It runs Sunday through Saturday on America/Chicago civil dates, the same week casual social XP uses. The month is the calendar month of that Chicago date, shown as a rollup.

A meal is filed on the journal day. When the request does not send `clientDate`, that day is America/Chicago. Quick slots, recent relog, and the consumable catalog send Chicago explicitly.

The normal target shown beside the split is **80/20**. During camp the target is tighter. `camp_clean_target_pct` stays empty until Paul sets it. The screen says the camp target needs Paul's number. It does not fill in 90/10 or any other ratio.

## Where it is stored

`mealQuality` and `mealWeight` live on the existing `food_log` JSON. Quick-slot templates do not remember a quality, because the tap is per meal.

Migration `023_meal_split_settings.sql` creates `meal_split_settings` for the camp switch and Paul's camp percent. **Do not apply it until Paul types yes.** Meal marks still save without that table. The camp control returns 503 until the table exists, and the split keeps showing 80/20.

## API

| Method | Path | Effect |
|---|---|---|
| `POST` | `/api/consume` | Optional `mealQuality` and `mealHalf`. |
| `PATCH` | `/api/consume/:id` | Same fields. Omitted fields stay as they were. |
| `GET` | `/api/consume/meal-split?date=YYYY-MM-DD` | Week, month, and the target. `xpApplied` is `[]`. |
| `PUT` | `/api/consume/meal-split/settings` | `{ campActive, campCleanTargetPct }`. `null` clears the camp number. |

`GET` without `date` uses today in America/Chicago.
