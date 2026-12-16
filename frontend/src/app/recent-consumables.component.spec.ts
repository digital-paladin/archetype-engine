import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { RecentConsumablesComponent } from './recent-consumables.component';
import { environment } from '../environments/environment';

const RECENT = `${environment.apiUrl}/api/consume/recent?limit=20`;
const TEMPLATES = `${environment.apiUrl}/api/consume/templates`;

function brew() {
  return {
    itemName: 'Test brew',
    portion: '8 oz',
    serving: null,
    calories: 5,
    protein: 0,
    carbs: null,
    fat: null,
    waterOz: 8,
    caffeine: 95,
    caffeineMg: 95,
    addedSugarG: 10,
    totalSugarG: 10,
    notes: null,
    lastConsumedAt: '2026-12-05T15:00:00.000Z',
    timesLogged: 2,
    entryId: 'entry-9',
    date: '2026-12-05',
    alcohol: null,
    supplements: [],
    dietFlags: ['added-sugar'],
  };
}

function looseBite() {
  return {
    ...brew(),
    itemName: 'Citrus soda',
    portion: null,
    serving: null,
    calories: 140,
    waterOz: 12,
    caffeine: 0,
    caffeineMg: 0,
    addedSugarG: 0,
    totalSugarG: 39,
    carbs: 35,
    fat: 4,
    protein: 0,
    timesLogged: 1,
    entryId: null,
    date: '2026-12-04',
    notes: 'evening glass',
  };
}

function relogBody() {
  return {
    success: true,
    idempotentReplay: false,
    entry: { id: 'logged-9', itemName: 'Test brew', clientDate: '2026-12-06' },
    effectsApplied: [{ name: 'Sugar Rush', dose: '10 g added sugar' }, { name: 'Caffeine Clarity' }],
    hydration: { addedOz: 8, ounces: 40, goalOz: 100, percent: 40 },
    protein: { addedGrams: 0, grams: 20, goalGrams: 130, percent: 15 },
    calories: 5,
  };
}

describe('RecentConsumablesComponent', () => {
  let fixture: ComponentFixture<RecentConsumablesComponent>;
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

  function flushRecent(items = [brew(), looseBite()]): void {
    const pending = httpMock.match(req => req.method === 'GET' && req.url === RECENT);
    for (const req of pending) req.flush({ success: true, limit: 20, items });
    fixture.detectChanges();
  }

  beforeEach(async () => {
    installMotion(false);
    await TestBed.configureTestingModule({
      imports: [RecentConsumablesComponent],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
    httpMock = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(RecentConsumablesComponent);
    fixture.detectChanges();
    flushRecent();
  });

  afterEach(() => {
    fixture.destroy();
    httpMock.verify();
  });

  it('lists portion and macros for each recent item', () => {
    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelector('[data-testid="recent-consumables"]')?.textContent).toContain('Recent');
    const rows = root.querySelectorAll('[data-testid="recent-item"]');
    expect(rows).toHaveLength(2);
    const metas = root.querySelectorAll('[data-testid="recent-meta"]');
    expect(metas[0].textContent).toContain('8 oz');
    expect(metas[0].textContent).toContain('5 kcal');
    expect(metas[0].textContent).toContain('95 mg caffeine');
    expect(metas[0].textContent).toContain('10g added sugar');
    expect(metas[0].textContent).toContain('logged 2 times');
    expect(metas[1].textContent).toContain('140 kcal');
    expect(metas[1].textContent).toContain('35g carbs');
    expect(metas[1].textContent).toContain('4g fat');
    expect(metas[1].textContent).toContain('logged 1 time');
  });

  it('logs again, shows the reward toast, and undoes through the void route', () => {
    const root: HTMLElement = fixture.nativeElement;
    const button = root.querySelector('[data-testid="recent-log-again"]') as HTMLButtonElement;
    button.click();
    button.click();
    const posts = httpMock.match(req => req.method === 'POST' && req.url.endsWith('/recent/relog'));
    expect(posts).toHaveLength(1);
    expect(posts[0].request.body.itemName).toBe('Test brew');
    expect(posts[0].request.body.idempotencyKey).toEqual(expect.any(String));
    expect(posts[0].request.body.clientDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(posts[0].request.body.consumedAt).toBeUndefined();
    posts[0].flush(relogBody());
    flushRecent();

    const toast = root.querySelector('[data-testid="recent-toast"]');
    expect(toast?.textContent).toContain('+8 oz');
    expect(toast?.textContent).toContain('Hydration 40%');
    expect(toast?.textContent).toContain('Protein 15%');
    expect(toast?.textContent).toContain('Sugar Rush');
    expect(toast?.classList.contains('rc-motion')).toBe(true);
    expect(root.querySelector('[data-testid="recent-pop"]')?.textContent).toContain('+8');

    const undo = root.querySelector('[data-testid="recent-undo"]') as HTMLButtonElement;
    undo.click();
    const voided = httpMock.expectOne(req => req.method === 'POST' && req.url.endsWith('/void'));
    expect(voided.request.url).toContain('/api/consume/logged-9/void');
    expect(voided.request.body.date).toBe('2026-12-06');
    voided.flush({ success: true, voided: true });
    flushRecent();
    expect(root.querySelector('[data-testid="recent-toast"]')).toBeNull();
  });

  it('pins a stored row with the template service and pins a payload when the row has no id', () => {
    const root: HTMLElement = fixture.nativeElement;
    const pins = root.querySelectorAll('[data-testid="recent-pin"]');
    (pins[0] as HTMLButtonElement).click();
    const saved = httpMock.expectOne(req => req.method === 'POST' && req.url === TEMPLATES);
    expect(saved.request.body).toEqual({
      label: 'Test brew',
      pinned: true,
      entryId: 'entry-9',
      date: '2026-12-05',
    });
    saved.flush({ success: true, template: { id: 'slot-1' } });
    fixture.detectChanges();
    const pinnedToast = root.querySelector('[data-testid="recent-toast"]');
    expect(pinnedToast?.textContent).toContain('Pinned to quick slots.');
    expect(root.querySelector('[data-testid="recent-undo"]')).toBeNull();

    (pins[1] as HTMLButtonElement).click();
    const payload = httpMock.expectOne(req => req.method === 'POST' && req.url === TEMPLATES);
    expect(payload.request.body.pinned).toBe(true);
    expect(payload.request.body.label).toBe('Citrus soda');
    expect(payload.request.body.entryId).toBeUndefined();
    expect(payload.request.body.payload).toMatchObject({
      itemName: 'Citrus soda',
      calories: 140,
      waterOz: 12,
      caffeineMg: 0,
      notes: 'evening glass',
    });
    payload.flush({ success: true, template: { id: 'slot-2' } });
    fixture.detectChanges();
  });

  it('shows an empty state and an error state', () => {
    fixture.destroy();
    fixture = TestBed.createComponent(RecentConsumablesComponent);
    fixture.detectChanges();
    flushRecent([]);
    expect(fixture.nativeElement.querySelector('[data-testid="recent-empty"]')?.textContent)
      .toContain('No recent foods, drinks, or supplements.');

    fixture.destroy();
    fixture = TestBed.createComponent(RecentConsumablesComponent);
    fixture.detectChanges();
    const failed = httpMock.expectOne(RECENT);
    failed.flush('nope', { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-testid="recent-error"]')).toBeTruthy();
  });

  it('keeps the reward toast still when reduced motion is requested', () => {
    installMotion(true);
    const button = fixture.nativeElement.querySelector('[data-testid="recent-log-again"]') as HTMLButtonElement;
    button.click();
    httpMock.expectOne(req => req.method === 'POST' && req.url.endsWith('/recent/relog')).flush(relogBody());
    flushRecent();
    const toast = fixture.nativeElement.querySelector('[data-testid="recent-toast"]') as HTMLElement;
    expect(toast.classList.contains('rc-motion')).toBe(false);
    expect(toast.querySelector('[data-testid="recent-pop"]')?.classList.contains('rc-motion')).toBe(false);
  });
});
