/** The age check uses a fixed clock and registry responses supplied in memory. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkReleaseAgeExclusions } from './check-release-age-exclusions.ts';

/** At this instant a release published at midnight the previous day expires. */
const now = Date.parse('2026-11-30T00:00:00.000Z');

/** Capture status, diagnostics and destinations without contacting a registry. */
async function check(
  workspace: string,
  response: Response | Error = Response.json({ time: {} }),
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
    Response.json({ time: { '0.13.0': '2026-11-29T00:00:00.000Z' } }),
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
    Response.json({ time: { '0.13.0': '2026-11-29T00:00:00.001Z' } }),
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
    Response.json({ time: { '0.13.0': '2026-11-29T23:50:00.000Z' } }),
  );
  assert.equal(result.status, 1);
});

await test('an unpublished pin or package passes', async () => {
  const workspace = 'minimumReleaseAgeExclude: [sh-ast@0.13.0]';
  for (const response of [
    Response.json({ time: {} }),
    new Response(null, { status: 404 }),
  ]) {
    const result = await check(workspace, response);
    assert.equal(result.status, 0);
    assert.equal(result.requests.length, 1);
  }
});

await test('a scoped exact-version list keeps fresh and unpublished alternatives', async () => {
  const result = await check(
    "minimumReleaseAgeExclude:\n  - '@scope/pkg@1.2.3 || 1.2.4-rc.1 || 1.2.5'\n",
    Response.json({
      time: {
        '1.2.3': '2026-11-28T00:00:00.000Z',
        '1.2.4-rc.1': '2026-11-29T23:59:00.000Z',
      },
    }),
  );
  assert.equal(result.status, 1);
  assert.deepEqual(result.requests, [
    'https://registry.example/npm/@scope%2Fpkg',
  ]);
  assert.equal(result.messages.length, 1);
  assert.match(
    result.messages[0] ?? '',
    /@scope\/pkg@1\.2\.3.*remove 1\.2\.3 from this line/iu,
  );
});

await test('expired alternatives in a flow sequence can be removed as one entry', async () => {
  const result = await check(
    "minimumReleaseAgeExclude: ['sh-ast@1.2.3 || 1.2.4', keep-this]\n",
    Response.json({
      time: {
        '1.2.3': '2026-11-28T00:00:00.000Z',
        '1.2.4': '2026-11-29T00:00:00.000Z',
      },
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
