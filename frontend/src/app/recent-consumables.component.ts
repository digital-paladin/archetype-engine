import { Component, EventEmitter, OnDestroy, Output, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { environment } from '../environments/environment';
import { chicagoCivilDate } from './chicago-date';

const TOAST_MS = 5000;

export interface RecentConsumable {
  itemName: string;
  portion: string | null;
  serving: string | null;
  calories: number;
  protein: number;
  carbs: number | null;
  fat: number | null;
  waterOz: number;
  caffeine: number;
  caffeineMg: number;
  addedSugarG: number;
  totalSugarG: number | null;
  notes: string | null;
  lastConsumedAt: string;
  timesLogged: number;
  entryId: string | null;
  date: string;
  alcohol: { volumeOz: number; abvPercent: number } | null;
  supplements: Array<{ key: string; amount: number; unit?: string }>;
  dietFlags: string[];
}

interface EffectApplied {
  name: string;
  dose?: string;
}

interface RelogResponse {
  success: boolean;
  idempotentReplay?: boolean;
  entry: { id: string; itemName: string; clientDate?: string };
  effectsApplied: EffectApplied[];
  hydration: { addedOz: number; ounces: number; goalOz: number; percent: number };
  protein: { addedGrams: number; grams: number; goalGrams: number; percent: number };
}

interface ToastState {
  summary: string;
  pop: string;
  entryId: string | null;
  date: string;
}

@Component({
  selector: 'app-recent-consumables',
  standalone: true,
  imports: [CommonModule],
  template: `
    <section class="rc-panel" data-testid="recent-consumables" aria-labelledby="recent-consumables-title">
      <h4 id="recent-consumables-title" class="rc-title">Recent</h4>
      <p class="rc-hint">Foods, drinks, and supplements you have logged. Log again copies the last portion.</p>

      @if (loadError()) {
        <p class="rc-empty" data-testid="recent-error">Recent items are unavailable.</p>
      } @else if (loading()) {
        <p class="rc-empty" data-testid="recent-loading">Loading recent items.</p>
      } @else if (items().length === 0) {
        <p class="rc-empty" data-testid="recent-empty">No recent foods, drinks, or supplements.</p>
      } @else {
        <ul class="rc-list">
          @for (item of items(); track item.itemName) {
            <li class="rc-item" data-testid="recent-item">
              <span class="rc-name">{{ item.itemName }}</span>
              <span class="rc-meta" data-testid="recent-meta">{{ itemMeta(item) }}</span>
              <button
                type="button"
                data-testid="recent-log-again"
                [disabled]="isPending(item.itemName)"
                (click)="logAgain(item)">
                Log again
              </button>
              <button
                type="button"
                data-testid="recent-pin"
                [disabled]="isPending(item.itemName)"
                (click)="pin(item)">
                Pin to quick slots
              </button>
            </li>
          }
        </ul>
      }

      @if (toast(); as note) {
        <div
          class="rc-toast"
          [class.rc-motion]="!reducedMotion()"
          role="status"
          data-testid="recent-toast">
          <span class="rc-pop" [class.rc-motion]="!reducedMotion()" data-testid="recent-pop">{{ note.pop }}</span>
          <p class="rc-toast-line">{{ note.summary }}</p>
          @if (note.entryId) {
            <button type="button" data-testid="recent-undo" (click)="undo(note)">Undo</button>
          }
        </div>
      }
    </section>
  `,
  styleUrl: './recent-consumables.component.scss',
})
export class RecentConsumablesComponent implements OnDestroy {
  private readonly http = inject(HttpClient);
  private toastTimer: ReturnType<typeof setTimeout> | null = null;

  @Output() changed = new EventEmitter<void>();

  readonly items = signal<RecentConsumable[]>([]);
  readonly loading = signal(true);
  readonly loadError = signal(false);
  readonly toast = signal<ToastState | null>(null);
  readonly pending = signal<ReadonlySet<string>>(new Set());

  constructor() {
    this.refresh();
  }

  ngOnDestroy(): void {
    if (this.toastTimer) clearTimeout(this.toastTimer);
  }

  isPending(name: string): boolean {
    return this.pending().has(name);
  }

  reducedMotion(): boolean {
    return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  itemMeta(item: RecentConsumable): string {
    const bits: string[] = [];
    const portion = item.portion || item.serving;
    if (portion) bits.push(portion);
    if (item.waterOz > 0) bits.push(`${formatNum(item.waterOz)} oz`);
    if (item.protein > 0) bits.push(`${formatNum(item.protein)}g protein`);
    if (item.calories > 0) bits.push(`${formatNum(item.calories)} kcal`);
    if (item.caffeine > 0) bits.push(`${formatNum(item.caffeine)} mg caffeine`);
    if (item.addedSugarG > 0) bits.push(`${formatNum(item.addedSugarG)}g added sugar`);
    if (item.carbs != null && item.carbs > 0) bits.push(`${formatNum(item.carbs)}g carbs`);
    if (item.fat != null && item.fat > 0) bits.push(`${formatNum(item.fat)}g fat`);
    bits.push(item.timesLogged === 1 ? 'logged 1 time' : `logged ${item.timesLogged} times`);
    return bits.join(' · ');
  }

  logAgain(item: RecentConsumable): void {
    if (this.pending().has(item.itemName)) return;
    this.markPending(item.itemName);
    const date = this.today();
    this.http.post<RelogResponse>(`${environment.apiUrl}/api/consume/recent/relog`, {
      itemName: item.itemName,
      idempotencyKey: newKey(),
      clientDate: date,
    }).subscribe({
      next: (res) => {
        this.clearPending(item.itemName);
        this.showToast(toastFrom(res, date));
        this.changed.emit();
        this.refresh();
      },
      error: () => {
        this.clearPending(item.itemName);
        this.showToast({ summary: "Couldn't log that again.", pop: '', entryId: null, date });
      },
    });
  }

  undo(note: ToastState): void {
    if (!note.entryId) return;
    this.http.post(`${environment.apiUrl}/api/consume/${note.entryId}/void`, { date: note.date }).subscribe({
      next: () => {
        this.toast.set(null);
        if (this.toastTimer) clearTimeout(this.toastTimer);
        this.changed.emit();
        this.refresh();
      },
      error: () => {
        this.showToast({ summary: "Couldn't undo that.", pop: '', entryId: null, date: note.date });
      },
    });
  }

  pin(item: RecentConsumable): void {
    if (this.pending().has(item.itemName)) return;
    this.markPending(item.itemName);
    const body: {
      label: string;
      pinned: boolean;
      entryId?: string;
      date?: string;
      payload?: Record<string, unknown>;
    } = {
      label: item.itemName,
      pinned: true,
    };
    if (item.entryId && item.date) {
      body.entryId = item.entryId;
      body.date = item.date;
    } else {
      body.payload = {
        itemName: item.itemName,
        protein: item.protein,
        calories: item.calories,
        waterOz: item.waterOz,
        caffeineMg: item.caffeineMg ?? item.caffeine,
        addedSugarG: item.addedSugarG,
        totalSugarG: item.totalSugarG,
        notes: item.notes,
        alcohol: item.alcohol,
        supplements: item.supplements ?? [],
        ingredientFlags: (item.dietFlags ?? []).filter(flag => /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(flag)),
      };
    }
    this.http.post(`${environment.apiUrl}/api/consume/templates`, body).subscribe({
      next: () => {
        this.clearPending(item.itemName);
        this.showToast({ summary: 'Pinned to quick slots.', pop: 'Pinned', entryId: null, date: this.today() });
        this.changed.emit();
      },
      error: () => {
        this.clearPending(item.itemName);
        this.showToast({ summary: "Couldn't pin that.", pop: '', entryId: null, date: this.today() });
      },
    });
  }

  private refresh(): void {
    this.http.get<{ success?: boolean; items?: RecentConsumable[] }>(
      `${environment.apiUrl}/api/consume/recent?limit=20`,
    ).subscribe({
      next: (res) => {
        this.loading.set(false);
        if (res.success === false) {
          this.loadError.set(true);
          this.items.set([]);
          return;
        }
        this.loadError.set(false);
        this.items.set(res.items ?? []);
      },
      error: () => {
        this.loading.set(false);
        this.loadError.set(true);
      },
    });
  }

  private markPending(name: string): void {
    this.pending.set(new Set(this.pending()).add(name));
  }

  private clearPending(name: string): void {
    const next = new Set(this.pending());
    next.delete(name);
    this.pending.set(next);
  }

  private showToast(note: ToastState): void {
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toast.set(note);
    this.toastTimer = setTimeout(() => this.toast.set(null), TOAST_MS);
  }

  private today(): string {
    return chicagoCivilDate();
  }
}

function newKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `relog-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function formatNum(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

function toastFrom(res: RelogResponse, date: string): ToastState {
  const bits: string[] = [];
  if (res.hydration.addedOz > 0) bits.push(`+${formatNum(res.hydration.addedOz)} oz`);
  bits.push(`Hydration ${res.hydration.percent}%`);
  bits.push(`Protein ${res.protein.percent}%`);
  const effects = (res.effectsApplied ?? []).map(effect => effect.name).filter(Boolean);
  if (effects.length > 0) bits.push(effects.join(', '));
  const pop = res.hydration.addedOz > 0
    ? `+${formatNum(res.hydration.addedOz)}`
    : res.protein.addedGrams > 0
      ? `+${formatNum(res.protein.addedGrams)}g`
      : effects[0] ?? '';
  return {
    summary: bits.join(' · '),
    pop,
    entryId: res.entry?.id ?? null,
    date: res.entry?.clientDate ?? date,
  };
}
