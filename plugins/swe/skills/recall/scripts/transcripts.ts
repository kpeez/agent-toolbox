import { closeSync, openSync, readdirSync, readSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const SCRIPT = realpathSync(fileURLToPath(import.meta.url));

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

type RepoDirs = { dirs: string[]; mainDir: string };

function worktreeDirs(cwd: string): RepoDirs {
  const result = spawnSync("git", ["-C", cwd, "worktree", "list", "--porcelain"], { encoding: "utf-8" });
  if (result.error || result.status !== 0) {
    const resolved = resolve(cwd);
    return { dirs: [resolved], mainDir: resolved };
  }
  const dirs = result.stdout
    .split(/\r\n|[\n\r]/)
    .filter((line) => line.startsWith("worktree "))
    .map((line) => line.slice("worktree ".length));
  if (dirs.length === 0) {
    const resolved = resolve(cwd);
    return { dirs: [resolved], mainDir: resolved };
  }
  return { dirs, mainDir: dirs[0] };
}

function claudeSlug(path: string): string {
  return path.replace(/[^A-Za-z0-9]/g, "-");
}

function matchesProjectPath(candidate: string, repo: RepoDirs): boolean {
  if (repo.dirs.some((w) => candidate === w || candidate.startsWith(w + sep))) return true;
  // Also match removed wt sibling worktrees like <main>.<branch> or <main>.<branch>/sub.
  const siblingPrefix = `${repo.mainDir}.`;
  return candidate.startsWith(siblingPrefix);
}

function claudeTranscripts(repo: RepoDirs, subagents: boolean): string[] {
  const claudeHome = process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
  const root = join(claudeHome, "projects");
  if (!isDirectory(root)) return [];

  const exactSlugs = new Set(repo.dirs.map(claudeSlug));
  const siblingSlugPrefix = `${claudeSlug(repo.mainDir)}-`;
  const mainName = basename(repo.mainDir);
  const parentDir = dirname(repo.mainDir);
  const mainSlug = claudeSlug(repo.mainDir);

  const projectDirs: string[] = [];
  for (const name of readdirSync(root)) {
    const project = join(root, name);
    if (!isDirectory(project)) continue;
    if (exactSlugs.has(name)) {
      projectDirs.push(project);
      continue;
    }
    // Check if slug belongs to a removed wt worktree (<parent>/<main>.<branch>) by confirming
    // its first jsonl's cwd starts with <main>. (avoids false positives on unrelated siblings like repo-sibling).
    if (name.startsWith(siblingSlugPrefix) && name !== mainSlug) {
      let matchedRemoved = false;
      for (const file of readdirSync(project)) {
        if (!file.endsWith(".jsonl")) continue;
        const cwd = firstLineCwd(join(project, file));
        if (cwd !== null && cwd.startsWith(join(parentDir, `${mainName}.`))) {
          matchedRemoved = true;
          break;
        }
      }
      if (matchedRemoved) projectDirs.push(project);
    }
  }

  const found: string[] = [];
  for (const project of projectDirs) {
    for (const name of readdirSync(project)) {
      if (name.endsWith(".jsonl")) found.push(join(project, name));
    }
    if (subagents) {
      for (const name of readdirSync(project)) {
        const sub = join(project, name, "subagents");
        if (!isDirectory(sub)) continue;
        for (const file of readdirSync(sub)) {
          if (file.endsWith(".jsonl")) found.push(join(sub, file));
        }
      }
    }
  }
  return found;
}

function firstLine(path: string): string {
  const fd = openSync(path, "r");
  try {
    const chunks: Buffer[] = [];
    const buf = Buffer.alloc(8192);
    for (;;) {
      const n = readSync(fd, buf, 0, buf.length, null);
      if (n === 0) break;
      const chunk = buf.subarray(0, n);
      const nl = chunk.indexOf(0x0a);
      if (nl >= 0) {
        chunks.push(chunk.subarray(0, nl));
        break;
      }
      chunks.push(Buffer.from(chunk));
    }
    return Buffer.concat(chunks).toString("utf-8");
  } finally {
    closeSync(fd);
  }
}

function firstLineCwd(path: string): string | null {
  let first: unknown;
  try {
    first = JSON.parse(firstLine(path));
  } catch {
    return null;
  }
  if (!isRecord(first)) return null;
  if (typeof first.cwd === "string") return first.cwd;
  const payload = first.type === "session_meta" ? first.payload : first;
  if (isRecord(payload) && typeof payload.cwd === "string") return payload.cwd;
  return null;
}

function walkJsonl(root: string, found: string[]): void {
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) {
      walkJsonl(path, found);
    } else if (entry.name.endsWith(".jsonl")) {
      found.push(path);
    }
  }
}

function codexTranscripts(repo: RepoDirs, since: number): string[] {
  const root = join(process.env.CODEX_HOME || join(homedir(), ".codex"), "sessions");
  if (!isDirectory(root)) return [];
  const candidates: string[] = [];
  walkJsonl(root, candidates);
  const found: string[] = [];
  for (const path of candidates) {
    if (statSync(path).mtimeMs / 1000 < since) continue;
    const cwd = firstLineCwd(path);
    if (cwd === null) continue;
    if (matchesProjectPath(cwd, repo)) found.push(path);
  }
  return found;
}

const PATH_END = new Set(['"', "'", "/", "\\", " ", "\t", "\r", "\n", ",", "}", "]", ")"]);

function hasBoundedPath(text: string, path: string): boolean {
  let idx = text.indexOf(path);
  while (idx >= 0) {
    const after = text[idx + path.length];
    if (after === undefined || PATH_END.has(after)) return true;
    idx = text.indexOf(path, idx + 1);
  }
  return false;
}

function antigravityWorkspaceMatch(transcriptPath: string, repo: RepoDirs): boolean {
  // Read first 64 KB to inspect workspace metadata without printing or loading full transcripts.
  const fd = openSync(transcriptPath, "r");
  try {
    const buf = Buffer.alloc(65536);
    const n = readSync(fd, buf, 0, buf.length, 0);
    const head = buf.subarray(0, n).toString("utf-8");
    for (const dir of repo.dirs) {
      if (hasBoundedPath(head, dir)) return true;
    }
    return head.includes(`${repo.mainDir}.`);
  } catch {
    return false;
  } finally {
    closeSync(fd);
  }
}

function antigravityTranscripts(repo: RepoDirs, since: number): string[] {
  const agyHome = process.env.ANTIGRAVITY_HOME || join(homedir(), ".gemini", "antigravity");
  const root = join(agyHome, "brain");
  if (!isDirectory(root)) return [];
  const found: string[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const candidate = join(root, entry.name, ".system_generated", "logs", "transcript.jsonl");
    if (!isFile(candidate)) continue;
    if (statSync(candidate).mtimeMs / 1000 < since) continue;
    if (antigravityWorkspaceMatch(candidate, repo)) found.push(candidate);
  }
  return found;
}

const PROG = "transcripts.ts";
const USAGE = `usage: ${PROG} [-h] [--days DAYS] [--host {claude,codex,antigravity,all}] [--subagents] [--exclude EXCLUDE] [--cwd CWD]`;

function usageError(message: string): never {
  process.stderr.write(`${USAGE}\n${PROG}: error: ${message}\n`);
  process.exit(2);
}

function helpText(): string {
  return (
    `${USAGE}\n\n` +
    "List this project's agent transcripts, newest first.\n\n" +
    "options:\n" +
    "  -h, --help            show this help message and exit\n" +
    "  --days DAYS           window in days (default 7; 0 for all)\n" +
    "  --host {claude,codex,antigravity,all}\n" +
    "  --subagents           include Claude Code subagent transcripts\n" +
    "  --exclude EXCLUDE     session id to skip, such as the current one\n" +
    "  --cwd CWD             a directory in the repository (default: here)\n"
  );
}

type Args = { days: number; host: string; subagents: boolean; exclude: string[]; cwd: string };

function longOption(token: string, names: string[]): string {
  if (names.includes(token)) return token;
  usageError(`unrecognized arguments: ${token}`);
}

function parseArgs(argv: string[]): Args | null {
  const args: Args = { days: 7, host: "all", subagents: false, exclude: [], cwd: process.cwd() };
  const names = ["--days", "--host", "--subagents", "--exclude", "--cwd"];
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "-h" || token === "--help") return null;
    if (!token.startsWith("--")) usageError(`unrecognized arguments: ${token}`);
    const eq = token.indexOf("=");
    const name = longOption(eq >= 0 ? token.slice(0, eq) : token, names);
    const takesValue = name !== "--subagents";
    let value = eq >= 0 ? token.slice(eq + 1) : null;
    if (takesValue && value === null) {
      if (i + 1 >= argv.length) usageError(`argument ${name}: expected one argument`);
      value = argv[++i];
    }
    if (!takesValue && value !== null) usageError(`argument ${name}: ignored explicit argument '${value}'`);
    if (name === "--days") {
      const days = Number(value);
      if (value === "" || Number.isNaN(days)) usageError(`argument --days: invalid float value: '${value}'`);
      args.days = days;
    } else if (name === "--host") {
      if (value !== "claude" && value !== "codex" && value !== "antigravity" && value !== "all") {
        usageError(
          `argument --host: invalid choice: '${value}' (choose from 'claude', 'codex', 'antigravity', 'all')`,
        );
      }
      args.host = value;
    } else if (name === "--subagents") {
      args.subagents = true;
    } else if (name === "--exclude") {
      args.exclude.push(value as string);
    } else {
      args.cwd = value as string;
    }
  }
  return args;
}

function stamp(mtime: number): string {
  const d = new Date(mtime * 1000);
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function main(argv: string[]): number {
  const args = parseArgs(argv);
  if (args === null) {
    process.stdout.write(helpText());
    return 0;
  }
  const since = args.days <= 0 ? 0 : Date.now() / 1000 - args.days * 86400;
  const repo = worktreeDirs(args.cwd);
  const paths: string[] = [];
  if (args.host === "claude" || args.host === "all") paths.push(...claudeTranscripts(repo, args.subagents));
  if (args.host === "codex" || args.host === "all") paths.push(...codexTranscripts(repo, since));
  if (args.host === "antigravity" || args.host === "all") paths.push(...antigravityTranscripts(repo, since));

  const rows: Array<[number, string]> = [];
  for (const path of new Set(paths)) {
    const mtime = statSync(path).mtimeMs / 1000;
    if (mtime < since || args.exclude.some((s) => s !== "" && path.includes(s))) continue;
    rows.push([mtime, path]);
  }
  rows.sort((a, b) => b[0] - a[0] || (a[1] < b[1] ? 1 : a[1] > b[1] ? -1 : 0));
  for (const [mtime, path] of rows) {
    process.stdout.write(`${stamp(mtime)}\t${path}\n`);
  }
  return 0;
}

function invokedDirectly(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(resolve(entry)) === SCRIPT;
  } catch {
    return false;
  }
}

if (invokedDirectly()) process.exitCode = main(process.argv.slice(2));
