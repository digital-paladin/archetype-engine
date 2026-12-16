import express from 'express';
import request from 'supertest';
import legalRouter, { ISSUES_URL, LEGAL_UPDATED } from './legal.routes';

function app() {
  const server = express();
  server.use(legalRouter);
  return server;
}

describe('public legal pages', () => {
  it('GET /privacy returns readable HTML without auth', async () => {
    const res = await request(app()).get('/privacy');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.text).toContain('<h1>Privacy Policy</h1>');
    expect(res.text).toContain(`Last updated: ${LEGAL_UPDATED}`);
    expect(res.text).toContain('December 14, 2026');
    expect(res.text).toContain('daily');
    expect(res.text).toContain('oura_daily_summaries');
    expect(res.text).toContain('Supabase');
    expect(res.text).toContain('Railway');
    expect(res.text).toContain('Disconnect');
    expect(res.text).toContain(ISSUES_URL);
    expect(res.text).toContain('href="/terms"');
    expect(res.text).not.toMatch(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
    expect(res.text).not.toContain('Cannot GET');
  });

  it('GET /terms returns readable HTML without auth', async () => {
    const res = await request(app()).get('/terms');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.text).toContain('<h1>Terms of Service</h1>');
    expect(res.text).toContain(`Last updated: ${LEGAL_UPDATED}`);
    expect(res.text).toContain('as-is');
    expect(res.text).toContain('as is');
    expect(res.text).toContain('daily');
    expect(res.text).toContain(ISSUES_URL);
    expect(res.text).toContain('href="/privacy"');
    expect(res.text).not.toMatch(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  });

  it('accepts a trailing slash on both pages', async () => {
    const server = app();
    const privacy = await request(server).get('/privacy/');
    const terms = await request(server).get('/terms/');
    expect(privacy.status).toBe(200);
    expect(terms.status).toBe(200);
    expect(privacy.text).toContain('Privacy Policy');
    expect(terms.text).toContain('Terms of Service');
  });
});
