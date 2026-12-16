import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TrainingLogPanelComponent } from './training-log-panel.component';
import { emptyResponses, sampleDefinition } from '../../../backend/src/domain/trainingTemplate';

describe('TrainingLogPanelComponent', () => {
  let fixture: ComponentFixture<TrainingLogPanelComponent>;
  let http: HttpTestingController;

  beforeEach(async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({
      imports: [TrainingLogPanelComponent],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    fixture?.destroy();
    http.match(() => true).forEach(req => req.flush({}));
    http.verify();
    localStorage.clear();
  });

  function setup(date = '2026-12-02', body?: Record<string, unknown>): TrainingLogPanelComponent {
    fixture = TestBed.createComponent(TrainingLogPanelComponent);
    fixture.componentRef.setInput('initialDate', date);
    fixture.detectChanges();
    const req = http.expectOne(call => call.url.includes('/api/system/training-templates'));
    expect(req.request.url).toContain(`date=${date}`);
    req.flush({
      success: true,
      thursdayRestDay: date === '2026-12-03',
      samples: [{ key: 'sample:rings-metcon', source: 'sample', definition: sampleDefinition() }],
      templates: [],
      logs: [],
      ...body,
    });
    fixture.detectChanges();
    return fixture.componentInstance;
  }

  function text(id: string): string {
    return (fixture.nativeElement.querySelector(`[data-testid="${id}"]`)?.textContent ?? '').trim();
  }

  it('shows the prescription beside each input', () => {
    setup();
    expect(text('rx-ring-hang')).toContain('2x20s');
    expect(text('rx-ring-hang')).toContain('rest 60s');
    expect(text('rx-ring-dips')).toContain('3x5');
    expect(text('rx-ring-dips')).toContain('regress: assisted 3x3-5');
    expect(text('rx-tuck-l-sit')).toContain('3x max (tgt 20-30s; regress 5-10s)');
    const hold = fixture.nativeElement.querySelector('[data-testid="hold-ring-hang-0"]') as HTMLInputElement;
    expect(hold.getAttribute('inputmode')).toBe('numeric');
    expect(hold.type).toBe('number');
  });

  it('does not open the sample on Thursday', () => {
    setup('2026-12-03');
    expect(text('thursday-rest')).toContain('Thursday is a rest day');
    expect(fixture.nativeElement.querySelector('[data-testid="rx-ring-hang"]')).toBeNull();
  });

  it('keeps entered numbers when the template is edited', () => {
    const component = setup();
    component.setSetField('scap-pull-ups', 0, 'reps', 8);
    component.setSetField('scap-pull-ups', 2, 'reps', 6);
    component.setPain('before', 'wrist', 3);
    fixture.detectChanges();

    component.mode.set('edit');
    fixture.detectChanges();
    component.changeSets('scap-pull-ups', 2);
    component.renameBlock('scap-pull-ups', 'Scap shrugs');
    component.renamePain('wrist', 'left wrist');
    const down = fixture.nativeElement.querySelector('[data-testid="block-down-ring-hang"]') as HTMLButtonElement;
    down.click();
    fixture.detectChanges();

    const editBlocks = [...fixture.nativeElement.querySelectorAll('[data-testid^="edit-block-"]')] as HTMLElement[];
    expect(editBlocks[0].getAttribute('data-testid')).toBe('edit-block-scap-pull-ups');
    expect(editBlocks[1].getAttribute('data-testid')).toBe('edit-block-ring-hang');

    (fixture.nativeElement.querySelector('[data-testid="add-exercise"]') as HTMLButtonElement).click();
    (fixture.nativeElement.querySelector('[data-testid="add-line-gate-1"]') as HTMLButtonElement).click();
    (fixture.nativeElement.querySelector('[data-testid="add-move-metcon"]') as HTMLButtonElement).click();
    fixture.detectChanges();

    component.mode.set('log');
    fixture.detectChanges();
    const name = fixture.nativeElement.querySelector('[data-testid="log-block-scap-pull-ups"] h5') as HTMLElement;
    expect(name.textContent).toContain('Scap shrugs');
    const reps0 = fixture.nativeElement.querySelector('[data-testid="reps-scap-pull-ups-0"]') as HTMLInputElement;
    const reps1 = fixture.nativeElement.querySelector('[data-testid="reps-scap-pull-ups-1"]') as HTMLInputElement;
    const reps2 = fixture.nativeElement.querySelector('[data-testid="reps-scap-pull-ups-2"]');
    expect(reps0.value).toBe('8');
    expect(reps1.value).toBe('');
    expect(reps2).toBeNull();
    const pain = fixture.nativeElement.querySelector('[data-testid="pain-before-wrist"]') as HTMLInputElement;
    expect(pain.value).toBe('3');
    expect(fixture.nativeElement.textContent).toContain('left wrist');
    expect(fixture.nativeElement.querySelector('[data-testid="log-block-ex-"] , [data-testid^="log-block-ex-"]')).toBeTruthy();
  });

  it('saves an edit of the sample as a copy and does not patch the sample', () => {
    const component = setup();
    component.mode.set('edit');
    fixture.detectChanges();
    component.renameBlock('ring-hang', 'Ring hang paused');
    fixture.detectChanges();
    (fixture.nativeElement.querySelector('[data-testid="save-day-copy"]') as HTMLButtonElement).click();
    const fork = http.expectOne(call => call.url.endsWith('/api/system/training-templates/fork'));
    expect(fork.request.method).toBe('POST');
    expect(fork.request.body.parentKey).toBe('sample:rings-metcon');
    expect(fork.request.body.mode).toBe('day');
    expect(fork.request.body.sessionDate).toBe('2026-12-02');
    expect(fork.request.body.definition.blocks[0].name).toBe('Ring hang paused');
    expect(http.match(call => call.method === 'PATCH').length).toBe(0);
    fork.flush({
      success: true,
      created: true,
      template: {
        id: 'copy-1',
        idempotencyKey: 'day-copy:sample:rings-metcon:2026-12-02',
        source: 'user',
        lineageKey: 'sample:rings-metcon',
        forkedFromId: null,
        sessionDate: '2026-12-02',
        definition: fork.request.body.definition,
        createdAt: '2026-12-02T12:00:00.000Z',
        updatedAt: '2026-12-02T12:00:00.000Z',
      },
    });
    fixture.detectChanges();
    expect(text('training-status')).toContain('Saved a copy for this day');
  });

  it('restores a draft after reload', () => {
    const definition = sampleDefinition();
    const responses = emptyResponses(definition);
    const hang = responses.blocks['ring-hang'];
    if (hang.kind === 'exercise') hang.sets[0].holdSeconds = 20;
    localStorage.setItem('training-session-draft:v1:2026-12-02', JSON.stringify({
      savedAt: '2026-12-02T18:00:00.000Z',
      templateKey: 'sample:rings-metcon',
      templateId: null,
      parentKey: 'sample:rings-metcon',
      source: 'sample',
      sessionDate: '2026-12-02',
      definition,
      responses,
      mode: 'log',
      createKey: null,
    }));
    setup();
    const hold = fixture.nativeElement.querySelector('[data-testid="hold-ring-hang-0"]') as HTMLInputElement;
    expect(hold.value).toBe('20');
    expect(text('training-status')).toContain('Draft restored');
  });

  it('submits the filled session and shows the coach text', () => {
    const component = setup();
    component.setSetField('ring-hang', 0, 'holdSeconds', 20);
    component.setSetField('ring-hang', 1, 'holdSeconds', 18);
    fixture.detectChanges();
    (fixture.nativeElement.querySelector('[data-testid="submit-session"]') as HTMLButtonElement).click();
    const post = http.expectOne(call => call.url.endsWith('/api/system/training-logs'));
    expect(post.request.body.status).toBe('submitted');
    expect(post.request.body.responses.blocks['ring-hang'].sets[0].holdSeconds).toBe(20);
    expect(post.request.body.xp).toBeUndefined();
    post.flush({
      success: true,
      created: true,
      checkin: { linked: false, reason: 'quest_not_found', questId: null, xpApplied: [] },
      log: {
        id: 'log-1',
        templateId: null,
        templateKey: 'sample:rings-metcon',
        idempotencyKey: post.request.body.idempotencyKey,
        sessionDate: '2026-12-02',
        status: 'submitted',
        definition: post.request.body.definition,
        responses: post.request.body.responses,
        plainText: 'Ring hang 2x20s  rest 60s  hold s: 20 18',
        updatedAt: '2026-12-02T18:00:00.000Z',
      },
    });
    fixture.detectChanges();
    expect(text('export-text')).toContain('hold s: 20 18');
  });
});
