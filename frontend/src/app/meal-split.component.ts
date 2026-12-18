import { Component, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { environment } from '../environments/environment';

type MealWindow = {
  startDate: string;
  throughDate: string;
  clean: number;
  dirty: number;
  flexible: number;
  judged: number;
  cleanShare: number | null;
  dirtyShare: number | null;
};

type MealTarget = {
  mode: 'normal' | 'camp';
  cleanTargetPct: number | null;
  dirtyTargetPct: number | null;
  campTargetPending: boolean;
  label: string;
};

interface MealSplitResponse {
  success: boolean;
  anchorDate: string;
  week: MealWindow;
  month: MealWindow;
  target: MealTarget;
  settings: {
    campActive: boolean;
    campCleanTargetPct: number | null;
    available: boolean;
    message: string | null;
  };
  xpApplied: unknown[];
}

@Component({
  selector: 'app-meal-split',
  standalone: true,
  imports: [CommonModule],
  template: `
    <section class="ms-panel eso-panel" data-testid="meal-split">
      <h3 class="eso-panel-title">Clean / dirty</h3>
      <p class="ms-hint">
        Optional. One tap on a logged line marks that meal. Unmarked items are not counted.
        Flexible portions count as clean. No XP.
      </p>

      @if (loadError()) {
        <p class="ms-hint" data-testid="meal-split-error">The meal split is unavailable.</p>
      } @else if (split(); as view) {
        <div class="ms-week" data-testid="meal-split-week">
          <h4>This week</h4>
          <p class="ms-range" data-testid="week-range">{{ range(view.week) }}</p>
          <p data-testid="week-counts">{{ counts(view.week) }}</p>
          <p data-testid="week-share">{{ share(view.week) }}</p>
          <p class="ms-target" data-testid="week-target">Target {{ targetLabel(view) }}</p>
        </div>

        <div class="ms-month" data-testid="meal-split-month">
          <h4>This month</h4>
          <p class="ms-range">{{ range(view.month) }}</p>
          <p data-testid="month-counts">{{ counts(view.month) }}</p>
          <p data-testid="month-share">{{ share(view.month) }}</p>
          <p data-testid="month-target">Target {{ targetLabel(view) }}</p>
        </div>

        <p class="ms-hint" data-testid="flexible-rule">
          Flexible is shown on its own and counted as clean.
        </p>
        <p class="ms-hint" data-testid="meal-split-xp">xpApplied is empty. This split does not change XP.</p>

        @if (!view.settings.available) {
          <p class="ms-hint" data-testid="camp-unavailable">{{ view.settings.message }} Camp on this screen shows 90/10 and is not saved until that migration is applied.</p>
        }
        @if (campNotice()) {
          <p class="ms-hint" data-testid="camp-notice">{{ campNotice() }}</p>
        }
        <form class="ms-camp" data-testid="camp-form" (submit)="saveCamp($event)">
          <label>
            <input
              type="checkbox"
              data-testid="camp-active"
              [checked]="campActive()"
              (change)="onCampActive($event)">
            Camp
          </label>
          <label>
            Camp clean %
            <input
              type="number"
              min="1"
              max="99"
              step="0.01"
              data-testid="camp-target"
              [value]="campPctText()"
              placeholder="90"
              (input)="onCampPct($event)">
          </label>
          <button type="submit" data-testid="camp-save">Save camp setting</button>
        </form>
      }
    </section>
  `,
  styleUrl: './meal-split.component.scss',
})
export class MealSplitComponent implements OnInit {
  private readonly http = inject(HttpClient);

  readonly split = signal<MealSplitResponse | null>(null);
  readonly loadError = signal(false);
  readonly campActive = signal(false);
  readonly campPctText = signal('90');
  readonly campNotice = signal('');

  ngOnInit(): void {
    this.reload();
  }

  range(window: MealWindow): string {
    return `${window.startDate} – ${window.throughDate}`;
  }

  counts(window: MealWindow): string {
    return `Clean ${formatCount(window.clean)} · Dirty ${formatCount(window.dirty)} · Flexible ${formatCount(window.flexible)}`;
  }

  share(window: MealWindow): string {
    if (window.cleanShare == null || window.dirtyShare == null) return 'No judged meals yet.';
    return `${formatShare(window.cleanShare)} clean · ${formatShare(window.dirtyShare)} dirty`;
  }

  targetLabel(view: MealSplitResponse): string {
    if (!view.settings.available && this.campActive()) return '90/10 camp';
    return view.target.label;
  }

  onCampActive(event: Event): void {
    this.campActive.set((event.target as HTMLInputElement).checked);
  }

  onCampPct(event: Event): void {
    this.campPctText.set((event.target as HTMLInputElement).value);
  }

  saveCamp(event: Event): void {
    event.preventDefault();
    const view = this.split();
    if (view && !view.settings.available) {
      this.campNotice.set('Camp 90/10 is shown here and is not saved. Migration 023 has not been applied.');
      return;
    }
    const text = this.campPctText().trim();
    const campCleanTargetPct = text === '' ? 90 : Number(text);
    this.http.put<{ success: boolean }>(`${environment.apiUrl}/api/consume/meal-split/settings`, {
      campActive: this.campActive(),
      campCleanTargetPct,
    }).subscribe({
      next: () => this.reload(),
      error: () => this.campNotice.set('Camp 90/10 is shown here and is not saved. Migration 023 has not been applied.'),
    });
  }

  private reload(): void {
    this.http.get<MealSplitResponse>(`${environment.apiUrl}/api/consume/meal-split`).subscribe({
      next: (res) => {
        this.split.set(res);
        this.loadError.set(false);
        this.campActive.set(res.settings.campActive);
        this.campPctText.set(res.settings.campCleanTargetPct == null ? '90' : String(res.settings.campCleanTargetPct));
        this.campNotice.set('');
      },
      error: () => this.loadError.set(true),
    });
  }
}

function formatCount(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return Number.isInteger(value) ? String(value) : String(value);
}

function formatShare(share: number): string {
  const pct = Math.round(share * 1000) / 10;
  return `${Number.isInteger(pct) ? String(pct) : pct.toFixed(1)}%`;
}
