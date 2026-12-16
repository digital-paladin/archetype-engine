import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { environment } from '../environments/environment';
import { SystemQuestService } from './system-quest.service';

type PainSite = 'wrist' | 'elbow' | 'foot';
type Scores = Record<PainSite, number | null>;

interface PainScores {
  wrist: number;
  elbow: number;
  foot: number;
}

interface HardSession {
  sets: number;
  reps: number;
  load: number;
  loadUnit: 'lb' | 'kg';
}

interface QuestLink {
  found: boolean;
  objectiveDone: boolean;
  cleared: boolean;
  awaitingClear: boolean;
  storedXpReward: Record<string, number>;
  xpApplied: Array<{ className: string; xp: number }>;
}

interface CheckinResponse {
  success: boolean;
  date: string;
  questKey: string;
  created?: boolean;
  protein: { totalGrams: number; floorGrams: number; remainingGrams: number; entryCount: number };
  proteinFloor: { grams: number; source: 'user' | 'env' | 'default' };
  checkin: {
    noSession: boolean;
    trained: boolean;
    pain: { current: PainScores } | { before: PainScores; after: PainScores };
    hardSession: HardSession | null;
  } | null;
  quest: QuestLink;
  linkedBodyStatus: Array<{ id: string | null; bodyPart: string; name: string; severity: string }>;
  message?: string;
}

const SITES: ReadonlyArray<{ id: PainSite; label: string }> = [
  { id: 'wrist', label: 'Wrist' },
  { id: 'elbow', label: 'Elbow' },
  { id: 'foot', label: 'Foot' },
];

function emptyScores(): Scores {
  return { wrist: null, elbow: null, foot: null };
}

function filled(scores: Scores): PainScores | null {
  if (scores.wrist == null || scores.elbow == null || scores.foot == null) return null;
  return { wrist: scores.wrist, elbow: scores.elbow, foot: scores.foot };
}

@Component({
  selector: 'app-training-checkin',
  standalone: true,
  imports: [CommonModule],
  template: `
    <form class="checkin eso-panel" data-testid="training-checkin" (submit)="onSubmit($event)" aria-label="Training check-in">
      <h2 class="eso-panel-title">Training check-in</h2>
      <p class="checkin-lead">
        About two minutes. Sleep, steps, and session times stay on your wearables and Toggl.
        This log is separate from Physical training or therapy.
      </p>

      <p class="checkin-status" *ngIf="loading()">Loading today's log…</p>
      <p class="checkin-error" data-testid="checkin-error" *ngIf="error()">{{ error() }}</p>

      <p class="checkin-protein" data-testid="protein-summary" *ngIf="summary() as protein">
        <span class="checkin-protein-total">{{ protein.total }} g logged</span>
        <span> · floor {{ protein.floor }} g · </span>
        <span *ngIf="protein.remaining > 0">{{ protein.remaining }} g to go</span>
        <span *ngIf="protein.remaining === 0">floor met</span>
        <span class="checkin-protein-source" *ngIf="protein.entryCount > 0">
          from {{ protein.entryCount }} logged {{ protein.entryCount === 1 ? 'entry' : 'entries' }}
        </span>
        <span class="checkin-protein-source" *ngIf="protein.entryCount === 0">
          Meals on the Nutrition tab fill this in. Nothing to retype.
        </span>
      </p>

      <details class="checkin-details" data-testid="protein-floor-settings">
        <summary>Protein floor</summary>
        <label class="checkin-field">
          <span>Floor (g)</span>
          <input type="number" inputmode="decimal" min="1" max="500" step="1"
                 data-testid="protein-floor"
                 [value]="floor()"
                 (input)="onFloor($event)" />
        </label>
      </details>

      <label class="checkin-toggle">
        <input type="checkbox" data-testid="no-session" [checked]="noSession()" (change)="onNoSession($event)" />
        <span>No session today</span>
      </label>
      <p class="checkin-hint" *ngIf="noSession()">Rest day. One pain reading, right now. This still counts as logging.</p>

      <div class="checkin-trained" role="group" aria-label="Trained today">
        <span class="checkin-label">Trained today</span>
        <button type="button" data-testid="trained-yes" [attr.aria-pressed]="trained() === true"
                [disabled]="noSession()" (click)="trained.set(true)">Yes</button>
        <button type="button" data-testid="trained-no" [attr.aria-pressed]="trained() === false"
                (click)="trained.set(false)">No</button>
      </div>

      <fieldset class="checkin-pain">
        <legend>{{ noSession() ? 'Pain now, 0–10' : 'Pain 0–10, before and after' }}</legend>
        <div class="pain-row pain-head" *ngIf="!noSession()">
          <span></span><span>Before</span><span>After</span>
        </div>
        <div class="pain-row" *ngFor="let site of sites">
          <span class="pain-site">{{ site.label }}</span>
          <ng-container *ngIf="noSession(); else sessionPain">
            <label class="checkin-field">
              <span class="sr-only">{{ site.label }} now</span>
              <input type="number" inputmode="numeric" min="0" max="10" step="1" required
                     [attr.data-testid]="'pain-' + site.id + '-current'"
                     [value]="current()[site.id] ?? ''"
                     (input)="onPain('current', site.id, $event)" />
            </label>
          </ng-container>
          <ng-template #sessionPain>
            <label class="checkin-field">
              <span class="sr-only">{{ site.label }} before</span>
              <input type="number" inputmode="numeric" min="0" max="10" step="1" required
                     [attr.data-testid]="'pain-' + site.id + '-before'"
                     [value]="before()[site.id] ?? ''"
                     (input)="onPain('before', site.id, $event)" />
            </label>
            <label class="checkin-field">
              <span class="sr-only">{{ site.label }} after</span>
              <input type="number" inputmode="numeric" min="0" max="10" step="1" required
                     [attr.data-testid]="'pain-' + site.id + '-after'"
                     [value]="after()[site.id] ?? ''"
                     (input)="onPain('after', site.id, $event)" />
            </label>
          </ng-template>
        </div>
      </fieldset>

      <details class="checkin-details" data-testid="hard-session"
               [attr.open]="hardOpen() ? '' : null"
               (toggle)="onHardToggle($event)">
        <summary>Hard session sets, reps, and load</summary>
        <p class="checkin-hint">Easy walk-runs, PT, and swims can skip this.</p>
        <div class="hard-grid">
          <label class="checkin-field">
            <span>Sets</span>
            <input type="number" inputmode="numeric" min="1" step="1" data-testid="hard-sets"
                   [value]="hardSets() ?? ''" (input)="onHard('sets', $event)" />
          </label>
          <label class="checkin-field">
            <span>Reps</span>
            <input type="number" inputmode="numeric" min="1" step="1" data-testid="hard-reps"
                   [value]="hardReps() ?? ''" (input)="onHard('reps', $event)" />
          </label>
          <label class="checkin-field">
            <span>Load</span>
            <input type="number" inputmode="decimal" min="0" step="0.5" data-testid="hard-load"
                   [value]="hardLoad() ?? ''" (input)="onHard('load', $event)" />
          </label>
          <label class="checkin-field">
            <span>Unit</span>
            <select data-testid="hard-unit" [value]="hardUnit()" (change)="onUnit($event)">
              <option value="lb">lb</option>
              <option value="kg">kg</option>
            </select>
          </label>
        </div>
      </details>

      <ul class="checkin-linked" data-testid="linked-body-status" *ngIf="linked().length">
        <li *ngFor="let row of linked()">On file: {{ row.bodyPart }} · {{ row.name }}</li>
      </ul>

      <button type="submit" class="eso-btn eso-btn-primary checkin-submit" data-testid="checkin-submit" [disabled]="saving()">
        {{ saving() ? 'Saving…' : 'Save check-in' }}
      </button>

      <p class="checkin-saved" data-testid="checkin-success" *ngIf="savedMessage()">{{ savedMessage() }}</p>
    </form>
  `,
  styles: [`
    :host { display: block; }
    .checkin { margin-bottom: 16px; }
    .checkin-lead, .checkin-hint, .checkin-protein-source, .checkin-status {
      margin: 0 0 10px;
      color: var(--eso-text-dim, #a08858);
      font-family: 'Open Sans', sans-serif;
      font-size: 13px;
      line-height: 1.4;
    }
    .checkin-protein {
      margin: 0 0 12px;
      color: var(--eso-text, #e2cfa8);
      font-family: 'Open Sans', sans-serif;
      font-size: 15px;
    }
    .checkin-protein-total { font-weight: 700; }
    .checkin-error { color: #ffb4a8; font-family: 'Open Sans', sans-serif; }
    .checkin-saved { color: #b7f0c2; font-family: 'Open Sans', sans-serif; }
    .checkin-toggle, .checkin-trained, .checkin-field {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .checkin-toggle { margin: 8px 0; min-height: 44px; font-size: 16px; color: var(--eso-text, #e2cfa8); }
    .checkin-trained { flex-wrap: wrap; margin-bottom: 12px; }
    .checkin-label, .checkin-pain legend, .pain-site, .checkin-field span {
      color: var(--eso-gold, #c9a84c);
      font-family: 'Cinzel', serif;
      font-size: 12px;
      letter-spacing: 0.04em;
    }
    .checkin-trained button, .checkin-submit, .checkin input, .checkin select {
      min-height: 44px;
      font-size: 16px;
    }
    .checkin-trained button {
      min-width: 72px;
      background: transparent;
      border: 1px solid var(--eso-gold-dim, #8a7030);
      color: var(--eso-text, #e2cfa8);
    }
    .checkin-trained button[aria-pressed="true"] {
      background: rgba(201, 168, 76, 0.25);
      color: var(--eso-gold-bright, #f2c96a);
    }
    .checkin-pain { border: 0; margin: 0 0 12px; padding: 0; }
    .pain-row {
      display: grid;
      grid-template-columns: 5.5rem 1fr 1fr;
      gap: 8px;
      align-items: center;
      margin-bottom: 8px;
    }
    .pain-head { color: var(--eso-text-dim, #a08858); font-size: 12px; }
    .checkin input, .checkin select {
      width: 100%;
      box-sizing: border-box;
      background: rgba(0, 0, 0, 0.35);
      border: 1px solid var(--eso-gold-dim, #8a7030);
      color: var(--eso-text, #e2cfa8);
      padding: 8px;
    }
    .checkin-details { margin: 8px 0 12px; color: var(--eso-text, #e2cfa8); }
    .checkin-details summary { min-height: 44px; display: flex; align-items: center; cursor: pointer; }
    .hard-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
    .checkin-field { flex-direction: column; align-items: stretch; }
    .checkin-submit { width: 100%; justify-content: center; margin-top: 4px; }
    .checkin-linked { margin: 0 0 10px; padding-left: 18px; color: var(--eso-text, #e2cfa8); font-size: 13px; }
    .sr-only {
      position: absolute;
      width: 1px;
      height: 1px;
      padding: 0;
      margin: -1px;
      overflow: hidden;
      clip: rect(0, 0, 0, 0);
      border: 0;
    }
    @media (max-width: 600px) {
      .pain-row { grid-template-columns: 1fr 1fr; }
      .pain-site, .pain-head span:first-child { grid-column: 1 / -1; }
    }
  `],
})
export class TrainingCheckinComponent {
  readonly sites = SITES;
  private readonly http = inject(HttpClient);
  private readonly destroyRef = inject(DestroyRef);
  private readonly system = inject(SystemQuestService);

  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly error = signal<string | null>(null);
  readonly view = signal<CheckinResponse | null>(null);
  readonly noSession = signal(false);
  readonly trained = signal<boolean | null>(null);
  readonly current = signal<Scores>(emptyScores());
  readonly before = signal<Scores>(emptyScores());
  readonly after = signal<Scores>(emptyScores());
  readonly floor = signal<number | null>(null);
  readonly hardOpen = signal(false);
  readonly hardSets = signal<number | null>(null);
  readonly hardReps = signal<number | null>(null);
  readonly hardLoad = signal<number | null>(null);
  readonly hardUnit = signal<'lb' | 'kg'>('lb');
  private readonly saved = signal(false);

  readonly summary = computed(() => {
    const view = this.view();
    if (!view) return null;
    const floor = this.floor() ?? view.protein.floorGrams;
    const total = view.protein.totalGrams;
    const remaining = Math.max(0, Math.round((floor - total) * 10) / 10);
    return { total, floor, remaining, entryCount: view.protein.entryCount };
  });

  readonly linked = computed(() => this.view()?.linkedBodyStatus ?? []);

  readonly savedMessage = computed(() => {
    if (!this.saved()) return null;
    const quest = this.view()?.quest;
    if (!quest?.found) {
      return 'Saved. Today\'s check-in quest is not issued yet. Logging is stored either way.';
    }
    if (quest.awaitingClear) {
      const reward = rewardLabel(quest.storedXpReward);
      return `Saved. Logging objective complete. ${reward} is paid when that quest is cleared, separate from Physical training or therapy.`;
    }
    if (quest.cleared) return 'Saved. The logging quest is already cleared.';
    return 'Saved.';
  });

  constructor() {
    this.http.get<CheckinResponse>(`${environment.apiUrl}/api/system/training-checkin`)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: res => {
          this.apply(res);
          this.loading.set(false);
        },
        error: err => {
          this.loading.set(false);
          this.error.set(err?.error?.message || 'The check-in could not be loaded.');
        },
      });
  }

  onNoSession(event: Event): void {
    const on = (event.target as HTMLInputElement).checked;
    this.noSession.set(on);
    if (on) this.trained.set(false);
    this.saved.set(false);
  }

  onPain(phase: 'current' | 'before' | 'after', site: PainSite, event: Event): void {
    const raw = (event.target as HTMLInputElement).value;
    const parsed = raw === '' ? null : Number(raw);
    const value = parsed != null && Number.isInteger(parsed) ? parsed : null;
    const target = phase === 'current' ? this.current : phase === 'before' ? this.before : this.after;
    target.set({ ...target(), [site]: value });
  }

  onFloor(event: Event): void {
    const parsed = Number((event.target as HTMLInputElement).value);
    this.floor.set(Number.isFinite(parsed) ? parsed : null);
  }

  onHard(field: 'sets' | 'reps' | 'load', event: Event): void {
    const raw = (event.target as HTMLInputElement).value;
    const parsed = raw === '' ? null : Number(raw);
    const value = parsed != null && Number.isFinite(parsed) ? parsed : null;
    if (field === 'sets') this.hardSets.set(value);
    else if (field === 'reps') this.hardReps.set(value);
    else this.hardLoad.set(value);
  }

  onUnit(event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    this.hardUnit.set(value === 'kg' ? 'kg' : 'lb');
  }

  onHardToggle(event: Event): void {
    this.hardOpen.set((event.target as HTMLDetailsElement).open);
  }

  onSubmit(event: Event): void {
    event.preventDefault();
    const body = this.buildBody();
    if (!body) return;
    this.saving.set(true);
    this.error.set(null);
    this.http.post<CheckinResponse>(`${environment.apiUrl}/api/system/training-checkin`, body)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: res => {
          this.apply(res);
          this.saved.set(true);
          this.saving.set(false);
          this.system.refresh();
        },
        error: err => {
          this.saving.set(false);
          this.error.set(err?.error?.message || 'The check-in could not be saved.');
        },
      });
  }

  private buildBody(): Record<string, unknown> | null {
    const trained = this.noSession() ? false : this.trained();
    if (trained == null) {
      this.error.set('Choose whether you trained today.');
      return null;
    }
    const pain = this.noSession()
      ? filled(this.current())
      : null;
    const before = filled(this.before());
    const after = filled(this.after());
    if (this.noSession() && !pain) {
      this.error.set('Enter current pain for wrist, elbow, and foot.');
      return null;
    }
    if (!this.noSession() && (!before || !after)) {
      this.error.set('Enter before and after pain for wrist, elbow, and foot.');
      return null;
    }
    const hard = this.readHard();
    if (hard === 'invalid') return null;
    const view = this.view();
    const floor = this.floor();
    const body: Record<string, unknown> = {
      ...(view?.date ? { date: view.date } : {}),
      noSession: this.noSession(),
      trained,
      pain: this.noSession() ? { current: pain } : { before, after },
    };
    if (hard) body['hardSession'] = hard;
    if (floor != null && view && floor !== view.proteinFloor.grams) {
      body['proteinFloorGrams'] = floor;
    }
    return body;
  }

  private readHard(): HardSession | null | 'invalid' {
    const sets = this.hardSets();
    const reps = this.hardReps();
    const load = this.hardLoad();
    if (sets == null && reps == null && load == null) return null;
    if (sets == null || reps == null || load == null) {
      this.error.set('A hard session needs sets, reps, and load, or leave all three blank.');
      return 'invalid';
    }
    if (!this.trained()) {
      this.error.set('Sets, reps, and load are only for a day you trained.');
      return 'invalid';
    }
    return { sets, reps, load, loadUnit: this.hardUnit() };
  }

  private apply(res: CheckinResponse): void {
    this.view.set(res);
    this.floor.set(res.proteinFloor.grams);
    const checkin = res.checkin;
    if (!checkin) return;
    this.noSession.set(checkin.noSession);
    this.trained.set(checkin.trained);
    if ('current' in checkin.pain) {
      this.current.set({ ...checkin.pain.current });
    } else {
      this.before.set({ ...checkin.pain.before });
      this.after.set({ ...checkin.pain.after });
    }
    if (checkin.hardSession) {
      this.hardSets.set(checkin.hardSession.sets);
      this.hardReps.set(checkin.hardSession.reps);
      this.hardLoad.set(checkin.hardSession.load);
      this.hardUnit.set(checkin.hardSession.loadUnit);
      this.hardOpen.set(true);
    }
  }
}

function rewardLabel(reward: Record<string, number> | undefined): string {
  const parts = Object.entries(reward ?? {})
    .filter(([, amount]) => amount > 0)
    .map(([name, amount]) => `${name} +${amount}`);
  return parts.length ? parts.join(', ') : 'Quest XP';
}
