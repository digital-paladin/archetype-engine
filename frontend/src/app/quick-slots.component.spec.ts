import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { QuickSlotsComponent } from './quick-slots.component';
import { environment } from '../environments/environment';

const TEMPLATES = `${environment.apiUrl}/api/consume/templates`;

function slot() {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    label: 'Test fluid',
    icon: '💧',
    pinned: true,
    useCount: 2,
    payload: {
      itemName: 'Test fluid',
      protein: 0,
      calories: 0,
      waterOz: 16,
      caffeineMg: 0,
      addedSugarG: 0,
      ingredientFlags: [] as string[],
    },
  };
}

function entry() {
  return {
    id: 'entry-1',
    itemName: 'Test fluid',
    protein: 0,
    calories: 0,
    waterOz: 16,
    consumedAt: '2026-12-05T18:00:00.000Z',
    mealQuality: null as 'clean' | 'dirty' | 'flexible' | null,
    mealShare: null as number | null,
    mealItems: [] as Array<{ name: string; quality: 'clean' | 'dirty' | 'flexible' | null; share: number | null }>,
    mealQualitySuggestion: null as 'dirty' | null,
  };
}

function consumeBody() {
  return {
    success: true,
    idempotentReplay: false,
    entry: { id: 'logged-1', itemName: 'Test fluid', clientDate: '2026-12-05' },
    effectsApplied: [{ name: 'Hydrated', dose: '62 oz' }],
    hydration: { addedOz: 16, ounces: 62, goalOz: 100, percent: 62 },
    protein: { addedGrams: 0, grams: 104, goalGrams: 130, percent: 80 },
    portion: { multiplier: 1, calories: 0 },
  };
}

describe('QuickSlotsComponent', () => {
  let fixture: ComponentFixture<QuickSlotsComponent>;
  let httpMock: HttpTestingController;

  function installMotion(reduced: boolean): void {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: (query: string) => ({
        matches: reduced && query.includes('reduce'),
        media: query,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }),
    });
  }

  function flushGets(): void {
    const pending = httpMock.match(req => req.method === 'GET');
    for (const req of pending) {
      if (req.request.url.includes('/recent')) req.flush({ success: true, limit: 20, items: [] });
      else if (req.request.url.includes('/templates')) req.flush({ success: true, templates: [slot()] });
      else req.flush({ success: true, date: '2026-12-05', entries: [entry()], proteinGrams: 0, mealCount: 0, hydrationOz: 16 });
    }
    fixture.detectChanges();
  }

  beforeEach(async () => {
    installMotion(false);
    await TestBed.configureTestingModule({
      imports: [QuickSlotsComponent],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
    httpMock = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(QuickSlotsComponent);
    fixture.detectChanges();
    flushGets();
  });

  afterEach(() => {
    fixture.destroy();
    httpMock.verify();
  });

  it('logs on one tap and shows a reward toast that can be undone', () => {
    const root: HTMLElement = fixture.nativeElement;
    const tile = root.querySelector('[data-testid="quick-slot"]') as HTMLButtonElement;
    tile.click();
    const posted = httpMock.expectOne(req => req.method === 'POST' && req.url.includes('/consume'));
    expect(posted.request.body.portionMultiplier).toBe(1);
    expect(posted.request.body.mealQuality).toBeUndefined();
    expect(posted.request.body.idempotencyKey).toEqual(expect.any(String));
    posted.flush(consumeBody());
    flushGets();

    const toast = root.querySelector('[data-testid="quick-slot-toast"]');
    expect(toast?.textContent).toContain('+16 oz');
    expect(toast?.textContent).toContain('Hydration 62%');
    expect(toast?.textContent).toContain('Protein 80%');
    expect(toast?.textContent).toContain('Hydrated');
    expect(toast?.classList.contains('qs-motion')).toBe(true);
    expect(root.querySelector('[data-testid="quick-slot-pop"]')?.textContent).toContain('+16');

    const undo = root.querySelector('[data-testid="quick-slot-undo"]') as HTMLButtonElement;
    undo.click();
    const voided = httpMock.expectOne(req => req.method === 'POST' && req.url.endsWith('/void'));
    expect(voided.request.url).toContain('/api/consume/logged-1/void');
    voided.flush({ success: true, voided: true });
    flushGets();
    expect(root.querySelector('[data-testid="quick-slot-toast"]')).toBeNull();
  });

  it('ignores a second tap while the first log is still in flight', () => {
    const tile = fixture.nativeElement.querySelector('[data-testid="quick-slot"]') as HTMLButtonElement;
    tile.click();
    tile.click();
    const posts = httpMock.match(req => req.method === 'POST');
    expect(posts).toHaveLength(1);
    posts[0].flush(consumeBody());
    flushGets();
  });

  it('offers half, one, and double from the keyboard menu', () => {
    const root: HTMLElement = fixture.nativeElement;
    const options = root.querySelector('[data-testid="quick-slot-options"]') as HTMLButtonElement;
    expect(options.getAttribute('aria-haspopup')).toBe('menu');
    options.click();
    fixture.detectChanges();
    expect(root.querySelector('[data-testid="quick-slot-menu"]')).toBeTruthy();
    (root.querySelector('[data-testid="portion-double"]') as HTMLButtonElement).click();
    const posted = httpMock.expectOne(req => req.method === 'POST' && req.url.includes('/consume'));
    expect(posted.request.body.portionMultiplier).toBe(2);
    posted.flush({ ...consumeBody(), portion: { multiplier: 2, calories: 0 }, hydration: { ...consumeBody().hydration, addedOz: 32 } });
    flushGets();
  });

  it('opens the same menu on a long press without logging', () => {
    vi.useFakeTimers();
    try {
      const tile = fixture.nativeElement.querySelector('[data-testid="quick-slot"]') as HTMLButtonElement;
      tile.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
      vi.advanceTimersByTime(560);
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('[data-testid="quick-slot-menu"]')).toBeTruthy();
      tile.click();
      expect(httpMock.match(req => req.method === 'POST')).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('mounts the recent consumables section in the logging panel', () => {
    expect(fixture.nativeElement.querySelector('[data-testid="recent-consumables"]')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('[data-testid="recent-empty"]')?.textContent)
      .toContain('No recent foods, drinks, or supplements.');
  });

  function flushLog(logged: ReturnType<typeof entry> = entry()): void {
    const pending = httpMock.match(req => req.method === 'GET');
    for (const req of pending) {
      if (req.request.url.includes('/recent')) req.flush({ success: true, limit: 20, items: [] });
      else if (req.request.url.includes('/templates')) req.flush({ success: true, templates: [slot()] });
      else req.flush({ success: true, date: '2026-12-05', entries: [logged], proteinGrams: 0, mealCount: 0, hydrationOz: 16 });
    }
    fixture.detectChanges();
  }

  it('marks a logged line dirty in one tap and can set a fine share', () => {
    const root: HTMLElement = fixture.nativeElement;
    (root.querySelector('[data-testid="meal-dirty"]') as HTMLButtonElement).click();
    const patched = httpMock.expectOne(req => req.method === 'PATCH' && req.url.includes('/api/consume/entry-1'));
    expect(patched.request.body.mealQuality).toBe('dirty');
    expect(patched.request.body.mealShare).toBe(1);
    expect(patched.request.body.xp).toBeUndefined();
    patched.flush({ success: true, entry: { ...entry(), mealQuality: 'dirty', mealShare: 1 } });
    const dirty = { ...entry(), mealQuality: 'dirty' as const, mealShare: 1 };
    flushLog(dirty);

    (root.querySelector('[data-share="0.25"]') as HTMLButtonElement).click();
    const quarter = httpMock.expectOne(req => req.method === 'PATCH' && req.url.includes('/api/consume/entry-1'));
    expect(quarter.request.body).toMatchObject({ mealQuality: 'dirty', mealShare: 0.25 });
    quarter.flush({ success: true, entry: { ...entry(), mealQuality: 'dirty', mealShare: 0.25 } });
    flushLog({ ...entry(), mealQuality: 'dirty', mealShare: 0.25 });
    expect(root.querySelector('[data-testid="consumption-log"]')?.textContent).toContain('dirty · 0.25');
  });

  it('adds an item mark on a single logged line', () => {
    const root: HTMLElement = fixture.nativeElement;
    (root.querySelector('[data-testid="meal-items-toggle"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    const form = root.querySelector('[data-testid="plate-item-form"]') as HTMLFormElement;
    (form.querySelector('[data-testid="plate-item-name"]') as HTMLInputElement).value = 'rice';
    (form.querySelector('[data-testid="plate-item-quality"]') as HTMLSelectElement).value = 'flexible';
    (form.querySelector('[data-testid="plate-item-share"]') as HTMLInputElement).value = '0.3';
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    const patched = httpMock.expectOne(req => req.method === 'PATCH' && req.url.includes('/api/consume/entry-1'));
    expect(patched.request.body.mealQuality).toBeNull();
    expect(patched.request.body.mealItems).toEqual([{ name: 'rice', quality: 'flexible', share: 0.3 }]);
    patched.flush({ success: true });
    flushLog();
  });

  it('shows a dirty suggestion without selecting it', () => {
    fixture.componentInstance.entries.set([{
      ...entry(),
      itemName: 'French fries',
      mealQualitySuggestion: 'dirty',
    }]);
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelector('[data-testid="meal-suggestion"]')?.textContent).toContain('Flags suggest dirty');
    expect(root.querySelector('[data-testid="meal-dirty"]')?.getAttribute('aria-pressed')).toBe('false');
  });

  it('saves a logged entry as a quick slot', () => {
    const save = fixture.nativeElement.querySelector('[data-testid="save-quick-slot"]') as HTMLButtonElement;
    expect(fixture.nativeElement.querySelector('[data-testid="consumption-log"]')).toBeTruthy();
    save.click();
    const posted = httpMock.expectOne(req => req.method === 'POST' && req.url === TEMPLATES);
    expect(posted.request.body.entryId).toBe('entry-1');
    expect(posted.request.body.label).toBe('Test fluid');
    posted.flush({ success: true, template: slot() });
    flushGets();
  });

  it('keeps the reward toast still when reduced motion is requested', () => {
    installMotion(true);
    const tile = fixture.nativeElement.querySelector('[data-testid="quick-slot"]') as HTMLButtonElement;
    tile.click();
    httpMock.expectOne(req => req.method === 'POST' && req.url.includes('/consume')).flush(consumeBody());
    flushGets();
    const toast = fixture.nativeElement.querySelector('[data-testid="quick-slot-toast"]') as HTMLElement;
    expect(toast.classList.contains('qs-motion')).toBe(false);
    expect(toast.querySelector('[data-testid="quick-slot-pop"]')?.classList.contains('qs-motion')).toBe(false);
  });
});
