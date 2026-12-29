import { existsSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const SCRIPT = realpathSync(fileURLToPath(import.meta.url));
const TEMPLATE = resolve(dirname(SCRIPT), "..", "templates", "pr-body.md");
const SLOT = /\{(\w+)\}/g;
const LINK = /^(?:Closes|Fixes|Part of) [\p{L}\p{N}_#/.-]+$/u;
const FENCE = /^\s*(```|~~~)/;
const PRIVATE_PATH = /(?:\/Users\/[^\s`'")\]]*|\/home\/[^\s`'")\]]*|\.agents\/scratch\/[^\s`'")\]]*)/;
const VERBS = "(?:wants?|wanted|asked|asks|requested|requests|said|says|prefers?|preferred|approved|approves|decided|decides|instructed|insisted|told|chose)";
const REQUESTER_VERBS = "(?:asked|asks|requested|requests|wants|wanted|told|instructed|insisted)";
const ATTRIBUTION: RegExp[] = [
  new RegExp(`\\b(?:the |our )?user ${VERBS}\\b`, "i"),
  new RegExp(`\\byou ${VERBS}\\b`, "i"),
  /\b(?:as|per) (?:you|the user|requested|asked|instructed|discussed|agreed)\b/i,
  /\bper (?:your|the user'?s|their|his|her) (?:request|ask|instructions?|wishes)\b/i,
  /\b(?:requested|asked for|approved) by\b/i,
  /\b(?:in|from|during) (?:the|this|our) (?:chat|conversation|session)\b/i,
  new RegExp(`\\b(?!(?:This|That|It|Which|What)\\b)[A-Z][a-z]+ ${REQUESTER_VERBS}\\b`),
  /\b[A-Z][a-z]+'s (?:request|ask|decisions?|preference|instructions?)\b/,
];

const DEPTH_LIMIT = 8;
const SHELLS = new Set(["bash", "sh", "zsh", "dash", "ksh", "fish", "nu"]);
const RESERVED = new Set(["!", "if", "then", "elif", "else", "fi", "do", "done", "time", "-p", "and", "or", "not", "exec", "builtin"]);
const WRAPPER_VALUE_FLAGS: Record<string, Set<string>> = {
  sudo: new Set(["-u", "-g", "-C", "-h", "-p", "-r", "-t", "-T", "-U", "--user", "--group"]),
  nice: new Set(["-n", "--adjustment"]),
  timeout: new Set(["-s", "-k", "--signal", "--kill-after"]),
  xargs: new Set(["-I", "-L", "-n", "-P", "-d", "-E", "-s", "-a"]),
};
const API_VALUE_FLAGS = new Set(["-X", "--method", "-f", "--raw-field", "-F", "--field", "-H", "--header", "--input", "-q", "--jq", "-t", "--template", "--hostname", "-p", "--preview", "--cache"]);
const PULLS_ENDPOINT = /^\/?repos\/[^/]+\/[^/]+\/pulls(?:\/[^/?]+)?\/?(?:\?.*)?$/;
const PR_VALUE_FLAGS = new Set(["-a", "--assignee", "--add-assignee", "--remove-assignee", "--attach", "-B", "--base", "-H", "--head", "-l", "--label", "--add-label", "--remove-label", "-m", "--milestone", "-p", "--project", "--add-project", "--remove-project", "--recover", "-r", "--reviewer", "--add-reviewer", "--remove-reviewer", "-T", "--template", "-t", "--title", "-R", "--repo"]);
const LANDING_VALUE_FLAGS = new Set(["--repo", "-R", "--subject", "-t", "--body", "-b", "--body-file", "-F", "--author-email", "-A"]);
const VERIFICATION_RECORD = /^\s*(?:[-*]\s+)?Verification record:\s*`?(PASS\+NOTES|PASS|FAIL)`?;\s*head\s+`?([0-9a-f]{7,40})`?;\s*base\s+`?([0-9a-f]{7,40})`?;\s*patch-id\s+`?([0-9a-f]{40})`?\.?\s*$/i;

export type VerificationRecord = { verdict: "PASS" | "PASS+NOTES" | "FAIL"; head: string; base: string; patchId: string };
interface Segment { words: string[]; subshells: string[]; heredocs: string[] }

const normalizeMarkdown = (text: string): string => text.replaceAll("\ufeff", "").replace(/[\u2028\u2029]/g, " ");
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isFile = (p: string): boolean => { try { return statSync(p).isFile(); } catch { return false; } };
const isDirectory = (p: string): boolean => { try { return statSync(p).isDirectory(); } catch { return false; } };

function matchParen(src: string, openPos: number): number {
  let depth = 1;
  let i = openPos + 1;
  while (i < src.length && depth > 0) {
    const ch = src[i];
    if (ch === "'") { const end = src.indexOf("'", i + 1); i = end < 0 ? src.length : end + 1; }
    else if (ch === '"') {
      i++;
      while (i < src.length && src[i] !== '"') i += src[i] === "\\" && i + 1 < src.length ? 2 : 1;
      if (i < src.length) i++;
    } else if (ch === "\\" && i + 1 < src.length) i += 2;
    else { if (ch === "(") depth++; else if (ch === ")") depth--; i++; }
  }
  return i;
}

function scanSubshells(text: string, out: string[]): void {
  for (let j = 0; j < text.length; ) {
    if (text[j] === "\\" && j + 1 < text.length) j += 2;
    else if (text[j] === "$" && text[j + 1] === "(" && text[j + 2] !== "(") {
      const end = matchParen(text, j + 1);
      out.push(text.slice(j + 2, end - 1));
      j = end;
    } else if (text[j] === "`") {
      const end = text.indexOf("`", j + 1);
      if (end > j) { out.push(text.slice(j + 1, end)); j = end + 1; } else j++;
    } else j++;
  }
}

function splitSegments(src: string): Segment[] {
  const segments: Segment[] = [];
  let words: string[] = [], subshells: string[] = [], heredocs: string[] = [];
  let pending: { delim: string; stripTabs: boolean; quoted: boolean; target: Segment | null }[] = [];
  let skipNextWord = false;
  let i = 0;

  const flush = (): void => {
    if (!words.length && !subshells.length && !heredocs.length) return;
    const seg: Segment = { words, subshells, heredocs };
    segments.push(seg);
    for (const h of pending) if (h.target === null) h.target = seg;
    words = []; subshells = []; heredocs = []; skipNextWord = false;
  };

  const readHeredocs = (): void => {
    if (!pending.length) return;
    const queue = pending;
    pending = [];
    for (const h of queue) {
      const lines: string[] = [];
      while (i < src.length) {
        const nl = src.indexOf("\n", i);
        const line = nl < 0 ? src.slice(i) : src.slice(i, nl);
        i = nl < 0 ? src.length : nl + 1;
        if ((h.stripTabs ? line.replace(/^\t+/, "") : line) === h.delim) break;
        lines.push(line);
      }
      const body = lines.join("\n");
      if (h.target) h.target.heredocs.push(body);
      if (!h.quoted) scanSubshells(body, h.target?.subshells ?? subshells);
    }
  };

  while (i < src.length) {
    const ch = src[i];
    if (ch === " " || ch === "\t" || ch === "\r") { i++; continue; }
    if (ch === "\\" && src[i + 1] === "\n") { i += 2; continue; }
    if (ch === "#") { const nl = src.indexOf("\n", i); i = nl < 0 ? src.length : nl; continue; }
    if (ch === "\n") { flush(); i++; readHeredocs(); continue; }
    if (src.startsWith("((", i)) { const end = src.indexOf("))", i + 2); i = end < 0 ? src.length : end + 2; continue; }
    if (";|&(){}".includes(ch)) {
      flush();
      i += (src[i + 1] === ch && "&|;".includes(ch)) || (ch === "|" && src[i + 1] === "&") ? 2 : 1;
      continue;
    }
    const redir = /^(?:\d+)?(<<<|<<-|<<|<>|<&|>&|>>|>\||&>>|&>|<|>)/.exec(src.slice(i));
    if (redir) {
      i += redir[0].length;
      if (redir[1] === "<<" || redir[1] === "<<-") {
        while (i < src.length && (src[i] === " " || src[i] === "\t")) i++;
        let delim = "", quoted = false;
        while (i < src.length && !/[\s;|&()<>]/.test(src[i])) {
          if (src[i] === "'" || src[i] === '"') {
            quoted = true; const q = src[i++];
            while (i < src.length && src[i] !== q) delim += src[i++];
            if (i < src.length) i++;
          } else if (src[i] === "\\" && i + 1 < src.length) { quoted = true; delim += src[i + 1]; i += 2; }
          else delim += src[i++];
        }
        if (delim) pending.push({ delim, stripTabs: redir[1] === "<<-", quoted, target: null });
      } else skipNextWord = true;
      continue;
    }

    let word = "";
    while (i < src.length && !/[\s;|&()<>]/.test(src[i])) {
      const c = src[i];
      if (c === "'") {
        i++;
        while (i < src.length && src[i] !== "'") word += src[i++];
        if (i < src.length) i++;
      } else if (c === '"') {
        const start = ++i;
        let inner = "";
        while (i < src.length && src[i] !== '"') {
          if (src[i] === "\\" && i + 1 < src.length) {
            const nxt = src[i + 1];
            inner += nxt === "\n" ? "" : '"\\$`'.includes(nxt) ? nxt : src[i] + nxt;
            i += 2;
          } else inner += src[i++];
        }
        scanSubshells(src.slice(start, i), subshells);
        word += inner;
        if (i < src.length) i++;
      } else if (c === "\\" && i + 1 < src.length) {
        if (src[i + 1] !== "\n") word += src[i + 1];
        i += 2;
      } else if (c === "$" && src[i + 1] === "(") {
        const close = src.indexOf("))", i + 3);
        const end = src[i + 2] === "(" ? (close < 0 ? src.length : close + 2) : matchParen(src, i + 1);
        if (src[i + 2] !== "(") subshells.push(src.slice(i + 2, end - 1));
        word += src.slice(i, end);
        i = end;
      } else if (c === "`") {
        const end = src.indexOf("`", i + 1);
        if (end > i) { subshells.push(src.slice(i + 1, end)); word += src.slice(i, end + 1); i = end + 1; }
        else word += src[i++];
      } else word += src[i++];
    }
    if (skipNextWord) skipNextWord = false; else words.push(word);
  }
  flush();
  return segments;
}

function checkSegmentWords(words: string[], heredocs: string[], cwd: string, depth: number): string | null {
  if (depth > DEPTH_LIMIT) return null;
  let i = 0;
  while (i < words.length && (RESERVED.has(words[i]) || /^[A-Za-z_]\w*=/.test(words[i]))) i++;
  if (i >= words.length) return null;
  const name = (words[i].split("/").pop() ?? "").replace(/^\^/, "");
  const args = words.slice(i + 1);

  if (name === "command") {
    let j = 0;
    while (j < args.length && args[j].startsWith("-")) {
      if (args[j] === "--") { j++; break; }
      if (/^-[p]*[vV]/.test(args[j])) return null;
      j++;
    }
    return checkSegmentWords(args.slice(j), heredocs, cwd, depth + 1);
  }
  if (name === "env") {
    let j = 0;
    while (j < args.length) {
      const a = args[j];
      if (a === "--") { j++; break; }
      if (a === "-u" || a === "--unset" || a === "-C" || a === "--chdir") { j += 2; continue; }
      const split = /^(?:-S|--split-string=?)(.*)$/s.exec(a);
      if (split) return checkCommand((split[1] ? [split[1], ...args.slice(j + 1)] : args.slice(j + 1)).join(" "), cwd, depth + 1);
      if (a.startsWith("-") || /^[A-Za-z_]\w*=/.test(a)) { j++; continue; }
      break;
    }
    return checkSegmentWords(args.slice(j), heredocs, cwd, depth + 1);
  }
  if (name === "nohup") return checkSegmentWords(args, heredocs, cwd, depth + 1);
  if (name in WRAPPER_VALUE_FLAGS) {
    let j = 0;
    while (j < args.length && args[j].startsWith("-")) {
      if (args[j] === "--") { j++; break; }
      j += WRAPPER_VALUE_FLAGS[name].has(args[j]) ? 2 : 1;
    }
    return checkSegmentWords(args.slice(j + (name === "timeout" ? 1 : 0)), heredocs, cwd, depth + 1);
  }
  if (name === "eval") return checkCommand(args.join(" "), cwd, depth + 1);
  if (SHELLS.has(name)) {
    let runsString = false;
    for (let j = 0; j < args.length; j++) {
      const a = args[j];
      if (/^[-+][oO]$/.test(a) || a === "--rcfile" || a === "--init-file") j++;
      else if (/^-[A-Za-z]*c/.test(a) || a === "--command" || a === "--commands") runsString = true;
      else if (a === "--" || !/^[-+]/.test(a)) {
        const script = a === "--" ? args[j + 1] : a;
        return runsString && script ? checkCommand(script, cwd, depth + 1) : null;
      }
    }
    return !runsString && heredocs.length ? checkCommand(heredocs.join("\n"), cwd, depth + 1) : null;
  }
  if (name !== "gh") return null;

  const [first, second] = args;
  if (first === "pr" && (second === "create" || second === "new" || second === "edit")) {
    return checkPrSegment(second === "edit" ? "edit" : "create", args.slice(2), cwd);
  }
  if (first === "pr" && (second === "ready" || second === "merge")) return checkLandingSegment(second, args.slice(2), cwd);
  if (first === "stack" && second === "merge") {
    return blockLanding(
      "gh stack merge does not accept reviewed head SHAs. Land each verified PR bottom-up with " +
        "`gh api -X PUT repos/<owner>/<repo>/pulls/<n>/merge-async -f sha=<verified_head> -f merge_method=squash -f merge_action=direct_merge` " +
        "(or `gh pr merge <n> --squash --match-head-commit <verified_head>` for a single non-stacked PR).",
    );
  }
  if (first === "api") return checkApi(args.slice(1));
  return null;
}

function checkCommand(command: string, cwd: string, depth = 0): string | null {
  if (depth > DEPTH_LIMIT) return null;
  for (const seg of splitSegments(command)) {
    for (const sub of seg.subshells) {
      const r = checkCommand(sub, cwd, depth + 1);
      if (r !== null) return r;
    }
    const r = checkSegmentWords(seg.words, seg.heredocs, cwd, depth);
    if (r !== null) return r;
  }
  return null;
}

function checkApi(args: string[]): string | null {
  let endpoint: string | null = null, method: string | null = null, sendsFields = false, setsBodyOrBase = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const flag = /^(-[A-Za-z]|--[\w-]+)/.exec(arg)?.[0] ?? "";
    const value = API_VALUE_FLAGS.has(arg) ? (args[++i] ?? "") : (arg.startsWith("--") ? arg.slice(flag.length + 1) : arg.slice(2));
    if (flag === "-X" || flag === "--method") method = value.toUpperCase();
    else if (["-f", "--raw-field", "-F", "--field", "--input"].includes(flag)) {
      sendsFields = true;
      setsBodyOrBase ||= flag === "--input" || /^(?:body|base)=/.test(value);
    } else if (!arg.startsWith("-") && endpoint === null) endpoint = arg;
  }
  method ??= sendsFields ? "POST" : "GET";
  if (endpoint === null || !PULLS_ENDPOINT.test(endpoint)) return null;
  if (method !== "POST" && !(method === "PATCH" && setsBodyOrBase)) return null;
  return blockMessage(`gh api ${method} ${endpoint} creates or edits a pull request without the body check. Use \`gh pr create\` or \`gh pr edit\` with --body-file.`);
}

function gitOutput(args: string[], cwd: string): string | null {
  const res = spawnSync("git", args, { cwd, encoding: "utf-8", timeout: 2000 });
  return !res.error && res.status === 0 ? res.stdout.trim() : null;
}

function repoUsesGhStack(cwd: string): boolean {
  const common = gitOutput(["rev-parse", "--git-common-dir"], cwd);
  return common !== null && isFile(join(isAbsolute(common) ? common : join(cwd, common), "gh-stack"));
}

function repoTrunks(cwd: string): Set<string> {
  const head = gitOutput(["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], cwd);
  const trunk = head?.startsWith("origin/") ? head.slice(7) : head;
  return trunk ? new Set([trunk]) : new Set(["main", "master"]);
}

function repoHasOwnTemplate(cwd: string): boolean {
  let dir = resolve(cwd), root: string | undefined;
  for (;;) {
    if (existsSync(join(dir, ".git"))) { root = dir; break; }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  if (!root) return false;
  return [root, join(root, ".github"), join(root, "docs")].some(
    (f) => isDirectory(f) && readdirSync(f).some((n) => n.toLowerCase() === "pull_request_template.md" || n.toLowerCase() === "pull_request_template"),
  );
}

function slotErrors(name: string, text: string): string[] {
  const cleaned = normalizeMarkdown(text);
  if (cleaned.trim() === "") return [`${name}: empty.`];
  if (cleaned.trim() === `{${name}}`) return [`${name}: still holds the template placeholder {${name}}.`];
  const errors: string[] = [];
  let inFence = false;
  const lines = cleaned.split(/\r\n|\r|\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i], n = i + 1;
    if (FENCE.test(line)) { inFence = !inFence; continue; }
    const priv = PRIVATE_PATH.exec(line);
    if (priv) errors.push(`${name} line ${n}: private local path '${priv[0]}'. Use repository-relative paths and omit local home or scratch paths.`);
    if (inFence) continue;
    const prose = line.replace(/`[^`]*`/g, "");
    if (/^#{1,6} /.test(prose)) errors.push(`${name} line ${n}: heading '${line.trim()}'. The template owns all headings.`);
    for (const pat of ATTRIBUTION) {
      const m = pat.exec(prose);
      if (m) errors.push(`${name} line ${n}: requester attribution '${m[0]}'. Describe the change and the problem it solves, not who asked.`);
    }
  }
  return errors;
}

export function render(folder: string, link: string | null): { body: string | null; errors: string[] } {
  const template = readFileSync(TEMPLATE, "utf-8");
  const slots: Record<string, string> = {}, errors: string[] = [];
  for (const m of template.matchAll(SLOT)) {
    const name = m[1], path = join(folder, `${name}.md`);
    if (!isFile(path)) { errors.push(`${name}: missing ${path}.`); continue; }
    slots[name] = normalizeMarkdown(readFileSync(path, "utf-8")).trim();
    errors.push(...slotErrors(name, slots[name]));
  }
  if (link && !LINK.test(link)) errors.push(`link '${link}' must be 'Closes <key>', 'Fixes <key>', or 'Part of <key>'.`);
  if (errors.length) return { body: null, errors };
  const body = template.replace(SLOT, (_m, name: string) => slots[name]).replace(/\n+$/, "") + "\n";
  return { body: link ? `${body}\n${link}\n` : body, errors: [] };
}

export function check(body: string): string[] {
  const template = readFileSync(TEMPLATE, "utf-8").replace(/\n+$/, "");
  const names = [...template.matchAll(SLOT)].map((m) => m[1]);
  const pattern = template.split(SLOT).map((p, i) => (i % 2 === 0 ? p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : `(?<${p}>.+?)`)).join("");
  const match = new RegExp(`^(?:${pattern}(?:\\n\\n(?<link>(?:Closes|Fixes|Part of) \\S+))?\\n*)$`, "s").exec(normalizeMarkdown(body).replaceAll("\r\n", "\n"));
  if (!match) return ["body does not match templates/pr-body.md (## Summary, ## Evidence, ## Risk with **Reversible:** and **Blast Radius:**)."];
  const groups = match.groups ?? {};
  return names.flatMap((name) => slotErrors(name, groups[name] ?? ""));
}

const blockMessage = (reason: string): string => `PR body blocked by ship-pr: ${reason}\nCheck: ${process.versions.bun ? "bun" : "node"} ${SCRIPT} check body.md\n`;
const blockLanding = (reason: string): string => `PR landing blocked by ship-pr: ${reason}\n`;

export function parseVerificationRecord(body: string): VerificationRecord | null {
  let fence: string | null = null, found: VerificationRecord | null = null;
  for (const line of normalizeMarkdown(body).split(/\r?\n/)) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence !== null) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = null;
      continue;
    }
    if (marker && (marker[1][0] !== "`" || !marker[2].includes("`"))) { fence = marker[1]; continue; }
    const m = VERIFICATION_RECORD.exec(line);
    if (m) found = { verdict: m[1].toUpperCase() as "PASS" | "PASS+NOTES" | "FAIL", head: m[2].toLowerCase(), base: m[3].toLowerCase(), patchId: m[4].toLowerCase() };
  }
  return found;
}

function checkLandingSegment(action: "ready" | "merge", args: string[], cwd: string): string | null {
  let prRef: string | null = null, repo: string | null = null, expectedHead: string | null = null, onlyPos = false;
  for (let i = 0; i < args.length; i++) {
    const w = args[i];
    if (!onlyPos && w === "--") { onlyPos = true; continue; }
    if (!onlyPos && w.startsWith("-")) {
      if (action === "ready" && w === "--undo") return null;
      if (action === "merge" && (w === "--admin" || w.startsWith("--admin="))) return blockLanding("--admin is not allowed. Never bypass branch protection.");
      if (action === "merge" && (w === "--auto" || w.startsWith("--auto="))) return blockLanding("--auto cannot pin the eventual merge to the reviewed head. Wait for checks and merge directly.");
      if (w === "--match-head-commit" || w.startsWith("--match-head-commit=")) {
        if (expectedHead !== null) return blockLanding("pass --match-head-commit only once.");
        expectedHead = w === "--match-head-commit" ? (args[++i] ?? "") : w.slice(20);
        continue;
      }
      if ((w === "--repo" || w === "-R") && i + 1 < args.length) { repo = args[++i]; continue; }
      if (w.startsWith("--repo=")) { repo = w.slice(7); continue; }
      if (w.startsWith("-R") && w.length > 2) { repo = w.slice(w.startsWith("-R=") ? 3 : 2); continue; }
      if (LANDING_VALUE_FLAGS.has(w) && i + 1 < args.length) i++;
      continue;
    }
    if (prRef === null) prRef = w;
  }
  if (action === "merge" && !/^[0-9a-f]{40}$/i.test(expectedHead ?? "")) return blockLanding("pass --match-head-commit with the full current head SHA.");

  const viewArgs = ["pr", "view", ...(prRef ? [prRef] : []), ...(repo ? ["--repo", repo] : []), "--json", "number,body,headRefOid,baseRefOid,url"];
  const view = spawnSync("gh", viewArgs, { cwd, encoding: "utf-8", timeout: 2500 });
  if (view.status !== 0) return blockLanding(`could not inspect pull request before \`gh pr ${action}\`: ${(view.stderr || view.stdout || "gh pr view failed").trim()}`);
  let pr: unknown;
  try { pr = JSON.parse(view.stdout); } catch { return blockLanding(`could not parse \`gh pr view\` JSON before \`gh pr ${action}\`.`); }
  if (!isRecord(pr) || typeof pr.number !== "number" || typeof pr.body !== "string" || typeof pr.headRefOid !== "string" || !/^[0-9a-f]{40}$/i.test(pr.headRefOid) || typeof pr.baseRefOid !== "string" || !/^[0-9a-f]{40}$/i.test(pr.baseRefOid) || typeof pr.url !== "string" || !/^https:\/\/[^\s/]+\/[^\s/]+\/[^\s/]+\/pull\/\d+$/.test(pr.url)) {
    return blockLanding(`unexpected \`gh pr view\` response before \`gh pr ${action}\`.`);
  }
  if (action === "merge" && expectedHead?.toLowerCase() !== pr.headRefOid.toLowerCase()) {
    return blockLanding(`PR #${pr.number} head changed; --match-head-commit must equal the currently checked head ${pr.headRefOid}.`);
  }
  const record = parseVerificationRecord(pr.body);
  if (!record) return blockLanding(`PR #${pr.number} has no Verification record in its body. Run Land step 1-get-independent-verdict and add \`Verification record: <PASS | PASS+NOTES>; head <sha>; base <sha>; patch-id <id>.\` to Evidence before landing.`);
  if (record.verdict === "FAIL") return blockLanding(`PR #${pr.number} has a FAIL verdict. Fix the blocking findings and get a fresh verdict before landing.`);

  const diff = spawnSync("gh", ["pr", "diff", pr.url, "--color=never", "--allow-escape-sequences"], { cwd, encoding: "utf-8", maxBuffer: 64 * 1024 * 1024, timeout: 3000 });
  if (diff.status !== 0) return blockLanding(`could not compute live patch-id for PR #${pr.number}: ${(diff.stderr || diff.error?.message || "gh pr diff failed").trim()}`);
  const pidRes = spawnSync("git", ["patch-id", "--verbatim"], { cwd, input: diff.stdout, encoding: "utf-8", maxBuffer: 64 * 1024 * 1024, timeout: 500 });
  if (pidRes.status !== 0) return blockLanding(`could not hash diff for PR #${pr.number}: ${(pidRes.stderr || "git patch-id failed").trim()}`);
  const livePatchId = (pidRes.stdout.trim().split(/\s+/)[0] ?? "").toLowerCase();
  if (!/^[0-9a-f]{40}$/.test(livePatchId)) return blockLanding(`PR #${pr.number} produced no verifiable patch-id (empty diff?).`);
  if (livePatchId !== record.patchId) return blockLanding(`PR #${pr.number} patch-id drifted since its verdict (recorded ${record.patchId}, live ${livePatchId}). Get a fresh independent verdict and update the Verification record before landing.`);

  const confirmed = spawnSync("gh", ["pr", "view", pr.url, "--json", "body,headRefOid,baseRefOid"], { cwd, encoding: "utf-8", timeout: 2500 });
  let latest: unknown = null;
  try { if (confirmed.status === 0) latest = JSON.parse(confirmed.stdout); } catch { latest = null; }
  if (!isRecord(latest) || latest.headRefOid !== pr.headRefOid || latest.baseRefOid !== pr.baseRefOid || latest.body !== pr.body) {
    return blockLanding(`PR #${pr.number} changed during verification or could not be rechecked; retry against its current state.`);
  }
  return null;
}

function checkPrSegment(action: "create" | "edit", args: string[], cwd: string): string | null {
  let bodyFile: string | null = null, base: string | null = null, isDraft = false, onlyPos = false;
  let bodyFlagErr: string | null = null;
  for (let i = 0; i < args.length; i++) {
    const w = args[i];
    if (!onlyPos && w === "--") { onlyPos = true; continue; }
    if (onlyPos) continue;
    if ((w === "--base" || w === "-B") && i + 1 < args.length) { base = args[++i]; continue; }
    if (w.startsWith("--base=")) { base = w.slice(7); continue; }
    if (w.startsWith("-B") && w.length > 2) { base = w.slice(w.startsWith("-B=") ? 3 : 2); continue; }
    if (w === "--body" || w.startsWith("--body=") || w.startsWith("-b")) {
      bodyFlagErr ??= blockMessage("inline --body is not allowed. Write the PR body to a file and pass --body-file.");
      if (w === "--body" || w === "-b") i++;
      continue;
    }
    if (w === "--fill" || w.startsWith("--fill-") || w.startsWith("--fill=")) {
      bodyFlagErr ??= blockMessage("--fill writes the body from commits. Write the PR body to a file and pass --body-file.");
      continue;
    }
    if (w === "--draft" || w === "--draft=true" || w === "-d" || w === "-d=true") { isDraft = true; continue; }
    if (w.startsWith("--draft=") || w.startsWith("-d=")) { isDraft = false; continue; }
    if (/^-[dewf]+$/.test(w)) {
      if (w.includes("f")) bodyFlagErr ??= blockMessage("--fill writes the body from commits. Write the PR body to a file and pass --body-file.");
      if (w.includes("d")) isDraft = true;
      continue;
    }
    if ((w === "--body-file" || w === "-F") && i + 1 < args.length) { bodyFile = args[++i]; continue; }
    if (w.startsWith("--body-file=")) { bodyFile = w.slice(12); continue; }
    if (w.startsWith("-F") && w.length > 2) { bodyFile = w.slice(w.startsWith("-F=") ? 3 : 2); continue; }
    if (PR_VALUE_FLAGS.has(w) && i + 1 < args.length) i++;
  }
  if (base !== null && repoUsesGhStack(cwd) && !repoTrunks(cwd).has(base)) {
    return `PR base blocked by ship-pr: this repo uses gh-stack, so --base ${JSON.stringify(base)} is not allowed. Publish stacked branches with \`gh stack link\` or \`gh stack submit\` instead, then update each PR body with \`gh pr edit <n> --body-file <file>\`.\n`;
  }
  if (bodyFlagErr !== null) return bodyFlagErr;
  if (bodyFile === null) return action === "create" ? blockMessage("gh pr create needs --body-file matching templates/pr-body.md.") : null;
  if (bodyFile === "-") return blockMessage("--body-file - reads stdin, which this hook cannot check. Pass a file path.");
  const path = isAbsolute(bodyFile) ? bodyFile : join(cwd, bodyFile);
  if (!isFile(path)) {
    return bodyFile.includes("$")
      ? blockMessage(`cannot resolve dynamic --body-file path ${JSON.stringify(bodyFile)} before running. Pass a concrete file path.`)
      : blockMessage(`body file ${path} does not exist yet.`);
  }
  const text = readFileSync(path, "utf-8");
  const errors = repoHasOwnTemplate(cwd) ? slotErrors("body", text).filter((e) => !/ line \d+: heading '/.test(e)) : check(text);
  if (errors.length) return blockMessage(errors.join("\n"));
  if (action === "create" && !isDraft) return blockMessage("gh pr create must open a draft pull request. Pass --draft (or -d), and mark ready only through Land or Finalize.");
  return null;
}

function hook(): number {
  const event: unknown = JSON.parse(readFileSync(0, "utf-8"));
  if (!isRecord(event)) throw new TypeError("hook event must be an object");
  const toolCall = isRecord(event.toolCall) ? event.toolCall : null;
  const isAgy = toolCall !== null;
  let command: unknown = "";
  let cwd: unknown = event.cwd || ".";
  if (toolCall !== null) {
    const args = isRecord(toolCall.args) ? toolCall.args : {};
    command = args.CommandLine ?? "";
    if (typeof args.Cwd === "string" && args.Cwd) cwd = args.Cwd;
    else if ((!event.cwd || typeof event.cwd !== "string") && Array.isArray(event.workspacePaths) && typeof event.workspacePaths[0] === "string") {
      cwd = event.workspacePaths[0];
    }
  } else {
    const toolInput = event.tool_input || {};
    if (!isRecord(toolInput)) throw new TypeError("tool_input must be an object");
    command = toolInput.command ?? "";
  }
  if (!command) {
    if (isAgy) process.stdout.write('{"decision":"allow"}\n');
    return 0;
  }
  if (typeof command !== "string") throw new TypeError("command must be a string");
  if (typeof cwd !== "string") throw new TypeError("cwd must be a string");
  const reason = checkCommand(command, cwd);
  if (isAgy) {
    process.stdout.write(JSON.stringify(reason === null ? { decision: "allow" } : { decision: "deny", reason: reason.trim() }) + "\n");
    return 0;
  }
  if (reason === null) return 0;
  process.stderr.write(reason);
  return 2;
}

function main(): number {
  const argv = process.argv.slice(2);
  if (argv.length === 1 && argv[0] === "hook") return hook();
  const sub = argv[0];
  if (!sub || sub === "-h" || sub === "--help") { process.stdout.write("usage: pr_body.ts [-h] {check,render} ...\n"); return 0; }
  if (sub === "check" && argv[1]) {
    const errors = check(argv[1] === "-" ? readFileSync(0, "utf-8") : readFileSync(argv[1], "utf-8"));
    for (const e of errors) process.stderr.write(`pr_body: ${e}\n`);
    if (errors.length) return 1;
    process.stdout.write("pr_body: ok\n");
    return 0;
  }
  if (sub === "render") {
    let folder: string | null = null, link: string | null = null, output: string | null = null;
    for (let i = 1; i < argv.length; i++) {
      if (argv[i] === "--link" && i + 1 < argv.length) link = argv[++i];
      else if (argv[i].startsWith("--link=")) link = argv[i].slice(7);
      else if ((argv[i] === "-o" || argv[i] === "--output") && i + 1 < argv.length) output = argv[++i];
      else if (argv[i].startsWith("--output=")) output = argv[i].slice(9);
      else if (!argv[i].startsWith("-") && folder === null) folder = argv[i];
    }
    if (!folder || !output) { process.stderr.write("usage: pr_body.ts render <folder> [--link <link>] -o <output>\n"); return 2; }
    const res = render(folder, link);
    if (res.body !== null) writeFileSync(output, res.body, "utf-8");
    for (const e of res.errors) process.stderr.write(`pr_body: ${e}\n`);
    if (res.errors.length) return 1;
    process.stdout.write(`pr_body: ok -> ${output}\n`);
    return 0;
  }
  process.stderr.write(`pr_body.ts: error: invalid arguments: ${argv.join(" ")}\n`);
  return 2;
}

const invokedDirectly = (): boolean => {
  const entry = process.argv[1];
  if (!entry) return false;
  try { return realpathSync(resolve(entry)) === SCRIPT; } catch { return false; }
};

if (invokedDirectly()) process.exitCode = main();
