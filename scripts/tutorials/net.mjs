// Network for the tutorial videos. Every request the page makes to GitHub or deps.dev is
// answered here, so recordings are repeatable and never hit GitHub's anonymous rate limit:
//
// - Repos listed in GIT_REPOS are served from a git checkout pinned to a commit SHA (git
//   verifies every object's hash), as a small stand-in for the GitHub REST endpoints the Code
//   and Dependencies tools use: repo metadata, the recursive tree, and raw file contents.
// - Everything else (deps.dev, issues, discussions) is fetched live once and saved under
//   .cache/tutorial-api/; later runs replay the saved copy. Set TUTORIAL_OFFLINE=1 to fail
//   instead of fetching, or delete the folder to take a fresh snapshot.
//
// GitHub rate-limit headers on stand-in responses count down from 60, like an anonymous
// visitor's, so the "requests left" counter in the video shows what a new user would see.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Sample repositories, pinned. `ref` is the tag the video types; `commit` is what it must
 * resolve to. The metadata fields are what GitHub's /repos/{owner}/{repo} reports for them.
 */
export const GIT_REPOS = {
  'psf/requests': {
    ref: 'v2.32.3',
    commit: '0e322af87745eff34caffe4df68456ebc20d9068',
    license: { key: 'apache-2.0', spdx_id: 'Apache-2.0', name: 'Apache License 2.0' },
    default_branch: 'main',
    description: 'A simple, yet elegant, HTTP library.',
  },
};

const sha256 = (s) => createHash('sha256').update(s).digest('hex');

function gitDir(cache, full) {
  const spec = GIT_REPOS[full];
  const dir = join(cache, 'tutorial-repos', `${full.replace('/', '__')}@${spec.ref}.git`);
  if (!existsSync(dir)) {
    console.log(`cloning ${full} at ${spec.ref}...`);
    mkdirSync(join(cache, 'tutorial-repos'), { recursive: true });
    execFileSync('git', ['clone', '-q', '--bare', '--depth', '1', '--branch', spec.ref, `https://github.com/${full}`, dir], { stdio: 'inherit' });
  }
  const got = execFileSync('git', ['-C', dir, 'rev-parse', `${spec.ref}^{commit}`], { encoding: 'utf8' }).trim();
  if (got !== spec.commit) throw new Error(`${full} ${spec.ref} is ${got}, expected ${spec.commit} (tag moved?)`);
  return dir;
}

export function createNetwork({ cache, offline = !!process.env.TUTORIAL_OFFLINE }) {
  const apiDir = join(cache, 'tutorial-api');
  const repos = Object.fromEntries(Object.keys(GIT_REPOS).map((k) => [k.toLowerCase(), { ...GIT_REPOS[k], full: k, dir: gitDir(cache, k) }]));
  const log = []; // every request, for debugging a recording
  let used = 0; // GitHub API requests answered by the stand-in
  const reset = Math.floor(Date.now() / 1000) + 3600;

  const ghHeaders = (extra = {}) => ({
    'content-type': 'application/json; charset=utf-8',
    'access-control-allow-origin': '*',
    'access-control-expose-headers': 'Link, Retry-After, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset, X-RateLimit-Used',
    'x-ratelimit-limit': '60',
    'x-ratelimit-remaining': String(Math.max(0, 60 - used)),
    'x-ratelimit-used': String(used),
    'x-ratelimit-reset': String(reset),
    ...extra,
  });
  const json = (body, status = 200) => ({ status, headers: ghHeaders(), body: JSON.stringify(body) });

  const git = (repo, args, opts = {}) => execFileSync('git', ['-C', repo.dir, ...args], { maxBuffer: 64 << 20, ...opts });
  const resolve = (repo, ref) => {
    if (ref === repo.ref || ref === repo.commit || ref === `refs/tags/${repo.ref}`) return repo.commit;
    return null; // only the pinned version exists here
  };

  /** Answers a GitHub request from a pinned checkout, or returns null if it is not one. */
  function fromGit(url) {
    const u = new URL(url);
    let m;
    if (u.hostname === 'raw.githubusercontent.com') {
      const [, owner, name, ...rest] = decodeURIComponent(u.pathname).split('/');
      const repo = repos[`${owner}/${name}`.toLowerCase()];
      if (!repo) return null;
      // The ref may itself contain slashes (refs/tags/x); try the longest match first.
      for (let i = rest.length - 1; i >= 1; i--) {
        const commit = resolve(repo, rest.slice(0, i).join('/'));
        if (!commit) continue;
        try {
          const body = git(repo, ['show', `${commit}:${rest.slice(i).join('/')}`], { stdio: ['ignore', 'pipe', 'ignore'] });
          return { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8', 'access-control-allow-origin': '*' }, body };
        } catch {
          return { status: 404, headers: { 'access-control-allow-origin': '*' }, body: '404: Not Found' };
        }
      }
      return { status: 404, headers: { 'access-control-allow-origin': '*' }, body: '404: Not Found' };
    }
    if (u.hostname !== 'api.github.com') return null;
    if (u.pathname === '/rate_limit') {
      const core = { limit: 60, remaining: Math.max(0, 60 - used), used, reset };
      return json({ resources: { core }, rate: core });
    }
    m = /^\/repos\/([^/]+)\/([^/]+)(\/.*)?$/.exec(decodeURIComponent(u.pathname));
    const repo = m && repos[`${m[1]}/${m[2]}`.toLowerCase()];
    if (!repo) return null;
    used++;
    const rest = m[3] ?? '';
    const [owner, name] = repo.full.split('/');
    if (rest === '') {
      return json({
        name, full_name: repo.full, owner: { login: owner, type: 'Organization' }, private: false,
        html_url: `https://github.com/${repo.full}`, description: repo.description,
        default_branch: repo.default_branch, license: { ...repo.license, url: `https://api.github.com/licenses/${repo.license.key}` },
        visibility: 'public', has_issues: true,
      });
    }
    if ((m = /^\/git\/trees\/(.+)$/.exec(rest))) {
      const commit = resolve(repo, m[1]);
      if (!commit) return json({ message: 'Not Found' }, 404);
      const recursive = u.searchParams.has('recursive');
      const lines = git(repo, ['ls-tree', '-l', ...(recursive ? ['-r', '-t'] : []), commit], { encoding: 'utf8' }).trim().split('\n');
      const tree = lines.map((line) => {
        const [meta, path] = line.split('\t');
        const [mode, type, sha, size] = meta.split(/\s+/);
        return { path, mode, type, sha, ...(type === 'blob' ? { size: Number(size) } : {}), url: `https://api.github.com/repos/${repo.full}/git/${type}s/${sha}` };
      });
      const treeSha = git(repo, ['rev-parse', `${commit}^{tree}`], { encoding: 'utf8' }).trim();
      return json({ sha: treeSha, url: u.href, tree, truncated: false });
    }
    if ((m = /^\/contents\/(.+)$/.exec(rest))) {
      const commit = resolve(repo, u.searchParams.get('ref') ?? repo.ref);
      if (!commit) return json({ message: 'Not Found' }, 404);
      try {
        const content = git(repo, ['show', `${commit}:${m[1]}`], { stdio: ['ignore', 'pipe', 'ignore'] });
        return json({ type: 'file', encoding: 'base64', path: m[1], name: m[1].split('/').pop(), size: content.length, content: content.toString('base64') });
      } catch {
        return json({ message: 'Not Found' }, 404);
      }
    }
    return json({ message: 'Not Found (not in the tutorial stand-in)' }, 404);
  }

  /** Live fetch, saved for replay. */
  async function fromCache(req) {
    const method = req.method();
    const body = req.postData() ?? '';
    const key = sha256(`${method} ${req.url()}\n${body}`);
    const file = join(apiDir, `${key}.json`);
    if (existsSync(file)) {
      const saved = JSON.parse(readFileSync(file, 'utf8'));
      return { status: saved.status, headers: saved.headers, body: Buffer.from(saved.body, 'base64') };
    }
    if (offline) throw new Error(`not in the tutorial cache (TUTORIAL_OFFLINE): ${method} ${req.url()}`);
    const headers = { accept: req.headers().accept ?? '*/*' };
    if (req.headers()['content-type']) headers['content-type'] = req.headers()['content-type'];
    const res = await fetch(req.url(), { method, headers, body: method === 'GET' || method === 'HEAD' ? undefined : body });
    const keep = ['content-type', 'link', 'retry-after', 'x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-used', 'x-ratelimit-reset'];
    const saved = {
      url: req.url(), method, status: res.status,
      headers: {
        ...Object.fromEntries(keep.filter((h) => res.headers.has(h)).map((h) => [h, res.headers.get(h)])),
        'access-control-allow-origin': '*',
        'access-control-expose-headers': 'Link, Retry-After, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset, X-RateLimit-Used',
      },
      body: Buffer.from(await res.arrayBuffer()).toString('base64'),
    };
    // Only keep successes and plain "not found"s: a rate-limit or server error must not be replayed.
    if (res.ok || res.status === 404) {
      mkdirSync(apiDir, { recursive: true });
      writeFileSync(file, JSON.stringify(saved));
    }
    return { status: saved.status, headers: saved.headers, body: Buffer.from(saved.body, 'base64') };
  }

  /** Installs the routes on a Playwright context. */
  async function install(context, problems) {
    // Nothing else may leave the machine. (Playwright tries the last-registered route first,
    // so this catch-all goes in before the specific routes below.)
    await context.route(/^https?:\/\/(?!127\.0\.0\.1[:/])/, (route) => {
      problems.push(`unexpected request: ${route.request().url()}`);
      return route.abort();
    });
    await context.route(/^https:\/\/(api\.github\.com|raw\.githubusercontent\.com|api\.deps\.dev)\//, async (route) => {
      const req = route.request();
      if (req.method() === 'OPTIONS') {
        return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, POST' } });
      }
      try {
        const res = fromGit(req.url()) ?? (await fromCache(req));
        log.push(`${res.status} ${req.method()} ${req.url()}`);
        if (res.status >= 400 && res.status !== 404) problems.push(`HTTP ${res.status}: ${req.url()}`);
        await route.fulfill(res);
      } catch (e) {
        problems.push(`network: ${e.message}`);
        await route.abort();
      }
    });
  }

  return { install, log };
}
