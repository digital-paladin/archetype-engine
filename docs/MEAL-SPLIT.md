# Clean / dirty meal split

Logging stays one tap. A quality tap is optional. Skipping it logs the line the way it does today. The tap is the source of truth. A hint can suggest dirty. It never writes the mark, it never counts, and a later correction does not replace a tap.

Nothing in this split awards or removes XP.

## What a plate is

A consumption line is one plate. Quick slots, relog, and the catalog each write one line. The logger does not group several lines into one plate, so chicken, rice, and a sauce logged as three taps are three plates unless you put them on one line.

On a line you can:

- Tap **Clean**, **Dirty**, or **Flexible** for the whole line. The share starts at 1. Chips set 1, 1/2, 1/3, 1/4, 1/5, or 1/10. Any share from 0.0001 to 1 (four decimal places) is accepted.
- Open **Items** and mark each food on that plate. Each item has its own quality and share. An unmarked item adds nothing.

## How items roll up

Marked items on a line are the plate. The line-level tap is not added again. Each marked item contributes its share of that one meal. If those shares sum to more than 1, they are scaled so the plate still counts as one meal. A line with no marked items uses the line-level tap and its share, which is already at most 1.

Flexible shares are listed on their own and **count as clean** in the share.

```
cleanShare = (clean + flexible) / (clean + flexible + dirty)
dirtyShare = dirty / (clean + flexible + dirty)
```

A plate of chicken 0.5 clean, rice 0.3 flexible, and sauce 0.2 dirty is 80% clean and 20% dirty. The flexible 0.3 is still shown.

## Hint

The hint is dirty only when the line has recorded seed oil, added sugar, or an explicit `fried` ingredient flag. Seed oil still includes the words the logger already treats as seed oil (canola, soybean oil, vegetable oil, and the rest). The words fries, fry, and fried in a name are not enough. If the data cannot tell, there is no hint.

## Week, month, and the target

The week is Sunday through Saturday on America/Chicago civil dates. The month is that Chicago calendar month.

The normal target is **80/20**. Camp defaults to **90/10**. Turning camp on with no stored percent uses 90. A different percent can be saved over that default.

Migration `023_meal_split_settings.sql` stores the camp switch. **Do not apply it until Paul types yes.** Until then the Nutrition screen can show 90/10 for camp without writing it. After the table exists, a null camp percent still displays as 90/10.

## API

| Method | Path | Effect |
|---|---|---|
| `POST` | `/api/consume` | Optional `mealQuality`, `mealShare`, `mealHalf` (share 0.5), and `mealItems`. |
| `PATCH` | `/api/consume/:id` | Same fields. Omitted fields stay as they were. |
| `GET` | `/api/consume/meal-split?date=YYYY-MM-DD` | Week, month, and the target. `xpApplied` is `[]`. |
| `PUT` | `/api/consume/meal-split/settings` | `{ campActive, campCleanTargetPct }`. Omit the percent and camp uses 90. |

`GET` without `date` uses today in America/Chicago.
