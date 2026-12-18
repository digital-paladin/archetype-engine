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
    expect(root.querySelector('[data-testid="flexible-rule"]')?.textContent).toContain('left out of the clean/dirty share');
    expect(root.querySelector('[data-testid="meal-split-xp"]')?.textContent).toContain('does not change XP');
    expect(root.textContent).not.toContain('90/10');
  });

  it('says the camp target needs Paul\'s number and does not invent a ratio', () => {
    flush(view({
      target: {
        mode: 'camp',
        cleanTargetPct: null,
        dirtyTargetPct: null,
        campTargetPending: true,
        label: "Camp target needs Paul's number",
      },
      settings: { campActive: true, campCleanTargetPct: null, available: true, message: null },
    }));
    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelector('[data-testid="week-target"]')?.textContent).toContain("needs Paul's number");
    expect(root.querySelector('[data-testid="camp-pending"]')?.textContent).toContain("needs Paul's number");
    const input = root.querySelector('[data-testid="camp-target"]') as HTMLInputElement;
    expect(input.value).toBe('');
    expect(input.placeholder).toContain("Paul's number");
    expect(root.textContent).not.toMatch(/9[0-9]\/[0-9]/);
  });

  it('saves camp without a number as null', () => {
    flush(view());
    const root: HTMLElement = fixture.nativeElement;
    const box = root.querySelector('[data-testid="camp-active"]') as HTMLInputElement;
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    (root.querySelector('[data-testid="camp-save"]') as HTMLButtonElement).click();
    const put = httpMock.expectOne(req => req.method === 'PUT' && req.url.endsWith('/meal-split/settings'));
    expect(put.request.body).toEqual({ campActive: true, campCleanTargetPct: null });
    put.flush({ success: true });
    httpMock.expectOne(SPLIT).flush(view());
  });
});
