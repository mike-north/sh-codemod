/** Find temporary pnpm exceptions that have outlived the workspace's release-age window. */
import { readFile } from 'node:fs/promises';
import { isScalar, isSeq, LineCounter, parseDocument } from 'yaml';

/** The workspace file is also the destination of CI annotations. */
const workspaceFile = 'pnpm-workspace.yaml';

/** pnpm 11 and later wait one day by default. */
const defaultAge = 1440;

/** Exact pins take a registry name without wildcards. */
const packageName = /^(?:@[\w.-]+\/)?[\w.-]+$/u;

/** Match full SemVer releases with the optional v prefix pnpm accepts. */
const exactVersion =
  /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(?:0|[1-9]\d*|\d*[a-zA-Z-][\da-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][\da-zA-Z-]*))*)?(?:\+[\da-zA-Z-]+(?:\.[\da-zA-Z-]+)*)?$/u;

/** A registry timestamp identifies an instant independently of the runner's timezone. */
const zonedTimestamp =
  /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)$/u;

/** Both indexes are needed to distinguish missing timestamps from unpublished versions. */
interface IPackument {
  readonly time: Record<string, unknown>;
  readonly versions: Record<string, unknown>;
}

/** The clock, transport and output can be supplied by callers without changing process state. */
interface IOptions {
  readonly now?: number;
  readonly registry?: string;
  readonly fetchRegistry?: (url: URL) => Promise<Response>;
  readonly githubActions?: boolean;
  readonly write?: (message: string) => void;
}

/** Registry indexes must be dictionaries before checking which versions they contain. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Only a complete, successful registry response can establish that a version is unpublished. */
async function fetchPackument(
  name: string,
  registry: string,
  fetchRegistry: (url: URL) => Promise<Response>,
): Promise<IPackument> {
  const base = registry.endsWith('/') ? registry : `${registry}/`;
  const path = encodeURIComponent(name).replace(/^%40/u, '@');
  const response = await fetchRegistry(new URL(path, base));
  if (response.status !== 200) {
    throw new Error(
      `HTTP ${String(response.status)} ${response.statusText}`.trim(),
    );
  }
  const metadata: unknown = await response.json();
  if (!isRecord(metadata) || !isRecord(metadata.time)) {
    throw new Error('Registry metadata is missing publish times');
  }
  if (!isRecord(metadata.versions)) {
    throw new Error('Registry metadata is missing versions');
  }
  return { time: metadata.time, versions: metadata.versions };
}

/** Reject invalid calendar dates before Date.parse can roll them into the following month. */
function parsePublishTime(value: unknown): number {
  if (typeof value !== 'string') {
    return NaN;
  }
  const date = zonedTimestamp.exec(value)?.[1];
  if (date === undefined) {
    return NaN;
  }
  const midnight = new Date(`${date}T00:00:00Z`);
  if (
    !Number.isFinite(midnight.getTime()) ||
    midnight.toISOString().slice(0, 10) !== date
  ) {
    return NaN;
  }
  return Date.parse(value);
}

/** Report expired exact pins while keeping any fresh alternatives on the same line. @internal */
export async function checkReleaseAgeExclusions(
  source: string,
  {
    now = Date.now(),
    registry = process.env.npm_config_registry ?? 'https://registry.npmjs.org/',
    fetchRegistry = (url) =>
      fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(15_000) }),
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
  const setting: unknown = workspace.get('minimumReleaseAge') ?? defaultAge;
  const age =
    typeof setting === 'string' && setting.trim() !== ''
      ? Number(setting)
      : setting;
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
    // A scoped name starts with @, so the version separator can only occur later.
    const separator = entry.indexOf('@', 1);
    if (separator === -1) {
      write(
        `${workspaceFile}:${String(line)}: Info: ${JSON.stringify(entry)} is not pinned to exact versions`,
      );
      continue;
    }
    const name = entry.slice(0, separator);
    const versions = entry
      .slice(separator + 1)
      .split('||')
      .map((version) => version.trim());
    if (
      !packageName.test(name) ||
      !versions.every((version) => exactVersion.test(version))
    ) {
      status = 1;
      write(
        errorAt(
          line,
          `Unsupported release age exclusion ${JSON.stringify(entry)}. Use a package name, name glob, or exact version pin.`,
          githubActions,
        ),
      );
      continue;
    }

    const wholeEntryHint =
      exclusions.flow || lines.linePos(item.range[1] - 1).line !== line
        ? 'Remove this entry'
        : 'Remove this line';
    try {
      const packument = await fetchPackument(name, registry, fetchRegistry);
      const expired = versions.flatMap((version) => {
        const registryVersion = version.replace(/^v/u, '');
        if (!Object.hasOwn(packument.time, registryVersion)) {
          if (Object.hasOwn(packument.versions, registryVersion)) {
            throw new Error(`Missing publish time for ${name}@${version}`);
          }
          return [];
        }
        const timestamp = parsePublishTime(packument.time[registryVersion]);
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
