/**
 * The default Character tab hosts Quick Log. Heavy children are stubbed so this
 * checks the mount without starting the 3D scene or a socket.
 */
import { Component, EventEmitter, Input, Output } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { EMPTY, of } from 'rxjs';
import { CommonModule } from '@angular/common';
import { DashboardComponent } from './dashboard.component';
import { ObjectivesTrackerComponent } from './objectives-tracker.component';
import { QuickLogComponent } from './quick-log.component';
import { SocketService } from './socket.service';
import { XpProjectionService } from './xp-projection.service';

@Component({ selector: 'app-character-display', standalone: true, template: '' })
class CharacterDisplayStub {
  @Input() characterLevel = 0;
  @Input() characterName = '';
  @Input() currentXP = 0;
  @Input() maxXP = 0;
  @Input() xpPercentage = 0;
  @Output() bodyStatusMarkerClicked = new EventEmitter<string>();
}

@Component({ selector: 'app-status-effects-panel', standalone: true, template: '' })
class StatusEffectsStub {
  @Input() compact = false;
}

@Component({ selector: 'app-character-stats-panel', standalone: true, template: '' })
class CharacterStatsStub {}

@Component({ selector: 'app-collections-panel', standalone: true, template: '' })
class CollectionsStub {}

@Component({ selector: 'app-skills-panel', standalone: true, template: '' })
class SkillsStub {}

@Component({ selector: 'app-body-diagram', standalone: true, template: '' })
class BodyDiagramStub {
  @Input() preSelectedStatusId: string | null = null;
}

@Component({ selector: 'app-sleep-panel', standalone: true, template: '' })
class SleepPanelStub {
  @Input() activities: unknown;
  @Input() vitals: unknown;
  @Input() sleepDebt: unknown;
  @Input() extensionStreak: unknown;
  @Input() extensionBonusPct: unknown;
  @Input() today: unknown;
  @Input() week: unknown;
  @Input() month: unknown;
}

@Component({ selector: 'app-acm-panel', standalone: true, template: '' })
class AcmStub {
  @Input() selectedDate = '';
}

@Component({ selector: 'app-food-log-panel', standalone: true, template: '' })
class FoodLogStub {
  @Input() food: unknown;
  @Input() vitals: unknown;
}

@Component({ selector: 'app-quests-panel', standalone: true, template: '' })
class QuestsStub {
  @Output() dateChanged = new EventEmitter<string>();
}

@Component({ selector: 'app-progression-analytics', standalone: true, template: '' })
class AnalyticsStub {}

@Component({ selector: 'app-vault-panel', standalone: true, template: '' })
class VaultStub {}

@Component({ selector: 'app-courage-panel', standalone: true, template: '' })
class CourageStub {}

@Component({ selector: 'app-rewards-catalog-panel', standalone: true, template: '' })
class RewardsStub {}

@Component({ selector: 'app-treasury-panel', standalone: true, template: '' })
class TreasuryStub {}

@Component({ selector: 'app-billing-panel', standalone: true, template: '' })
class BillingStub {}

@Component({ selector: 'app-integrations-panel', standalone: true, template: '' })
class IntegrationsStub {}

@Component({ selector: 'app-quest-lines-panel', standalone: true, template: '' })
class QuestLinesStub {}

@Component({ selector: 'app-inventory', standalone: true, template: '' })
class InventoryStub {}

@Component({ selector: 'app-crafting-station', standalone: true, template: '' })
class CraftingStub {}

@Component({ selector: 'app-todoist-panel', standalone: true, template: '' })
class TodoistStub {}

@Component({ selector: 'app-activity-session-panel', standalone: true, template: '' })
class ActivitySessionStub {}

@Component({ selector: 'app-ability-hotbar', standalone: true, template: '' })
class HotbarStub {}

@Component({ selector: 'app-loot-drop-overlay', standalone: true, template: '' })
class LootStub {}

@Component({ selector: 'app-system-window', standalone: true, template: '' })
class SystemWindowStub {}

@Component({ selector: 'app-system-notice', standalone: true, template: '' })
class SystemNoticeStub {}

@Component({ selector: 'app-training-checkin', standalone: true, template: '' })
class TrainingCheckinStub {}

@Component({ selector: 'app-quick-slots', standalone: true, template: '' })
class QuickSlotsStub {}

const PANEL_STUBS = [
  CharacterDisplayStub, StatusEffectsStub, CharacterStatsStub, CollectionsStub, SkillsStub,
  BodyDiagramStub, SleepPanelStub, AcmStub, FoodLogStub, QuestsStub, AnalyticsStub,
  VaultStub, CourageStub, RewardsStub, TreasuryStub, BillingStub, IntegrationsStub,
  QuestLinesStub, InventoryStub, CraftingStub, TodoistStub, ActivitySessionStub,
  HotbarStub, LootStub, SystemWindowStub, SystemNoticeStub, TrainingCheckinStub,
  QuickSlotsStub,
];

describe('DashboardComponent Quick Log', () => {
  let fixture: ComponentFixture<DashboardComponent>;
  let httpMock: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [DashboardComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        {
          provide: SocketService,
          useValue: {
            onXpProjectionUpdate: () => EMPTY,
            onSystemNotice: () => EMPTY,
          },
        },
        {
          provide: XpProjectionService,
          useValue: {
            getVitalityStatus: () => of({ current: null, status: '', sleepDebt: null, trend: '', flag: '' }),
            getProjections: () => of(null),
            getRecentGains: () => of([]),
            getQuestLog: () => of({ quests: [] }),
          },
        },
      ],
    })
      .overrideComponent(DashboardComponent, {
        set: { imports: [CommonModule, QuickLogComponent, ObjectivesTrackerComponent, ...PANEL_STUBS] },
      })
      .compileComponents();

    httpMock = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(DashboardComponent);
    fixture.detectChanges();
    httpMock.match(() => true).forEach(req => {
      // /api/quests/today is consumed as an array. Everything else tolerates a failed object.
      if (req.request.url.includes('/api/quests/')) req.flush([]);
      else req.flush({ success: false });
    });
    fixture.detectChanges();
  });

  afterEach(() => {
    fixture.destroy();
    httpMock.verify();
  });

  it('keeps one character display mounted when the active tab changes', () => {
    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelectorAll('app-character-display')).toHaveLength(1);
    const stage = root.querySelector('[data-testid="character-stage"]');
    expect(stage?.querySelector('app-character-display')).toBeTruthy();

    fixture.componentInstance.setPanel('quests');
    fixture.detectChanges();
    expect(root.querySelectorAll('app-character-display')).toHaveLength(1);

    fixture.componentInstance.setPanel('buffs');
    fixture.detectChanges();
    expect(root.querySelectorAll('app-character-display')).toHaveLength(1);
    expect(root.querySelector('[data-testid="character-stage"] app-character-display')).toBeTruthy();
  });

  it('shows Quick Log, including recovery quests, on the default Character tab', () => {
    const panel: HTMLElement | null = fixture.nativeElement.querySelector('#quick-log-panel');
    expect(panel).toBeTruthy();
    expect(panel!.querySelector('app-quick-log')).toBeTruthy();
    expect(panel!.textContent).toContain('Quick Log');
    expect(panel!.textContent).toContain('Rest Day Kept');
    expect(panel!.textContent).toContain('Session As Planned');
    expect(panel!.textContent).toContain('Foot X-ray (Case 2) 1/4');
  });

  it('hides Quick Log on other tabs and brings it back with Character', () => {
    fixture.componentInstance.setPanel('skills');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('app-quick-log')).toBeNull();

    fixture.componentInstance.setPanel('character');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('#quick-log-panel app-quick-log')).toBeTruthy();
  });

  it('collapses the status and objectives strip from the mobile toggle', () => {
    const toggle: HTMLButtonElement | null = fixture.nativeElement.querySelector('[data-testid="context-strip-toggle"]');
    expect(toggle).toBeTruthy();
    expect(fixture.nativeElement.querySelector('.eso-context-strip')).toBeTruthy();

    fixture.componentInstance.contextCollapsed.set(true);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.eso-context-strip.eso-context-collapsed')).toBeTruthy();
    expect(toggle!.getAttribute('aria-expanded')).toBe('false');

    toggle!.click();
    fixture.detectChanges();
    expect(fixture.componentInstance.contextCollapsed()).toBe(false);
    expect(fixture.nativeElement.querySelector('.eso-context-strip.eso-context-collapsed')).toBeNull();
  });
});

describe('DashboardComponent stored vitals', () => {
  let fixture: ComponentFixture<DashboardComponent>;
  let httpMock: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [DashboardComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        {
          provide: SocketService,
          useValue: {
            onXpProjectionUpdate: () => EMPTY,
            onSystemNotice: () => EMPTY,
          },
        },
        {
          provide: XpProjectionService,
          useValue: {
            getVitalityStatus: () => of({ current: null, status: '', sleepDebt: null, trend: '', flag: '' }),
            getProjections: () => of(null),
            getRecentGains: () => of([]),
            getQuestLog: () => of({ quests: [] }),
          },
        },
      ],
    })
      .overrideComponent(DashboardComponent, {
        set: { imports: [CommonModule, QuickLogComponent, ObjectivesTrackerComponent, ...PANEL_STUBS] },
      })
      .compileComponents();

    httpMock = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(DashboardComponent);
    fixture.detectChanges();
    httpMock.match(() => true).forEach(req => {
      if (req.request.url.includes('/api/quests/')) {
        req.flush([]);
      } else if (req.request.url.includes('/api/daily-metrics')) {
        req.flush({
          success: true,
          metrics: {
            stress: { stress: null, energy: null, mentalState: '' },
            hrvMs: 47.5,
            restingHr: 54,
            spo2Pct: 97,
            source: 'hume',
          },
        });
      } else {
        req.flush({ success: false });
      }
    });
    fixture.detectChanges();
  });

  afterEach(() => {
    fixture.destroy();
    httpMock.verify();
  });

  it('shows journal vitals as read-only text and leaves the Fitbit resting HR row alone', () => {
    const root: HTMLElement = fixture.nativeElement;
    const hrv = root.querySelector('[data-testid="stored-hrv"]');
    const hr = root.querySelector('[data-testid="stored-resting-hr"]');
    const spo2 = root.querySelector('[data-testid="stored-spo2"]');
    const source = root.querySelector('[data-testid="stored-vitals-source"]');

    expect(hrv?.textContent).toContain('47.5 ms');
    expect(hr?.textContent).toContain('54 bpm');
    expect(spo2?.textContent).toContain('97%');
    expect(source?.textContent).toContain('hume');
    expect(hrv?.querySelector('input, button')).toBeNull();
    expect(hr?.querySelector('input, button')).toBeNull();
    expect(spo2?.querySelector('input, button')).toBeNull();
    expect(root.textContent).not.toContain('❤ Resting HR');
  });
});
