import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpClient } from '@angular/common/http';
import { SkillBarSwitcherComponent } from './skill-bar-switcher.component';
import { HotbarSessionService } from './hotbar-session.service';
import { SkillUnlockService } from './skill-unlock.service';
import { WillpowerService } from './willpower.service';
import { SKILL_BARS, SKILL_MAP } from './skill-tree.data';

describe('SkillBarSwitcherComponent session count badge', () => {
  const skillId = SKILL_BARS[0].skills[0];
  const skill = SKILL_MAP.get(skillId)!;

  async function setup(count: number): Promise<{
    fixture: ComponentFixture<SkillBarSwitcherComponent>;
    getCount: ReturnType<typeof vi.fn>;
  }> {
    const getCount = vi.fn().mockReturnValue(count);
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [SkillBarSwitcherComponent],
      providers: [
        { provide: HotbarSessionService, useValue: { getCount } },
        { provide: SkillUnlockService, useValue: { isUnlocked: () => true } },
        { provide: WillpowerService, useValue: { willpower: () => 100 } },
        { provide: HttpClient, useValue: {} },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(SkillBarSwitcherComponent);
    fixture.detectChanges();
    return { fixture, getCount };
  }

  it('returns 0 and renders no badge when the session count is 0', async () => {
    const { fixture, getCount } = await setup(0);
    const view = fixture.componentInstance as unknown as {
      sessionCount(id: string): number;
    };
    expect(view.sessionCount(skillId)).toBe(0);
    expect(view.sessionCount('missing-skill')).toBe(0);
    expect(getCount).toHaveBeenCalledWith(skillId, skill.category);
    expect(fixture.nativeElement.querySelector('.slot-count-badge')).toBeNull();
  });

  it('renders a times badge when the session count is 8', async () => {
    const { fixture } = await setup(8);
    const badge = fixture.nativeElement.querySelector('.slot-count-badge') as HTMLElement;
    expect(badge).toBeTruthy();
    expect(badge.textContent).toContain('\u00d7');
    expect(badge.textContent).toContain('8');
  });
});

describe('SkillBarSwitcherComponent action bar paging', () => {
  async function setup(): Promise<ComponentFixture<SkillBarSwitcherComponent>> {
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [SkillBarSwitcherComponent],
      providers: [
        { provide: HotbarSessionService, useValue: { getCount: () => 0 } },
        { provide: SkillUnlockService, useValue: { isUnlocked: () => true } },
        { provide: WillpowerService, useValue: { willpower: () => 100 } },
        { provide: HttpClient, useValue: {} },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(SkillBarSwitcherComponent);
    fixture.detectChanges();
    return fixture;
  }

  function counterText(fixture: ComponentFixture<SkillBarSwitcherComponent>): string {
    const counter = fixture.nativeElement.querySelector('.bar-pager-counter') as HTMLElement;
    return (counter?.textContent ?? '').replace(/\s+/g, '');
  }

  function activeTabName(fixture: ComponentFixture<SkillBarSwitcherComponent>): string {
    const tab = fixture.nativeElement.querySelector('.bar-tab-active .bar-tab-name') as HTMLElement;
    return (tab?.textContent ?? '').trim();
  }

  function clickPager(fixture: ComponentFixture<SkillBarSwitcherComponent>, label: string): void {
    const button = fixture.nativeElement.querySelector(
      `.bar-pager-btn[aria-label="${label}"]`,
    ) as HTMLButtonElement;
    expect(button).toBeTruthy();
    button.click();
    fixture.detectChanges();
  }

  it('renders up/down arrows, accessible labels, and a 1/N counter', async () => {
    const fixture = await setup();
    const next = fixture.nativeElement.querySelector(
      '.bar-pager-btn[aria-label="Next action bar"]',
    ) as HTMLButtonElement;
    const prev = fixture.nativeElement.querySelector(
      '.bar-pager-btn[aria-label="Previous action bar"]',
    ) as HTMLButtonElement;
    const counter = fixture.nativeElement.querySelector('.bar-pager-counter') as HTMLElement;

    expect(next).toBeTruthy();
    expect(prev).toBeTruthy();
    expect(counterText(fixture)).toBe(`1/${SKILL_BARS.length}`);
    expect(counter.getAttribute('aria-label')).toBe(`Action bar 1 of ${SKILL_BARS.length}`);
    expect(activeTabName(fixture)).toBe(SKILL_BARS[0].name);
  });

  it('advances to the next bar when the up arrow is clicked', async () => {
    const fixture = await setup();
    clickPager(fixture, 'Next action bar');
    expect(activeTabName(fixture)).toBe(SKILL_BARS[1].name);
    expect(counterText(fixture)).toBe(`2/${SKILL_BARS.length}`);
  });

  it('returns to the previous bar when the down arrow is clicked', async () => {
    const fixture = await setup();
    clickPager(fixture, 'Next action bar');
    clickPager(fixture, 'Previous action bar');
    expect(activeTabName(fixture)).toBe(SKILL_BARS[0].name);
    expect(counterText(fixture)).toBe(`1/${SKILL_BARS.length}`);
  });

  it('wraps from the last bar to the first when paging up', async () => {
    const fixture = await setup();
    const lastTab = [...fixture.nativeElement.querySelectorAll('.bar-tab')].at(-1) as HTMLButtonElement;
    lastTab.click();
    fixture.detectChanges();
    expect(counterText(fixture)).toBe(`${SKILL_BARS.length}/${SKILL_BARS.length}`);

    clickPager(fixture, 'Next action bar');
    expect(activeTabName(fixture)).toBe(SKILL_BARS[0].name);
    expect(counterText(fixture)).toBe(`1/${SKILL_BARS.length}`);
  });

  it('wraps from the first bar to the last when paging down', async () => {
    const fixture = await setup();
    clickPager(fixture, 'Previous action bar');
    expect(activeTabName(fixture)).toBe(SKILL_BARS[SKILL_BARS.length - 1].name);
    expect(counterText(fixture)).toBe(`${SKILL_BARS.length}/${SKILL_BARS.length}`);
  });

  it('keeps named tabs working after paging with the arrows', async () => {
    const fixture = await setup();
    clickPager(fixture, 'Next action bar');
    const codingTab = [...fixture.nativeElement.querySelectorAll('.bar-tab')].find((el) =>
      (el as HTMLElement).textContent?.includes('Coding'),
    ) as HTMLButtonElement;
    codingTab.click();
    fixture.detectChanges();
    const codingIndex = SKILL_BARS.findIndex((bar) => bar.id === 'coding') + 1;
    expect(activeTabName(fixture)).toBe('Coding');
    expect(counterText(fixture)).toBe(`${codingIndex}/${SKILL_BARS.length}`);
  });

  it('cycles with backtick using the same wrap-around path as the arrows', async () => {
    const fixture = await setup();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: '`', bubbles: true }));
    fixture.detectChanges();
    expect(counterText(fixture)).toBe(`2/${SKILL_BARS.length}`);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: '`', shiftKey: true, bubbles: true }));
    fixture.detectChanges();
    expect(counterText(fixture)).toBe(`1/${SKILL_BARS.length}`);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: '`', shiftKey: true, bubbles: true }));
    fixture.detectChanges();
    expect(counterText(fixture)).toBe(`${SKILL_BARS.length}/${SKILL_BARS.length}`);
  });
});
