/** Find temporary pnpm exceptions that have outlived the workspace's release-age window. */
import { readFile } from 'node:fs/promises';
import { isScalar, isSeq, LineCounter, parseDocument } from 'yaml';

/** The workspace file is also the destination of CI annotations. */
const workspaceFile = 'pnpm-workspace.yaml';

/** pnpm 11 and later wait one day by default. */
const defaultAge = 1440;

/** Globs and ranges cannot be retired by looking up an individual release. */
const packageName = /^(?:@[\w.-]+\/)?[\w.-]+$/u;

/** Match full SemVer releases, including prerelease and build identifiers. */
const exactVersion =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(?:0|[1-9]\d*|\d*[a-zA-Z-][\da-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][\da-zA-Z-]*))*)?(?:\+[\da-zA-Z-]+(?:\.[\da-zA-Z-]+)*)?$/u;

/** The clock, transport and output can be supplied by callers without changing process state. */
interface IOptions {
  readonly now?: number;
  readonly registry?: string;
  readonly fetchRegistry?: (url: URL) => Promise<Response>;
  readonly githubActions?: boolean;
  readonly write?: (message: string) => void;
}

/** Registry metadata must supply a publish-time dictionary for known packages. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A package that is absent from the registry has no published versions to check. */
async function publishTimes(
  name: string,
  registry: string,
  fetchRegistry: (url: URL) => Promise<Response>,
): Promise<Record<string, unknown>> {
  const base = registry.endsWith('/') ? registry : `${registry}/`;
  const path = encodeURIComponent(name).replace(/^%40/u, '@');
  const response = await fetchRegistry(new URL(path, base));
  if (response.status === 404) {
    return {};
  }
  if (!response.ok) {
    throw new Error(
      `HTTP ${String(response.status)} ${response.statusText}`.trim(),
    );
  }
  const metadata: unknown = await response.json();
  if (!isRecord(metadata) || !isRecord(metadata.time)) {
    throw new Error('Registry metadata is missing publish times');
  }
  return metadata.time;
}

/** Report expired exact pins while keeping any fresh alternatives on the same line. @internal */
export async function checkReleaseAgeExclusions(
  source: string,
  {
    now = Date.now(),
    registry = process.env.npm_config_registry ?? 'https://registry.npmjs.org/',
    fetchRegistry = (url) =>
      fetch(url, { signal: AbortSignal.timeout(15_000) }),
    githubActions = process.env.GITHUB_ACTIONS === 'true',
    write = console.log,
  }: IOptions = {},
): Promise<number> {
  const lines = new LineCounter();
  const workspace = parseDocument(source, { lineCounter: lines });
  const [parseError] = workspace.errors;
  if (parseError) {
    throw parseError;
  }
  const age: unknown = workspace.get('minimumReleaseAge') ?? defaultAge;
  if (typeof age !== 'number' || !Number.isFinite(age) || age < 0) {
    throw new Error(
      'minimumReleaseAge must be a finite, non-negative number of minutes',
    );
  }
  const exclusions: unknown = workspace.get('minimumReleaseAgeExclude', true);
  if (
    exclusions === undefined ||
    (isScalar(exclusions) && exclusions.value === null)
  ) {
    return 0;
  }
  if (!isSeq(exclusions)) {
    throw new Error('minimumReleaseAgeExclude must be a list');
  }

  let status = 0;
  for (const item of exclusions.items) {
    if (!isScalar(item) || typeof item.value !== 'string' || !item.range) {
      throw new Error('minimumReleaseAgeExclude entries must be strings');
    }
    const entry = item.value;
    const { line } = lines.linePos(item.range[0]);
    const separator = entry.lastIndexOf('@');
    const name = entry.slice(0, separator);
    const versions = entry
      .slice(separator + 1)
      .split('||')
      .map((version) => version.trim());
    if (
      separator <= 0 ||
      !packageName.test(name) ||
      !versions.every((version) => exactVersion.test(version))
    ) {
      write(
        `${workspaceFile}:${String(line)}: Info: ${JSON.stringify(entry)} is not pinned to exact versions`,
      );
      continue;
    }

    const wholeEntryHint =
      exclusions.flow || lines.linePos(item.range[1] - 1).line !== line
        ? 'Remove this entry'
        : 'Remove this line';
    try {
      const times = await publishTimes(name, registry, fetchRegistry);
      const expired = versions.flatMap((version) => {
        if (!Object.hasOwn(times, version)) {
          return [];
        }
        const published = times[version];
        const timestamp =
          typeof published === 'string' ? Date.parse(published) : NaN;
        if (!Number.isFinite(timestamp)) {
          throw new Error(`Invalid publish time for ${name}@${version}`);
        }
        return now - timestamp >= age * 60_000
          ? [{ version, published: new Date(timestamp).toISOString() }]
          : [];
      });
      for (const { version, published } of expired) {
        status = 1;
        const hint =
          expired.length === versions.length
            ? wholeEntryHint
            : `Remove ${version} from this line`;
        write(
          errorAt(
            line,
            `${name}@${version} has expired (published ${published}, minimum age ${String(age)} minutes). ${hint}.`,
            githubActions,
          ),
        );
      }
    } catch (error) {
      status = 1;
      write(
        errorAt(
          line,
          `Could not check publish times for ${name}: ${error instanceof Error ? error.message : String(error)}`,
          githubActions,
        ),
      );
    }
  }
  return status;
}

/** Escape untrusted diagnostic text so Actions reads it as one workflow command. */
function errorAt(
  line: number,
  message: string,
  githubActions: boolean,
): string {
  if (!githubActions) {
    return `${workspaceFile}:${String(line)}: ${message}`;
  }
  const escaped = message
    .replaceAll('%', '%25')
    .replaceAll('\r', '%0D')
    .replaceAll('\n', '%0A');
  return `::error file=${workspaceFile},line=${String(line)}::${escaped}`;
}

if (import.meta.main) {
  try {
    const source = await readFile(
      new URL(`../${workspaceFile}`, import.meta.url),
      'utf8',
    );
    process.exitCode = await checkReleaseAgeExclusions(source);
  } catch (error) {
    console.error(
      `${workspaceFile}: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  }
}
