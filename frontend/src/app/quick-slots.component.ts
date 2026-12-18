import { Component, OnDestroy, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { environment } from '../environments/environment';
import { chicagoCivilDate } from './chicago-date';
import { RecentConsumablesComponent } from './recent-consumables.component';

const SLOT_LIMIT = 8;
const LONG_PRESS_MS = 550;
const TOAST_MS = 5000;

interface IngredientPayload {
  itemName: string;
  protein: number;
  calories: number;
  waterOz: number;
  caffeineMg: number;
  addedSugarG: number;
  ingredientFlags: string[];
}

export interface QuickSlotTemplate {
  id: string;
  label: string;
  icon: string;
  pinned: boolean;
  useCount: number;
  payload: IngredientPayload;
}

type MealQuality = 'clean' | 'dirty' | 'flexible';

interface PlateItem {
  name: string;
  quality: MealQuality | null;
  share: number | null;
}

interface ConsumptionEntry {
  id: string;
  itemName: string;
  protein: number;
  calories: number;
  waterOz: number;
  consumedAt: string;
  mealQuality?: MealQuality | null;
  mealShare?: number | null;
  mealItems?: PlateItem[];
  mealQualitySuggestion?: 'dirty' | null;
}

const SHARE_CHOICES: ReadonlyArray<{ share: number; label: string }> = [
  { share: 1, label: '1' },
  { share: 0.5, label: '1/2' },
  { share: 0.33, label: '1/3' },
  { share: 0.25, label: '1/4' },
  { share: 0.2, label: '1/5' },
  { share: 0.1, label: '1/10' },
];

interface EffectApplied {
  name: string;
  dose?: string;
}

interface ConsumeResponse {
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
  selector: 'app-quick-slots',
  standalone: true,
  imports: [CommonModule, RecentConsumablesComponent],
  template: `
    <section class="qs-panel eso-panel" data-testid="quick-slots">
      <h3 class="eso-panel-title">Quick slots</h3>
      <p class="qs-hint">One tap logs a saved portion. Hold a slot, or use Options, for half, double, edit, or unpin. Marking a logged line clean, dirty, or flexible is optional.</p>

      @if (loadError()) {
        <p class="qs-empty" data-testid="quick-slots-error">Quick slots are unavailable.</p>
      } @else if (templates().length === 0) {
        <p class="qs-empty" data-testid="quick-slots-empty">No quick slots yet. Save one from a logged entry below.</p>
      } @else {
        <div class="qs-row" data-testid="quick-slot-row">
          @for (slot of visibleSlots(); track slot.id) {
            <div class="qs-slot">
              <button
                type="button"
                class="qs-tile"
                [class.is-pinned]="slot.pinned"
                [disabled]="isPending(slot.id)"
                [attr.data-testid]="'quick-slot'"
                [attr.data-slot-id]="slot.id"
                (click)="onTileClick(slot)"
                (pointerdown)="onPointerDown(slot.id, $event)"
                (pointerup)="onPointerUp()"
                (pointercancel)="onPointerUp()"
                (pointerleave)="onPointerUp()"
                (contextmenu)="onContextMenu(slot.id, $event)">
                <span class="qs-icon" aria-hidden="true">{{ slot.icon }}</span>
                <span class="qs-label">{{ slot.label }}</span>
              </button>
              <button
                type="button"
                class="qs-more"
                [attr.aria-label]="'Options for ' + slot.label"
                [attr.aria-expanded]="menuId() === slot.id"
                aria-haspopup="menu"
                [attr.data-testid]="'quick-slot-options'"
                (click)="toggleMenu(slot.id)">
                Options
              </button>
              @if (menuId() === slot.id) {
                <div class="qs-menu" role="menu" data-testid="quick-slot-menu">
                  <button type="button" role="menuitem" data-testid="portion-half" (click)="log(slot, 0.5)">Half · ×0.5</button>
                  <button type="button" role="menuitem" data-testid="portion-one" (click)="log(slot, 1)">One · ×1</button>
                  <button type="button" role="menuitem" data-testid="portion-double" (click)="log(slot, 2)">Double · ×2</button>
                  <button type="button" role="menuitem" data-testid="slot-edit" (click)="startEdit(slot)">Edit</button>
                  @if (slot.pinned) {
                    <button type="button" role="menuitem" data-testid="slot-unpin" (click)="setPinned(slot, false)">Unpin</button>
                  } @else {
                    <button type="button" role="menuitem" data-testid="slot-pin" (click)="setPinned(slot, true)">Pin</button>
                  }
                </div>
              }
            </div>
          }
        </div>
      }

      @if (editing(); as edit) {
        <form class="qs-edit" data-testid="quick-slot-edit" (submit)="saveEdit($event)">
          <label>Label <input name="label" [value]="edit.label" (input)="onEditLabel($event)" maxlength="80"></label>
          <label>Icon <input name="icon" [value]="edit.icon" (input)="onEditIcon($event)" maxlength="16"></label>
          <button type="submit">Save slot</button>
          <button type="button" (click)="cancelEdit()">Cancel</button>
        </form>
      }

      <app-recent-consumables (changed)="reloadFromRecent()"></app-recent-consumables>

      <div class="qs-log" data-testid="consumption-log">
        <h4 class="qs-log-title">Consumption log</h4>
        @if (entries().length === 0) {
          <p class="qs-empty">Nothing logged yet today.</p>
        } @else {
          <ul>
            @for (entry of entries(); track entry.id) {
              <li class="qs-entry" [attr.data-entry-id]="entry.id">
                <span class="qs-entry-name">{{ entry.itemName }}</span>
                <span class="qs-entry-meta">{{ entryMeta(entry) }}</span>
                <span class="qs-quality" role="group" [attr.aria-label]="'Meal mark for ' + entry.itemName">
                  <button type="button" data-testid="meal-clean" [class.is-on]="entry.mealQuality === 'clean'" [attr.aria-pressed]="entry.mealQuality === 'clean'" (click)="mark(entry, 'clean')">Clean</button>
                  <button type="button" data-testid="meal-dirty" [class.is-on]="entry.mealQuality === 'dirty'" [attr.aria-pressed]="entry.mealQuality === 'dirty'" (click)="mark(entry, 'dirty')">Dirty</button>
                  <button type="button" data-testid="meal-flexible" [class.is-on]="entry.mealQuality === 'flexible'" [attr.aria-pressed]="entry.mealQuality === 'flexible'" (click)="mark(entry, 'flexible')">Flexible</button>
                </span>
                @if (entry.mealQuality) {
                  <span class="qs-quality" role="group" [attr.aria-label]="'Share of ' + entry.itemName">
                    @for (choice of shareChoices; track choice.share) {
                      <button type="button" data-testid="meal-share" [attr.data-share]="choice.share" [class.is-on]="entry.mealShare === choice.share" (click)="setShare(entry, choice.share)">{{ choice.label }}</button>
                    }
                  </span>
                }
                <button type="button" data-testid="meal-items-toggle" (click)="toggleItems(entry.id)">Items</button>
                @if (itemsOpen() === entry.id) {
                  <ul data-testid="plate-items">
                    @for (item of entry.mealItems ?? []; track $index) {
                      <li data-testid="plate-item">{{ item.name }} · {{ item.quality ?? 'unmarked' }} · {{ item.share ?? '—' }}</li>
                    }
                  </ul>
                  <form data-testid="plate-item-form" (submit)="addPlateItem(entry, $event)">
                    <input name="name" data-testid="plate-item-name" placeholder="Item on this plate" maxlength="80">
                    <select name="quality" data-testid="plate-item-quality">
                      <option value="">Unmarked</option>
                      <option value="clean">Clean</option>
                      <option value="dirty">Dirty</option>
                      <option value="flexible">Flexible</option>
                    </select>
                    <input name="share" data-testid="plate-item-share" type="number" min="0.0001" max="1" step="0.01" value="0.25">
                    <button type="submit">Add item</button>
                  </form>
                }
                @if (entry.mealQualitySuggestion === 'dirty' && entry.mealQuality !== 'dirty') {
                  <span class="qs-entry-meta" data-testid="meal-suggestion">Flags suggest dirty. Your tap wins.</span>
                }
                <button type="button" data-testid="save-quick-slot" (click)="saveEntry(entry)">Save as quick slot</button>
              </li>
            }
          </ul>
        }
      </div>

      @if (toast(); as note) {
        <div
          class="qs-toast"
          [class.qs-motion]="!reducedMotion()"
          role="status"
          data-testid="quick-slot-toast">
          <span class="qs-pop" [class.qs-motion]="!reducedMotion()" data-testid="quick-slot-pop">{{ note.pop }}</span>
          <p class="qs-toast-line">{{ note.summary }}</p>
          @if (note.entryId) {
            <button type="button" data-testid="quick-slot-undo" (click)="undo(note)">Undo</button>
          }
        </div>
      }
    </section>
  `,
  styleUrl: './quick-slots.component.scss',
})
export class QuickSlotsComponent implements OnDestroy {
  private readonly http = inject(HttpClient);
  private pressTimer: ReturnType<typeof setTimeout> | null = null;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private suppressClick = false;

  readonly templates = signal<QuickSlotTemplate[]>([]);
  readonly entries = signal<ConsumptionEntry[]>([]);
  readonly menuId = signal<string | null>(null);
  readonly editing = signal<{ id: string; label: string; icon: string } | null>(null);
  readonly toast = signal<ToastState | null>(null);
  readonly loadError = signal(false);
  readonly pending = signal<ReadonlySet<string>>(new Set());
  readonly itemsOpen = signal<string | null>(null);
  readonly shareChoices = SHARE_CHOICES;

  visibleSlots(): QuickSlotTemplate[] {
    return this.templates().slice(0, SLOT_LIMIT);
  }

  isPending(id: string): boolean {
    return this.pending().has(id);
  }

  reducedMotion(): boolean {
    return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  ngOnDestroy(): void {
    this.onPointerUp();
    if (this.toastTimer) clearTimeout(this.toastTimer);
  }

  constructor() {
    this.refresh();
  }

  onTileClick(slot: QuickSlotTemplate): void {
    if (this.suppressClick) {
      this.suppressClick = false;
      return;
    }
    this.log(slot, 1);
  }

  onPointerDown(id: string, event: PointerEvent): void {
    if (event.button !== undefined && event.button !== 0) return;
    this.onPointerUp();
    this.pressTimer = setTimeout(() => {
      this.suppressClick = true;
      this.menuId.set(id);
    }, LONG_PRESS_MS);
  }

  onPointerUp(): void {
    if (this.pressTimer) clearTimeout(this.pressTimer);
    this.pressTimer = null;
  }

  onContextMenu(id: string, event: Event): void {
    event.preventDefault();
    this.menuId.set(id);
  }

  toggleMenu(id: string): void {
    this.menuId.set(this.menuId() === id ? null : id);
  }

  log(slot: QuickSlotTemplate, portion: number): void {
    if (this.pending().has(slot.id)) return;
    this.menuId.set(null);
    this.pending.set(new Set(this.pending()).add(slot.id));
    const date = this.today();
    this.http.post<ConsumeResponse>(`${environment.apiUrl}/api/consume/templates/${slot.id}/consume`, {
      idempotencyKey: newKey(),
      portionMultiplier: portion,
      consumedAt: new Date().toISOString(),
      clientDate: date,
    }).subscribe({
      next: (res) => {
        this.clearPending(slot.id);
        this.showToast(toastFrom(res, date));
        this.refresh();
      },
      error: () => {
        this.clearPending(slot.id);
        this.showToast({ summary: "Couldn't log that.", pop: '', entryId: null, date });
      },
    });
  }

  undo(note: ToastState): void {
    if (!note.entryId) return;
    this.http.post(`${environment.apiUrl}/api/consume/${note.entryId}/void`, { date: note.date }).subscribe({
      next: () => {
        this.toast.set(null);
        if (this.toastTimer) clearTimeout(this.toastTimer);
        this.refresh();
      },
      error: () => {
        this.showToast({ summary: "Couldn't undo that.", pop: '', entryId: null, date: note.date });
      },
    });
  }

  startEdit(slot: QuickSlotTemplate): void {
    this.menuId.set(null);
    this.editing.set({ id: slot.id, label: slot.label, icon: slot.icon });
  }

  onEditLabel(event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    const current = this.editing();
    if (current) this.editing.set({ ...current, label: value });
  }

  onEditIcon(event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    const current = this.editing();
    if (current) this.editing.set({ ...current, icon: value });
  }

  cancelEdit(): void {
    this.editing.set(null);
  }

  saveEdit(event: Event): void {
    event.preventDefault();
    const edit = this.editing();
    if (!edit) return;
    this.http.patch(`${environment.apiUrl}/api/consume/templates/${edit.id}`, {
      label: edit.label.trim(),
      icon: edit.icon.trim(),
    }).subscribe({
      next: () => {
        this.editing.set(null);
        this.refresh();
      },
      error: () => this.showToast({ summary: "Couldn't save that slot.", pop: '', entryId: null, date: this.today() }),
    });
  }

  setPinned(slot: QuickSlotTemplate, pinned: boolean): void {
    this.menuId.set(null);
    this.http.patch(`${environment.apiUrl}/api/consume/templates/${slot.id}`, { pinned }).subscribe({
      next: () => this.refresh(),
      error: () => this.showToast({ summary: "Couldn't update that slot.", pop: '', entryId: null, date: this.today() }),
    });
  }

  saveEntry(entry: ConsumptionEntry): void {
    this.http.post(`${environment.apiUrl}/api/consume/templates`, {
      entryId: entry.id,
      date: this.today(),
      label: entry.itemName,
    }).subscribe({
      next: () => this.refresh(),
      error: () => this.showToast({ summary: "Couldn't save that slot.", pop: '', entryId: null, date: this.today() }),
    });
  }

  mark(entry: ConsumptionEntry, quality: MealQuality): void {
    const clearing = entry.mealQuality === quality;
    this.http.patch(`${environment.apiUrl}/api/consume/${entry.id}`, {
      date: this.today(),
      mealQuality: clearing ? null : quality,
      ...(clearing ? {} : { mealShare: entry.mealShare ?? 1 }),
    }).subscribe({
      next: () => this.refresh(),
      error: () => this.showToast({ summary: "Couldn't mark that meal.", pop: '', entryId: null, date: this.today() }),
    });
  }

  setShare(entry: ConsumptionEntry, share: number): void {
    if (!entry.mealQuality) return;
    this.http.patch(`${environment.apiUrl}/api/consume/${entry.id}`, {
      date: this.today(),
      mealQuality: entry.mealQuality,
      mealShare: share,
    }).subscribe({
      next: () => this.refresh(),
      error: () => this.showToast({ summary: "Couldn't mark that meal.", pop: '', entryId: null, date: this.today() }),
    });
  }

  toggleItems(id: string): void {
    this.itemsOpen.set(this.itemsOpen() === id ? null : id);
  }

  addPlateItem(entry: ConsumptionEntry, event: Event): void {
    event.preventDefault();
    const form = event.target as HTMLFormElement;
    const data = new FormData(form);
    const name = String(data.get('name') ?? '').trim();
    if (!name) return;
    const qualityRaw = String(data.get('quality') ?? '');
    const quality = qualityRaw === 'clean' || qualityRaw === 'dirty' || qualityRaw === 'flexible' ? qualityRaw : null;
    const share = quality ? Number(data.get('share')) : null;
    const mealItems = [...(entry.mealItems ?? []), { name, quality, share }];
    this.http.patch(`${environment.apiUrl}/api/consume/${entry.id}`, {
      date: this.today(),
      mealQuality: null,
      mealItems,
    }).subscribe({
      next: () => this.refresh(),
      error: () => this.showToast({ summary: "Couldn't mark that item.", pop: '', entryId: null, date: this.today() }),
    });
  }

  entryMeta(entry: ConsumptionEntry): string {
    const bits = [];
    if (entry.waterOz > 0) bits.push(`${formatNum(entry.waterOz)} oz`);
    if (entry.protein > 0) bits.push(`${formatNum(entry.protein)}g protein`);
    if (entry.calories > 0) bits.push(`${formatNum(entry.calories)} kcal`);
    if (entry.mealQuality) {
      const share = entry.mealShare ?? 1;
      bits.push(share === 1 ? entry.mealQuality : `${entry.mealQuality} · ${share}`);
    }
    const marked = (entry.mealItems ?? []).filter(item => item.quality);
    if (marked.length > 0) bits.push(`${marked.length} item${marked.length === 1 ? '' : 's'}`);
    return bits.join(' · ');
  }

  reloadFromRecent(): void {
    this.refresh();
  }

  private refresh(): void {
    const date = this.today();
    this.http.get<{ success: boolean; templates?: QuickSlotTemplate[] }>(
      `${environment.apiUrl}/api/consume/templates`,
    ).subscribe({
      next: (res) => {
        this.templates.set(res.templates ?? []);
        this.loadError.set(false);
      },
      error: () => this.loadError.set(true),
    });
    this.http.get<{ entries?: ConsumptionEntry[] }>(
      `${environment.apiUrl}/api/consume?date=${date}`,
    ).subscribe({
      next: (res) => this.entries.set(res.entries ?? []),
      error: () => this.entries.set([]),
    });
  }

  private clearPending(id: string): void {
    const next = new Set(this.pending());
    next.delete(id);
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
  return `tap-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function formatNum(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

function toastFrom(res: ConsumeResponse, date: string): ToastState {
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
