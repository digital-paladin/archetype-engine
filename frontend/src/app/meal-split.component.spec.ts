import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { MealSplitComponent } from './meal-split.component';
import { environment } from '../environments/environment';

const SPLIT = `${environment.apiUrl}/api/consume/meal-split`;

function view(overrides: Record<string, unknown> = {}) {
  return {
    success: true,
    anchorDate: '2026-12-09',
    xpApplied: [],
    week: {
      startDate: '2026-12-06',
      throughDate: '2026-12-12',
      clean: 2,
      dirty: 0.5,
      flexible: 3,
      judged: 2.5,
      cleanShare: 0.8,
      dirtyShare: 0.2,
    },
    month: {
      startDate: '2026-12-01',
      throughDate: '2026-12-31',
      clean: 2,
      dirty: 0.5,
      flexible: 3,
      judged: 2.5,
      cleanShare: 0.8,
      dirtyShare: 0.2,
    },
    target: {
      mode: 'normal',
      cleanTargetPct: 80,
      dirtyTargetPct: 20,
      campTargetPending: false,
      label: '80/20',
    },
    settings: {
      campActive: false,
      campCleanTargetPct: null,
      available: true,
      message: null,
    },
    ...overrides,
  };
}

describe('MealSplitComponent', () => {
  let fixture: ComponentFixture<MealSplitComponent>;
  let httpMock: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [MealSplitComponent],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
    httpMock = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(MealSplitComponent);
  });

  afterEach(() => {
    fixture.destroy();
    httpMock.verify();
  });

  function flush(body: object): void {
    fixture.detectChanges();
    httpMock.expectOne(SPLIT).flush(body);
    fixture.detectChanges();
  }

  it('shows the week first, a half meal, flexible beside an 80/20 share, and the 80/20 target', () => {
    flush(view());
    const root: HTMLElement = fixture.nativeElement;
    const week = root.querySelector('[data-testid="meal-split-week"]');
    const month = root.querySelector('[data-testid="meal-split-month"]');
    expect(week).toBeTruthy();
    expect(month).toBeTruthy();
    expect(week!.compareDocumentPosition(month!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(root.querySelector('[data-testid="week-counts"]')?.textContent).toContain('Dirty 0.5');
    expect(root.querySelector('[data-testid="week-counts"]')?.textContent).toContain('Flexible 3');
    expect(root.querySelector('[data-testid="week-share"]')?.textContent).toContain('80% clean');
    expect(root.querySelector('[data-testid="week-share"]')?.textContent).toContain('20% dirty');
    expect(root.querySelector('[data-testid="week-target"]')?.textContent).toContain('80/20');
    expect(root.querySelector('[data-testid="flexible-rule"]')?.textContent).toContain('counted as clean');
    expect(root.querySelector('[data-testid="meal-split-xp"]')?.textContent).toContain('does not change XP');
    expect(root.textContent).not.toContain('90/10');
  });

  it('defaults camp to 90/10 and prefills that number', () => {
    flush(view({
      target: {
        mode: 'camp',
        cleanTargetPct: 90,
        dirtyTargetPct: 10,
        campTargetPending: false,
        label: '90/10 camp',
      },
      settings: { campActive: true, campCleanTargetPct: null, available: true, message: null },
    }));
    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelector('[data-testid="week-target"]')?.textContent).toContain('90/10');
    const input = root.querySelector('[data-testid="camp-target"]') as HTMLInputElement;
    expect(input.value).toBe('90');
  });

  it('shows 90/10 locally when camp is checked before the settings table exists', () => {
    flush(view({
      settings: {
        campActive: false,
        campCleanTargetPct: null,
        available: false,
        message: 'Meal split settings are not available until migration 023 is applied.',
      },
    }));
    const root: HTMLElement = fixture.nativeElement;
    const box = root.querySelector('[data-testid="camp-active"]') as HTMLInputElement;
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(root.querySelector('[data-testid="week-target"]')?.textContent).toContain('90/10');
    (root.querySelector('[data-testid="camp-save"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(httpMock.match(req => req.method === 'PUT')).toHaveLength(0);
    expect(root.querySelector('[data-testid="camp-notice"]')?.textContent).toContain('not saved');
  });

  it('saves camp with the 90 default when the field is left as prefilled', () => {
    flush(view());
    const root: HTMLElement = fixture.nativeElement;
    const box = root.querySelector('[data-testid="camp-active"]') as HTMLInputElement;
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    (root.querySelector('[data-testid="camp-save"]') as HTMLButtonElement).click();
    const put = httpMock.expectOne(req => req.method === 'PUT' && req.url.endsWith('/meal-split/settings'));
    expect(put.request.body).toEqual({ campActive: true, campCleanTargetPct: 90 });
    put.flush({ success: true });
    httpMock.expectOne(SPLIT).flush(view());
  });
});
