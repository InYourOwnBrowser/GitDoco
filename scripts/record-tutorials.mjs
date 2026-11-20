#!/usr/bin/env node
// Records the tutorial videos from the built site into tutorials/out/*.mp4.
//
//   npm run tutorials              # build the site, then record all tutorials
//   npm run tutorials -- 01        # only those whose file name contains "01"
//
// Needs ffmpeg on PATH and Playwright's Chromium. Sample repos are cloned at pinned commits
// into .cache/tutorial-repos/; other API responses are saved in .cache/tutorial-api/ on first
// use and replayed after that (see scripts/tutorials/net.mjs). KEEP_FRAMES=1 keeps the raw
// frames next to each video.
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { OUT, startTutorial } from './tutorials/lib.mjs';

const dir = join(import.meta.dirname, 'tutorials');
const filters = process.argv.slice(2);
const files = readdirSync(dir)
  .filter((f) => /^\d\d-.*\.mjs$/.test(f))
  .filter((f) => filters.length === 0 || filters.some((x) => f.includes(x)))
  .sort();
if (files.length === 0) {
  console.error('no tutorial matches', filters);
  process.exit(1);
}
let failed = false;
for (const f of files) {
  const name = f.replace(/\.mjs$/, '');
  const mod = await import(pathToFileURL(join(dir, f)).href);
  console.log(`recording ${name}: ${mod.title}`);
  const t0 = Date.now();
  const d = await startTutorial(name, { page: mod.page, prepare: mod.prepare, allow: mod.allow });
  try {
    await mod.run(d);
  } catch (e) {
    const shot = join(OUT, `${name}.error.png`);
    await d.page.screenshot({ path: shot }).catch(() => {});
    console.error(`  step failed (screenshot: ${shot})`);
    if (d.problems.length) console.error(`  page problems:\n  ${d.problems.join('\n  ')}`);
    throw e;
  }
  const { mp4 } = await d.finish();
  const probed = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', mp4], { encoding: 'utf8' }));
  console.log(`  ${mp4}: ${probed.toFixed(1)} s of video (${((Date.now() - t0) / 1000).toFixed(0)} s to record)`);
  // The opening card states the length; keep it honest.
  if (mod.seconds && Math.abs(probed - mod.seconds) > Math.max(8, mod.seconds * 0.15)) {
    console.error(`  the title card says about ${mod.seconds} s but the video is ${probed.toFixed(0)} s: update \`seconds\` in ${f}`);
    failed = true;
  }
  const bad = d.unexpectedProblems();
  if (bad.length) {
    console.error(`  page problems:\n  ${bad.join('\n  ')}`);
    failed = true;
  }
}
if (failed) process.exit(1);
