// Tutorial 1: load a repo in the Code tool, choose files and settings, build, copy.
import { closePromo } from './lib.mjs';

export const title = "Pack a repo's code for your AI";
export const page = 'code.html';
export const seconds = 85;
const REPO_URL = 'https://github.com/psf/requests/tree/v2.32.3';

export async function prepare(d) {
  await closePromo(d);
}

const num = (s) => Number(String(s).replace(/[^\d]/g, ''));
const fmt = (n) => n.toLocaleString('en-US');

/** @param {Awaited<ReturnType<import('./lib.mjs').startTutorial>>} d */
export async function run(d) {
  const { page } = d;
  await d.card('GitDoco tutorial 1', title, `About ${seconds} seconds · no sound`, 3000);
  await d.caption('GitDoco turns a GitHub repo into <b>one file</b> to paste into an AI chat. It runs in your browser.');

  await d.caption('Paste a repo as <code>owner/repo</code> or a GitHub link. This link points at a release tag of <b>psf/requests</b>, so the code never changes.', { hold: 0 });
  await d.type('#repoUrl', REPO_URL, { delay: 30 });
  await d.wait(1500);
  await d.click('#packBtn', { after: 900 });

  const dialog = page.locator('dialog[open]');
  await d.ring(dialog);
  await d.caption('The first time, a notice explains that your browser fetches the code <b>directly from GitHub</b>.');
  await d.ring(null);
  await d.click(dialog.locator('input[type=checkbox]'), { after: 300 });
  await d.click(dialog.getByRole('button', { name: 'Continue' }), { after: 300 });
  await page.waitForSelector('.tree-checkbox');
  await d.wait(1200);

  const listed = (await page.getByText(/\d+ files listed/).first().textContent()).match(/\d+/)[0];
  await d.ring('#treeCard');
  await d.caption(`All ${listed} files are listed with their sizes. Docs and tests start unticked; <b>Include them</b> adds them back.`);
  await d.ring(null);

  await d.click('#collapseAllBtn', { after: 700 });
  const before = num(await page.locator('#statTokens').textContent());
  await d.caption('Untick what the AI doesn\'t need: here the GitHub settings in <b>.github</b>.', { hold: 0 });
  await d.click(page.getByRole('checkbox', { name: 'Select .github', exact: true }), { after: 900 });
  await d.wait(1200);
  const after = num(await page.locator('#statTokens').textContent());
  if (!(after < before)) throw new Error(`unticking did not lower the estimate (${before} -> ${after})`);

  await d.ring('#budgetBanner');
  await d.caption(`About <b>${fmt(after)}</b> tokens (was ${fmt(before)}) of Claude's 200,000. Before building, this is a rough guess from file sizes.`);
  await d.ring(null);

  await d.click('#optionsToggleBtn', { after: 700 });
  await d.ring('#targetBar');
  await d.caption('In <b>Settings</b>, pick the AI you will paste into. That sets the format and size limit.');
  await d.ring(null);
  await d.caption('<b>Clean up code</b> saves tokens. Here: <b>Remove comments and blank lines</b>.', { hold: 0 });
  await d.ring(page.locator('#minifyMode').locator('xpath=..'));
  await d.select('#minifyMode', 'aggressive', { after: 2200 });
  await d.ring(null);
  await d.click('#optionsToggleBtn', { after: 900 });

  await d.caption('Click <b>Build context</b> to download and pack the ticked files.', { hold: 0 });
  await d.click(page.getByRole('button', { name: 'Build context' }).first(), { after: 300 });
  await page.waitForFunction(() => /Context ready/.test(document.body.innerText), null, { timeout: 120000 });
  await d.wait(1200);

  const summary = page.locator('#summaryCard');
  const text = (await summary.innerText()).replace(/\s+/g, ' ');
  const nFiles = text.match(/(\d+) files included/)?.[1];
  const tokens = text.match(/About ([\d,]+) tokens/)?.[1];
  if (!nFiles || !tokens) throw new Error(`unexpected summary: ${text}`);
  await d.ring(summary);
  await d.caption(`<b>${nFiles} files</b>, about <b>${tokens} tokens</b>, now counted from the packed text. Known keys and tokens are hidden.`);
  await d.ring(null);

  await d.caption('<b>Copy for Claude</b> puts it on the clipboard; <b>Download</b> saves it as a file.', { hold: 0 });
  await d.click('#copyBtn', { after: 1200 });
  const copied = await d.clipboard();
  if (!copied.startsWith('<documents>')) throw new Error(`clipboard: ${copied.slice(0, 80)}`);
  await d.showText('On the clipboard', `${fmt(copied.length)} characters, ready to paste`, copied, { lines: 18, hold: 5000 });

  await d.card('Next', 'Find and pack the issues about one topic', 'The Issues tool does the same for issue threads and pull requests.', 2500, { keep: true });
}
