import { Router, Request, Response } from 'express';

/** Public pages Oura's developer portal requires before an OAuth app can be registered. */
export const LEGAL_UPDATED = 'December 14, 2026';
export const ISSUES_URL = 'https://github.com/digital-paladin/archetype-engine/issues';

const router = Router();

function page(title: string, body: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} — Archetype Engine</title>
<style>
  :root { color-scheme: light; }
  body {
    margin: 0;
    background: #f6f4ef;
    color: #1c1917;
    font-family: Georgia, "Iowan Old Style", Palatino, "Palatino Linotype", serif;
    line-height: 1.55;
  }
  main { max-width: 40rem; margin: 0 auto; padding: 2.5rem 1.25rem 4rem; }
  h1 { font-size: 1.8rem; line-height: 1.2; margin: 0 0 0.35rem; }
  h2 { font-size: 1.15rem; margin: 1.75rem 0 0.45rem; }
  p, li { font-size: 1.05rem; }
  ul { padding-left: 1.2rem; }
  .meta { color: #44403c; margin-top: 0; }
  a { color: #1d4ed8; }
  nav { margin-top: 2.25rem; }
</style>
</head>
<body>
<main>
<h1>${title}</h1>
<p class="meta">Last updated: ${LEGAL_UPDATED}</p>
${body}
</main>
</body>
</html>`;
}

function privacyBody(): string {
  return `
<p>Archetype Engine is a personal gamification app. You log food, water, activity, sleep, and related habits, and the app shows that log as experience points and quests. It is run by its owner. This page describes what the software actually does with information.</p>
<p>The API that serves this page runs on <a href="https://railway.com">Railway</a>. Accounts and logged data are stored in this app's own PostgreSQL database, hosted by <a href="https://supabase.com">Supabase</a>. Sign-in uses Supabase Auth.</p>

<h2>Account</h2>
<p>Creating an account stores an email address and a birth date in the Supabase database. The birth date is the character's overall level, which is your age in years. You can sign in with email and password. A one-time sign-in link and a password-reset link are emails sent by Supabase. After sign-in, the app keeps the session token in the browser's local storage.</p>

<h2>What you log</h2>
<p>The same database stores what you submit: meals and food notes, water, activity, sleep, quests, skill progress, and notes. Optional screens can also store body measurements and clinical results you import.</p>

<h2>Oura</h2>
<p>Connecting an Oura account is optional. The connection uses OAuth and requests only the <code>daily</code> scope. That scope is daily summaries of sleep, activity, and readiness. The app does not request the <code>email</code>, <code>personal</code>, <code>heartrate</code>, <code>workout</code>, <code>tag</code>, <code>session</code>, or <code>spo2</code> scopes.</p>
<p>Each synced day is stored in the <code>oura_daily_summaries</code> table in that Supabase database. The last sync is stored in <code>oura_sync_status</code>. The access token and the refresh token are encrypted before they are written to <code>wearable_tokens</code>.</p>
<p>When a day has an Oura sleep score above zero, or measured sleep hours, and the journal day does not already have sleep hours, the app copies the missing score and hours onto the daily journal. A journal day that already has sleep hours is left as it is. Readiness stays on the Oura summary row and is not written onto the journal. After a sync, the app can read the stored sleep and readiness summaries when it grants in-app experience or a temporary status. The readiness score itself is not written into an experience-point column.</p>
<p>The app reads those summaries from Oura. It does not send your journal or other logs to Oura.</p>
<p>You can disconnect Oura from the Integrations screen. Disconnect deletes that account's Oura tokens and that account's rows in <code>oura_daily_summaries</code> and <code>oura_sync_status</code>. Sleep values already copied onto the journal stay there.</p>

<h2>Other optional features</h2>
<p>These run only when that feature is used, and they use the same database:</p>
<ul>
<li>Legacy Fitbit or Google Health, if you connect one, stores that connection's tokens and the records the sync reads.</li>
<li>Todoist, if you connect it, stores an encrypted API token for that account.</li>
<li>A food estimate sends the food text you entered to the USDA FoodData Central API and can save the estimate.</li>
<li>Paid checkout, if you start it, sends the account email and user id to Stripe and stores the Stripe customer id.</li>
</ul>
<p>If a Toggl token is set on the server, workout sync can read an overlapping Toggl entry to name the session. That token is a server setting, not a per-account connection.</p>

<h2>Sharing</h2>
<p>Personal data is not sold. It is not shared with third parties beyond the hosting providers this app uses — Railway for this API, and Supabase for the database and accounts — except when you use an optional feature that calls the service named above (Oura, Fitbit, Google Health, Todoist, USDA, or Stripe).</p>

<h2>Deletion</h2>
<p>Disconnect Oura as described above. The app has no control that deletes an entire account. To ask for your account and the data stored for it to be deleted, open an issue on <a href="${ISSUES_URL}">the GitHub repository</a>.</p>

<h2>Changes</h2>
<p>When this page changes, the date at the top changes with it.</p>

<h2>Contact</h2>
<p>Questions about this page go to <a href="${ISSUES_URL}">${ISSUES_URL}</a>.</p>
<nav><a href="/terms">Terms of Service</a></nav>`;
}

function termsBody(): string {
  return `
<p>Archetype Engine is a personal gamification app for logging food, water, activity, sleep, and related habits, and for showing that log as experience points and quests. It is run by its owner.</p>
<p>The source code in the public repository is under the MIT License. That license states that the software is provided "as is", without warranty of any kind. The running app is provided as-is on the same terms.</p>

<h2>Using the app</h2>
<p>The running app uses an account. You are responsible for the information you enter and for any account you choose to connect, including Oura.</p>
<p>Oura access, when you connect it, is the <code>daily</code> scope only: daily summaries of sleep, activity, and readiness. You can disconnect Oura from the Integrations screen. What is stored, and how to ask for deletion, is on the <a href="/privacy">Privacy Policy</a>.</p>

<h2>Records in the app</h2>
<p>Experience points, sleep scores, and food estimates are records inside the app. They are a game layer on top of the log. They are not medical, nutrition, or training advice.</p>

<h2>Changes</h2>
<p>The owner can change or stop the app. These terms describe the software as of the date above. When they change, that date changes.</p>

<h2>Contact</h2>
<p>Open an issue at <a href="${ISSUES_URL}">${ISSUES_URL}</a>.</p>
<nav><a href="/privacy">Privacy Policy</a></nav>`;
}

function send(res: Response, title: string, body: string): void {
  res.status(200).type('html').send(page(title, body));
}

router.get(['/privacy', '/privacy/'], (_req: Request, res: Response) => {
  send(res, 'Privacy Policy', privacyBody());
});

router.get(['/terms', '/terms/'], (_req: Request, res: Response) => {
  send(res, 'Terms of Service', termsBody());
});

export default router;
