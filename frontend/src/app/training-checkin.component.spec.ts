import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TrainingCheckinComponent } from './training-checkin.component';
import { SystemQuestService } from './system-quest.service';
import { environment } from '../environments/environment';

const URL = `${environment.apiUrl}/api/system/training-checkin`;

function payload(overrides: Record<string, unknown> = {}) {
  return {
    success: true,
    date: '2026-11-30',
    questKey: 'grokbot-daily-2026-11-30-training-checkin',
    protein: { totalGrams: 74, floorGrams: 124, remainingGrams: 50, entryCount: 2 },
    proteinFloor: { grams: 124, source: 'default' },
    checkin: null,
    quest: {
      found: false,
      objectiveDone: false,
      cleared: false,
      awaitingClear: false,
      storedXpReward: {},
      xpApplied: [],
    },
    linkedBodyStatus: [],
    ...overrides,
  };
}

describe('TrainingCheckinComponent', () => {
  let fixture: ComponentFixture<TrainingCheckinComponent>;
  let httpMock: HttpTestingController;
  let refreshed = false;

  beforeEach(async () => {
    refreshed = false;
    await TestBed.configureTestingModule({
      imports: [TrainingCheckinComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: SystemQuestService, useValue: { refresh: () => { refreshed = true; } } },
      ],
    }).compileComponents();

    httpMock = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(TrainingCheckinComponent);
    fixture.detectChanges();
    httpMock.expectOne(URL).flush(payload());
    fixture.detectChanges();
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('shows the protein total from the server and does not offer a protein field to retype', () => {
    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelector('[data-testid="protein-summary"]')?.textContent).toContain('74 g logged');
    expect(root.querySelector('[data-testid="protein-summary"]')?.textContent).toContain('50 g to go');
    expect(root.querySelector('[data-testid="protein-floor"]')).toBeTruthy();
    const floor = root.querySelector('[data-testid="protein-floor-settings"]') as HTMLDetailsElement;
    expect(floor.open).toBe(false);
    expect(root.querySelector('input[name="protein"], input[name="proteinGrams"], input[data-testid="protein-total"]')).toBeNull();
  });

  it('keeps hard-session details collapsed and does not ask for sleep or steps', () => {
    const root: HTMLElement = fixture.nativeElement;
    const hard = root.querySelector('[data-testid="hard-session"]') as HTMLDetailsElement;
    expect(hard.open).toBe(false);
    expect(hard.textContent).toContain('Easy walk-runs');
    expect(root.querySelector('[data-testid="sleep"], [data-testid="steps"], input[name="sleep"], input[name="steps"]')).toBeNull();
    expect(root.textContent).toContain('Sleep, steps, and session times stay on your wearables and Toggl');
  });

  it('posts one current pain reading on a no-session day', () => {
    const root: HTMLElement = fixture.nativeElement;
    const noSession = root.querySelector('[data-testid="no-session"]') as HTMLInputElement;
    noSession.checked = true;
    noSession.dispatchEvent(new Event('change'));
    fixture.detectChanges();

    expect(root.querySelector('[data-testid="pain-wrist-before"]')).toBeNull();
    setPain(root, 'pain-wrist-current', '1');
    setPain(root, 'pain-elbow-current', '2');
    setPain(root, 'pain-foot-current', '0');
    fixture.detectChanges();

    (root.querySelector('[data-testid="checkin-submit"]') as HTMLButtonElement).click();
    const posted = httpMock.expectOne(request => request.method === 'POST' && request.url === URL);
    expect(posted.request.body).toEqual({
      date: '2026-11-30',
      noSession: true,
      trained: false,
      pain: { current: { wrist: 1, elbow: 2, foot: 0 } },
    });
    posted.flush(payload({
      created: true,
      checkin: {
        noSession: true,
        trained: false,
        pain: { current: { wrist: 1, elbow: 2, foot: 0 } },
        hardSession: null,
      },
      quest: {
        found: true,
        objectiveDone: true,
        cleared: false,
        awaitingClear: true,
        storedXpReward: { Sage: 5 },
        xpApplied: [],
      },
    }));
    fixture.detectChanges();
    expect(root.querySelector('[data-testid="checkin-success"]')?.textContent).toContain('Sage +5');
    expect(root.querySelector('[data-testid="checkin-success"]')?.textContent).toContain('Physical training or therapy');
    expect(refreshed).toBe(true);
  });
});

function setPain(root: HTMLElement, testId: string, value: string): void {
  const input = root.querySelector(`[data-testid="${testId}"]`) as HTMLInputElement;
  input.value = value;
  input.dispatchEvent(new Event('input'));
}
