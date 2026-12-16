/**
 * Training templates and logs.
 * POST /api/system/training-templates — player session or system service key.
 * POST /api/system/training-templates/fork — player's copy; the coach row stays.
 * POST /api/system/training-logs — draft or submit. Submit does not award XP.
 */

import request from 'supertest';
import express, { Express } from 'express';
import { authMiddleware } from '../middleware/auth.middleware';
import {
  MemoryServiceCredentialStore,
  setServiceCredentialStore,
} from '../services/serviceCredential.store';
import {
  MemorySystemQuestStore,
  setSystemQuestStore,
} from '../services/systemQuest.store';
import {
  MemoryTrainingTemplateStore,
  setTrainingTemplateStore,
} from '../services/trainingTemplate.store';
import { SystemQuestRecord } from '../domain/systemQuest';
import { emptyResponses, sampleDefinition } from '../domain/trainingTemplate';

const mockGetUser = jest.fn();

jest.mock('../lib/supabase', () => ({
  getSupabaseAuth: () => ({
    auth: { getUser: (token: string) => mockGetUser(token) },
  }),
  getSupabaseAdmin: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: () => Promise.resolve({ data: null, error: null }),
        }),
      }),
    }),
  }),
}));

jest.mock('../services/data/dataService', () => ({
  getDataService: () => ({
    logActivity: () => {
      throw new Error('training log must not log activity');
    },
    appendXPHistory: () => {
      throw new Error('training log must not award XP');
    },
    upsertCharacterStats: () => {
      throw new Error('training log must not award XP');
    },
  }),
}));

import trainingTemplateRouter from './trainingTemplate.routes';
import systemRouter from './system.routes';

function userApp(authKind: 'user' | 'service' = 'user'): Express {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as express.Request & { userId?: string; authKind?: string }).userId = 'player-1';
    (req as express.Request & { authKind?: string }).authKind = authKind;
    next();
  });
  app.use('/api/system', trainingTemplateRouter);
  app.use('/api/system', systemRouter);
  return app;
}

function authedApp(): Express {
  const app = express();
  app.use(express.json());
  app.use('/api', authMiddleware);
  app.use('/api/system', trainingTemplateRouter);
  app.use('/api/system', systemRouter);
  return app;
}

function checkinQuest(): SystemQuestRecord {
  const now = new Date().toISOString();
  return {
    id: 'quest-checkin',
    userId: 'player-1',
    idempotencyKey: 'grokbot-daily-2026-12-02-training-checkin',
    kind: 'daily',
    title: 'Training check-in',
    description: '',
    objectives: [{ id: 'logged', label: 'Logged', target: 1, progress: 0, done: false, xpReward: { Sage: 5 } }],
    deadline: null,
    scheduledFor: '2026-12-02',
    xpReward: { Sage: 5 },
    rewardNote: null,
    rewardCostsMoney: false,
    rewardApproval: 'not_required',
    penalty: null,
    status: 'active',
    hiddenUntilRevealed: false,
    revealedAt: null,
    source: 'grokbot',
    training: false,
    thursdayTrainingFlag: false,
    recoveryType: null,
    parentQuestId: null,
    targetCostCents: null,
    amountSavedCents: 0,
    inventoryItemId: null,
    resolution: null,
    edits: [],
    createdAt: now,
    updatedAt: now,
    resolvedAt: null,
  };
}

const agentBody = () => ({
  idempotencyKey: 'agent:rings:2026-12-02',
  definition: sampleDefinition(),
});

beforeEach(() => {
  setTrainingTemplateStore(new MemoryTrainingTemplateStore());
  setSystemQuestStore(new MemorySystemQuestStore());
  setServiceCredentialStore(new MemoryServiceCredentialStore());
  mockGetUser.mockReset().mockResolvedValue({ data: { user: null }, error: { message: 'invalid' } });
});

describe('POST /api/system/training-templates', () => {
  it('stores an agent template, replays the key, and leaves the original in place', async () => {
    const created = await request(userApp('service')).post('/api/system/training-templates').send(agentBody());
    expect(created.status).toBe(201);
    expect(created.body.template.source).toBe('agent');
    expect(created.body.idempotentReplay).toBe(false);
    expect(created.body.template.definition.title).toBe('RINGS + MetCon');

    const replay = await request(userApp('service')).post('/api/system/training-templates').send({
      ...agentBody(),
      definition: { ...sampleDefinition(), title: 'Changed' },
    });
    expect(replay.status).toBe(200);
    expect(replay.body.idempotentReplay).toBe(true);
    expect(replay.body.template.definition.title).toBe('RINGS + MetCon');
    expect(replay.body.template.id).toBe(created.body.template.id);
  });

  it('rejects an XP field and a missing key', async () => {
    const xp = await request(userApp()).post('/api/system/training-templates').send({ ...agentBody(), xp: 10 });
    expect(xp.status).toBe(400);
    expect(xp.body.message).toMatch(/does not award XP/);
    const missing = await request(userApp('service')).post('/api/system/training-templates').send({
      definition: sampleDefinition(),
    });
    expect(missing.status).toBe(400);
  });

  it('accepts an explicit Thursday template without creating another row', async () => {
    const definition = { ...sampleDefinition(), sessionDate: '2026-12-03' };
    const created = await request(userApp('service')).post('/api/system/training-templates').send({
      idempotencyKey: 'agent:thu',
      definition,
    });
    expect(created.status).toBe(201);
    expect(created.body.thursdayRestDay).toBe(true);
    const listed = await request(userApp()).get('/api/system/training-templates?date=2026-12-03');
    expect(listed.body.thursdayRestDay).toBe(true);
    expect(listed.body.templates).toHaveLength(1);
    expect(listed.body.samples[0].key).toBe('sample:rings-metcon');
    expect(listed.body.samples[0].definition.title).toBe('RINGS + MetCon');
  });

  it('lets a service key write and read', async () => {
    const minted = await request(userApp()).post('/api/system/credentials').send({ name: 'Coach Bot' });
    const token = minted.body.token as string;
    const app = authedApp();
    const created = await request(app)
      .post('/api/system/training-templates')
      .set('Authorization', `Bearer ${token}`)
      .send({ idempotencyKey: 'agent:service', definition: sampleDefinition() });
    expect(created.status).toBe(201);
    expect(created.body.template.source).toBe('agent');
    const listed = await request(app)
      .get('/api/system/training-templates?date=2026-12-02')
      .set('Authorization', `Bearer ${token}`);
    expect(listed.status).toBe(200);
    expect(listed.body.templates).toHaveLength(1);
  });
});

describe('template edits', () => {
  it('saves a day copy and a library copy without changing the coach template', async () => {
    const created = await request(userApp('service')).post('/api/system/training-templates').send(agentBody());
    const edited = sampleDefinition();
    edited.blocks[0] = { ...edited.blocks[0], name: 'Ring hang paused' } as typeof edited.blocks[0];

    const day = await request(userApp()).post('/api/system/training-templates/fork').send({
      parentKey: 'agent:rings:2026-12-02',
      mode: 'day',
      sessionDate: '2026-12-02',
      definition: edited,
    });
    expect(day.status).toBe(201);
    expect(day.body.template.source).toBe('user');
    expect(day.body.template.forkedFromId).toBe(created.body.template.id);
    expect(day.body.template.definition.blocks[0].name).toBe('Ring hang paused');

    const again = await request(userApp()).post('/api/system/training-templates/fork').send({
      parentKey: 'agent:rings:2026-12-02',
      mode: 'day',
      sessionDate: '2026-12-02',
      definition: { ...edited, title: 'RINGS edited' },
    });
    expect(again.status).toBe(200);
    expect(again.body.created).toBe(false);
    expect(again.body.template.id).toBe(day.body.template.id);
    expect(again.body.template.definition.title).toBe('RINGS edited');

    const library = await request(userApp()).post('/api/system/training-templates/fork').send({
      parentKey: 'agent:rings:2026-12-02',
      mode: 'library',
      definition: edited,
    });
    expect(library.status).toBe(201);
    expect(library.body.template.sessionDate).toBeNull();

    const listed = await request(userApp()).get('/api/system/training-templates?date=2026-12-02');
    const coach = listed.body.templates.find((row: { source: string }) => row.source === 'agent');
    expect(coach.definition.title).toBe('RINGS + MetCon');
    expect(coach.definition.blocks[0].name).toBe('Ring hang');
    expect(listed.body.templates.filter((row: { source: string }) => row.source === 'user')).toHaveLength(2);
  });

  it('refuses to patch a coach template and patches the player copy', async () => {
    const created = await request(userApp('service')).post('/api/system/training-templates').send(agentBody());
    const blocked = await request(userApp()).patch(`/api/system/training-templates/${created.body.template.id}`).send({
      definition: { ...sampleDefinition(), title: 'Overwrite' },
    });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error).toBe('agent_template_immutable');

    const copy = await request(userApp()).post('/api/system/training-templates/fork').send({
      parentKey: 'agent:rings:2026-12-02',
      mode: 'day',
      sessionDate: '2026-12-02',
      definition: sampleDefinition(),
    });
    const patched = await request(userApp()).patch(`/api/system/training-templates/${copy.body.template.id}`).send({
      definition: { ...sampleDefinition(), title: 'My rings' },
    });
    expect(patched.status).toBe(200);
    expect(patched.body.template.definition.title).toBe('My rings');

    const coach = await request(userApp()).get('/api/system/training-templates?date=2026-12-02');
    const original = coach.body.templates.find((row: { id: string }) => row.id === created.body.template.id);
    expect(original.definition.title).toBe('RINGS + MetCon');
  });
});

describe('POST /api/system/training-logs', () => {
  it('keeps a draft, submits it, and marks the check-in objective without XP', async () => {
    const quests = new MemorySystemQuestStore();
    await quests.insert(checkinQuest());
    setSystemQuestStore(quests);

    const definition = sampleDefinition();
    const responses = emptyResponses(definition);
    responses.painBefore.wrist = 2;
    const draft = await request(userApp()).post('/api/system/training-logs').send({
      idempotencyKey: 'session:sample:rings-metcon:2026-12-02',
      templateKey: 'sample:rings-metcon',
      sessionDate: '2026-12-02',
      status: 'draft',
      definition,
      responses,
    });
    expect(draft.status).toBe(201);
    expect(draft.body.log.status).toBe('draft');
    expect(draft.body.checkin).toBeNull();
    expect(draft.body.log.plainText).toContain('wrist 2');

    responses.painBefore.wrist = 4;
    const submitted = await request(userApp()).post('/api/system/training-logs').send({
      idempotencyKey: 'session:sample:rings-metcon:2026-12-02',
      templateKey: 'sample:rings-metcon',
      sessionDate: '2026-12-02',
      status: 'submitted',
      definition,
      responses,
      xp: 99,
    });
    expect(submitted.status).toBe(400);

    const done = await request(userApp()).post('/api/system/training-logs').send({
      idempotencyKey: 'session:sample:rings-metcon:2026-12-02',
      templateKey: 'sample:rings-metcon',
      sessionDate: '2026-12-02',
      status: 'submitted',
      definition,
      responses,
    });
    expect(done.status).toBe(200);
    expect(done.body.log.status).toBe('submitted');
    expect(done.body.log.responses.painBefore.wrist).toBe(4);
    expect(done.body.checkin).toEqual({
      linked: true,
      reason: 'objective_logged',
      questId: 'quest-checkin',
      xpApplied: [],
    });

    const quest = await quests.findById('player-1', 'quest-checkin');
    expect(quest?.status).toBe('active');
    expect(quest?.objectives[0].done).toBe(true);
    expect(quest?.xpReward).toEqual({ Sage: 5 });
    expect(quest?.resolution).toBeNull();

    const back = await request(userApp()).post('/api/system/training-logs').send({
      idempotencyKey: 'session:sample:rings-metcon:2026-12-02',
      templateKey: 'sample:rings-metcon',
      sessionDate: '2026-12-02',
      status: 'draft',
      definition,
      responses,
    });
    expect(back.status).toBe(409);

    const text = await request(userApp()).get(`/api/system/training-logs/${done.body.log.id}/text`);
    expect(text.status).toBe(200);
    expect(text.headers['content-type']).toMatch(/text\/plain/);
    expect(text.text).toContain('Pain before: wrist 4 elbow __ foot __');

    const listed = await request(userApp()).get('/api/system/training-templates?date=2026-12-02');
    expect(listed.body.logs).toHaveLength(1);
    expect(listed.body.logs[0].plainText).toContain('wrist 4');
  });

  it('submits when the check-in quest does not exist', async () => {
    const definition = sampleDefinition();
    const res = await request(userApp()).post('/api/system/training-logs').send({
      idempotencyKey: 'session:sample:rings-metcon:2026-12-04',
      templateKey: 'sample:rings-metcon',
      sessionDate: '2026-12-04',
      status: 'submitted',
      definition,
      responses: emptyResponses(definition),
    });
    expect(res.status).toBe(201);
    expect(res.body.checkin.reason).toBe('quest_not_found');
    expect(res.body.checkin.xpApplied).toEqual([]);
  });

  it('returns 401 without a user', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/system', trainingTemplateRouter);
    const res = await request(app).get('/api/system/training-templates');
    expect(res.status).toBe(401);
  });
});
