import { existsSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const SCRIPT = realpathSync(fileURLToPath(import.meta.url));
const TEMPLATE = resolve(dirname(SCRIPT), "..", "templates", "pr-body.md");
const SLOT = /\{(\w+)\}/g;
const LINK = /^(?:Closes|Fixes|Part of) [\p{L}\p{N}_#/.-]+$/u;
const FENCE = /^\s*(```|~~~)/;

const VERBS =
  "(?:wants?|wanted|asked|asks|requested|requests|said|says|prefers?|preferred" +
  "|approved|approves|decided|decides|instructed|insisted|told|chose)";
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

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

interface Word {
  text: string;
  hasExpansion: boolean;
}
interface Heredoc {
  body: string;
  quoted: boolean;
}
interface SimpleCommand {
  words: Word[];
  heredocs: Heredoc[];
}

const OPERATORS = ["&&", "||", ";;", ";&", "|&", ";", "|", "&", "(", ")"];
const REDIRECT = /(?:\d+|\{\w+\})?(?:<<<|<<-|<<|<>|<&|>>|>&|>\||&>>|&>|<|>)/y;
const WORD_END = new Set([" ", "\t", "\n", ";", "&", "|", "(", ")", "<", ">"]);

class ShellParser {
  pos = 0;
  private pending: { delimiter: string; stripTabs: boolean; heredoc: Heredoc }[] = [];
  readonly src: string;
  readonly out: SimpleCommand[];
  constructor(src: string, out: SimpleCommand[]) {
    this.src = src;
    this.out = out;
  }

  list(inSubstitution: boolean): void {
    let command: SimpleCommand = { words: [], heredocs: [] };
    let depth = 0;
    const flush = (): void => {
      if (command.words.length > 0 || command.heredocs.length > 0) this.out.push(command);
      command = { words: [], heredocs: [] };
    };
    const src = this.src;
    while (this.pos < src.length) {
      const ch = src[this.pos];
      if (ch === " " || ch === "\t") {
        this.pos++;
      } else if (ch === "\\" && src[this.pos + 1] === "\n") {
        this.pos += 2;
      } else if (ch === "#") {
        const end = src.indexOf("\n", this.pos);
        this.pos = end < 0 ? src.length : end;
      } else if (ch === "\n") {
        this.pos++;
        flush();
        this.readHeredocs();
      } else if ((ch === "<" || ch === ">") && src[this.pos + 1] === "(") {
        command.words.push(this.word());
      } else if (src.startsWith("((", this.pos) && this.arithmeticEnd(this.pos + 2) > 0) {
        // An arithmetic command: `<<` in `(( x = 1 << 3 ))` is a shift, not a heredoc.
        this.pos = this.arithmeticEnd(this.pos + 2);
      } else if (this.redirect(command)) {
        continue;
      } else {
        const op = OPERATORS.find((o) => src.startsWith(o, this.pos));
        if (op === undefined) {
          const start = this.pos;
          command.words.push(this.word());
          if (this.pos === start) this.pos++;
          continue;
        }
        this.pos += op.length;
        flush();
        if (op === "(") depth++;
        if (op === ")" && depth-- === 0 && inSubstitution) return;
      }
    }
    flush();
  }

  private redirect(command: SimpleCommand): boolean {
    REDIRECT.lastIndex = this.pos;
    const match = REDIRECT.exec(this.src);
    if (!match) return false;
    this.pos += match[0].length;
    while (this.src[this.pos] === " " || this.src[this.pos] === "\t") this.pos++;
    const start = this.pos;
    const target = this.word();
    const op = match[0].replace(/^(?:\d+|\{\w+\})/, "");
    if (op === "<<" || op === "<<-") {
      const heredoc = { body: "", quoted: /['"\\]/.test(this.src.slice(start, this.pos)) };
      command.heredocs.push(heredoc);
      this.pending.push({ delimiter: target.text, stripTabs: op === "<<-", heredoc });
    }
    return true;
  }

  private readHeredocs(): void {
    for (const { delimiter, stripTabs, heredoc } of this.pending) {
      const lines: string[] = [];
      while (this.pos < this.src.length) {
        const end = this.src.indexOf("\n", this.pos);
        const line = this.src.slice(this.pos, end < 0 ? this.src.length : end);
        this.pos = end < 0 ? this.src.length : end + 1;
        if ((stripTabs ? line.replace(/^\t+/, "") : line) === delimiter) break;
        lines.push(line);
      }
      heredoc.body = lines.join("\n");
      if (!heredoc.quoted) new ShellParser(heredoc.body, this.out).heredocBody();
    }
    this.pending = [];
  }

  private word(): Word {
    const src = this.src;
    let text = "";
    let hasExpansion = false;
    if (src[this.pos] === "<" || src[this.pos] === ">") {
      const start = this.pos;
      this.pos += 2;
      this.list(true);
      return { text: src.slice(start, this.pos), hasExpansion: true };
    }
    while (this.pos < src.length && !WORD_END.has(src[this.pos])) {
      const ch = src[this.pos];
      if (ch === "\\") {
        if (src[this.pos + 1] !== "\n") text += src[this.pos + 1] ?? "";
        this.pos += 2;
      } else if (ch === "'") {
        const end = src.indexOf("'", this.pos + 1);
        text += src.slice(this.pos + 1, end < 0 ? src.length : end);
        this.pos = end < 0 ? src.length : end + 1;
      } else if (ch === '"') {
        this.pos++;
        const part = this.quotedString();
        text += part.text;
        hasExpansion ||= part.hasExpansion;
      } else {
        const expansion = this.consumeExpansionCollectingCommands();
        if (expansion === null) {
          text += ch;
          this.pos++;
        } else {
          text += expansion;
          hasExpansion = true;
        }
      }
    }
    return { text, hasExpansion };
  }

  quotedString(): Word {
    return this.doubleQuotedText(true);
  }

  heredocBody(): Word {
    return this.doubleQuotedText(false);
  }

  private doubleQuotedText(closes: boolean): Word {
    const src = this.src;
    let text = "";
    let hasExpansion = false;
    while (this.pos < src.length) {
      const ch = src[this.pos];
      if (closes && ch === '"') {
        this.pos++;
        break;
      }
      if (ch === "\\" && '$`"\\\n'.includes(src[this.pos + 1] ?? "")) {
        if (src[this.pos + 1] !== "\n") text += src[this.pos + 1];
        this.pos += 2;
        continue;
      }
      const expansion = this.consumeExpansionCollectingCommands();
      if (expansion === null) {
        text += ch;
        this.pos++;
      } else {
        text += expansion;
        hasExpansion = true;
      }
    }
    return { text, hasExpansion };
  }

  /** The end of `$(( ... ))` when its parentheses close with `))`, else 0: `$((cmd) )` is a command. */
  private arithmeticEnd(from: number): number {
    let depth = 2;
    for (let i = from; i < this.src.length; i++) {
      if (this.src[i] === "(") depth++;
      if (this.src[i] === ")" && --depth === 1) return this.src[i + 1] === ")" ? i + 2 : 0;
    }
    return 0;
  }

  private consumeExpansionCollectingCommands(): string | null {
    const src = this.src;
    const start = this.pos;
    const next = src[start + 1] ?? "";
    if (src[start] === "`") {
      let inner = "";
      this.pos++;
      while (this.pos < src.length && src[this.pos] !== "`") {
        if (src[this.pos] === "\\" && "$`\\".includes(src[this.pos + 1] ?? "")) this.pos++;
        inner += src[this.pos++];
      }
      this.pos++;
      new ShellParser(inner, this.out).list(false);
    } else if (src[start] !== "$") {
      return null;
    } else if (src.startsWith("$((", start) && this.arithmeticEnd(start + 3) > 0) {
      this.pos = this.arithmeticEnd(start + 3);
    } else if (next === "(") {
      this.pos += 2;
      this.list(true);
    } else if (next === "{") {
      this.pos += 2;
      while (this.pos < src.length && src[this.pos] !== "}") {
        if (src[this.pos] === '"') {
          this.pos++;
          this.quotedString();
        } else if (this.consumeExpansionCollectingCommands() === null) {
          this.pos++;
        }
      }
      this.pos++;
    } else if (next === "'") {
      const end = src.slice(start + 2).search(/(?<!\\)'/);
      this.pos = end < 0 ? src.length : start + 3 + end;
    } else if (/[\w@*#?$!-]/.test(next)) {
      this.pos += /\w/.test(next) ? 1 + /^\w+/.exec(src.slice(start + 1))![0].length : 2;
    } else {
      return null;
    }
    this.pos = Math.min(this.pos, src.length);
    return src.slice(start, this.pos);
  }
}

// `and`, `or`, and `not` are fish keywords.
const RESERVED = new Set(["!", "{", "}", "if", "then", "elif", "else", "fi", "while", "until", "do", "done", "time", "-p", "and", "or", "not"]);
const ASSIGNMENT = /^[A-Za-z_]\w*(?:\[[^\]]*\])?\+?=/;
const SHELLS = new Set(["bash", "sh", "zsh", "dash", "ksh", "fish", "nu"]);
const WRAPPER_OPTIONS_WITH_VALUE: Record<string, Set<string>> = {
  env: new Set(["-u", "-C", "-P", "-S", "--unset", "--chdir"]),
  command: new Set(),
  exec: new Set(["-a"]),
  nohup: new Set(),
  sudo: new Set(["-u", "-g", "-C", "-D", "-p", "-r", "-t", "-T", "-U", "-R", "--user", "--group", "--prompt", "--chdir"]),
  xargs: new Set(["-I", "-J", "-L", "-n", "-P", "-R", "-s", "-S", "-E", "-d", "-a", "--arg-file", "--delimiter", "--max-args", "--max-procs"]),
  nice: new Set(["-n", "--adjustment"]),
  timeout: new Set(["-s", "-k", "--signal", "--kill-after"]),
};
const WRAPPER_POSITIONAL_ARGS_BEFORE_COMMAND: Record<string, number> = { timeout: 1 };
const DEPTH_LIMIT = 8;

function parseCommands(src: string): SimpleCommand[] {
  const out: SimpleCommand[] = [];
  new ShellParser(src, out).list(false);
  return out;
}

function commandNameIsUnresolved(words: Word[], index: number): boolean {
  return index >= words.length || words[index].hasExpansion;
}

function blockReason(words: Word[], heredocs: Heredoc[], cwd: string, depth: number): string | null {
  let i = 0;
  while (i < words.length && (RESERVED.has(words[i].text) || ASSIGNMENT.test(words[i].text))) i++;
  if (commandNameIsUnresolved(words, i) || depth > DEPTH_LIMIT) return null;
  // nu runs an external command written `^gh`.
  const name = (words[i].text.split("/").pop() as string).replace(/^\^/, "");
  const args = words.slice(i + 1);
  const nested = (src: string): string | null => {
    for (const command of parseCommands(src)) {
      const reason = blockReason(command.words, command.heredocs, cwd, depth + 1);
      if (reason !== null) return reason;
    }
    return null;
  };
  if (name === "for" || name === "select" || name === "case") return null;
  if (name === "command" && /^-[vV]/.test(args[0]?.text ?? "")) return null;
  if (name in WRAPPER_OPTIONS_WITH_VALUE) {
    const takesValue = WRAPPER_OPTIONS_WITH_VALUE[name];
    let j = 0;
    while (j < args.length && args[j].text.startsWith("-")) {
      const text = args[j].text;
      if (text === "--") {
        j++;
        break;
      }
      const split = name === "env" ? /^(?:-S|--split-string=?)(.*)$/s.exec(text) : null;
      if (split) {
        const rest = args.slice(j + 1).map((w) => w.text);
        return nested((split[1] === "" ? rest : [split[1], ...rest]).join(" "));
      }
      j += takesValue.has(text) ? 2 : 1;
    }
    return blockReason(args.slice(j + (WRAPPER_POSITIONAL_ARGS_BEFORE_COMMAND[name] ?? 0)), heredocs, cwd, depth + 1);
  }
  if (name === "eval") return nested(args.map((w) => w.text).join(" "));
  if (SHELLS.has(name)) {
    let runsString = false;
    for (let j = 0; j < args.length; j++) {
      const text = args[j].text;
      if (/^[-+][oO]$/.test(text) || text === "--rcfile" || text === "--init-file") j++;
      else if (/^-[A-Za-z]*c/.test(text) || text === "--command" || text === "--commands") runsString = true;
      else if (text === "--" || !/^[-+]/.test(text)) return runsString ? nested(text === "--" ? (args[j + 1]?.text ?? "") : text) : null;
    }
    return runsString ? null : nested(heredocs.map((h) => h.body).join("\n"));
  }
  if (name !== "gh") return null;
  const texts = args.map((w) => w.text);
  if (texts[0] === "pr" && ["create", "new", "edit"].includes(texts[1])) {
    return checkPrSegment(texts[1] === "edit" ? "edit" : "create", texts.slice(2), cwd);
  }
  if (texts[0] === "pr" && (texts[1] === "ready" || texts[1] === "merge")) {
    return checkLandingSegment(texts[1], texts.slice(2), cwd);
  }
  if (texts[0] === "stack" && texts[1] === "merge") {
    return blockLanding("gh stack merge does not accept reviewed head SHAs. Use head-pinned individual merges where supported.");
  }
  if (texts[0] === "api") return checkApi(texts.slice(1), heredocs, cwd);
  return null;
}

const API_VALUE_FLAGS = new Set(["-X", "--method", "-f", "--raw-field", "-F", "--field", "-H", "--header", "--input", "-q", "--jq", "-t", "--template", "--hostname", "-p", "--preview", "--cache"]);
const PULLS_ENDPOINT = /^\/?repos\/[^/]+\/[^/]+\/pulls(?:\/[^/?]+)?\/?(?:\?.*)?$/;
const PULL_LANDING_ENDPOINT =
  /^((?:https?:\/\/[^/]+(?:\/api\/v3)?\/|\/)?repos\/[^/]+\/[^/]+\/pulls\/[^/?]+)\/(merge|ccr\/ready_for_review|ccr\/auto_merge)\/?(?:\?.*)?$/;
const LANDING_MUTATION = /\b(?:markPullRequestReadyForReview|mergePullRequest|enablePullRequestAutoMerge|enqueuePullRequest)\b/;

/** The text of a file that `gh api` reads, or null when the hook cannot read it. */
function readApiFile(path: string, cwd: string): string | null {
  try {
    return readFileSync(isAbsolute(path) ? path : join(cwd, path), "utf-8");
  } catch {
    return null;
  }
}

/** A `--input` body: the raw text and, for a JSON object, its `query`, so escapes cannot hide a name. */
function inputTexts(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (isRecord(parsed) && typeof parsed.query === "string") return [raw, parsed.query];
  } catch {
    // Not JSON: scan the raw text only.
  }
  return [raw];
}

function checkApi(args: string[], heredocs: Heredoc[], cwd: string): string | null {
  let endpoint: string | null = null;
  let method: string | null = null;
  let hostname: string | null = null;
  let sha: string | null = null;
  let sendsFields = false;
  let setsBodyOrBase = false;
  let readsStdin = false;
  let unreadable = false;
  const texts: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const flag = /^(-[A-Za-z]|--[\w-]+)/.exec(arg)?.[0] ?? "";
    const attached = arg.startsWith("--") ? arg.slice(flag.length + 1) : arg.slice(2);
    const value = API_VALUE_FLAGS.has(arg) ? (args[++i] ?? "") : attached;
    if (["-X", "--method"].includes(flag)) method = value.toUpperCase();
    else if (flag === "--hostname") hostname = value;
    else if (flag === "--input") {
      sendsFields = true;
      setsBodyOrBase = true;
      if (value === "-") readsStdin = true;
      else {
        const raw = readApiFile(value, cwd);
        if (raw === null) unreadable = true;
        else texts.push(...inputTexts(raw));
      }
    }
    else if (["-f", "--raw-field", "-F", "--field"].includes(flag)) {
      sendsFields = true;
      setsBodyOrBase ||= /^(?:body|base)=/.test(value);
      const eq = value.indexOf("=");
      const key = eq < 0 ? value : value.slice(0, eq);
      const fieldValue = eq < 0 ? "" : value.slice(eq + 1);
      if (key === "sha") sha = fieldValue;
      const typed = flag === "-F" || flag === "--field";
      if (typed && fieldValue === "@-") readsStdin = true;
      else if (typed && fieldValue.startsWith("@")) {
        const raw = readApiFile(fieldValue.slice(1), cwd);
        if (raw === null) unreadable = true;
        else texts.push(raw);
      }
      else texts.push(fieldValue);
    }
    else if (!arg.startsWith("-") && endpoint === null) endpoint = arg;
  }
  if (readsStdin) {
    if (heredocs.length > 0) texts.push(...heredocs.flatMap((h) => inputTexts(h.body)));
    else unreadable = true;
  }
  method ??= sendsFields ? "POST" : "GET";
  if (endpoint === null) return null;

  if (endpoint === "graphql") {
    const mutation = texts.map((t) => LANDING_MUTATION.exec(t)?.[0]).find((m) => m !== undefined);
    if (mutation !== undefined) {
      return blockLanding(
        `gh api graphql runs ${mutation}, which this hook cannot tie to a reviewed head. ` +
          "Use `gh pr ready`, `gh pr merge --match-head-commit`, or the REST merge route with `-f sha=`.",
      );
    }
    if (unreadable) {
      return blockLanding(
        "gh api graphql reads its query from a pipe or a file the hook cannot read, so the hook cannot rule out " +
          "a ready or merge mutation. Pass the query with `-f query=...`, a readable file, or a heredoc.",
      );
    }
    return null;
  }

  const landing = PULL_LANDING_ENDPOINT.exec(endpoint);
  if (landing !== null && method !== "GET") {
    const [, pull, route] = landing;
    const command = `gh api ${method} ${endpoint}`;
    if (route === "ccr/auto_merge") {
      if (method === "DELETE") return null;
      return blockLanding(`${command} enables auto-merge, which cannot pin the eventual merge to the reviewed head. Wait for checks and merge directly.`);
    }
    if (route === "merge" && !SHA40.test(sha ?? "")) {
      return blockLanding(`${command} must pass \`-f sha=<full current head SHA>\`.`);
    }
    const action = route === "merge" ? "merge" : "ready";
    return verifyLanding(action, action === "merge" ? sha : null, restPullSource(command, pull, hostname, cwd), cwd);
  }

  if (!PULLS_ENDPOINT.test(endpoint)) return null;
  if (method !== "POST" && !(method === "PATCH" && setsBodyOrBase)) return null;
  return blockMessage(
    `gh api ${method} ${endpoint} creates or edits a pull request without the body check. ` +
      "Use `gh pr create` or `gh pr edit` with --body-file.",
  );
}

function checkCommand(command: string, cwd: string): string | null {
  for (const simple of parseCommands(command)) {
    const reason = blockReason(simple.words, simple.heredocs, cwd, 0);
    if (reason !== null) return reason;
  }
  return null;
}

function extractBase(args: string[]): string | null {
  let base: string | null = null;
  for (let i = 0; i < args.length; i++) {
    const word = args[i];
    if ((word === "--base" || word === "-B") && i + 1 < args.length) {
      base = args[i + 1];
    } else if (word.startsWith("--base=")) {
      base = word.split("=").slice(1).join("=");
    } else if (word.startsWith("-B=")) {
      base = word.split("=").slice(1).join("=");
    } else if (word.startsWith("-B") && word.length > 2) {
      base = word.slice(2);
    }
  }
  return base;
}

function gitOutput(args: string[], cwd: string): string | null {
  const result = spawnSync("git", args, { cwd, encoding: "utf-8", timeout: 2000 });
  if (result.error || result.status !== 0) return null;
  return result.stdout.trim();
}

function repoUsesGhStack(cwd: string): boolean {
  const common = gitOutput(["rev-parse", "--git-common-dir"], cwd);
  if (!common) return false;
  const commonDir = isAbsolute(common) ? common : join(cwd, common);
  return isFile(join(commonDir, "gh-stack"));
}

function repoTrunks(cwd: string): Set<string> {
  const head = gitOutput(["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], cwd);
  if (head) {
    const trunk = head.startsWith("origin/") ? head.slice("origin/".length) : head;
    if (trunk) return new Set([trunk]);
  }
  return new Set(["main", "master"]);
}

function repoHasOwnTemplate(cwd: string): boolean {
  const chain: string[] = [];
  let dir = resolve(cwd);
  for (;;) {
    chain.push(dir);
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  const root = chain.find((d) => existsSync(join(d, ".git")));
  if (root === undefined) return false;
  for (const folder of [root, join(root, ".github"), join(root, "docs")]) {
    if (!isDirectory(folder)) continue;
    const found = readdirSync(folder).some((name) => {
      const lower = name.toLowerCase();
      return lower === "pull_request_template.md" || lower === "pull_request_template";
    });
    if (found) return true;
  }
  return false;
}

function slotErrors(name: string, text: string): string[] {
  if (text.trim() === "") return [`${name}: empty.`];
  if (text.trim() === `{${name}}`) return [`${name}: still holds the template placeholder {${name}}.`];
  const errors: string[] = [];
  let inFence = false;
  const lines = text.split(/\r\n|\r|\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const number = i + 1;
    if (FENCE.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const prose = line.replace(/`[^`]*`/g, "");
    if (/^#{1,6} /.test(prose)) {
      errors.push(`${name} line ${number}: heading '${line.trim()}'. The template owns all headings.`);
    }
    for (const pattern of ATTRIBUTION) {
      const match = pattern.exec(prose);
      if (match) {
        errors.push(
          `${name} line ${number}: requester attribution '${match[0]}'. ` +
            "Describe the change and the problem it solves, not who asked.",
        );
      }
    }
  }
  return errors;
}

export function render(folder: string, link: string | null): { body: string | null; errors: string[] } {
  const template = readFileSync(TEMPLATE, "utf-8");
  const slots: Record<string, string> = {};
  const errors: string[] = [];
  for (const match of template.matchAll(SLOT)) {
    const name = match[1];
    const path = join(folder, `${name}.md`);
    if (!isFile(path)) {
      errors.push(`${name}: missing ${path}.`);
      continue;
    }
    slots[name] = readFileSync(path, "utf-8").trim();
    errors.push(...slotErrors(name, slots[name]));
  }
  if (link && !LINK.test(link)) {
    errors.push(`link '${link}' must be 'Closes <key>', 'Fixes <key>', or 'Part of <key>'.`);
  }
  if (errors.length > 0) return { body: null, errors };
  const body = template.replace(SLOT, (_m, name: string) => slots[name]).replace(/\n+$/, "") + "\n";
  return { body: link ? `${body}\n${link}\n` : body, errors: [] };
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function check(body: string): string[] {
  const template = readFileSync(TEMPLATE, "utf-8").replace(/\n+$/, "");
  const names = [...template.matchAll(SLOT)].map((m) => m[1]);
  const pattern = template
    .split(SLOT)
    .map((part, i) => (i % 2 === 0 ? escapeRegex(part) : `(?<${part}>.+?)`))
    .join("");
  const full = new RegExp(`^(?:${pattern}(?:\\n\\n(?<link>(?:Closes|Fixes|Part of) \\S+))?\\n*)$`, "s");
  const match = full.exec(body.replaceAll("\r\n", "\n"));
  if (!match) {
    return ["body does not match templates/pr-body.md. Build it with `pr_body.ts render`."];
  }
  const groups = match.groups ?? {};
  const errors: string[] = [];
  for (const name of names) errors.push(...slotErrors(name, groups[name] ?? ""));
  return errors;
}

function expanduser(path: string): string {
  if (path === "~") return homedir();
  if (path.startsWith("~/")) return join(homedir(), path.slice(2));
  return path;
}

function blockMessage(reason: string): string {
  return `PR body blocked by ship-pr: ${reason}\nRender: ${process.versions.bun ? "bun" : "node"} ${SCRIPT} render <slot-folder> -o body.md\n`;
}

function blockLanding(reason: string): string {
  return `PR landing blocked by ship-pr: ${reason}\n`;
}

const VERIFICATION_RECORD =
  /^\s*(?:[-*]\s+)?Verification record:\s*`?(PASS\+NOTES|PASS|FAIL)`?;\s*head\s+`?([0-9a-f]{7,40})`?;\s*base\s+`?([0-9a-f]{7,40})`?;\s*patch-id\s+`?([0-9a-f]{40})`?\.?\s*$/i;

export type VerificationRecord = {
  verdict: "PASS" | "PASS+NOTES" | "FAIL";
  head: string;
  base: string;
  patchId: string;
};

/** Extract the last `Verification record:` line outside fenced code blocks. */
export function parseVerificationRecord(body: string): VerificationRecord | null {
  let fence: string | null = null;
  let found: VerificationRecord | null = null;
  for (const line of body.split(/\r?\n/)) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence !== null) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) {
        fence = null;
      }
      continue;
    }
    if (marker && (marker[1][0] !== "`" || !marker[2].includes("`"))) {
      fence = marker[1];
      continue;
    }
    const match = VERIFICATION_RECORD.exec(line);
    if (!match) continue;
    const verdict = match[1].toUpperCase() as "PASS" | "PASS+NOTES" | "FAIL";
    found = {
      verdict,
      head: match[2].toLowerCase(),
      base: match[3].toLowerCase(),
      patchId: match[4].toLowerCase(),
    };
  }
  return found;
}

type PrState = { number: number; body: string; head: string; base: string; url: string };
type Fetched<T> = { ok: true; value: T } | { ok: false; detail: string };

/** Where the landing check reads a pull request: `gh pr` porcelain, or the REST API. */
interface LandingSource {
  /** The command shown in block messages, such as `gh pr ready`. */
  command: string;
  /** How the command names the head it merges, for block messages. */
  headArg: string;
  /** Read the pull request; with `pinned`, re-read that same pull request. */
  view(pinned?: PrState): Fetched<unknown>;
  parse(raw: unknown): PrState | null;
  diff(pr: PrState): Fetched<string>;
}

function fetchGh(args: string[], cwd: string, fallback: string, opts: { json: boolean; timeout: number }): Fetched<unknown> {
  const res = spawnSync("gh", args, { cwd, encoding: "utf-8", maxBuffer: 64 * 1024 * 1024, timeout: opts.timeout });
  if (res.status !== 0) {
    return { ok: false, detail: (res.stderr || res.stdout || "").trim() || fallback };
  }
  if (!opts.json) return { ok: true, value: res.stdout };
  try {
    return { ok: true, value: JSON.parse(res.stdout) };
  } catch {
    return { ok: false, detail: `could not parse \`${fallback.replace(/ failed$/, "")}\` JSON` };
  }
}

const SHA40 = /^[0-9a-f]{40}$/i;
const PR_URL = /^https:\/\/[^\s/]+\/[^\s/]+\/[^\s/]+\/pull\/\d+$/;

function validPr(pr: PrState): PrState | null {
  return SHA40.test(pr.head) && SHA40.test(pr.base) && PR_URL.test(pr.url) ? pr : null;
}

function ghPrSource(action: "ready" | "merge", prRef: string | null, repo: string | null, cwd: string): LandingSource {
  const viewArgs = ["pr", "view"];
  if (prRef !== null) viewArgs.push(prRef);
  if (repo !== null) viewArgs.push("--repo", repo);
  viewArgs.push("--json", "number,body,headRefOid,baseRefOid,url");
  return {
    command: `gh pr ${action}`,
    headArg: "--match-head-commit",
    view: (pinned) => fetchGh(
      pinned ? ["pr", "view", pinned.url, "--json", "number,body,headRefOid,baseRefOid,url"] : viewArgs,
      cwd, "gh pr view failed", { json: true, timeout: 2500 },
    ),
    parse: (raw) => {
      if (!isRecord(raw) || typeof raw.number !== "number" || typeof raw.body !== "string" ||
          typeof raw.headRefOid !== "string" || typeof raw.baseRefOid !== "string" || typeof raw.url !== "string") {
        return null;
      }
      return validPr({ number: raw.number, body: raw.body, head: raw.headRefOid, base: raw.baseRefOid, url: raw.url });
    },
    diff: (pr) => {
      const res = fetchGh(["pr", "diff", pr.url, "--color=never"], cwd, "gh pr diff failed", { json: false, timeout: 3000 });
      return res.ok ? { ok: true, value: res.value as string } : res;
    },
  };
}

/** Reads the pull request through `gh api`, the route agents use where `gh pr` is unavailable. */
function restPullSource(command: string, pullEndpoint: string, hostname: string | null, cwd: string): LandingSource {
  const host = hostname === null ? [] : ["--hostname", hostname];
  return {
    command,
    headArg: "the sha field",
    view: () => fetchGh(["api", ...host, pullEndpoint], cwd, "gh api failed", { json: true, timeout: 2500 }),
    parse: (raw) => {
      if (!isRecord(raw) || typeof raw.number !== "number" || !(typeof raw.body === "string" || raw.body === null) ||
          !isRecord(raw.head) || typeof raw.head.sha !== "string" ||
          !isRecord(raw.base) || typeof raw.base.sha !== "string" || typeof raw.html_url !== "string") {
        return null;
      }
      return validPr({ number: raw.number, body: raw.body ?? "", head: raw.head.sha, base: raw.base.sha, url: raw.html_url });
    },
    diff: () => {
      const res = fetchGh(
        ["api", ...host, "-H", "Accept: application/vnd.github.diff", pullEndpoint],
        cwd, "gh api diff failed", { json: false, timeout: 3000 },
      );
      return res.ok ? { ok: true, value: res.value as string } : res;
    },
  };
}

const LANDING_VALUE_FLAGS = new Set([
  "--repo",
  "-R",
  "--subject",
  "-t",
  "--body",
  "-b",
  "--body-file",
  "-F",
  "--author-email",
  "-A",
]);

function checkLandingSegment(action: "ready" | "merge", args: string[], cwd: string): string | null {
  let prRef: string | null = null;
  let repo: string | null = null;
  let onlyPositionals = false;
  let expectedHead: string | null = null;
  for (let i = 0; i < args.length; i++) {
    const word = args[i];
    if (!onlyPositionals && word === "--") {
      onlyPositionals = true;
      continue;
    }
    if (!onlyPositionals && word.startsWith("-")) {
      if (action === "ready" && word === "--undo") return null;
      if (action === "merge" && (word === "--admin" || word.startsWith("--admin="))) {
        return blockLanding("--admin is not allowed. Never bypass branch protection.");
      }
      if (action === "merge" && (word === "--auto" || word.startsWith("--auto="))) {
        return blockLanding("--auto cannot pin the eventual merge to the reviewed head. Wait for checks and merge directly.");
      }
      if (word === "--match-head-commit" || word.startsWith("--match-head-commit=")) {
        if (expectedHead !== null) return blockLanding("pass --match-head-commit only once.");
        expectedHead = word === "--match-head-commit" ? (args[++i] ?? "") : word.slice("--match-head-commit=".length);
        continue;
      }
      if ((word === "--repo" || word === "-R") && i + 1 < args.length) {
        repo = args[++i];
        continue;
      }
      if (word.startsWith("--repo=")) {
        repo = word.slice("--repo=".length);
        continue;
      }
      if (word.startsWith("-R") && word.length > 2) {
        repo = word.startsWith("-R=") ? word.slice(3) : word.slice(2);
        continue;
      }
      if (LANDING_VALUE_FLAGS.has(word) && i + 1 < args.length) {
        i++;
      }
      continue;
    }
    if (prRef === null) prRef = word;
  }

  if (action === "merge" && !SHA40.test(expectedHead ?? "")) {
    return blockLanding("pass --match-head-commit with the full current head SHA.");
  }
  return verifyLanding(action, expectedHead, ghPrSource(action, prRef, repo, cwd), cwd);
}

/**
 * Allow a ready or merge only when the body's Verification record is PASS or
 * PASS+NOTES and its patch-id equals the live diff's. A merge must also name
 * the live head, and the pull request must not move while the check reads it.
 */
function verifyLanding(action: "ready" | "merge", expectedHead: string | null, source: LandingSource, cwd: string): string | null {
  const view = source.view();
  if (!view.ok) {
    return blockLanding(`could not inspect pull request before \`${source.command}\`: ${view.detail}`);
  }
  const pr = source.parse(view.value);
  if (pr === null) {
    return blockLanding(`unexpected pull request response before \`${source.command}\`.`);
  }
  if (action === "merge" && expectedHead?.toLowerCase() !== pr.head.toLowerCase()) {
    return blockLanding(`PR #${pr.number} head changed; ${source.headArg} must equal the currently checked head ${pr.head}.`);
  }
  const record = parseVerificationRecord(pr.body);
  if (record === null) {
    return blockLanding(
      `PR #${pr.number} has no Verification record in its body. ` +
        "Run Land step 1-get-independent-verdict and add " +
        "`Verification record: <PASS | PASS+NOTES>; head <sha>; base <sha>; patch-id <id>.` " +
        "to Evidence before landing.",
    );
  }
  if (record.verdict === "FAIL") {
    return blockLanding(
      `PR #${pr.number} has a FAIL verdict. Fix the blocking findings and get a fresh verdict before landing.`,
    );
  }

  const diff = source.diff(pr);
  if (!diff.ok) {
    return blockLanding(`could not compute live patch-id for PR #${pr.number}: ${diff.detail}`);
  }
  const patchIdRes = spawnSync("git", ["patch-id", "--verbatim"], {
    cwd,
    input: diff.value,
    encoding: "utf-8",
    maxBuffer: 64 * 1024 * 1024,
    timeout: 500,
  });
  if (patchIdRes.status !== 0) {
    const detail = (patchIdRes.stderr || "").trim() || "git patch-id failed";
    return blockLanding(`could not hash diff for PR #${pr.number}: ${detail}`);
  }
  const livePatchId = (patchIdRes.stdout.trim().split(/\s+/)[0] ?? "").toLowerCase();
  if (!SHA40.test(livePatchId)) {
    return blockLanding(`PR #${pr.number} produced no verifiable patch-id (empty diff?).`);
  }
  if (livePatchId !== record.patchId) {
    return blockLanding(
      `PR #${pr.number} patch-id drifted since its verdict ` +
        `(recorded ${record.patchId}, live ${livePatchId}). ` +
        "A rebase or edit changed the diff; get a fresh independent verdict and update the Verification record before landing.",
    );
  }
  const again = source.view(pr);
  const latest = again.ok ? source.parse(again.value) : null;
  if (latest === null || latest.number !== pr.number || latest.head !== pr.head || latest.base !== pr.base || latest.body !== pr.body) {
    return blockLanding(`PR #${pr.number} changed during verification or could not be rechecked; retry against its current state.`);
  }
  return null;
}

function checkPrSegment(action: string, args: string[], cwd: string): string | null {
  const base = extractBase(args);
  if (base !== null && repoUsesGhStack(cwd) && !repoTrunks(cwd).has(base)) {
    return (
      `PR base blocked by ship-pr: this repo uses gh-stack, so --base ${JSON.stringify(base)} is not allowed. ` +
      "Publish stacked branches with `gh stack link` or `gh stack submit` instead, " +
      "then update each PR body with `gh pr edit <n> --body-file <rendered>`.\n"
    );
  }
  let bodyFile: string | null = null;
  for (let i = 0; i < args.length; i++) {
    const word = args[i];
    if (word === "--body" || word.startsWith("--body=") || word.startsWith("-b")) {
      return blockMessage("inline --body is not allowed. Build the body with `pr_body.ts render`, then pass --body-file.");
    }
    if (word === "--fill" || word.startsWith("--fill-")) {
      return blockMessage("--fill writes the body from commits. Build it with `pr_body.ts render`, then pass --body-file.");
    }
    if ((word === "--body-file" || word === "-F") && i + 1 < args.length) {
      bodyFile = args[i + 1];
    } else if (word.startsWith("--body-file=")) {
      bodyFile = word.split("=").slice(1).join("=");
    } else if (word.startsWith("-F") && word.length > 2) {
      bodyFile = word.startsWith("-F=") ? word.slice(3) : word.slice(2);
    }
  }
  if (bodyFile === null) {
    return action === "create" ? blockMessage("gh pr create needs --body-file from `pr_body.ts render`.") : null;
  }
  if (bodyFile === "-") {
    return blockMessage("--body-file - reads stdin, which this hook cannot check. Pass the rendered file.");
  }
  const expanded = expanduser(bodyFile);
  const path = isAbsolute(expanded) ? expanded : join(cwd, expanded);
  if (!isFile(path)) {
    return blockMessage(`body file ${path} does not exist yet. Run \`pr_body.ts render\` first.`);
  }
  const text = readFileSync(path, "utf-8");
  let errors: string[];
  if (repoHasOwnTemplate(cwd)) {
    errors = slotErrors("body", text).filter((e) => !/ line \d+: heading '/.test(e));
  } else {
    errors = check(text);
  }
  return errors.length > 0 ? blockMessage(errors.join("\n")) : null;
}

function hook(): number {
  const event: unknown = JSON.parse(readFileSync(0, "utf-8"));
  if (!isRecord(event)) throw new TypeError("hook event must be an object");
  const toolInput = event.tool_input || {};
  if (!isRecord(toolInput)) throw new TypeError("tool_input must be an object");
  const command = toolInput.command ?? "";
  if (!command) return 0;
  if (typeof command !== "string") throw new TypeError("command must be a string");
  const cwd = event.cwd || ".";
  if (typeof cwd !== "string") throw new TypeError("cwd must be a string");
  const reason = checkCommand(command, cwd);
  if (reason === null) return 0;
  process.stderr.write(reason);
  return 2;
}

const PROG = basename(process.argv[1] ?? "pr_body.ts");
const USAGE = `usage: ${PROG} [-h] {render,check} ...`;

function usageError(message: string): never {
  process.stderr.write(`${USAGE}\n${PROG}: error: ${message}\n`);
  process.exit(2);
}

function helpText(): string {
  return (
    `${USAGE}\n\n` +
    "Build a pull-request body from templates/pr-body.md, or check a published one.\n\n" +
    "positional arguments:\n" +
    "  {render,check}\n" +
    "    render        build the body from <slot>.md files\n" +
    "    check         check a finished body, or - for stdin\n\n" +
    "options:\n" +
    "  -h, --help      show this help message and exit\n"
  );
}

type Cli =
  | { kind: "help" }
  | { kind: "render"; folder: string; link: string | null; output: string }
  | { kind: "check"; bodyFile: string };

function longOption(token: string, names: string[]): string {
  if (names.includes(token)) return token;
  usageError(`unrecognized arguments: ${token}`);
}

function parseCli(argv: string[]): Cli {
  let sub: string | null = null;
  let rest: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "-h" || token === "--help") return { kind: "help" };
    if (token.startsWith("-") && token !== "-") usageError(`unrecognized arguments: ${token}`);
    sub = token;
    rest = argv.slice(i + 1);
    break;
  }
  if (sub === null) usageError("the following arguments are required: command");
  if (sub !== "render" && sub !== "check") {
    usageError(`argument command: invalid choice: '${sub}' (choose from 'render', 'check')`);
  }
  const positionals: string[] = [];
  let link: string | null = null;
  let output: string | null = null;
  let onlyPositionals = false;
  for (let i = 0; i < rest.length; i++) {
    const token = rest[i];
    if (!onlyPositionals && token === "--") {
      onlyPositionals = true;
      continue;
    }
    if (!onlyPositionals && (token === "-h" || token === "--help")) return { kind: "help" };
    if (!onlyPositionals && token.startsWith("--")) {
      if (sub === "check") usageError(`unrecognized arguments: ${token}`);
      const eq = token.indexOf("=");
      const name = longOption(eq >= 0 ? token.slice(0, eq) : token, ["--link", "--output"]);
      let value = eq >= 0 ? token.slice(eq + 1) : null;
      if (value === null) {
        if (i + 1 >= rest.length) usageError(`argument ${name}: expected one argument`);
        value = rest[++i];
      }
      if (name === "--link") link = value;
      else output = value;
      continue;
    }
    if (!onlyPositionals && token.startsWith("-") && token !== "-") {
      if (sub === "check" || !token.startsWith("-o")) usageError(`unrecognized arguments: ${token}`);
      let value = token.length > 2 ? token.slice(2) : null;
      if (value === null) {
        if (i + 1 >= rest.length) usageError("argument -o/--output: expected one argument");
        value = rest[++i];
      }
      output = value;
      continue;
    }
    positionals.push(token);
  }
  if (sub === "render") {
    if (positionals.length === 0) usageError("the following arguments are required: folder");
    if (output === null) usageError("the following arguments are required: -o/--output");
    if (positionals.length > 1) usageError(`unrecognized arguments: ${positionals.slice(1).join(" ")}`);
    return { kind: "render", folder: positionals[0], link, output };
  }
  if (positionals.length === 0) usageError("the following arguments are required: body_file");
  if (positionals.length > 1) usageError(`unrecognized arguments: ${positionals.slice(1).join(" ")}`);
  return { kind: "check", bodyFile: positionals[0] };
}

function main(): number {
  const argv = process.argv.slice(2);
  if (argv.length === 1 && argv[0] === "hook") return hook();
  const cli = parseCli(argv);
  if (cli.kind === "help") {
    process.stdout.write(helpText());
    return 0;
  }
  let errors: string[];
  if (cli.kind === "render") {
    const result = render(cli.folder, cli.link);
    if (result.body !== null) writeFileSync(cli.output, result.body, "utf-8");
    errors = result.errors;
  } else {
    const text = cli.bodyFile === "-" ? readFileSync(0, "utf-8") : readFileSync(cli.bodyFile, "utf-8");
    errors = check(text);
  }
  for (const error of errors) process.stderr.write(`pr_body: ${error}\n`);
  if (errors.length > 0) return 1;
  process.stdout.write(`pr_body: ok${cli.kind === "render" ? ` -> ${cli.output}` : ""}\n`);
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

if (invokedDirectly()) process.exitCode = main();
