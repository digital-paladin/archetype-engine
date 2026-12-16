import {
  EMPTY_SAMPLE_TEXT,
  SAMPLE_RINGS_METCON,
  addBlock,
  blankExercise,
  emptyResponses,
  isThursday,
  moveBlock,
  parseDefinition,
  parseResponses,
  reconcileResponses,
  removeBlock,
  renderSession,
  reorderBlocks,
  sampleDefinition,
  setExerciseField,
  setPainSites,
  setPrescriptionType,
  suggestTemplate,
  updateExercise,
} from './trainingTemplate';
import { TrainingDefinition, TrainingResponses } from './trainingTemplate';

function filled(definition: TrainingDefinition, mutate: (responses: TrainingResponses) => void): TrainingResponses {
  const responses = emptyResponses(definition);
  mutate(responses);
  return parseResponses(definition, responses);
}

describe('training template schema', () => {
  it('parses the sample and rejects a pain score outside 0–10', () => {
    const definition = parseDefinition(SAMPLE_RINGS_METCON);
    expect(definition.blocks).toHaveLength(9);
    expect(definition.painSites.map(site => site.label)).toEqual(['wrist', 'elbow', 'foot']);
    const responses = emptyResponses(definition);
    responses.painBefore.wrist = 11;
    expect(() => parseResponses(definition, responses)).toThrow(/between 0 and 10/);
    responses.painBefore.wrist = 0;
    responses.painAfter.foot = 10;
    expect(parseResponses(definition, responses).painAfter.foot).toBe(10);
  });

  it('rejects RPE outside 1–10 and accepts the ends of the scale', () => {
    const definition = sampleDefinition();
    const low = emptyResponses(definition);
    low.rpe = 0;
    expect(() => parseResponses(definition, low)).toThrow(/RPE/);
    const high = emptyResponses(definition);
    high.rpe = 11;
    expect(() => parseResponses(definition, high)).toThrow(/RPE/);
    const ok = emptyResponses(definition);
    ok.rpe = 1;
    ok.durationMinutes = 10;
    expect(parseResponses(definition, ok).rpe).toBe(1);
    ok.rpe = 10;
    expect(parseResponses(definition, ok).rpe).toBe(10);
  });

  it('knows Thursday and does not auto-pick a workout that day', () => {
    expect(isThursday('2026-12-02')).toBe(false);
    expect(isThursday('2026-12-03')).toBe(true);
    const sample = { key: 'sample:rings-metcon', source: 'sample' as const, sessionDate: '2026-12-02' };
    const library = { key: 'library:rings', source: 'user' as const, sessionDate: null };
    expect(suggestTemplate('2026-12-03', [sample, library])).toBeNull();
    expect(suggestTemplate('2026-12-02', [sample, library])?.key).toBe('sample:rings-metcon');
    const assigned = { key: 'agent:thu', source: 'agent' as const, sessionDate: '2026-12-03' };
    expect(suggestTemplate('2026-12-03', [sample, assigned])?.key).toBe('agent:thu');
  });
});

describe('training session text export', () => {
  it('renders the empty sample with the same blanks as the coach template', () => {
    const definition = sampleDefinition();
    expect(renderSession(definition, emptyResponses(definition), '2026-12-02')).toBe(EMPTY_SAMPLE_TEXT);
  });

  it('fills the blanks and does not mention XP', () => {
    const definition = sampleDefinition();
    const text = renderSession(definition, filled(definition, responses => {
      responses.painBefore.wrist = 1;
      responses.painBefore.elbow = 0;
      responses.painBefore.foot = 2;
      responses.painAfter.wrist = 2;
      responses.painAfter.elbow = 1;
      responses.painAfter.foot = 2;
      responses.rpe = 7;
      responses.durationMinutes = 55;
      responses.notes = 'smooth rings';
      const hang = responses.blocks['ring-hang'];
      if (hang.kind === 'exercise') {
        hang.sets[0].holdSeconds = 20;
        hang.sets[1].holdSeconds = 18;
      }
      const dips = responses.blocks['ring-dips'];
      if (dips.kind === 'exercise') {
        dips.sets[0].reps = 5;
        dips.sets[1].reps = 5;
        dips.sets[2].reps = 4;
        dips.assistLb = 20;
      }
      const gate = responses.blocks['gate-1'];
      if (gate.kind === 'retest') {
        gate.lines['strict-pull-ups'] = 6;
        gate.lines['squat-hold'] = 45;
      }
      const metcon = responses.blocks.metcon;
      if (metcon.kind === 'circuit') {
        metcon.moves['push-ups'].count = 20;
        metcon.moves['pull-ups'].count = 8;
        metcon.moves['pull-ups'].assistLb = 10;
        metcon.moves.pistols.count = 5;
      }
      const neck = responses.blocks.neck;
      if (neck.kind === 'finisher') neck.done = true;
    }), '2026-12-02');

    expect(text).toContain('Pain before: wrist 1 elbow 0 foot 2');
    expect(text).toContain('Ring hang 2x20s  rest 60s  hold s: 20 18');
    expect(text).toContain('Ring dips 3x5 (regress: assisted 3x3-5)  rest 90-120s  reps: 5 5 4  assist lb: 20');
    expect(text).toContain('Gate 1 retest: strict pull-ups max 6 | squat hold 45 s');
    expect(text).toContain('MetCon: push-ups 20 | strict/assisted pull-ups 8 (assist lb 10) | pistols/box 5 per leg  rest 60s between moves');
    expect(text).toContain('Neck finisher 10 min: done yes');
    expect(text).toContain('Pain after: wrist 2 elbow 1 foot 2');
    expect(text).toContain('Intensity (RPE): 7');
    expect(text).toContain('Duration min: 55');
    expect(text).toContain('smooth rings');
    expect(text.toLowerCase()).not.toContain('xp');
  });
});

describe('edit operations', () => {
  function exercise(definition: TrainingDefinition, id: string) {
    const block = definition.blocks.find(item => item.id === id);
    if (!block || block.kind !== 'exercise') throw new Error(id);
    return block;
  }

  it('renames an exercise and keeps the reps already entered', () => {
    const definition = sampleDefinition();
    const responses = filled(definition, draft => {
      const block = draft.blocks['scap-pull-ups'];
      if (block.kind === 'exercise') block.sets[0].reps = 8;
    });
    const next = updateExercise(definition, 'scap-pull-ups', { name: 'Scap shrugs' });
    const kept = reconcileResponses(next, responses);
    expect(exercise(next, 'scap-pull-ups').name).toBe('Scap shrugs');
    const block = kept.blocks['scap-pull-ups'];
    expect(block.kind).toBe('exercise');
    if (block.kind === 'exercise') expect(block.sets[0].reps).toBe(8);
  });

  it('changes the prescription and keeps values for sets that remain', () => {
    const definition = sampleDefinition();
    const responses = filled(definition, draft => {
      const block = draft.blocks['scap-pull-ups'];
      if (block.kind === 'exercise') {
        block.sets[0].reps = 8;
        block.sets[1].reps = 7;
        block.sets[2].reps = 6;
      }
    });
    const fewer = updateExercise(definition, 'scap-pull-ups', {
      prescription: { type: 'sets_reps', sets: 2, reps: 6 },
      rest: '45s',
      regression: 'band',
    });
    const kept = reconcileResponses(fewer, responses);
    const block = kept.blocks['scap-pull-ups'];
    if (block.kind !== 'exercise') throw new Error('expected exercise');
    expect(block.sets.map(set => set.reps)).toEqual([8, 7]);
    expect(exercise(fewer, 'scap-pull-ups').rest).toBe('45s');
    expect(exercise(fewer, 'scap-pull-ups').regression).toBe('band');

    const more = updateExercise(fewer, 'scap-pull-ups', {
      prescription: { type: 'sets_reps', sets: 3, reps: 6 },
    });
    const padded = reconcileResponses(more, kept);
    const again = padded.blocks['scap-pull-ups'];
    if (again.kind !== 'exercise') throw new Error('expected exercise');
    expect(again.sets.map(set => set.reps)).toEqual([8, 7, null]);
  });

  it('switches a field off and drops that number', () => {
    const definition = sampleDefinition();
    const responses = filled(definition, draft => {
      const block = draft.blocks['ring-dips'];
      if (block.kind === 'exercise') block.assistLb = 15;
    });
    const edited = updateExercise(definition, 'ring-dips', setExerciseField(exercise(definition, 'ring-dips'), 'assistLb', 'off'));
    const kept = reconcileResponses(edited, responses);
    const block = kept.blocks['ring-dips'];
    if (block.kind !== 'exercise') throw new Error('expected exercise');
    expect(block.assistLb).toBeNull();
    expect(exercise(edited, 'ring-dips').perExercise).not.toContain('assistLb');
  });

  it('adds, removes, and reorders blocks without mixing up entered values', () => {
    let definition = sampleDefinition();
    const responses = filled(definition, draft => {
      const block = draft.blocks['ring-hang'];
      if (block.kind === 'exercise') block.sets[0].holdSeconds = 20;
    });
    definition = moveBlock(definition, 0, 1);
    expect(definition.blocks[0].id).toBe('scap-pull-ups');
    expect(definition.blocks[1].id).toBe('ring-hang');
    definition = reorderBlocks(definition, 1, 0);
    expect(definition.blocks[0].id).toBe('ring-hang');
    const added = blankExercise('extra-row');
    definition = addBlock(definition, added, 1);
    expect(definition.blocks[1].id).toBe('extra-row');
    const kept = reconcileResponses(definition, responses);
    const hang = kept.blocks['ring-hang'];
    if (hang.kind !== 'exercise') throw new Error('expected exercise');
    expect(hang.sets[0].holdSeconds).toBe(20);
    const extra = kept.blocks['extra-row'];
    if (extra.kind !== 'exercise') throw new Error('expected exercise');
    expect(extra.sets[0].reps).toBeNull();
    definition = removeBlock(definition, 'extra-row');
    expect(definition.blocks.some(block => block.id === 'extra-row')).toBe(false);
    expect(reconcileResponses(definition, kept).blocks['extra-row']).toBeUndefined();
  });

  it('edits pain sites, retest lines, circuit moves, and finishers in place', () => {
    let definition = sampleDefinition();
    const responses = filled(definition, draft => {
      draft.painBefore.wrist = 3;
      const gate = draft.blocks['gate-1'];
      if (gate.kind === 'retest') gate.lines['strict-pull-ups'] = 4;
      const metcon = draft.blocks.metcon;
      if (metcon.kind === 'circuit') metcon.moves['push-ups'].count = 12;
      const neck = draft.blocks.neck;
      if (neck.kind === 'finisher') neck.done = true;
    });
    definition = setPainSites(definition, [
      { id: 'wrist', label: 'left wrist' },
      { id: 'elbow', label: 'elbow' },
      { id: 'foot', label: 'foot' },
      { id: 'knee', label: 'knee' },
    ]);
    const gate = definition.blocks.find(block => block.id === 'gate-1');
    if (!gate || gate.kind !== 'retest') throw new Error('gate');
    gate.lines[0] = { ...gate.lines[0], label: 'strict pull-ups' };
    const metcon = definition.blocks.find(block => block.id === 'metcon');
    if (!metcon || metcon.kind !== 'circuit') throw new Error('metcon');
    metcon.moves[0] = { ...metcon.moves[0], label: 'push-ups strict' };
    metcon.restBetween = '45s';
    const neck = definition.blocks.find(block => block.id === 'neck');
    if (!neck || neck.kind !== 'finisher') throw new Error('neck');
    neck.name = 'Neck';
    neck.durationMinutes = 8;
    const next = parseDefinition(definition);
    const kept = reconcileResponses(next, responses);
    expect(kept.painBefore.wrist).toBe(3);
    expect(kept.painBefore.knee).toBeNull();
    const gateResponse = kept.blocks['gate-1'];
    if (gateResponse.kind !== 'retest') throw new Error('gate');
    expect(gateResponse.lines['strict-pull-ups']).toBe(4);
    const metconResponse = kept.blocks.metcon;
    if (metconResponse.kind !== 'circuit') throw new Error('metcon');
    expect(metconResponse.moves['push-ups'].count).toBe(12);
    const neckResponse = kept.blocks.neck;
    if (neckResponse.kind !== 'finisher') throw new Error('neck');
    expect(neckResponse.done).toBe(true);
    expect(next.painSites[0].label).toBe('left wrist');
  });

  it('can switch a hold into a rep prescription without dropping the block id', () => {
    const definition = sampleDefinition();
    const block = exercise(definition, 'ring-hang');
    const switched = setPrescriptionType(block, 'sets_reps');
    expect(switched.prescription).toEqual({ type: 'sets_reps', sets: 2, reps: 8 });
    const next = updateExercise(definition, 'ring-hang', { prescription: switched.prescription, perSet: ['reps'] });
    expect(next.blocks[0].id).toBe('ring-hang');
  });
});
