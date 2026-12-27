import { Component, Input } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { CommonModule } from '@angular/common';
import { Subject } from 'rxjs';
import { AbilityHotbarComponent } from './ability-hotbar.component';
import { HotbarSessionService } from './hotbar-session.service';
import { WillpowerService } from './willpower.service';

@Component({ selector: 'app-skill-bar-switcher', standalone: true, template: '' })
class SkillBarStub {
  @Input() activeSkillId: string | null = null;
}

@Component({ selector: 'app-disciplines-row', standalone: true, template: '' })
class DisciplinesStub {}

describe('AbilityHotbarComponent mobile collapse', () => {
  let fixture: ComponentFixture<AbilityHotbarComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [AbilityHotbarComponent],
      providers: [
        { provide: WillpowerService, useValue: { willpower: () => 100, barClass: () => 'eso-bar-willpower-high', depleted$: new Subject<void>(), reset: () => undefined } },
        { provide: HotbarSessionService, useValue: { hasActiveSession: () => false, commitAll: () => undefined, recordActivation: () => undefined, recordExercise: () => undefined } },
      ],
    })
      .overrideComponent(AbilityHotbarComponent, {
        set: { imports: [CommonModule, SkillBarStub, DisciplinesStub] },
      })
      .compileComponents();

    fixture = TestBed.createComponent(AbilityHotbarComponent);
    fixture.detectChanges();
  });

  it('exposes a compact abilities toggle and can expand the bar', () => {
    const toggle: HTMLButtonElement | null = fixture.nativeElement.querySelector('[data-testid="hotbar-mobile-toggle"]');
    expect(toggle).toBeTruthy();
    expect(toggle!.textContent).toContain('WP 100');

    fixture.componentInstance['collapsed'].set(true);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.hotbar-frame.hotbar-collapsed')).toBeTruthy();

    toggle!.click();
    fixture.detectChanges();
    expect(fixture.componentInstance['collapsed']()).toBe(false);
    expect(fixture.nativeElement.querySelector('.hotbar-frame.hotbar-collapsed')).toBeNull();
  });
});
