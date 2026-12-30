# Game mechanics inspirations

**Status:** Draft proposal. Documentation only. This file adds no route, migration, XP constant, or UI.

**Core rule:** XP is awarded only for verified real work. AFK time, grind loops, and free-XP items stay out.

**Formula rule:** A change to how XP is paid, how levels are computed, or how a cap is applied needs the owner's approval. Phase 3 items below are proposals with open questions and suggested defaults. They are not decisions.

The owner logs real activities (training, meals, development work, study) and earns XP into classes. The seven trees the character sheet still reads are Developer, Sage, Warrior, Redteamer, Artist, Financial Strategist, and Survivalist. Social Dynamics and Charisma are extra `character_stats` classes created on first award ([docs/SOCIAL-XP.md](SOCIAL-XP.md)). This note maps game mechanics onto tables, services, and components that already exist, and says where a later implementation would need a migration.

## Owner checklist

Tick keep or drop. A keep is permission to plan that item. It is not approval to change an XP formula.

| Keep | Drop | Item | Phase |
|---|---|---|---|
| [ ] | [ ] | Use-based skill growth (`skill_tree_entries` grows from logs) | 1 |
| [ ] | [ ] | XP drops (floating `+N` after a paid log) | 1 |
| [ ] | [ ] | Total level (sum of class levels) | 1 |
| [ ] | [ ] | Combat level (display from Warrior and related skills) | 1 |
| [ ] | [ ] | ESO-style skill-line morphs at rank thresholds | 2 |
| [ ] | [ ] | Quest level requirements | 2 |
| [ ] | [ ] | Achievement diaries (easy / medium / hard / elite, cape at the top) | 2 |
| [ ] | [ ] | Slayer-style assigned tasks from a pool | 2 |
| [ ] | [ ] | Combat-style XP routing when an activity fits more than one class | 2 |
| [ ] | [ ] | Ranking against the owner's own past years (Issue #71) | 2 |
| [ ] | [ ] | Life-skill lines (Cooking, Logistics, Finance) | 2 display; 3 if they pay XP |
| [ ] | [ ] | Growth through struggle (small XP for honest hard attempts) | 3 |
| [ ] | [ ] | Total skill cap, raised only by verified boss milestones | 3 |
| [ ] | [ ] | Difficulty-relative gains (harder work pays more as level grows) | 3 |
| [ ] | [ ] | Studied buff (7-day practice multiplier after verified study) | 3 |
| [ ] | [ ] | Rusty status flag on unused skills, with no XP loss | 3 |

## What the engine does today

Class XP lives on `character_stats` (`class_name`, `level`, `current_xp`, `total_xp`). `POST /api/activities` writes `activity_log` and then `persistClassXpAwards` in `backend/src/services/xpAward.service.ts`. System quests pay through the same path when a quest is cleared (`docs/SYSTEM-QUESTS.md`). Wearable workouts pay through `backend/src/services/wearableActivityXp.service.ts`.

`XpCalculatorService.getMultiClassXP` decides the server amount for a known activity type. A few types already pay more than one class: `paladin-app-dev` pays Developer, Sage, and Artist; `christian-art-*` pays Artist and Sage. Frontend keys become backend types only through `frontend/src/app/activity-type-map.ts`. BJJ, sparring, and MMA class all become `workout-mma`.

Two level curves are both in the tree, and both files already flag the disagreement:

- Frontend `LevelProgressionService.calculateXPForLevel`: `XP_to_level = 100 × level^1.5`.
- Backend `XpCalculatorService.applyXPGain` and `xpThresholdForLevel` in `backend/src/routes/character.routes.ts`: `max(100, 836 × level)`.

This note does not pick a curve. Any later mechanic that reads "current level" has to say which curve it used, or wait for the owner to name the canonical one.

`skill_tree_entries` exists (`class_name`, `skill_name`, `skill_level`, `xp`, unique per user, class, and skill) in `supabase/migrations/001_initial_schema.sql`. The live award path does not write it. Demo reset lists the table in `backend/src/services/demo.service.ts`. The Skills panel (`frontend/src/app/skills-panel.component.ts`) reads class stats from the character API and unlocks techniques from `frontend/src/app/skill-tree.data.ts` through `SkillUnlockService`, which stores unlock ids in `localStorage` under `dp-skill-unlocks`. Those unlocks are not `skill_tree_entries` rows.

System quests store JSONB `objectives` (`supabase/migrations/010_system_quests.sql`). Kinds on `main` are `daily`, `emergency`, `hidden`, `penalty`, and `acquisition`. The Objectives tracker (`frontend/src/app/objectives-tracker.ts`) groups a quest as a boss when `kind` is `boss` or the title starts with `BOSS`. A `boss` kind is not in the `system_quests` check constraint, so a boss today is usually an acquisition or a titled quest.

Buffs and debuffs live in `status_effects` (`012_status_effects.sql`) and show in `frontend/src/app/status-effects-panel.component.ts`. Consumption logging (`POST /api/consume`) writes the food log and status effects and records the activity line with `xp: 0`. Recent consumables and quick slots also pay no XP (`docs/RECENT-CONSUMABLES.md`).

The 3D character already floats `+N XP` from `ThreeCharacterService.triggerXPGain`, called from `character-display.component.ts` after a local action. `POST /api/activities` still accepts a client `xp` for most non-social, non-recovery types (crafting uses that override). Social XP and recovery quests ignore a client amount. A later mechanic that multiplies XP has to multiply the server amount, or the client override will skip it.

Class rust on the markdown sheet is parsed as `sharp`, `rusty`, or `very-rusty`. When `GET /api/character` builds trees from `character_stats`, it currently returns `rustStatus: 'sharp'`. The Skills panel and the character stats panel already render a Rusty label.

Overall Level on the character sheet is chronological age (`calculateOverallLevelInfo`). It is a different number from any total of class levels proposed below.

`body_status` can reduce activity XP when `impacts_actions` includes the activity type. Training check-ins (`018_training_checkins.sql`, Health tab) record whether a session happened. They do not pay XP on save. Injury gates and training plans belong to a separate coach agent. This engine records XP.

Issue [#71](https://github.com/digital-paladin/archetype-engine/issues/71) asks for dated character snapshots, unlock timestamps, consistent `xp_history` writes, and a yearly review. Live `persistClassXpAwards` does not append `xp_history`.

The dashboard already has a mobile layout aimed at a Galaxy S23 (about 393 px) in `frontend/src/app/dashboard.component.scss`.

---

## 1. Use-based skill growth

**Source.** In The Elder Scrolls, Ultima Online, and Mabinogi, a skill rises when the character uses it. Swinging a sword trains the sword skill. The class or the character sheet is the sum of that practice.

**Real-life mapping.** A logged BJJ session raises Warrior and also raises Grappling. A logged bench session raises Warrior and Strength. A PortSwigger lab raises Redteamer and the matching lab skill. The log is the use. An unlock with no session is not growth.

**Engine design.**

- Keep paying class XP exactly as today.
- After a paid log, upsert one `skill_tree_entries` row for the skill the log names. Suggested default skill names come from `ALL_SKILLS` in `skill-tree.data.ts` (`mma-sltd` → Single-Leg TD, `str-bench` → Bench Press, `rt-xss` → XSS) plus a short alias table for wearable and Toggl labels (`bjj` → Grappling, already recognized in `wearableActivityXp.service.ts` and `togglActivityMap.ts`).
- `POST /api/activities` grows the skill only when the request names `skillName` (or a known alias). Quick-log and the hotbar do not collect a skill today (`docs/SOCIAL-XP.md`). Until they do, a Warrior log with no skill name still pays Warrior and leaves `skill_tree_entries` unchanged.
- Suggested default: skill XP equals the class XP paid for that log, stored on `skill_tree_entries.xp`, with `skill_level` derived later. Phase 1 can store the XP and show it. Deriving `skill_level` from that XP is a formula and waits for Phase 3 approval. Suggested display default until then: show skill XP, and show `skill_level` only after the owner approves a skill curve.
- `SkillUnlockService.unlock` can stay as the "first practice unlocks the technique" flag. The durable record is the table.
- Read path: extend `GET /api/character` (or add `GET /api/skills`) so the Skills panel lists `skill_tree_entries` instead of treating localStorage as the source of truth.
- Migration: none for the table. A later index or a `last_practiced_at` column would be a new migration. Phase 1 can ship without that column if Rusty (item 3) is still dropped.

**Risks and honesty.** A client-supplied skill name can be wrong. The server should accept only names on the allow-list for that class. Paying skill XP from a client `xp` override would let crafting inflate a skill. Skill growth should follow the same server amount that `character_stats` received. Combo `bonusXp` values in `skill-tree.data.ts` are a client-side idea; they must not write skill XP unless the server pays them for a verified chain.

**Effort.** M. Table exists. Needs an allow-list, a write on the award path, a read API, and a Skills panel change. No XP formula change if Phase 1 only stores and displays skill XP.

---

## 2. Skill lines with morphs

**Source.** Elder Scrolls Online groups abilities into skill lines. At a rank threshold the player morphs an ability into one of two specializations. The morph changes what the character is good at. It does not hand out free experience.

**Real-life mapping.** At Warrior 20 the owner chooses Grappler or Striker. Later quest text and assigned tasks lean toward that choice. The other line stays available to log. The choice is a bias, and both kinds of training still count as real work.

**Engine design.**

- Store the choice on a new table, suggested name `skill_line_morphs`: `user_id`, `class_name`, `line_name`, `morph_key`, `chosen_at`, unique per user, class, and line. Migration required.
- Suggested default thresholds, pending approval: first morph offer at class level 20, a second at 30. The offer appears only when `character_stats.level` meets the threshold on the canonical curve.
- Suggested Warrior lines: Grappler (`bjj`, wrestling, judo labels) and Striker (`mma`, boxing, sparring labels). Other classes get lines only after the owner names them. Do not invent a full catalog in this note.
- Quest generation stays with the System client (Grok Bot) that already calls `POST /api/system/quests`. The engine exposes the chosen morph on `GET /api/system/status` (or a sibling read). The bot biases `objectives` labels. The engine does not silently rewrite an existing quest.
- UI: a morph card on the Skills panel when a threshold is reached. One choice, confirm, then stored. Changing a morph later is an open question. Suggested default: one change per class per calendar year, and the change pays no XP.

**Risks and honesty.** A morph must not multiply XP. If Grappler paid more for BJJ than Striker, the owner could pick the higher payer and farm the same sessions. Bias belongs in quest suggestions. Level 20 means different XP totals on the two curves, so the threshold waits on the canonical curve.

**Effort.** M. New table, a player-only write, a status read, and a Skills panel card. Quest bias is a contract note for the System client.

---

## 3. Total skill cap, milestone raises, and Rusty

**Source.** Ultima Online caps the sum of skill points. Raising one skill means another stops growing unless the cap has room. Shin Megami Tensei: Imagine has an expertise system in which, according to community wiki pages, expertise rises by using related skills and a character has a maximum expertise total. Those pages also describe several ways that maximum can increase, including quests and other in-game exchanges. This note copies only the idea of a total cap that rises after a verified milestone. Casino trades, item turn-ins, and purchasable resets stay out. If a later change cites a specific Imagine number, that number needs a primary source first.

**Real-life mapping.** The owner cannot max every skill by logging a little of everything. A cleared boss quest (a long verified milestone already shown in the Objectives tracker) can raise the cap. A skill that has not been practiced goes Rusty. The stored XP stays.

**Engine design.**

- Cap applies to the sum of `skill_tree_entries.xp` (or of `skill_level`, once a skill curve exists). Suggested default unit: skill XP, because Phase 1 can store XP before a skill level formula exists.
- Suggested default starting cap: leave it unset until the owner picks a number from real history. A guessed cap would freeze honest training or allow everything. Open question: one cap for all skills, or one cap per class.
- When a log would push the sum over the cap, suggested default: still pay class XP on `character_stats`, and add skill XP only up to the remaining cap. Class progress from verified work continues. The skill sheet shows the cap.
- Cap raises: only when a verified boss quest is cleared. The tracker already recognizes boss quests. Store `skill_cap` and `skill_cap_raised_at` on a new per-user row. Migration required. The raise amount is an open question. Suggested default: a raise is recorded, and the size waits for the owner.
- Rusty: add `last_practiced_at` on `skill_tree_entries` (migration). Suggested default windows, matching the markdown sheet's existing language: Rusty after 30 days with no paid log for that skill, Very Rusty after 60 days. The flag is display only. XP and `skill_level` stay. A later paid log clears the flag.
- Class-level rust on the markdown sheet is a separate, older display. This item is per skill. Do not subtract class XP.

**Risks and honesty.** A cap that blocks class XP would punish real work the owner already did. A cap raise from a self-written quest title `BOSS:` would be a free raise. The raise should require a cleared quest whose kind or stored flag marks it as a boss, set by the player or by a System create the owner can see. Rusty must never become a decay that deletes XP. The README's older "rust decay" language is not this proposal.

**Effort.** L. New columns or table, award-path cap check, boss-clear hook, Skills panel cap and Rusty labels. Phase 3, owner approval required.

---

## 4. Difficulty-relative gains

**Source.** In Skyrim, a skill gain depends on the action and on how high the skill already is. Ultima Online uses a gain chance that falls as the skill approaches its cap, so easy repeats stop paying once the character is past them. Harder work relative to current ability still moves the skill.

**Real-life mapping.** A first hard session at a new movement pays more than the same easy session repeated after the class has grown. The existing intensity tiers are the owner's own difficulty mark: routine `1.0`, moderate `1.35`, complex `1.75` in `frontend/src/app/xp-calculation.service.ts`. The frontend also flags intensity inflation when more than half of a week's logs are complex.

**Engine design.**

- Relate any new scale to that intensity multiplier. Do not add a second difficulty knob that ignores it.
- Today the backend `XpCalculatorService` pays `baseXP + floor(duration × durationMultiplier)` and does not apply the intensity multiplier. The frontend calculator does. `POST /api/activities` often persists the client `xp`. A difficulty rule that lives only in the browser will disagree with `character_stats`.
- Suggested default, pending approval: the server computes `base × intensity`, then applies a level factor. Easy repeats (routine, and the same `activity_type` already paid earlier the same Chicago day) use a factor that falls as class level rises. Complex work keeps a factor at or above 1. The exact curve is an open question. This note does not publish a new constant.
- Duration still comes from the log. A longer honest session still pays more through the existing duration multiplier.
- UI: quick-log already can show intensity on the separate XP calculator panel. The paid path should show the intensity the server used.

**Risks and honesty.** Self-marked complex is easy to inflate. Keep the weekly inflation flag, and consider refusing a complex mark unless the log includes a short note. Wearable sessions have no intensity field today; suggested default is routine unless the owner marks otherwise. Changing the paid amount is an XP formula change.

**Effort.** L. Server-side intensity, a level factor, client-override review, and tests. Phase 3.

---

## 5. Growth through struggle

**Source.** Kenshi raises skills when the character loses a fight and survives the attempt. Final Fantasy II raises a stat from the actions taken in battle, including actions that fail. The attempt is the practice.

**Real-life mapping.** A lost sparring round, a physical-therapy set done while injured, or a failed rep on a new movement can pay a small amount when the attempt is logged honestly. Skipping the session pays nothing. Inventing a failure to collect the small amount is the abuse case.

**Engine design.**

- New activity types, suggested names: `attempt-sparring`, `attempt-pt`, `attempt-new-movement`. Each pays a small server-side Warrior amount. The number is an open question. Suggested default: below the smallest current Warrior base (`workout-mobility` is 10) so a failed attempt cannot out-earn a completed session.
- The log requires a note. No note, no XP. Same honesty bar as social deliberate practice, which pays skill XP only with a reflection.
- `body_status` already reduces XP when an injury lists the activity type. Struggle XP uses that same penalty. The engine does not decide whether the owner should train. A coach agent owns injury gates and training plans. This route only records the attempt and pays the stored small amount when the log is accepted.
- Thursday rest stays in force for `training: true` System quests. A struggle log that is itself training should follow the same rest rule. Suggested default: `attempt-pt` is recovery-shaped and allowed on Thursday; sparring attempts are not.
- UI: one row on quick-log under Warrior, note required, mobile keyboard friendly.

**Risks and honesty.** Small XP for attempts can become a daily tap. Suggested default: one paid attempt log per activity type per Chicago day. Check-in scores stay on the training check-in. This proposal does not copy them into the activity note, and docs must not quote health numbers.

**Effort.** M. New types, a daily cap, a required note, and a quick-log row. The amount needs owner approval, so the paid version is Phase 3. A Phase 1 version can record the attempt with `xp: 0`.

---

## 6. Skill books and a Studied buff

**Source.** In Project Zomboid, reading a skill book raises the experience gained from practicing that skill for a time. The book is study. The practice still has to happen.

**Real-life mapping.** After verified study of a technique guide or a course, a Studied buff multiplies practice XP for that skill for 7 days. Reading without a later practice log pays nothing extra. Buying a book pays nothing.

**Engine design.**

- Study is a log: suggested activity type `study-skill`, with `skillName` and a note naming the guide or course. Suggested default: study pays a small Sage amount only when the note is present, because study is real work, and the multiplier waits for later practice.
- On a verified study log, write a `status_effects` row: `name` Studied, `type` buff, `effect_key` `studied:<skill>`, `duration` 7 days, `meta` holding the skill name. The unique index on `(user_id, effect_key)` already merges a repeat. A second study of the same skill refreshes the 7 days.
- Practice logs for that skill read the active buff and multiply the server practice XP. Suggested default multiplier: an open question. Do not ship a number in this note. The multiplier applies to skill XP and, if the owner wants class XP changed too, that second choice is a separate approval.
- UI: Status effects panel already lists buffs. Show the skill name and the expiry. Skills panel shows Studied on that skill row.
- Migration: none if `meta` holds the skill. A dedicated column is optional.

**Risks and honesty.** A multiplier is an XP formula change. Study notes can be vague; require a title in the note. Do not let a Studied buff apply to a different skill. Do not let the buff pay XP by itself when it expires.

**Effort.** M. Status-effect write, award-path read, panel labels. Phase 3 for the multiplier. Phase 1 can record study with no multiplier.

---

## 7. Life skills

**Source.** Black Desert Online treats Cooking, trading, and similar work as life skills with their own progression, separate from combat level. The life skill rises from doing that work.

**Real-life mapping.** Cooking, Logistics, and Finance are their own lines. Cooking grows from logged clean home-cooked meals. Logistics grows from verified planning and kit work. Finance grows from the study and project types already mapped to Financial Strategist (`financial-study`, `financial-project` in `XpCalculatorService`, and the treasury panel for spending records).

**Engine design.**

- These lines can live as `skill_tree_entries` under an existing class, or as new `character_stats` classes. Suggested default: skills under existing classes, so the seven-tree sheet stays stable. Cooking under Sage or Survivalist is an open question. Finance under Financial Strategist. Logistics under Sage, next to `admin-planning`.
- Cooking: `POST /api/consume` pays `xp: 0` today. A later Cooking award needs a verified "home-cooked" and "clean" mark on the consumption body, plus a server rule for what clean means. Diet flags already exist (`added-sugar`, `seed-oil`). Suggested default: a meal with those flags does not raise Cooking. The XP amount is an open question and needs approval. Until then, Phase 2 can show a Cooking line that counts qualifying meals and pays no XP.
- Logistics: `admin-planning` already pays Sage. A Logistics skill can grow from those logs without a new class award.
- Finance: treasury rows store merchant and amount. A Finance skill must not treat a dollar amount as XP. Acquisition quests already refuse to pay XP for money saved (`docs/SYSTEM-QUESTS.md`). Keep that rule.
- UI: Skills panel gets a Life skills group. Nutrition panel can show "Cooking" on a qualifying meal after the mark exists. On a Galaxy S23 the mark is one toggle, not a second form.

**Risks and honesty.** Meal XP is easy to farm by logging snacks. Cooking XP, if approved, needs a daily cap and the clean mark. Do not put merchant names, balances, or account numbers in skill notes. Finance facts stay out of the skill row.

**Effort.** M for display and skill rows. L if Cooking starts paying XP. Display can be Phase 2. Paying XP is Phase 3.

---

## 8. Old School RuneScape mappings

Each sub-item uses the same headings.

### 8a. XP drops

**Source.** Old School RuneScape shows a floating `+N` over the skill when experience is gained. The number is the amount just awarded.

**Real-life mapping.** After a verified log, the owner sees `+N` for the class that was paid. The drop is feedback. It does not add XP.

**Engine design.** Reuse `ThreeCharacterService.triggerXPGain`, which already floats `+N XP` on the model. Also show the same number on the activity response toast, because the model is easy to miss on a phone. Drive the drop from the server `xp` on the `POST /api/activities` response and from the Socket.IO `activity-logged` event, so the popup matches `character_stats`. Multi-class awards show one line per class. Migration: none.

**Risks and honesty.** A drop that shows the client preview while the server stored a different amount teaches the wrong number. Show the stored amount. A drop must not appear for consumption logs, which pay 0.

**Effort.** S. Phase 1.

### 8b. Total level and combat level

**Source.** OSRS total level is the sum of skill levels. Combat level is a separate formula from combat skills.

**Real-life mapping.** Total level is the sum of the seven class levels (and Social Dynamics / Charisma if those rows exist). Combat level is a display built from Warrior and, once they exist, combat skills such as Grappling and Striking. Overall Level stays chronological age.

**Engine design.** Compute both on read from `character_stats` and, for combat level, from `skill_tree_entries`. Show them on the character stats panel and the Skills panel. No new table. The combat-level formula is a display formula. Suggested default: combat level equals Warrior level until skill rows exist, then a weighted display the owner approves. Do not write these numbers back as XP.

**Risks and honesty.** Two class-level curves will make two different totals. Label which curve the total used, or show the total only from `character_stats.level` as stored. Do not present total level as Overall Level.

**Effort.** S. Phase 1 for total level from stored class levels. Combat level can ship as Warrior level in Phase 1 and gain skill inputs after item 1.

### 8c. Quest level requirements

**Source.** Many OSRS quests require a skill level before the player can start them.

**Real-life mapping.** A System quest can require Warrior 10, or Grappling skill XP above a threshold, before it is offered. The requirement describes readiness. It does not pay XP.

**Engine design.** Add optional `requirements` inside the quest JSON, or a JSONB column on `system_quests`. Suggested shape: `{ "className": "Warrior", "level": 10 }` or `{ "skillName": "Grappling", "skillXp": 500 }`. `POST /api/system/quests` stores the requirement. The System window and the Objectives tracker show the quest as locked until `character_stats` or `skill_tree_entries` meets it. Clearing a locked quest returns `409`. Migration required if the column is added; stuffing the requirement into `objectives` avoids a migration and mixes two ideas. Suggested default: a new column, so objectives stay the checklist.

**Risks and honesty.** A requirement that uses the frontend curve while `character_stats` uses the backend curve will lock or unlock the wrong quests. Use stored `character_stats.level`. The System client must not lower a requirement to force a clear.

**Effort.** M. Phase 2.

### 8d. Achievement diaries

**Source.** OSRS achievement diaries are easy, medium, hard, and elite task lists per area. Completing a tier grants a reward. The highest reward in that family is a cape or a similar cosmetic.

**Real-life mapping.** Each class has four diary tiers of verified tasks. Easy might be a week of logged sessions. Elite might be a boss quest plus a skill threshold. The cape is a cosmetic on the avatar or the vault, not XP.

**Engine design.** New tables, suggested names `diary_tiers` and `diary_progress`: class, tier (`easy`, `medium`, `hard`, `elite`), task key, done flag, `completed_at`. Migration required. Tasks complete only from existing verified events: activity logs, cleared quests, wearable awards already deduped. Diary completion can grant a vault or inventory cosmetic (`vault_items` or `inventory_items`). Suggested default: diaries pay no XP. If a later design pays XP, that amount needs owner approval and must stay below a normal session award.

**Risks and honesty.** A diary that pays large XP becomes a second quest system with easier clears. Keep the reward cosmetic unless the owner approves an XP amount. Cape art should follow the existing gear manifest, and this note does not add assets.

**Effort.** L. Phase 2 for tracking and cosmetics.

### 8e. Slayer-style assigned tasks

**Source.** In OSRS, a Slayer master assigns a task from a pool: kill a number of a creature, then return. The assignment is the structure. The kills are the work.

**Real-life mapping.** The System assigns one task from a pool: for example, three verified `workout-mma` sessions this week, or two `redteam-lab` logs. The owner does the real sessions. The assignment itself pays nothing.

**Engine design.** The pool is a list the owner edits. An assignment is a `system_quests` row, `kind: daily` or a new kind, with objectives whose `target` is the count. Progress comes from matching `activity_log` rows, the same way other quests use `PATCH /api/system/quests/:id/progress`. Suggested default: the System client creates the quest; the engine can also expose `GET /api/activities` history so the client can count. Auto-progress from `activity_log` is an open question. XP stays the stored `xpReward`, paid on clear, same as today. Thursday rest still rejects `training: true` on Thursday.

**Risks and honesty.** A pool that assigns "log anything ten times" is a grind. Each task names a real activity type and a count the owner already treats as a normal week. Do not assign a task that can be cleared by opening the app.

**Effort.** M. Phase 2. A new quest kind needs a migration; reusing `daily` does not.

### 8f. Combat-style XP routing

**Source.** OSRS combat styles send experience to Attack, Strength, Defence, or Hitpoints depending on the style selected. The same fight can train different skills.

**Real-life mapping.** Some activities fit more than one class. `paladin-app-dev` already pays Developer, Sage, and Artist. A mobility session might be Warrior, or Survivalist, depending on the style the owner names. The style is chosen on the log. The server routes the XP.

**Engine design.** Add optional `xpStyle` on `POST /api/activities`. The server maps style to class awards from an allow-list. Suggested default styles for `workout-mobility`: `warrior` (current routing) and `survivalist` (only when the notes name field craft or wilderness). Unknown style is rejected. Multi-class types keep their current server split unless the owner approves a change. `frontend/src/app/activity-type-map.ts` stays the only frontend-to-backend type map; style is a second field, not a second map. UI: a style control on quick-log, one tap, visible on a 393 px screen.

**Risks and honesty.** Style routing can double-pay if both the old multi-class split and the new style fire. One path per log. A style must not raise the total XP above the server amount for that activity. Splitting the same total across classes is the routing. Inflating the total is a formula change.

**Effort.** M. Phase 2 if routing only splits or redirects the existing server amount. Any change to the total is Phase 3.

### 8g. Ranking against past years

**Source.** OSRS hiscores rank players against each other. This engine has one owner. The useful comparison is the owner's own past years.

**Real-life mapping.** A yearly review shows which classes leveled, which skills advanced, and which quests cleared, compared with the same window last year. There is no public ladder.

**Engine design.** This depends on Issue #71: dated snapshots, `unlocked_at` / `leveled_at`, consistent `xp_history`, and `GET /api/character/review?from=&to=`. Until those exist, a review can only compare current `character_stats` with whatever `xp_history` rows happen to be present, and live awards do not keep that table current. The review UI is read-only. Migration: yes, as #71 already describes. This note does not implement #71.

**Risks and honesty.** A review built from incomplete history will invent a trend. Show "history incomplete" when snapshots are missing. Do not rank the owner against other accounts. Demo data stays out of the review.

**Effort.** L, and most of it is Issue #71. Phase 2 after snapshots exist.

---

## Explicitly excluded

These stay out of the engine, including as jokes, items, or quest rewards:

- Grinding: repeating a trivial log to raise a number after the real work is done.
- AFK XP: experience for time the owner was not doing the activity.
- XP lamps, tomes, or any item that grants XP without a verified log.
- Purchasable XP, paid level skips, and paid cap raises.
- Realm leaderboards, public hiscores, and any rank against other people.
- Casino-style or item-trade cap raises, even if a source game uses them.
- Combo or loot side effects that mint class XP the server did not award for verified work. Loot drops in `loot-drop.service.ts` are real-life treat suggestions. They are not XP.

---

## Phased plan

### Phase 1 — feel, no rule changes

XP amounts, level curves, and class routing stay as they are on `main`.

- XP drops that show the server amount.
- Total level from stored class levels, labeled separately from Overall Level.
- Combat level displayed as Warrior level until skill rows exist.
- Use-based skill growth that writes `skill_tree_entries.xp` from a named skill on a paid log, and shows that XP on the Skills panel.
- Optional: record struggle attempts and study logs with `xp: 0` so the history exists before any new award.

No migration is required for Phase 1 if skill XP uses the existing table and drops stay in the UI.

### Phase 2 — structure

- Quest level requirements.
- Achievement diaries with cosmetic rewards.
- Slayer-style assigned tasks from an owner-edited pool.
- Specialization morphs that bias System quest text.
- Combat-style routing that redirects the existing server amount.
- Life-skill lines as display and counters, with Cooking still at `xp: 0`.
- Yearly review, after Issue #71 lands snapshots and `xp_history` writes.

Migrations are expected here (`skill_line_morphs`, diary tables, optional quest `requirements`).

### Phase 3 — rules that need owner approval

Each item ships only after the owner answers its open questions. Suggested defaults above are starting points for that conversation.

- Total skill cap, the cap size, and the boss-clear raise size.
- Difficulty-relative gains, including moving intensity onto the server.
- Studied buff multiplier and duration (7 days is the suggested duration).
- Rusty and Very Rusty windows, display only, no XP loss.
- Struggle XP amounts and daily caps.
- Cooking XP, if the owner wants meals to pay a life skill.
- Which level curve is canonical, before any threshold reads "level 20".

---

## Mobile-first UI notes

The owner uses a Galaxy S23 as the main device. The dashboard stylesheet already treats about 393 px as the mobile width.

- XP drops sit in the thumb zone as a short toast under the top bar, and also on the 3D model. The toast dismisses on tap. It does not cover the hotbar (`app-ability-hotbar`) or the quick-log panel.
- Total level and combat level are one line on the character stats panel. They do not add a new tab.
- Skill growth, Rusty, Studied, and the cap show on the Skills panel as a stacked list. Technique grids stay scrollable. A morph choice is a full-width card with two large buttons.
- Quick-log adds at most one extra control per log: skill name, or style, or the home-cooked toggle. The control is a select or a toggle, with a tap target of at least 44 px.
- Diary and Slayer tasks appear in the Objectives tracker, which already caps visible quests and collapses groups. A locked quest shows the requirement in the same row.
- Status effects already have a panel. Studied uses that panel, with the skill name and the days left.
- Yearly review is a single scrolling column: class deltas, then skills, then quests. No wide table.
- Do not rely on hover. Every new label is visible without a long-press.

---

## Open questions

- Which level curve is canonical: `100 × level^1.5` or `max(100, 836 × level)`?
- Should Phase 1 skill growth require a skill name, or infer one skill from the activity type when the type maps to exactly one skill?
- Is the total cap one number for every skill, or one number per class?
- What verified event counts as a boss clear for a cap raise, given that `boss` is not a `system_quests` kind on `main`?
- Does difficulty scaling change class XP, skill XP, or both?
- Does the Studied multiplier change class XP, skill XP, or both?
- Which class owns the Cooking line?
- Should Social Dynamics and Charisma enter total level?
- Can `POST /api/activities` keep accepting client `xp` after any multiplier ships? Suggested default: server amount wins, and crafting sends a recipe id the server prices.

## What this pull request does not do

- It does not change XP rates, level curves, or award code.
- It does not add a migration, route, or component.
- It does not approve any Phase 3 number.
- It does not implement Issue #71.
