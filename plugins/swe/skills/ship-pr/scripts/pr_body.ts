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
const PRIVATE_PATH = /(?:\/Users\/[^\s`'")\]]*|\/home\/[^\s`'")\]]*|\.agents\/scratch\/[^\s`'")\]]*)/;

function normalizeMarkdown(text: string): string {
  return text.replaceAll("\ufeff", "").replace(/[\u2028\u2029]/g, " ");
}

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

type WordPart =
  | { kind: "lit"; text: string; unquoted: boolean }
  | { kind: "var"; name: string }
  | { kind: "exp"; text: string };

interface Word {
  text: string;
  hasExpansion: boolean;
  parts: WordPart[];
}
interface Heredoc {
  body: string;
  quoted: boolean;
  parts: WordPart[];
  substs: ShellNode[];
  arithExprs: string[];
}
type ShellNode =
  | { kind: "cmd"; words: Word[]; heredocs: Heredoc[]; substs: ShellNode[]; arithExprs: string[] }
  | { kind: "group"; body: ShellNode[] }
  | { kind: "subshell"; body: ShellNode[] }
  | { kind: "funcdef"; name: string; body: ShellNode }
  | { kind: "arith"; expr: string; substs: ShellNode[] };

type OperatorValue = "&&" | "||" | ";;&" | ";;" | ";&" | "|&" | ";" | "|" | "&" | "(" | ")";
type Token =
  | { kind: "eof" }
  | { kind: "nl" }
  | { kind: "op"; value: OperatorValue }
  | { kind: "arith"; expr: string; substs: ShellNode[] }
  | { kind: "redirect"; heredoc: Heredoc | null; substs: ShellNode[]; arithExprs: string[] }
  | { kind: "word"; word: Word; substs: ShellNode[]; arithExprs: string[] };
interface ReadWordResult {
  word: Word;
  substs: ShellNode[];
  arithExprs: string[];
}

function pushLit(parts: WordPart[], text: string, unquoted: boolean): void {
  if (text === "" && unquoted) return;
  const last = parts[parts.length - 1];
  if (last !== undefined && last.kind === "lit" && last.unquoted === unquoted) {
    last.text += text;
    return;
  }
  parts.push({ kind: "lit", text, unquoted });
}

function isUnquotedWord(word: Word, expected?: string): boolean {
  return (
    word.parts.length === 1 &&
    word.parts[0].kind === "lit" &&
    word.parts[0].unquoted &&
    (expected === undefined || word.parts[0].text === expected)
  );
}

// `and`, `or`, and `not` are fish keywords.
const PIPELINE_PREFIX = new Set(["!", "time", "-p", "and", "or", "not"]);
const RESERVED = new Set(["!", "{", "}", "if", "then", "elif", "else", "fi", "while", "until", "do", "done", "time", "-p", "and", "or", "not"]);
const OPERATORS: OperatorValue[] = ["&&", "||", ";;&", ";;", ";&", "|&", ";", "|", "&", "(", ")"];
const REDIRECT = /(?:\d+|\{\w+\})?(?:<<<|<<-|<<|<>|<&|>>|>&|>\||&>>|&>|<|>)/y;
const WORD_END = new Set([" ", "\t", "\n", ";", "&", "|", "(", ")", "<", ">"]);

class ShellParser {
  pos: number;
  private peeked: Token | null = null;
  private pending: { delimiter: string; stripTabs: boolean; heredoc: Heredoc }[] = [];
  readonly src: string;
  constructor(src: string, startPos = 0) {
    this.src = src;
    this.pos = startPos;
  }

  private peek(): Token {
    if (this.peeked === null) this.peeked = this.lexToken();
    return this.peeked;
  }

  private next(): Token {
    const tok = this.peek();
    this.peeked = null;
    return tok;
  }

  private peekWordKeyword(expected: string): boolean {
    const tok = this.peek();
    return tok.kind === "word" && isUnquotedWord(tok.word, expected);
  }

  private peekIsOp(...ops: OperatorValue[]): boolean {
    const tok = this.peek();
    return tok.kind === "op" && ops.includes(tok.value);
  }

  private lexToken(): Token {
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
      } else {
        break;
      }
    }
    if (this.pos >= src.length) return { kind: "eof" };
    const ch = src[this.pos];
    if (ch === "\n") {
      this.pos++;
      this.readHeredocs();
      return { kind: "nl" };
    }
    if ((ch === "<" || ch === ">") && src[this.pos + 1] === "(") {
      const res = this.readWord();
      return { kind: "word", word: res.word, substs: res.substs, arithExprs: res.arithExprs };
    }
    if (src.startsWith("((", this.pos)) {
      const end = this.arithmeticEnd(this.pos + 2);
      if (end > 0) {
        // An arithmetic command: `<<` in `(( x = 1 << 3 ))` is a shift, not a heredoc.
        const expr = src.slice(this.pos + 2, end - 2);
        this.pos = end;
        const inner = new ShellParser(expr, 0).heredocBody();
        return { kind: "arith", expr, substs: inner.substs };
      }
    }
    const redir = this.tryLexRedirect();
    if (redir !== null) return redir;
    const op = OPERATORS.find((o) => src.startsWith(o, this.pos));
    if (op !== undefined) {
      this.pos += op.length;
      return { kind: "op", value: op };
    }
    const start = this.pos;
    const res = this.readWord();
    if (this.pos === start) this.pos++;
    return { kind: "word", word: res.word, substs: res.substs, arithExprs: res.arithExprs };
  }

  private tryLexRedirect(): Token | null {
    REDIRECT.lastIndex = this.pos;
    const match = REDIRECT.exec(this.src);
    if (!match) return null;
    this.pos += match[0].length;
    while (this.src[this.pos] === " " || this.src[this.pos] === "\t") this.pos++;
    const start = this.pos;
    const target = this.readWord();
    const op = match[0].replace(/^(?:\d+|\{\w+\})/, "");
    let heredoc: Heredoc | null = null;
    if (op === "<<" || op === "<<-") {
      heredoc = {
        body: "",
        quoted: /['"\\]/.test(this.src.slice(start, this.pos)),
        parts: [],
        substs: [],
        arithExprs: [],
      };
      this.pending.push({ delimiter: target.word.text, stripTabs: op === "<<-", heredoc });
    }
    return { kind: "redirect", heredoc, substs: target.substs, arithExprs: target.arithExprs };
  }

  private readHeredocs(): void {
    const queued = this.pending;
    this.pending = [];
    for (const { delimiter, stripTabs, heredoc } of queued) {
      const lines: string[] = [];
      while (this.pos < this.src.length) {
        const end = this.src.indexOf("\n", this.pos);
        const line = this.src.slice(this.pos, end < 0 ? this.src.length : end);
        this.pos = end < 0 ? this.src.length : end + 1;
        const trimmed = stripTabs ? line.replace(/^\t+/, "") : line;
        if (trimmed === delimiter) break;
        lines.push(trimmed);
      }
      heredoc.body = lines.join("\n");
      if (!heredoc.quoted) {
        const parsed = new ShellParser(heredoc.body, 0).heredocBody();
        heredoc.parts = parsed.word.parts;
        heredoc.substs = parsed.substs;
        heredoc.arithExprs = parsed.arithExprs;
      } else {
        heredoc.parts = [{ kind: "lit", text: heredoc.body, unquoted: false }];
      }
    }
  }

  parseList(shouldStop?: () => boolean): ShellNode[] {
    const out: ShellNode[] = [];
    for (;;) {
      while (this.peek().kind === "nl" || this.peekIsOp(";")) this.next();
      if (this.peek().kind === "eof") break;
      if (shouldStop && shouldStop()) break;
      if (this.peekIsOp(")", ";;", ";&", ";;&")) {
        if (shouldStop) break;
        this.next();
        continue;
      }
      const before = this.pos;
      const beforePeek = this.peek();
      const andOr = this.parseAndOr();
      let background = false;
      if (this.peekIsOp("&")) {
        this.next();
        background = true;
      } else if (this.peekIsOp(";") || this.peek().kind === "nl") {
        this.next();
      }
      if (andOr.length > 0) {
        if (background) out.push({ kind: "subshell", body: andOr });
        else out.push(...andOr);
      } else if (this.pos === before && this.peek() === beforePeek && this.peek().kind !== "eof") {
        if (shouldStop && shouldStop()) break;
        this.next();
      }
    }
    return out;
  }

  private parseAndOr(): ShellNode[] {
    const out: ShellNode[] = [];
    const first = this.parsePipeline();
    if (first !== null) out.push(first);
    while (this.peekIsOp("&&", "||")) {
      this.next();
      while (this.peek().kind === "nl") this.next();
      const rhs = this.parsePipeline();
      if (rhs !== null) out.push(rhs);
    }
    return out;
  }

  private parsePipeline(): ShellNode | null {
    while (this.peek().kind === "word" && isUnquotedWord((this.peek() as Extract<Token, { kind: "word" }>).word)) {
      const text = (this.peek() as Extract<Token, { kind: "word" }>).word.text;
      if (!PIPELINE_PREFIX.has(text)) break;
      this.next();
    }
    const stages: ShellNode[] = [];
    const first = this.parseStage();
    if (first !== null) stages.push(first);
    while (this.peekIsOp("|", "|&")) {
      this.next();
      while (this.peek().kind === "nl") this.next();
      while (this.peekWordKeyword("!")) this.next();
      const nextStage = this.parseStage();
      if (nextStage !== null) stages.push(nextStage);
    }
    if (stages.length === 0) return null;
    if (stages.length === 1) return stages[0];
    return {
      kind: "group",
      body: stages.map((stage) => (stage.kind === "subshell" ? stage : { kind: "subshell", body: [stage] })),
    };
  }

  private attachTrailingRedirects(node: ShellNode): ShellNode {
    const substs: ShellNode[] = [];
    const arithExprs: string[] = [];
    const heredocs: Heredoc[] = [];
    while (this.peek().kind === "redirect") {
      const redir = this.next() as Extract<Token, { kind: "redirect" }>;
      substs.push(...redir.substs);
      arithExprs.push(...redir.arithExprs);
      if (redir.heredoc !== null) heredocs.push(redir.heredoc);
    }
    if (substs.length === 0 && arithExprs.length === 0 && heredocs.length === 0) return node;
    const redirSideEffects: ShellNode = { kind: "cmd", words: [], heredocs, substs, arithExprs };
    return { kind: "group", body: [redirSideEffects, node] };
  }

  private parseStage(): ShellNode | null {
    const tok = this.peek();
    if (tok.kind === "eof" || tok.kind === "nl") return null;
    if (tok.kind === "arith") {
      this.next();
      return this.attachTrailingRedirects({ kind: "arith", expr: tok.expr, substs: tok.substs });
    }
    if (this.peekIsOp("(")) {
      this.next();
      const body = this.parseList(() => this.peekIsOp(")"));
      if (this.peekIsOp(")")) this.next();
      return this.attachTrailingRedirects({ kind: "subshell", body });
    }
    if (this.peekWordKeyword("{")) {
      this.next();
      const body = this.parseList(() => this.peekWordKeyword("}"));
      if (this.peekWordKeyword("}")) this.next();
      return this.attachTrailingRedirects({ kind: "group", body });
    }
    if (this.peekWordKeyword("begin")) {
      this.next();
      const body = this.parseList(() => this.peekWordKeyword("end"));
      if (this.peekWordKeyword("end")) this.next();
      return this.attachTrailingRedirects({ kind: "group", body });
    }
    if (this.peekWordKeyword("if")) return this.attachTrailingRedirects(this.parseIf());
    if (this.peekWordKeyword("while") || this.peekWordKeyword("until")) {
      return this.attachTrailingRedirects(this.parseLoop());
    }
    if (this.peekWordKeyword("for") || this.peekWordKeyword("select")) {
      return this.attachTrailingRedirects(this.parseFor());
    }
    if (this.peekWordKeyword("case")) return this.attachTrailingRedirects(this.parseCase());
    if (this.peekWordKeyword("coproc")) {
      this.next();
      if (this.peek().kind === "word") {
        const nextWord = (this.peek() as Extract<Token, { kind: "word" }>).word;
        // `coproc NAME { ...; }` names the coprocess before a compound command.
        if (isUnquotedWord(nextWord) && !RESERVED.has(nextWord.text)) {
          const savedPos = this.pos;
          const savedPeek = this.peeked;
          this.next();
          if (this.peekIsOp("(") || this.peekWordKeyword("{") || this.peekWordKeyword("if") || this.peekWordKeyword("while") || this.peekWordKeyword("until") || this.peekWordKeyword("for") || this.peekWordKeyword("select") || this.peekWordKeyword("case")) {
            // Keep NAME consumed before the compound command.
          } else {
            this.pos = savedPos;
            this.peeked = savedPeek;
          }
        }
      }
      const stage = this.parseStage();
      return stage === null ? null : this.attachTrailingRedirects({ kind: "subshell", body: [stage] });
    }
    if (this.peekWordKeyword("function")) return this.attachTrailingRedirects(this.parseFunctionKeyword());
    return this.parseSimpleOrFunc();
  }

  private parseIf(): ShellNode {
    this.next();
    const parts: ShellNode[] = [];
    parts.push(...this.parseList(() => this.peekWordKeyword("then") || this.peekWordKeyword("fi")));
    while (this.peekWordKeyword("then") || this.peekWordKeyword("elif") || this.peekWordKeyword("else")) {
      const kw = (this.next() as Extract<Token, { kind: "word" }>).word.text;
      if (kw === "elif") {
        parts.push(...this.parseList(() => this.peekWordKeyword("then") || this.peekWordKeyword("fi")));
        if (this.peekWordKeyword("then")) this.next();
      }
      parts.push(
        ...this.parseList(
          () => this.peekWordKeyword("elif") || this.peekWordKeyword("else") || this.peekWordKeyword("fi"),
        ),
      );
    }
    if (this.peekWordKeyword("fi")) this.next();
    return { kind: "group", body: parts };
  }

  private parseLoop(): ShellNode {
    this.next();
    const parts: ShellNode[] = [];
    parts.push(...this.parseList(() => this.peekWordKeyword("do") || this.peekWordKeyword("done")));
    if (this.peekWordKeyword("do")) this.next();
    parts.push(...this.parseList(() => this.peekWordKeyword("done")));
    if (this.peekWordKeyword("done")) this.next();
    return { kind: "group", body: parts };
  }

  private parseFor(): ShellNode {
    const kwTok = this.next() as Extract<Token, { kind: "word" }>;
    const parts: ShellNode[] = [];
    if (this.peek().kind === "arith") {
      const arithTok = this.next() as Extract<Token, { kind: "arith" }>;
      parts.push({ kind: "arith", expr: arithTok.expr, substs: arithTok.substs });
    } else {
      const words: Word[] = [kwTok.word];
      const substs: ShellNode[] = [...kwTok.substs];
      const arithExprs: string[] = [...kwTok.arithExprs];
      const heredocs: Heredoc[] = [];
      let sawIn = false;
      while (this.peek().kind === "word" || this.peek().kind === "redirect") {
        if (!sawIn && words.length >= 2 && this.peekWordKeyword("do")) break;
        const tok = this.next();
        if (tok.kind === "word") {
          if (words.length === 2 && isUnquotedWord(tok.word, "in")) sawIn = true;
          words.push(tok.word);
          substs.push(...tok.substs);
          arithExprs.push(...tok.arithExprs);
        } else if (tok.kind === "redirect") {
          substs.push(...tok.substs);
          arithExprs.push(...tok.arithExprs);
          if (tok.heredoc !== null) heredocs.push(tok.heredoc);
        }
      }
      parts.push({ kind: "cmd", words, heredocs, substs, arithExprs });
    }
    while (this.peekIsOp(";") || this.peek().kind === "nl") this.next();
    if (this.peekWordKeyword("do")) this.next();
    parts.push(...this.parseList(() => this.peekWordKeyword("done")));
    if (this.peekWordKeyword("done")) this.next();
    return { kind: "group", body: parts };
  }

  private parseCase(): ShellNode {
    this.next();
    const substs: ShellNode[] = [];
    const arithExprs: string[] = [];
    while (this.peek().kind !== "eof") {
      if (this.peekWordKeyword("in")) {
        this.next();
        break;
      }
      if (this.peek().kind === "nl") {
        this.next();
        continue;
      }
      const tok = this.next();
      if (tok.kind === "word" || tok.kind === "redirect") {
        substs.push(...tok.substs);
        arithExprs.push(...tok.arithExprs);
      } else if (tok.kind === "op") {
        break;
      }
    }
    const parts: ShellNode[] = [];
    if (substs.length > 0 || arithExprs.length > 0) {
      parts.push({ kind: "cmd", words: [], heredocs: [], substs, arithExprs });
    }
    for (;;) {
      while (this.peek().kind === "nl") this.next();
      if (this.peek().kind === "eof" || this.peekWordKeyword("esac") || this.peekIsOp(")")) break;
      if (this.peekIsOp("(")) this.next();
      const patSubsts: ShellNode[] = [];
      const patArith: string[] = [];
      let closedPattern = false;
      while (this.peek().kind !== "eof") {
        if (this.peekIsOp(")")) {
          this.next();
          closedPattern = true;
          break;
        }
        if (this.peekWordKeyword("esac") && patSubsts.length === 0) break;
        const pTok = this.next();
        if (pTok.kind === "word" || pTok.kind === "redirect") {
          patSubsts.push(...pTok.substs);
          patArith.push(...pTok.arithExprs);
        }
      }
      if (patSubsts.length > 0 || patArith.length > 0) {
        parts.push({ kind: "cmd", words: [], heredocs: [], substs: patSubsts, arithExprs: patArith });
      }
      if (!closedPattern) break;
      parts.push(
        ...this.parseList(() => this.peekWordKeyword("esac") || this.peekIsOp(";;", ";&", ";;&", ")")),
      );
      if (this.peekIsOp(";;", ";&", ";;&")) {
        this.next();
        continue;
      }
      break;
    }
    if (this.peekWordKeyword("esac")) this.next();
    return { kind: "group", body: parts };
  }

  private parseFunctionKeyword(): ShellNode {
    this.next();
    let fnName = "";
    if (this.peek().kind === "word") {
      fnName = (this.next() as Extract<Token, { kind: "word" }>).word.text;
    }
    if (this.peekIsOp("(")) {
      this.next();
      if (this.peekIsOp(")")) this.next();
    }
    while (this.peek().kind === "nl") this.next();
    const body = this.parseStage() ?? { kind: "group", body: [] };
    return fnName !== "" ? { kind: "funcdef", name: fnName, body } : body;
  }

  private nextCloseParenIsImmediate(): boolean {
    let k = this.pos;
    while (k < this.src.length && (this.src[k] === " " || this.src[k] === "\t")) k++;
    return this.src[k] === ")";
  }

  private parseSimpleOrFunc(): ShellNode | null {
    const words: Word[] = [];
    const heredocs: Heredoc[] = [];
    const substs: ShellNode[] = [];
    const arithExprs: string[] = [];
    let sawRedirectBeforeFirstWord = false;
    for (;;) {
      const tok = this.peek();
      if (tok.kind === "word") {
        this.next();
        if (
          words.length === 0 &&
          !sawRedirectBeforeFirstWord &&
          !isAssignmentWord(tok.word) &&
          this.peekIsOp("(") &&
          this.nextCloseParenIsImmediate()
        ) {
          this.next(); // "("
          if (this.peekIsOp(")")) this.next(); // ")"
          while (this.peek().kind === "nl") this.next();
          const body = this.parseStage() ?? { kind: "group", body: [] };
          return this.attachTrailingRedirects({ kind: "funcdef", name: tok.word.text, body });
        }
        words.push(tok.word);
        substs.push(...tok.substs);
        arithExprs.push(...tok.arithExprs);
      } else if (tok.kind === "redirect") {
        this.next();
        if (words.length === 0) sawRedirectBeforeFirstWord = true;
        substs.push(...tok.substs);
        arithExprs.push(...tok.arithExprs);
        if (tok.heredoc !== null) heredocs.push(tok.heredoc);
      } else if (this.peekIsOp("(") && words.length > 0) {
        // Array literal `D=(a b)`, fish `set url (gh ...)`, or nu `let url = (gh ...)`.
        this.next();
        const inner = this.parseList(() => this.peekIsOp(")"));
        if (this.peekIsOp(")")) this.next();
        substs.push({ kind: "subshell", body: inner });
        const prevWord = words[words.length - 1];
        if (prevWord.text.endsWith("=")) {
          prevWord.parts.push({ kind: "exp", text: "(...)" });
          prevWord.hasExpansion = true;
        }
      } else {
        break;
      }
    }
    if (words.length === 0 && heredocs.length === 0 && substs.length === 0 && arithExprs.length === 0) {
      return null;
    }
    return { kind: "cmd", words, heredocs, substs, arithExprs };
  }

  private parseParenthesizedSubshellFromCurrentPos(): ShellNode {
    const child = new ShellParser(this.src, this.pos);
    const body = child.parseList(() => child.peekIsOp(")"));
    if (child.peekIsOp(")")) child.next();
    if (child.pending.length > 0) this.pending.push(...child.pending);
    this.pos = Math.min(child.pos, this.src.length);
    return { kind: "subshell", body };
  }

  private readWord(): ReadWordResult {
    const src = this.src;
    let text = "";
    let hasExpansion = false;
    const parts: WordPart[] = [];
    const substs: ShellNode[] = [];
    const arithExprs: string[] = [];
    if ((src[this.pos] === "<" || src[this.pos] === ">") && src[this.pos + 1] === "(") {
      const start = this.pos;
      this.pos += 2;
      substs.push(this.parseParenthesizedSubshellFromCurrentPos());
      const raw = src.slice(start, this.pos);
      return { word: { text: raw, hasExpansion: true, parts: [{ kind: "exp", text: raw }] }, substs, arithExprs };
    }
    while (this.pos < src.length && !WORD_END.has(src[this.pos])) {
      const ch = src[this.pos];
      if (ch === "\\") {
        if (this.pos + 1 >= src.length) {
          this.pos = src.length;
          break;
        }
        if (src[this.pos + 1] !== "\n") {
          const escaped = src[this.pos + 1];
          pushLit(parts, escaped, false);
          text += escaped;
        }
        this.pos += 2;
      } else if (ch === "'") {
        const end = src.indexOf("'", this.pos + 1);
        const slice = src.slice(this.pos + 1, end < 0 ? src.length : end);
        pushLit(parts, slice, false);
        text += slice;
        this.pos = end < 0 ? src.length : end + 1;
      } else if (ch === '"') {
        this.pos++;
        const quoted = this.quotedString();
        text += quoted.word.text;
        hasExpansion ||= quoted.word.hasExpansion;
        substs.push(...quoted.substs);
        arithExprs.push(...quoted.arithExprs);
        for (const p of quoted.word.parts) {
          if (p.kind === "lit") pushLit(parts, p.text, false);
          else parts.push(p);
        }
      } else {
        const expansion = this.consumeExpansionCollectingCommands(false, substs, arithExprs);
        if (expansion === null) {
          pushLit(parts, ch, true);
          text += ch;
          this.pos++;
        } else {
          parts.push(expansion.part);
          text += expansion.raw;
          hasExpansion = true;
        }
      }
    }
    return { word: { text, hasExpansion, parts }, substs, arithExprs };
  }

  quotedString(): ReadWordResult {
    return this.doubleQuotedText(true);
  }

  heredocBody(): ReadWordResult {
    return this.doubleQuotedText(false);
  }

  private doubleQuotedText(closes: boolean): ReadWordResult {
    const src = this.src;
    const escapable = closes ? '$`"\\\n' : '$`\\\n';
    let text = "";
    let hasExpansion = false;
    const parts: WordPart[] = [];
    const substs: ShellNode[] = [];
    const arithExprs: string[] = [];
    const startPos = this.pos;
    while (this.pos < src.length) {
      const ch = src[this.pos];
      if (closes && ch === '"') {
        this.pos++;
        break;
      }
      if (ch === "\\" && escapable.includes(src[this.pos + 1] ?? "")) {
        if (src[this.pos + 1] !== "\n") {
          const escaped = src[this.pos + 1];
          pushLit(parts, escaped, false);
          text += escaped;
        }
        this.pos += 2;
        continue;
      }
      const expansion = this.consumeExpansionCollectingCommands(true, substs, arithExprs);
      if (expansion === null) {
        pushLit(parts, ch, false);
        text += ch;
        this.pos++;
      } else {
        parts.push(expansion.part);
        text += expansion.raw;
        hasExpansion = true;
      }
    }
    if (closes && parts.length === 0 && this.pos > startPos) {
      parts.push({ kind: "lit", text: "", unquoted: false });
    }
    return { word: { text, hasExpansion, parts }, substs, arithExprs };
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

  private consumeExpansionCollectingCommands(
    inDoubleQuotes: boolean,
    substs: ShellNode[],
    arithExprs: string[],
  ): { raw: string; part: WordPart } | null {
    const src = this.src;
    const start = this.pos;
    const next = src[start + 1] ?? "";
    if (src[start] === "`") {
      let inner = "";
      this.pos++;
      while (this.pos < src.length && src[this.pos] !== "`") {
        if (src[this.pos] === "\\" && (inDoubleQuotes ? '$`\\"' : "$`\\").includes(src[this.pos + 1] ?? "")) {
          this.pos++;
        }
        if (this.pos < src.length) inner += src[this.pos++];
      }
      if (this.pos < src.length) this.pos++;
      substs.push({ kind: "subshell", body: new ShellParser(inner, 0).parseList() });
      const raw = src.slice(start, this.pos);
      return { raw, part: { kind: "exp", text: raw } };
    }
    if (src[start] !== "$") return null;
    if (src.startsWith("$((", start) && this.arithmeticEnd(start + 3) > 0) {
      const end = this.arithmeticEnd(start + 3);
      const expr = src.slice(start + 3, end - 2);
      this.pos = end;
      arithExprs.push(expr);
      substs.push(...new ShellParser(expr, 0).heredocBody().substs);
      const raw = src.slice(start, this.pos);
      return { raw, part: { kind: "exp", text: raw } };
    }
    if (next === "(") {
      this.pos += 2;
      substs.push(this.parseParenthesizedSubshellFromCurrentPos());
      const raw = src.slice(start, this.pos);
      return { raw, part: { kind: "exp", text: raw } };
    }
    if (next === "{") {
      this.pos += 2;
      while (this.pos < src.length && src[this.pos] !== "}") {
        if (src[this.pos] === "\\" && this.pos + 1 < src.length) {
          this.pos += 2;
        } else if (!inDoubleQuotes && src[this.pos] === "'") {
          const end = src.indexOf("'", this.pos + 1);
          this.pos = end < 0 ? src.length : end + 1;
        } else if (src[this.pos] === '"') {
          this.pos++;
          const q = this.quotedString();
          substs.push(...q.substs);
          arithExprs.push(...q.arithExprs);
        } else if (this.consumeExpansionCollectingCommands(inDoubleQuotes, substs, arithExprs) === null) {
          this.pos++;
        }
      }
      if (this.pos < src.length) this.pos++;
      const raw = src.slice(start, this.pos);
      const simpleVar = /^\$\{([A-Za-z_]\w*)\}$/.exec(raw);
      if (simpleVar) return { raw, part: { kind: "var", name: simpleVar[1] } };
      return { raw, part: { kind: "exp", text: raw } };
    }
    if (next === "'" && !inDoubleQuotes) {
      this.pos += 2;
      while (this.pos < src.length && src[this.pos] !== "'") {
        if (src[this.pos] === "\\" && this.pos + 1 < src.length) this.pos += 2;
        else this.pos++;
      }
      if (this.pos < src.length) this.pos++;
      const raw = src.slice(start, this.pos);
      return { raw, part: { kind: "exp", text: raw } };
    }
    if (/[A-Za-z_]/.test(next)) {
      const name = /^[A-Za-z_]\w*/.exec(src.slice(start + 1))![0];
      this.pos += 1 + name.length;
      const raw = src.slice(start, this.pos);
      return { raw, part: { kind: "var", name } };
    }
    if (/[0-9@*#?$!-]/.test(next)) {
      this.pos += 2;
      const raw = src.slice(start, this.pos);
      return { raw, part: { kind: "exp", text: raw } };
    }
    return null;
  }
}

interface VarEntry {
  kind: "set" | "tainted" | "unset";
  value: string;
  exported: boolean;
}
interface VarScope {
  vars: Map<string, VarEntry>;
  unknownTainted: boolean;
  allexport: boolean;
}
interface ChildEnv {
  vars: Map<string, string | null>;
  explicitUnsets: Set<string>;
  unknownTainted: boolean;
}
interface ShellState {
  scope: VarScope;
  functions: Map<string, ShellNode>;
  inFunction: boolean;
  locals: Set<string>;
}
interface ResolvedArg {
  raw: string;
  value: string | null;
}

const ASSIGNMENT = /^[A-Za-z_]\w*(?:\[[^\]]*\])?\+?=/;
const UNQUOTED_ASSIGN_HEAD = /^([A-Za-z_]\w*)(?:\[([^\]]*)\])?(\+?=)(.*)$/s;
const EXPORT_BUILTINS = new Set(["export", "local", "declare", "typeset", "readonly"]);
const SHELLS = new Set(["bash", "sh", "zsh", "dash", "ksh", "fish", "nu"]);
const WRAPPER_OPTIONS_WITH_VALUE: Record<string, Set<string>> = {
  exec: new Set(["-a"]),
  nohup: new Set(),
  sudo: new Set(["-u", "-g", "-C", "-D", "-p", "-r", "-t", "-T", "-U", "-R", "--user", "--group", "--prompt", "--chdir"]),
  xargs: new Set(["-I", "-J", "-L", "-n", "-P", "-R", "-s", "-S", "-E", "-d", "-a", "--arg-file", "--delimiter", "--max-args", "--max-procs"]),
  nice: new Set(["-n", "--adjustment"]),
  timeout: new Set(["-s", "-k", "--signal", "--kill-after"]),
};
const WRAPPER_POSITIONAL_ARGS_BEFORE_COMMAND: Record<string, number> = { timeout: 1 };
const DEPTH_LIMIT = 8;
const UNRESOLVED_TOKEN = "$(__pr_body_unresolved__)";

function parseAst(src: string): ShellNode[] {
  return new ShellParser(src, 0).parseList();
}

function emptyScope(): VarScope {
  return { vars: new Map(), unknownTainted: false, allexport: false };
}

function emptyState(scope: VarScope = emptyScope()): ShellState {
  return { scope, functions: new Map(), inFunction: false, locals: new Set() };
}

function cloneScope(scope: VarScope): VarScope {
  const vars = new Map<string, VarEntry>();
  for (const [k, v] of scope.vars) vars.set(k, { kind: v.kind, value: v.value, exported: v.exported });
  return { vars, unknownTainted: scope.unknownTainted, allexport: scope.allexport };
}

function cloneState(state: ShellState): ShellState {
  return {
    scope: cloneScope(state.scope),
    functions: new Map(state.functions),
    inFunction: state.inFunction,
    locals: new Set(state.locals),
  };
}

function childEnvFromScope(scope: VarScope): ChildEnv {
  const vars = new Map<string, string | null>();
  for (const [k, v] of scope.vars) {
    if (v.exported && v.kind !== "unset") {
      vars.set(k, v.kind === "set" ? v.value : null);
    }
  }
  return { vars, explicitUnsets: new Set(), unknownTainted: scope.unknownTainted };
}

function stateFromChildEnv(childEnv: ChildEnv): ShellState {
  const scope: VarScope = { vars: new Map(), unknownTainted: childEnv.unknownTainted, allexport: false };
  for (const name of childEnv.explicitUnsets) {
    if (scope.unknownTainted) scope.vars.set(name, { kind: "unset", value: "", exported: false });
  }
  for (const [k, v] of childEnv.vars) {
    if (v === null) scope.vars.set(k, { kind: "tainted", value: "", exported: true });
    else scope.vars.set(k, { kind: "set", value: v, exported: true });
  }
  return emptyState(scope);
}

function lookupVar(scope: VarScope, name: string): string | null {
  const entry = scope.vars.get(name);
  if (entry === undefined) return scope.unknownTainted ? null : "";
  if (entry.kind === "unset") return "";
  if (entry.kind === "tainted") return null;
  return entry.value;
}

function taintVar(scope: VarScope, name: string): void {
  if (!/^[A-Za-z_]\w*$/.test(name)) return;
  const prev = scope.vars.get(name);
  scope.vars.set(name, { kind: "tainted", value: "", exported: (prev?.exported ?? false) || scope.allexport });
}

function taintAllVars(scope: VarScope): void {
  scope.unknownTainted = true;
  for (const [k, v] of scope.vars) {
    scope.vars.set(k, { kind: "tainted", value: "", exported: v.exported || scope.allexport });
  }
}

function unsetVar(scope: VarScope, name: string): void {
  if (scope.unknownTainted) {
    scope.vars.set(name, { kind: "unset", value: "", exported: false });
  } else {
    scope.vars.delete(name);
  }
}

function extractArithAssignedVars(expr: string): string[] {
  const out = new Set<string>();
  const patterns = [
    /\b([A-Za-z_]\w*)(?:\[[^\]]*\])?\s*(?:<<=|>>=|[+\-*/%&|^]=)/g,
    /\b([A-Za-z_]\w*)(?:\[[^\]]*\])?\s*(?<![!<>=])=(?!=)/g,
    /\b([A-Za-z_]\w*)(?:\[[^\]]*\])?\s*(?:\+\+|--)/g,
    /(?:\+\+|--)\s*([A-Za-z_]\w*)/g,
  ];
  for (const pattern of patterns) {
    for (const match of expr.matchAll(pattern)) out.add(match[1]);
  }
  return [...out];
}

function expandLeadingTilde(parts: readonly WordPart[]): WordPart[] {
  if (parts.length === 0) return [];
  const first = parts[0];
  if (first.kind === "lit" && first.unquoted) {
    if (first.text === "~" && parts.length === 1) {
      return [{ kind: "lit", text: homedir(), unquoted: false }];
    }
    if (first.text.startsWith("~/")) {
      return [{ kind: "lit", text: homedir().replace(/\/+$/, "") + first.text.slice(1), unquoted: false }, ...parts.slice(1)];
    }
  }
  return [...parts];
}

function resolvePartsValue(rawParts: readonly WordPart[], scope: VarScope, allowTilde: boolean): string | null {
  const parts = allowTilde ? expandLeadingTilde(rawParts) : rawParts;
  let out = "";
  for (const part of parts) {
    if (part.kind === "lit") {
      out += part.text;
    } else if (part.kind === "var") {
      const val = lookupVar(scope, part.name);
      if (val === null) return null;
      out += val;
    } else {
      return null;
    }
  }
  return out;
}

function resolveWordValue(word: Word, scope: VarScope): string | null {
  return resolvePartsValue(word.parts, scope, true);
}

function resolvePartsForScript(parts: readonly WordPart[], scope: VarScope): string {
  let out = "";
  for (const part of parts) {
    if (part.kind === "lit") {
      out += part.text;
    } else if (part.kind === "var") {
      const val = lookupVar(scope, part.name);
      out += val === null ? UNRESOLVED_TOKEN : val;
    } else {
      out += UNRESOLVED_TOKEN;
    }
  }
  return out;
}

function isAssignmentWord(word: Word): boolean {
  const first = word.parts[0];
  return first !== undefined && first.kind === "lit" && first.unquoted && ASSIGNMENT.test(first.text);
}

function evaluateAssignmentWord(
  word: Word,
  scope: VarScope,
): { key: string; indexed: boolean; op: "=" | "+="; value: string | null } | null {
  const first = word.parts[0];
  if (first === undefined || first.kind !== "lit" || !first.unquoted) return null;
  const match = UNQUOTED_ASSIGN_HEAD.exec(first.text);
  if (!match) return null;
  const [, key, subscript, rawOp, tail] = match;
  const op = rawOp === "+=" ? "+=" : "=";
  const rhsParts: WordPart[] = [];
  if (tail !== "") rhsParts.push({ kind: "lit", text: tail, unquoted: true });
  rhsParts.push(...word.parts.slice(1));
  return { key, indexed: subscript !== undefined, op, value: resolvePartsValue(rhsParts, scope, true) };
}

function applyAssignmentToScope(
  scope: VarScope,
  key: string,
  op: "=" | "+=",
  value: string | null,
  indexed: boolean,
  exportFlag?: boolean,
): void {
  const prev = scope.vars.get(key);
  const prevExported = prev !== undefined && prev.kind !== "unset" ? prev.exported : false;
  const exported = exportFlag ?? (prevExported || scope.allexport);
  if (indexed || value === null) {
    scope.vars.set(key, { kind: "tainted", value: "", exported });
    return;
  }
  if (op === "+=") {
    const base = lookupVar(scope, key);
    if (base === null) {
      scope.vars.set(key, { kind: "tainted", value: "", exported });
      return;
    }
    scope.vars.set(key, { kind: "set", value: base + value, exported });
    return;
  }
  scope.vars.set(key, { kind: "set", value, exported });
}

function hasUnquotedGlobOrBrace(word: Word): boolean {
  return word.parts.some((p) => p.kind === "lit" && p.unquoted && /[*?[\]{}]/.test(p.text));
}

function handleExportBuiltin(name: string, args: Word[], state: ShellState): void {
  const scope = state.scope;
  let exportFlag: boolean | undefined = name === "export" ? true : undefined;
  let globalFlag = name === "export" || name === "readonly";
  let namerefFlag = false;
  let onlyOperands = false;
  for (const arg of args) {
    const resolved = resolveWordValue(arg, scope);
    const flagText = resolved ?? arg.text;
    if (!onlyOperands && resolved === "--") {
      onlyOperands = true;
      continue;
    }
    if (!onlyOperands && resolved !== null && /^[+-][A-Za-z]+$/.test(flagText)) {
      if (name === "export") {
        if (flagText.startsWith("-") && flagText.includes("n")) exportFlag = false;
      } else {
        if (flagText.startsWith("-") && flagText.includes("x")) exportFlag = true;
        if (flagText.startsWith("+") && flagText.includes("x")) exportFlag = false;
        if (flagText.startsWith("-") && flagText.includes("g")) globalFlag = true;
        if (flagText.startsWith("-") && flagText.includes("n")) namerefFlag = true;
      }
      continue;
    }
    if (namerefFlag) {
      taintAllVars(scope);
      return;
    }
    const unquotedAssign = evaluateAssignmentWord(arg, scope);
    if (unquotedAssign !== null) {
      if (state.inFunction && !globalFlag) state.locals.add(unquotedAssign.key);
      applyAssignmentToScope(
        scope,
        unquotedAssign.key,
        unquotedAssign.op,
        unquotedAssign.value,
        unquotedAssign.indexed,
        exportFlag,
      );
      continue;
    }
    if (resolved !== null) {
      const quotedAssign = /^([A-Za-z_]\w*)(\+?=)(.*)$/s.exec(resolved);
      if (quotedAssign) {
        const [, key, rawOp, val] = quotedAssign;
        if (state.inFunction && !globalFlag) state.locals.add(key);
        applyAssignmentToScope(scope, key, rawOp === "+=" ? "+=" : "=", val, false, exportFlag);
        continue;
      }
      if (/^[A-Za-z_]\w*$/.test(resolved)) {
        if (state.inFunction && !globalFlag) state.locals.add(resolved);
        const prev = scope.vars.get(resolved);
        if (exportFlag === true) {
          if (prev !== undefined && prev.kind !== "unset") {
            scope.vars.set(resolved, { kind: prev.kind, value: prev.value, exported: true });
          } else if (scope.unknownTainted && prev === undefined) {
            scope.vars.set(resolved, { kind: "tainted", value: "", exported: true });
          } else {
            scope.vars.set(resolved, { kind: "set", value: "", exported: true });
          }
        } else if (exportFlag === false && prev !== undefined && prev.kind !== "unset") {
          scope.vars.set(resolved, { kind: prev.kind, value: prev.value, exported: false });
        }
      }
      continue;
    }
    const rawKey = /^([A-Za-z_]\w*)(?:\[[^\]]*\])?\+?=/.exec(arg.text)?.[1];
    if (rawKey) {
      if (state.inFunction && !globalFlag) state.locals.add(rawKey);
      applyAssignmentToScope(scope, rawKey, "=", null, false, exportFlag);
    }
  }
}

function handleUnsetBuiltin(args: Word[], state: ShellState): void {
  let mode: "var" | "func" = "var";
  let onlyNames = false;
  for (const arg of args) {
    const text = resolveWordValue(arg, state.scope);
    if (!onlyNames && text === "--") {
      onlyNames = true;
      continue;
    }
    if (!onlyNames && text !== null && text.startsWith("-") && text.length > 1) {
      if (text.includes("f") && !text.includes("v")) mode = "func";
      if (text.includes("v")) mode = "var";
      continue;
    }
    if (mode === "func") {
      if (text === null) state.functions.clear();
      else state.functions.delete(text);
      continue;
    }
    if (text === null) taintAllVars(state.scope);
    else unsetVar(state.scope, text.replace(/\[.*\]$/, ""));
  }
}

function collectReadTargets(args: Word[], scope: VarScope): { vars: string[]; all: boolean } {
  const vars: string[] = [];
  let onlyNames = false;
  let sawTarget = false;
  for (let j = 0; j < args.length; j++) {
    const resolved = resolveWordValue(args[j], scope);
    const raw = resolved ?? args[j].text;
    if (!onlyNames && resolved === "--") {
      onlyNames = true;
      continue;
    }
    if (!onlyNames && raw.startsWith("-") && raw.length > 1) {
      const flags = raw.slice(1);
      for (let k = 0; k < flags.length; k++) {
        const ch = flags[k];
        if (ch === "e" || ch === "r" || ch === "s") continue;
        if (ch === "a") {
          sawTarget = true;
          const attached = flags.slice(k + 1);
          if (attached !== "") {
            if (resolved === null) return { vars, all: true };
            vars.push(attached.replace(/\[.*\]$/, ""));
          } else if (j + 1 < args.length) {
            const arrName = resolveWordValue(args[++j], scope);
            if (arrName === null) return { vars, all: true };
            vars.push(arrName.replace(/\[.*\]$/, ""));
          }
          break;
        }
        if ("dinNptu".includes(ch)) {
          if (flags.slice(k + 1) === "" && j + 1 < args.length) j++;
          break;
        }
      }
      continue;
    }
    sawTarget = true;
    if (resolved === null) return { vars, all: true };
    vars.push(resolved.replace(/\[.*\]$/, ""));
  }
  if (!sawTarget) vars.push("REPLY");
  return { vars, all: false };
}

function collectPrintfTargets(args: Word[], scope: VarScope): { vars: string[]; all: boolean } {
  const vars: string[] = [];
  for (let j = 0; j < args.length; j++) {
    const resolved = resolveWordValue(args[j], scope);
    const raw = resolved ?? args[j].text;
    if (resolved === "--") break;
    if (!raw.startsWith("-") || raw === "-") break;
    if (raw === "-v") {
      if (j + 1 < args.length) {
        const target = resolveWordValue(args[++j], scope);
        if (target === null) return { vars, all: true };
        vars.push(target.replace(/\[.*\]$/, ""));
      }
      continue;
    }
    if (raw.startsWith("-v") && raw.length > 2) {
      if (resolved === null) return { vars, all: true };
      vars.push(resolved.slice(2).replace(/\[.*\]$/, ""));
    }
  }
  return { vars, all: false };
}

function collectMapfileTargets(args: Word[], scope: VarScope): { vars: string[]; all: boolean } {
  let onlyOperands = false;
  for (let j = 0; j < args.length; j++) {
    const resolved = resolveWordValue(args[j], scope);
    const raw = resolved ?? args[j].text;
    if (!onlyOperands && resolved === "--") {
      onlyOperands = true;
      continue;
    }
    if (!onlyOperands && raw.startsWith("-") && raw.length > 1) {
      const flags = raw.slice(1);
      for (let k = 0; k < flags.length; k++) {
        const ch = flags[k];
        if (ch === "t") continue;
        if ("dnOsuCc".includes(ch)) {
          if (flags.slice(k + 1) === "" && j + 1 < args.length) j++;
          break;
        }
      }
      continue;
    }
    if (resolved === null) return { vars: [], all: true };
    return { vars: [resolved.replace(/\[.*\]$/, "")], all: false };
  }
  return { vars: ["MAPFILE"], all: false };
}

function collectGetoptsTargets(args: Word[], scope: VarScope): { vars: string[]; all: boolean } {
  let start = 0;
  if (args[0] && (resolveWordValue(args[0], scope) ?? args[0].text) === "--") start = 1;
  const nameWord = args[start + 1];
  const vars = ["OPTARG", "OPTIND"];
  if (!nameWord) return { vars, all: false };
  const target = resolveWordValue(nameWord, scope);
  if (target === null) return { vars, all: true };
  vars.push(target.replace(/\[.*\]$/, ""));
  return { vars, all: false };
}

function handleSetBuiltin(args: Word[], scope: VarScope): void {
  for (let j = 0; j < args.length; j++) {
    const text = resolveWordValue(args[j], scope) ?? args[j].text;
    if (text === "--") break;
    if (text === "-o" || text === "+o") {
      const opt = args[j + 1] ? (resolveWordValue(args[j + 1], scope) ?? args[j + 1].text) : "";
      if (opt === "allexport") scope.allexport = text === "-o";
      j++;
      continue;
    }
    if (/^-[A-Za-z]+$/.test(text) && text.includes("a")) scope.allexport = true;
    else if (/^\+[A-Za-z]+$/.test(text) && text.includes("a")) scope.allexport = false;
  }
}

function applyTargets(targets: { vars: string[]; all: boolean }, scope: VarScope): void {
  if (targets.all) {
    taintAllVars(scope);
    return;
  }
  for (const name of targets.vars) taintVar(scope, name);
}

interface FunctionEffects {
  taintedVars: Set<string>;
  taintsAll: boolean;
  definedFns: Map<string, ShellNode>;
}

function collectFunctionEffects(
  node: ShellNode,
  knownFns: ReadonlyMap<string, ShellNode>,
  visited: Set<string>,
): FunctionEffects {
  const taintedVars = new Set<string>();
  const definedFns = new Map<string, ShellNode>(knownFns);
  const localVars = new Set<string>();
  let taintsAll = false;
  const dummyScope = emptyScope();

  const markVar = (name: string): void => {
    const clean = name.replace(/\[.*\]$/, "");
    if (!localVars.has(clean) && /^[A-Za-z_]\w*$/.test(clean)) taintedVars.add(clean);
  };
  const markTargets = (targets: { vars: string[]; all: boolean }): void => {
    if (targets.all) taintsAll = true;
    for (const v of targets.vars) markVar(v);
  };

  const inspectWords = (words: Word[], allowPureAssign: boolean, bypassFns: boolean): void => {
    let i = 0;
    const assignWords: Word[] = [];
    while (
      i < words.length &&
      ((isUnquotedWord(words[i]) && RESERVED.has(words[i].text)) || isAssignmentWord(words[i]))
    ) {
      if (isAssignmentWord(words[i])) assignWords.push(words[i]);
      i++;
    }
    if (i === words.length) {
      if (allowPureAssign) {
        for (const w of assignWords) {
          const key = UNQUOTED_ASSIGN_HEAD.exec(w.parts[0]?.kind === "lit" ? w.parts[0].text : "")?.[1];
          if (key) markVar(key);
        }
      }
      return;
    }
    const cmdText = words[i].text;
    const name = (cmdText.split("/").pop() as string).replace(/^\^/, "");
    const args = words.slice(i + 1);
    if (words[i].hasExpansion) {
      taintsAll = true;
      return;
    }
    if (name === "command" || name === "builtin") {
      let j = 0;
      while (j < args.length && args[j].text.startsWith("-")) {
        if (name === "command" && /^-[p]*[vV]/.test(args[j].text)) return;
        if (args[j].text === "--") {
          j++;
          break;
        }
        j++;
      }
      inspectWords(args.slice(j), false, true);
      return;
    }
    if (!bypassFns && definedFns.has(name) && !visited.has(name)) {
      for (const w of assignWords) {
        const key = UNQUOTED_ASSIGN_HEAD.exec(w.parts[0]?.kind === "lit" ? w.parts[0].text : "")?.[1];
        if (key) markVar(key);
      }
      const nextVisited = new Set(visited);
      nextVisited.add(name);
      const sub = collectFunctionEffects(definedFns.get(name)!, definedFns, nextVisited);
      if (sub.taintsAll) taintsAll = true;
      for (const v of sub.taintedVars) markVar(v);
      for (const [fn, body] of sub.definedFns) definedFns.set(fn, body);
      return;
    }
    if (name === "for" || name === "select") {
      if (args[0]) markVar(args[0].text);
      return;
    }
    if (EXPORT_BUILTINS.has(name)) {
      let globalFlag = name === "export" || name === "readonly";
      let onlyOps = false;
      for (const arg of args) {
        if (!onlyOps && arg.text === "--") {
          onlyOps = true;
          continue;
        }
        if (!onlyOps && /^[+-][A-Za-z]+$/.test(arg.text)) {
          if (arg.text.startsWith("-") && arg.text.includes("g")) globalFlag = true;
          continue;
        }
        const key = /^([A-Za-z_]\w*)/.exec(arg.text)?.[1];
        if (!key) {
          if (arg.hasExpansion) taintsAll = true;
          continue;
        }
        if (!globalFlag) localVars.add(key);
        else markVar(key);
      }
      return;
    }
    if (name === "unset") {
      for (const arg of args) {
        if (arg.text.startsWith("-") && arg.text.length > 1) continue;
        if (arg.hasExpansion) taintsAll = true;
        else markVar(arg.text);
      }
      return;
    }
    if (name === "read") markTargets(collectReadTargets(args, dummyScope));
    else if (name === "printf") markTargets(collectPrintfTargets(args, dummyScope));
    else if (name === "mapfile" || name === "readarray") markTargets(collectMapfileTargets(args, dummyScope));
    else if (name === "getopts") markTargets(collectGetoptsTargets(args, dummyScope));
    else if (name === "let") {
      for (const arg of args) {
        for (const v of extractArithAssignedVars(arg.text)) markVar(v);
      }
    } else if (name === "." || name === "source" || name === "eval") {
      taintsAll = true;
    }
  };

  const walk = (n: ShellNode): void => {
    if (n.kind === "subshell") return;
    if (n.kind === "funcdef") {
      definedFns.set(n.name, n.body);
      return;
    }
    if (n.kind === "arith") {
      for (const v of extractArithAssignedVars(n.expr)) markVar(v);
      return;
    }
    if (n.kind === "group") {
      for (const child of n.body) walk(child);
      return;
    }
    for (const expr of n.arithExprs) {
      for (const v of extractArithAssignedVars(expr)) markVar(v);
    }
    for (const h of n.heredocs) {
      for (const expr of h.arithExprs) {
        for (const v of extractArithAssignedVars(expr)) markVar(v);
      }
    }
    inspectWords(n.words, true, false);
  };

  walk(node);
  return { taintedVars, taintsAll, definedFns };
}

function evalNodes(nodes: readonly ShellNode[], cwd: string, depth: number, state: ShellState): string | null {
  if (depth > DEPTH_LIMIT) return null;
  for (const node of nodes) {
    const reason = evalNode(node, cwd, depth, state);
    if (reason !== null) return reason;
  }
  return null;
}

function evalNode(node: ShellNode, cwd: string, depth: number, state: ShellState): string | null {
  if (depth > DEPTH_LIMIT) return null;
  if (node.kind === "group") return evalNodes(node.body, cwd, depth, state);
  if (node.kind === "subshell") return evalNodes(node.body, cwd, depth, cloneState(state));
  if (node.kind === "arith") {
    for (const sub of node.substs) {
      const reason = evalNode(sub, cwd, depth + 1, state);
      if (reason !== null) return reason;
    }
    for (const v of extractArithAssignedVars(node.expr)) taintVar(state.scope, v);
    return null;
  }
  if (node.kind === "funcdef") {
    const defState = cloneState(state);
    defState.inFunction = true;
    defState.locals = new Set();
    const reason = evalNode(node.body, cwd, depth + 1, defState);
    if (reason !== null) return reason;
    state.functions.set(node.name, node.body);
    return null;
  }
  for (const sub of node.substs) {
    const reason = evalNode(sub, cwd, depth + 1, state);
    if (reason !== null) return reason;
  }
  for (const h of node.heredocs) {
    for (const sub of h.substs) {
      const reason = evalNode(sub, cwd, depth + 1, state);
      if (reason !== null) return reason;
    }
  }
  for (const expr of node.arithExprs) {
    for (const v of extractArithAssignedVars(expr)) taintVar(state.scope, v);
  }
  for (const h of node.heredocs) {
    for (const expr of h.arithExprs) {
      for (const v of extractArithAssignedVars(expr)) taintVar(state.scope, v);
    }
  }
  return blockReason(node.words, node.heredocs, cwd, depth, state, childEnvFromScope(state.scope), true, true, false);
}

function runParsed(src: string, cwd: string, depth: number, state: ShellState): string | null {
  if (depth > DEPTH_LIMIT) return null;
  return evalNodes(parseAst(src), cwd, depth, state);
}

function blockReason(
  words: Word[],
  heredocs: Heredoc[],
  cwd: string,
  depth: number,
  state: ShellState,
  childEnv: ChildEnv,
  inCurrentShell: boolean,
  allowPureAssign: boolean,
  bypassFunctions: boolean,
): string | null {
  const scope = state.scope;
  let i = 0;
  const assignWords: Word[] = [];
  while (
    i < words.length &&
    ((isUnquotedWord(words[i]) && RESERVED.has(words[i].text)) || isAssignmentWord(words[i]))
  ) {
    if (isAssignmentWord(words[i])) assignWords.push(words[i]);
    i++;
  }
  if (i === words.length) {
    if (allowPureAssign) {
      for (const word of assignWords) {
        const parsed = evaluateAssignmentWord(word, scope);
        if (parsed !== null) {
          applyAssignmentToScope(scope, parsed.key, parsed.op, parsed.value, parsed.indexed);
        }
      }
    }
    return null;
  }
  const prefixBindings = new Map<string, string | null>();
  for (const word of assignWords) {
    const parsed = evaluateAssignmentWord(word, scope);
    if (parsed === null) continue;
    let nextVal: string | null = parsed.value;
    if (parsed.indexed) {
      nextVal = null;
    } else if (parsed.op === "+=" && nextVal !== null) {
      const baseVal = lookupVar(scope, parsed.key);
      nextVal = baseVal === null ? null : baseVal + nextVal;
    }
    prefixBindings.set(parsed.key, nextVal);
    childEnv.vars.set(parsed.key, nextVal);
    childEnv.explicitUnsets.delete(parsed.key);
  }
  if (depth > DEPTH_LIMIT) return null;
  const cmdWord = words[i];
  const resolvedCmd = cmdWord.hasExpansion ? resolveWordValue(cmdWord, scope) : cmdWord.text;
  if (resolvedCmd === null || resolvedCmd === "") return null;
  // nu runs an external command written `^gh`.
  const name = (resolvedCmd.split("/").pop() as string).replace(/^\^/, "");
  const args = words.slice(i + 1);

  if (inCurrentShell && !bypassFunctions && !resolvedCmd.includes("/") && !resolvedCmd.startsWith("^") && state.functions.has(name)) {
    const fnBody = state.functions.get(name)!;
    const callState = cloneState(state);
    callState.inFunction = true;
    callState.locals = new Set();
    for (const [k, v] of prefixBindings) {
      applyAssignmentToScope(callState.scope, k, "=", v, false, true);
    }
    const reason = evalNode(fnBody, cwd, depth + 1, callState);
    if (reason !== null) return reason;
    for (const k of prefixBindings.keys()) taintVar(scope, k);
    const effects = collectFunctionEffects(fnBody, state.functions, new Set([name]));
    for (const [fn, body] of effects.definedFns) state.functions.set(fn, body);
    if (effects.taintsAll) taintAllVars(scope);
    for (const v of effects.taintedVars) taintVar(scope, v);
    return null;
  }

  if (name === "case") return null;
  if (inCurrentShell && (name === "for" || name === "select")) {
    if (name === "select") taintVar(scope, "REPLY");
    const loopVar = args[0] && isUnquotedWord(args[0]) ? args[0].text : null;
    if (loopVar !== null && /^[A-Za-z_]\w*$/.test(loopVar)) {
      const hasIn = args[1] !== undefined && isUnquotedWord(args[1], "in");
      const items = hasIn ? args.slice(2) : [];
      const singleVal =
        name === "for" && hasIn && items.length === 1 && !hasUnquotedGlobOrBrace(items[0])
          ? resolveWordValue(items[0], scope)
          : null;
      applyAssignmentToScope(scope, loopVar, "=", singleVal, false);
    }
    return null;
  }
  if (inCurrentShell && (name === "command" || name === "builtin")) {
    let j = 0;
    while (j < args.length) {
      const text = resolveWordValue(args[j], scope) ?? args[j].text;
      if (!text.startsWith("-")) break;
      if (text === "--") {
        j++;
        break;
      }
      if (name === "command" && /^-[p]*[vV]/.test(text)) return null;
      j++;
    }
    if (j >= args.length) return null;
    return blockReason(args.slice(j), heredocs, cwd, depth + 1, state, childEnv, true, false, true);
  }
  if (inCurrentShell && EXPORT_BUILTINS.has(name)) {
    handleExportBuiltin(name, args, state);
    return null;
  }
  if (inCurrentShell && name === "unset") {
    handleUnsetBuiltin(args, state);
    return null;
  }
  if (inCurrentShell && name === "read") {
    applyTargets(collectReadTargets(args, scope), scope);
    return null;
  }
  if (inCurrentShell && name === "printf") {
    applyTargets(collectPrintfTargets(args, scope), scope);
    return null;
  }
  if (inCurrentShell && (name === "mapfile" || name === "readarray")) {
    applyTargets(collectMapfileTargets(args, scope), scope);
    return null;
  }
  if (inCurrentShell && name === "getopts") {
    applyTargets(collectGetoptsTargets(args, scope), scope);
    return null;
  }
  if (inCurrentShell && name === "let") {
    for (const arg of args) {
      const resolved = resolveWordValue(arg, scope);
      if (resolved === null) taintAllVars(scope);
      else {
        for (const v of extractArithAssignedVars(resolved)) taintVar(scope, v);
      }
    }
    return null;
  }
  if (inCurrentShell && name === "set") {
    handleSetBuiltin(args, scope);
    return null;
  }
  if (inCurrentShell && (name === "." || name === "source")) {
    taintAllVars(scope);
    return null;
  }
  if (name === "env") {
    const clearEnv = (): void => {
      childEnv.vars.clear();
      childEnv.explicitUnsets.clear();
      childEnv.unknownTainted = false;
    };
    const deleteEnv = (key: string | null): void => {
      if (key === null) {
        childEnv.vars.clear();
        childEnv.unknownTainted = true;
      } else {
        childEnv.vars.delete(key);
        childEnv.explicitUnsets.add(key);
      }
    };
    let j = 0;
    while (j < args.length) {
      const resolved = resolveWordValue(args[j], scope);
      const text = resolved ?? args[j].text;
      if (text === "--") {
        j++;
        break;
      }
      if (text === "-" || text === "-i" || text === "--ignore-environment") {
        clearEnv();
        j++;
        continue;
      }
      if (text === "-u" || text === "--unset") {
        const target = args[j + 1] ? resolveWordValue(args[j + 1], scope) : "";
        deleteEnv(target);
        j += 2;
        continue;
      }
      if (text.startsWith("--unset=")) {
        deleteEnv(resolved === null ? null : resolved.slice("--unset=".length));
        j++;
        continue;
      }
      if (text === "-C" || text === "-P" || text === "--chdir") {
        j += 2;
        continue;
      }
      if (text.startsWith("--chdir=")) {
        j++;
        continue;
      }
      const rawForSplit = resolvePartsForScript(args[j].parts, scope);
      const split = /^(?:-S|--split-string=?)(.*)$/s.exec(rawForSplit);
      if (split) {
        const rest = args.slice(j + 1).map((w) => resolvePartsForScript(w.parts, scope));
        const joined = (split[1] === "" ? rest : [split[1], ...rest]).join(" ");
        return runParsed(joined, cwd, depth + 1, stateFromChildEnv(childEnv));
      }
      if (text.startsWith("-") && text.length > 1) {
        let consumedNext = false;
        const flags = text.slice(1);
        for (let k = 0; k < flags.length; k++) {
          const ch = flags[k];
          if (ch === "i") {
            clearEnv();
          } else if (ch === "u") {
            const attached = flags.slice(k + 1);
            if (attached !== "") {
              deleteEnv(resolved === null ? null : attached);
            } else {
              const target = args[j + 1] ? resolveWordValue(args[j + 1], scope) : "";
              deleteEnv(target);
              consumedNext = true;
            }
            break;
          } else if (ch === "C" || ch === "P") {
            if (flags.slice(k + 1) === "") consumedNext = true;
            break;
          }
        }
        j += consumedNext ? 2 : 1;
        continue;
      }
      break;
    }
    while (j < args.length) {
      const unquotedAssign = evaluateAssignmentWord(args[j], scope);
      if (unquotedAssign !== null && !unquotedAssign.indexed && unquotedAssign.op === "=") {
        childEnv.vars.set(unquotedAssign.key, unquotedAssign.value);
        childEnv.explicitUnsets.delete(unquotedAssign.key);
        j++;
        continue;
      }
      const resolved = resolveWordValue(args[j], scope);
      if (resolved !== null) {
        const eq = /^([A-Za-z_]\w*)=(.*)$/s.exec(resolved);
        if (eq) {
          childEnv.vars.set(eq[1], eq[2]);
          childEnv.explicitUnsets.delete(eq[1]);
          j++;
          continue;
        }
      } else {
        const rawEq = /^([A-Za-z_]\w*)=/.exec(args[j].text);
        if (rawEq) {
          childEnv.vars.set(rawEq[1], null);
          childEnv.explicitUnsets.delete(rawEq[1]);
          j++;
          continue;
        }
      }
      break;
    }
    if (j >= args.length) return null;
    return blockReason(args.slice(j), heredocs, cwd, depth + 1, state, childEnv, false, false, true);
  }
  if (name in WRAPPER_OPTIONS_WITH_VALUE) {
    const takesValue = WRAPPER_OPTIONS_WITH_VALUE[name];
    let j = 0;
    while (j < args.length) {
      const text = resolveWordValue(args[j], scope) ?? args[j].text;
      if (!text.startsWith("-")) break;
      if (text === "--") {
        j++;
        break;
      }
      j += takesValue.has(text) ? 2 : 1;
    }
    return blockReason(
      args.slice(j + (WRAPPER_POSITIONAL_ARGS_BEFORE_COMMAND[name] ?? 0)),
      heredocs,
      cwd,
      depth + 1,
      state,
      childEnv,
      false,
      false,
      true,
    );
  }
  if (inCurrentShell && name === "eval") {
    const script = args.map((w) => resolvePartsForScript(w.parts, scope)).join(" ");
    if (prefixBindings.size === 0) return runParsed(script, cwd, depth + 1, state);
    const saved = new Map<string, VarEntry | undefined>();
    for (const [k, v] of prefixBindings) {
      saved.set(k, scope.vars.get(k));
      applyAssignmentToScope(scope, k, "=", v, false, true);
    }
    const reason = runParsed(script, cwd, depth + 1, state);
    for (const [k, prev] of saved) {
      if (prev === undefined) scope.vars.delete(k);
      else scope.vars.set(k, prev);
    }
    return reason;
  }
  if (SHELLS.has(name)) {
    const childState = stateFromChildEnv(childEnv);
    let runsString = false;
    for (let j = 0; j < args.length; j++) {
      const text = resolveWordValue(args[j], scope) ?? args[j].text;
      if (/^[-+][oO]$/.test(text) || text === "--rcfile" || text === "--init-file") j++;
      else if (/^-[A-Za-z]*c/.test(text) || text === "--command" || text === "--commands") runsString = true;
      else if (text === "--" || !/^[-+]/.test(text)) {
        const scriptWord = text === "--" ? args[j + 1] : args[j];
        if (!runsString || !scriptWord) return null;
        return runParsed(resolvePartsForScript(scriptWord.parts, scope), cwd, depth + 1, childState);
      }
    }
    if (runsString) return null;
    const heredocScript = heredocs
      .map((h) => (h.quoted ? h.body : resolvePartsForScript(h.parts, scope)))
      .join("\n");
    return runParsed(heredocScript, cwd, depth + 1, childState);
  }
  if (name !== "gh") return null;
  const resolvedArgs: ResolvedArg[] = args.map((w) => ({ raw: w.text, value: resolveWordValue(w, scope) }));
  const first = resolvedArgs[0]?.value ?? resolvedArgs[0]?.raw;
  const second = resolvedArgs[1]?.value ?? resolvedArgs[1]?.raw;
  if (first === "pr" && (second === "create" || second === "new" || second === "edit")) {
    return checkPrSegment(second === "edit" ? "edit" : "create", resolvedArgs.slice(2), cwd);
  }
  const texts = resolvedArgs.map((a) => a.value ?? a.raw);
  if (first === "pr" && (second === "ready" || second === "merge")) {
    return checkLandingSegment(second, texts.slice(2), cwd);
  }
  if (first === "stack" && second === "merge") {
    return blockLanding(
      "gh stack merge does not accept reviewed head SHAs. " +
        "Land each verified PR bottom-up with " +
        "`gh api -X PUT repos/<owner>/<repo>/pulls/<n>/merge-async -f sha=<verified_head> -f merge_method=squash -f merge_action=direct_merge` " +
        "(or `gh pr merge <n> --squash --match-head-commit <verified_head>` for a single non-stacked PR).",
    );
  }
  if (first === "api") return checkApi(texts.slice(1));
  return null;
}

const API_VALUE_FLAGS = new Set(["-X", "--method", "-f", "--raw-field", "-F", "--field", "-H", "--header", "--input", "-q", "--jq", "-t", "--template", "--hostname", "-p", "--preview", "--cache"]);
const PULLS_ENDPOINT = /^\/?repos\/[^/]+\/[^/]+\/pulls(?:\/[^/?]+)?\/?(?:\?.*)?$/;

function checkApi(args: string[]): string | null {
  let endpoint: string | null = null;
  let method: string | null = null;
  let sendsFields = false;
  let setsBodyOrBase = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const flag = /^(-[A-Za-z]|--[\w-]+)/.exec(arg)?.[0] ?? "";
    const attached = arg.startsWith("--") ? arg.slice(flag.length + 1) : arg.slice(2);
    const value = API_VALUE_FLAGS.has(arg) ? (args[++i] ?? "") : attached;
    if (["-X", "--method"].includes(flag)) method = value.toUpperCase();
    else if (["-f", "--raw-field", "-F", "--field", "--input"].includes(flag)) {
      sendsFields = true;
      setsBodyOrBase ||= flag === "--input" || /^(?:body|base)=/.test(value);
    }
    else if (!arg.startsWith("-") && endpoint === null) endpoint = arg;
  }
  method ??= sendsFields ? "POST" : "GET";
  if (endpoint === null || !PULLS_ENDPOINT.test(endpoint)) return null;
  if (method !== "POST" && !(method === "PATCH" && setsBodyOrBase)) return null;
  return blockMessage(
    `gh api ${method} ${endpoint} creates or edits a pull request without the body check. ` +
      "Use `gh pr create` or `gh pr edit` with --body-file.",
  );
}

function checkCommand(command: string, cwd: string): string | null {
  return runParsed(command, cwd, 0, emptyState());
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
  const cleaned = normalizeMarkdown(text);
  if (cleaned.trim() === "") return [`${name}: empty.`];
  if (cleaned.trim() === `{${name}}`) return [`${name}: still holds the template placeholder {${name}}.`];
  const errors: string[] = [];
  let inFence = false;
  const lines = cleaned.split(/\r\n|\r|\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const number = i + 1;
    if (FENCE.test(line)) {
      inFence = !inFence;
      continue;
    }
    const privateMatch = PRIVATE_PATH.exec(line);
    if (privateMatch) {
      errors.push(
        `${name} line ${number}: private local path '${privateMatch[0]}'. ` +
          "Use repository-relative paths and omit local home or scratch paths.",
      );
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
    slots[name] = normalizeMarkdown(readFileSync(path, "utf-8")).trim();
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
  const match = full.exec(normalizeMarkdown(body).replaceAll("\r\n", "\n"));
  if (!match) {
    return ["body does not match templates/pr-body.md. Build it with `pr_body.ts render`."];
  }
  const groups = match.groups ?? {};
  const errors: string[] = [];
  for (const name of names) errors.push(...slotErrors(name, groups[name] ?? ""));
  return errors;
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
  for (const line of normalizeMarkdown(body).split(/\r?\n/)) {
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

  if (action === "merge" && !/^[0-9a-f]{40}$/i.test(expectedHead ?? "")) {
    return blockLanding("pass --match-head-commit with the full current head SHA.");
  }

  const viewArgs = ["pr", "view"];
  if (prRef !== null) viewArgs.push(prRef);
  if (repo !== null) viewArgs.push("--repo", repo);
  viewArgs.push("--json", "number,body,headRefOid,baseRefOid,url");
  const view = spawnSync("gh", viewArgs, { cwd, encoding: "utf-8", timeout: 2500 });
  if (view.status !== 0) {
    const detail = (view.stderr || view.stdout || "").trim() || "gh pr view failed";
    return blockLanding(`could not inspect pull request before \`gh pr ${action}\`: ${detail}`);
  }
  let pr: unknown;
  try {
    pr = JSON.parse(view.stdout);
  } catch {
    return blockLanding(`could not parse \`gh pr view\` JSON before \`gh pr ${action}\`.`);
  }
  if (!isRecord(pr) || typeof pr.number !== "number" || typeof pr.body !== "string" ||
      typeof pr.headRefOid !== "string" || !/^[0-9a-f]{40}$/i.test(pr.headRefOid) ||
      typeof pr.baseRefOid !== "string" || !/^[0-9a-f]{40}$/i.test(pr.baseRefOid) ||
      typeof pr.url !== "string" || !/^https:\/\/[^\s/]+\/[^\s/]+\/[^\s/]+\/pull\/\d+$/.test(pr.url)) {
    return blockLanding(`unexpected \`gh pr view\` response before \`gh pr ${action}\`.`);
  }
  if (action === "merge" && expectedHead?.toLowerCase() !== pr.headRefOid.toLowerCase()) {
    return blockLanding(`PR #${pr.number} head changed; --match-head-commit must equal the currently checked head ${pr.headRefOid}.`);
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

  const diffArgs = ["pr", "diff", pr.url, "--color=never"];
  const diff = spawnSync("gh", diffArgs, { cwd, encoding: "utf-8", maxBuffer: 64 * 1024 * 1024, timeout: 3000 });
  if (diff.status !== 0) {
    const detail = (diff.stderr || diff.stdout || "").trim() || "gh pr diff failed";
    return blockLanding(`could not compute live patch-id for PR #${pr.number}: ${detail}`);
  }
  const patchIdRes = spawnSync("git", ["patch-id", "--verbatim"], {
    cwd,
    input: diff.stdout,
    encoding: "utf-8",
    maxBuffer: 64 * 1024 * 1024,
    timeout: 500,
  });
  if (patchIdRes.status !== 0) {
    const detail = (patchIdRes.stderr || "").trim() || "git patch-id failed";
    return blockLanding(`could not hash diff for PR #${pr.number}: ${detail}`);
  }
  const livePatchId = (patchIdRes.stdout.trim().split(/\s+/)[0] ?? "").toLowerCase();
  if (!/^[0-9a-f]{40}$/.test(livePatchId)) {
    return blockLanding(`PR #${pr.number} produced no verifiable patch-id (empty diff?).`);
  }
  if (livePatchId !== record.patchId) {
    return blockLanding(
      `PR #${pr.number} patch-id drifted since its verdict ` +
        `(recorded ${record.patchId}, live ${livePatchId}). ` +
        "A rebase or edit changed the diff; get a fresh independent verdict and update the Verification record before landing.",
    );
  }
  const confirmed = spawnSync("gh", ["pr", "view", pr.url, "--json", "body,headRefOid,baseRefOid"], {
    cwd, encoding: "utf-8", timeout: 2500,
  });
  let latest: unknown;
  try {
    latest = confirmed.status === 0 ? JSON.parse(confirmed.stdout) : null;
  } catch {
    latest = null;
  }
  if (!isRecord(latest) || latest.headRefOid !== pr.headRefOid ||
      latest.baseRefOid !== pr.baseRefOid || latest.body !== pr.body) {
    return blockLanding(`PR #${pr.number} changed during verification or could not be rechecked; retry against its current state.`);
  }
  return null;
}

const PR_VALUE_FLAGS = new Set([
  "-a",
  "--assignee",
  "--add-assignee",
  "--remove-assignee",
  "--attach",
  "-B",
  "--base",
  "-H",
  "--head",
  "-l",
  "--label",
  "--add-label",
  "--remove-label",
  "-m",
  "--milestone",
  "-p",
  "--project",
  "--add-project",
  "--remove-project",
  "--recover",
  "-r",
  "--reviewer",
  "--add-reviewer",
  "--remove-reviewer",
  "-T",
  "--template",
  "-t",
  "--title",
  "-R",
  "--repo",
]);

function checkPrSegment(
  action: "create" | "edit",
  args: ResolvedArg[],
  cwd: string,
): string | null {
  const base = extractBase(args.map((a) => a.value ?? a.raw));
  if (base !== null && repoUsesGhStack(cwd) && !repoTrunks(cwd).has(base)) {
    return (
      `PR base blocked by ship-pr: this repo uses gh-stack, so --base ${JSON.stringify(base)} is not allowed. ` +
      "Publish stacked branches with `gh stack link` or `gh stack submit` instead, " +
      "then update each PR body with `gh pr edit <n> --body-file <rendered>`.\n"
    );
  }
  let bodyFile: ResolvedArg | null = null;
  let isDraft = false;
  let onlyPositionals = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const word = arg.value ?? arg.raw;
    if (!onlyPositionals && word === "--") {
      onlyPositionals = true;
      continue;
    }
    if (onlyPositionals) continue;
    if (word === "--body" || word.startsWith("--body=") || word.startsWith("-b")) {
      return blockMessage("inline --body is not allowed. Build the body with `pr_body.ts render`, then pass --body-file.");
    }
    if (word === "--fill" || word.startsWith("--fill-") || word.startsWith("--fill=")) {
      return blockMessage("--fill writes the body from commits. Build it with `pr_body.ts render`, then pass --body-file.");
    }
    if (word === "--draft" || word === "--draft=true" || word === "-d" || word === "-d=true") {
      isDraft = true;
      continue;
    }
    if (word.startsWith("--draft=") || word.startsWith("-d=")) {
      isDraft = false;
      continue;
    }
    if (/^-[dewf]+$/.test(word)) {
      if (word.includes("f")) {
        return blockMessage("--fill writes the body from commits. Build it with `pr_body.ts render`, then pass --body-file.");
      }
      if (word.includes("d")) isDraft = true;
      continue;
    }
    if ((word === "--body-file" || word === "-F") && i + 1 < args.length) {
      bodyFile = args[++i];
      continue;
    }
    if (word.startsWith("--body-file=")) {
      bodyFile = {
        raw: arg.raw.slice("--body-file=".length),
        value: arg.value === null ? null : arg.value.slice("--body-file=".length),
      };
      continue;
    }
    if (word.startsWith("-F") && word.length > 2) {
      const prefixLen = word.startsWith("-F=") ? 3 : 2;
      bodyFile = {
        raw: arg.raw.slice(prefixLen),
        value: arg.value === null ? null : arg.value.slice(prefixLen),
      };
      continue;
    }
    if (PR_VALUE_FLAGS.has(word) && i + 1 < args.length) {
      i++;
    }
  }
  if (bodyFile === null) {
    return action === "create" ? blockMessage("gh pr create needs --body-file from `pr_body.ts render`.") : null;
  }
  if (bodyFile.value === null) {
    return blockMessage(
      `cannot resolve dynamic --body-file path ${JSON.stringify(bodyFile.raw)} before running the command. ` +
        "Render to a concrete path first and pass --body-file <rendered>.",
    );
  }
  if (bodyFile.value === "-") {
    return blockMessage("--body-file - reads stdin, which this hook cannot check. Pass the rendered file.");
  }
  const path = isAbsolute(bodyFile.value) ? bodyFile.value : join(cwd, bodyFile.value);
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
  if (errors.length > 0) return blockMessage(errors.join("\n"));
  if (action === "create" && !isDraft) {
    return blockMessage(
      "gh pr create must open a draft pull request. Pass --draft (or -d), and mark ready only through Land or Finalize.",
    );
  }
  return null;
}

function hook(): number {
  const event: unknown = JSON.parse(readFileSync(0, "utf-8"));
  if (!isRecord(event)) throw new TypeError("hook event must be an object");
  const toolCall = isRecord(event.toolCall) ? event.toolCall : null;
  const isAntigravity = toolCall !== null;
  let command: unknown = "";
  let cwd: unknown = event.cwd || ".";
  if (toolCall !== null) {
    const args = isRecord(toolCall.args) ? toolCall.args : {};
    command = args.CommandLine ?? "";
    if ((!event.cwd || typeof event.cwd !== "string") && Array.isArray(event.workspacePaths) && typeof event.workspacePaths[0] === "string") {
      cwd = event.workspacePaths[0];
    }
  } else {
    const toolInput = event.tool_input || {};
    if (!isRecord(toolInput)) throw new TypeError("tool_input must be an object");
    command = toolInput.command ?? "";
  }
  if (!command) {
    if (isAntigravity) process.stdout.write('{"decision":"allow"}\n');
    return 0;
  }
  if (typeof command !== "string") throw new TypeError("command must be a string");
  if (typeof cwd !== "string") throw new TypeError("cwd must be a string");
  const reason = checkCommand(command, cwd);
  if (reason === null) {
    if (isAntigravity) process.stdout.write('{"decision":"allow"}\n');
    return 0;
  }
  if (isAntigravity) {
    process.stdout.write(`${JSON.stringify({ decision: "deny", reason })}\n`);
    return 0;
  }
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
