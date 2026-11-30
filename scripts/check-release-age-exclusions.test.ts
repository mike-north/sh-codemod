/** The age check uses a fixed clock and registry responses supplied in memory. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { checkReleaseAgeExclusions } from './check-release-age-exclusions.ts';

/** At this instant a release published at midnight the previous day expires. */
const now = Date.parse('2026-11-30T00:00:00.000Z');

/** Full metadata carries both indexes, which can disagree for a published version. */
function packument(
  time: Record<string, string> = {},
  versions: Record<string, object> = {},
): Response {
  return Response.json({ time, versions });
}

/** Capture status, diagnostics and destinations without contacting a registry. */
async function check(
  workspace: string,
  response: Response | Error = packument(),
) {
  const requests: string[] = [];
  const messages: string[] = [];
  const status = await checkReleaseAgeExclusions(workspace, {
    now,
    githubActions: true,
    registry: 'https://registry.example/npm',
    fetchRegistry: (url) => {
      requests.push(url.href);
      return response instanceof Error
        ? Promise.reject(response)
        : Promise.resolve(response.clone());
    },
    write: (message) => messages.push(message),
  });
  return { status, requests, messages };
}

await test('a pin expires at the default age and annotates its YAML line', async () => {
  const result = await check(
    'minimumReleaseAgeExclude:\n  # Temporary pin\n  - sh-ast@0.13.0 # Comment\n',
    packument({ '0.13.0': '2026-11-29T00:00:00.000Z' }),
  );
  assert.equal(result.status, 1);
  assert.deepEqual(result.requests, ['https://registry.example/npm/sh-ast']);
  assert.equal(result.messages.length, 1);
  assert.match(
    result.messages[0] ?? '',
    /^::error file=pnpm-workspace\.yaml,line=3::.*sh-ast@0\.13\.0.*2026-11-29T00:00:00\.000Z.*remove this line/iu,
  );
});

await test('a pin published one millisecond inside the default window passes', async () => {
  const result = await check(
    'minimumReleaseAgeExclude: [sh-ast@0.13.0]\n',
    packument({ '0.13.0': '2026-11-29T00:00:00.001Z' }),
  );
  assert.equal(result.status, 0);
  assert.equal(result.requests.length, 1);
});

await test('bare names and globs are informational and make no requests', async () => {
  const result = await check(
    "minimumReleaseAgeExclude:\n  - sh-ast\n  - '@eslint-sh/*'\n",
  );
  assert.equal(result.status, 0);
  assert.deepEqual(result.requests, []);
  assert.match(
    result.messages.join('\n'),
    /info.*sh-ast.*\n.*info.*@eslint-sh\/\*/iu,
  );
});

await test('the workspace can set a shorter age in minutes', async () => {
  const result = await check(
    'minimumReleaseAge: 10\nminimumReleaseAgeExclude:\n  - sh-ast@0.13.0\n',
    packument({ '0.13.0': '2026-11-29T23:50:00.000Z' }),
  );
  assert.equal(result.status, 1);
});

await test('a pin absent from both version and time indexes passes', async () => {
  const result = await check('minimumReleaseAgeExclude: [sh-ast@0.13.0]');
  assert.equal(result.status, 0);
  assert.equal(result.requests.length, 1);
});

await test('a listed version without a publish time fails', async () => {
  const result = await check(
    'minimumReleaseAgeExclude: [sh-ast@0.13.0]',
    packument({}, { '0.13.0': {} }),
  );
  assert.equal(result.status, 1);
  assert.match(
    result.messages[0] ?? '',
    /missing publish time.*sh-ast@0\.13\.0/iu,
  );
});

await test('publish timestamps require a valid calendar date and an explicit zone', async () => {
  const workspace = 'minimumReleaseAgeExclude: [sh-ast@0.13.0]';
  for (const published of [
    '2026-11-29T00:00:00',
    '2026-11-31T00:00:00Z',
    '2026-11-28T24:00:00Z',
  ]) {
    const result = await check(workspace, packument({ '0.13.0': published }));
    assert.equal(result.status, 1, published);
    assert.match(result.messages[0] ?? '', /invalid publish time/iu, published);
  }
  const result = await check(
    workspace,
    packument({ '0.13.0': '2026-11-29T01:30:00+01:30' }),
  );
  assert.equal(result.status, 1);
  assert.match(result.messages[0] ?? '', /expired.*2026-11-29T00:00:00\.000Z/u);
});

await test('indented keys, next-line values and a flow list retain the version and its line', async () => {
  const result = await check(
    '  minimumReleaseAge:\n    10\n  minimumReleaseAgeExclude:\n    [\n      sh-ast@0.13.0\n    ]\n',
    packument({ '0.13.0': '2026-11-29T23:50:00.000Z' }),
  );
  assert.equal(result.status, 1);
  assert.equal(result.requests.length, 1);
  assert.match(
    result.messages[0] ?? '',
    /^::error file=pnpm-workspace\.yaml,line=5::.*minimum age 10 minutes/u,
  );
});

await test('quoted numeric release ages control expiry', async () => {
  const result = await check(
    'minimumReleaseAge: "43200"\nminimumReleaseAgeExclude: [sh-ast@0.13.0]',
    packument({ '0.13.0': '2026-11-20T00:00:00.000Z' }),
  );
  assert.equal(result.status, 0);
  assert.equal(result.requests.length, 1);
});

await test('a scoped exact-version list keeps fresh and unpublished alternatives', async () => {
  const result = await check(
    "minimumReleaseAgeExclude:\n  - '@scope/pkg@v1.2.3 || 1.2.4-rc.1 || 1.2.5'\n",
    packument({
      '1.2.3': '2026-11-28T00:00:00.000Z',
      '1.2.4-rc.1': '2026-11-29T23:59:00.000Z',
    }),
  );
  assert.equal(result.status, 1);
  assert.deepEqual(result.requests, [
    'https://registry.example/npm/@scope%2Fpkg',
  ]);
  assert.equal(result.messages.length, 1);
  assert.match(
    result.messages[0] ?? '',
    /@scope\/pkg@v1\.2\.3.*remove v1\.2\.3 from this line/iu,
  );
});

await test('non-exact version selectors fail while entries without a version separator stay informational', async () => {
  const result = await check(
    "minimumReleaseAgeExclude:\n  - 'sh-ast@^0.13.0'\n  - 'sh-ast@latest'\n  - '@scope/*@latest'\n  - 'unversioned entry'\n",
  );
  assert.equal(result.status, 1);
  assert.deepEqual(result.requests, []);
  assert.equal(result.messages.length, 4);
  assert.match(
    result.messages[0] ?? '',
    /^::error file=pnpm-workspace\.yaml,line=2::.*sh-ast@\^0\.13\.0/u,
  );
  assert.match(
    result.messages[1] ?? '',
    /^::error file=pnpm-workspace\.yaml,line=3::.*sh-ast@latest/u,
  );
  assert.match(
    result.messages[2] ?? '',
    /^::error file=pnpm-workspace\.yaml,line=4::.*@scope\/\*@latest/u,
  );
  assert.match(result.messages[3] ?? '', /Info:.*unversioned entry/u);
});

await test('expired alternatives in a flow sequence can be removed as one entry', async () => {
  const result = await check(
    "minimumReleaseAgeExclude: ['sh-ast@1.2.3 || 1.2.4', keep-this]\n",
    packument({
      '1.2.3': '2026-11-28T00:00:00.000Z',
      '1.2.4': '2026-11-29T00:00:00.000Z',
    }),
  );
  assert.equal(result.status, 1);
  assert.equal(result.requests.length, 1);
  assert.equal(result.messages.length, 3);
  assert.match(result.messages[0] ?? '', /sh-ast@1\.2\.3.*Remove this entry/u);
  assert.match(result.messages[1] ?? '', /sh-ast@1\.2\.4.*Remove this entry/u);
  assert.match(result.messages[2] ?? '', /Info.*keep-this/u);
});

await test('the check passes without an exclusions key or registry access', async () => {
  assert.deepEqual(await check('allowBuilds: { esbuild: true }\n'), {
    status: 0,
    requests: [],
    messages: [],
  });
});

await test('registry and network failures fail with package and line context', async () => {
  const workspace = 'minimumReleaseAgeExclude:\n  - sh-ast@0.13.0\n';
  for (const [response, reason] of [
    [new Response(null, { status: 503 }), /HTTP 503/u],
    [new Error('connection refused'), /connection refused/u],
    [Response.json({}), /missing publish times/iu],
    [Response.json({ time: {} }), /missing versions/iu],
  ] as const) {
    const result = await check(workspace, response);
    assert.equal(result.status, 1);
    assert.match(
      result.messages[0] ?? '',
      /^::error file=pnpm-workspace\.yaml,line=2::.*sh-ast/u,
    );
    assert.match(result.messages[0] ?? '', reason);
  }
});

await test('the CLI rejects HTTP 404 and 206 metadata responses with line annotations', () => {
  // Keep the fixture under the checkout so the copied entry point can resolve its YAML dependency.
  mkdirSync('.tmp', { recursive: true });
  const root = mkdtempSync(resolve('.tmp/release-age-'));
  try {
    const script = join(root, 'scripts/check-release-age-exclusions.ts');
    mkdirSync(join(root, 'scripts'));
    copyFileSync(
      new URL('./check-release-age-exclusions.ts', import.meta.url),
      script,
    );
    writeFileSync(
      join(root, 'pnpm-workspace.yaml'),
      'minimumReleaseAgeExclude:\n  - sh-ast@0.13.0\n',
    );
    for (const [status, body] of [
      [404, '<h1>Wrong registry route</h1>'],
      [206, '{"time":{},"versions":{}}'],
    ] as const) {
      const stub = `globalThis.fetch = () => Promise.resolve(new Response(${JSON.stringify(body)}, { status: ${String(status)} }));`;
      const result = spawnSync(
        process.execPath,
        [
          '--import',
          `data:text/javascript,${encodeURIComponent(stub)}`,
          script,
        ],
        {
          encoding: 'utf8',
          env: { ...process.env, GITHUB_ACTIONS: 'true' },
        },
      );
      assert.equal(result.status, 1, result.stdout + result.stderr);
      assert.match(
        result.stdout,
        /^::error file=pnpm-workspace\.yaml,line=2::.*sh-ast/u,
      );
      assert.ok(
        result.stdout.includes(`HTTP ${String(status)}`),
        result.stdout,
      );
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
