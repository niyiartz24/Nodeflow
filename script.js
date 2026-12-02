'use strict';
/* =========================================================================
   NodeFlow v1.0  -  source -> Lexer -> Parser -> AST -> Interpreter -> output
   Sections: 1 Errors  2 Lexer  3 Parser  4 Environment  5 Interpreter
             6 Runner  7 Examples  7b Projects (paths, files, storage)
             8 Test suite  9 IDE (explorer, editor, console, events)
   ========================================================================= */

const NF_VERSION = '1.0.1';   // keep equal to CACHE_VERSION in service-worker.js
const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

/* Configuration: every resource limit lives in this one object. */
const LIMITS = {
  maxSteps: 200000,       // evaluation steps per run (what a step is: see Interpreter.tick)
  maxMs: 5000,            // wall-clock milliseconds per run
  maxDepth: 100,          // nested user-function calls
  maxEvalDepth: 1000,     // nested expression evaluations, counted across calls
  maxNesting: 100,        // nested parentheses, blocks and unary operators in the source
  maxSourceChars: 200000, // longest program accepted
  maxOutputLines: 2000,   // lines of output kept per run
  maxArrayLength: 10000,  // elements in one array (literal or grown with push)
  maxStringLength: 1000000, // characters in one string (concatenation, replace, join)
  maxObjectKeys: 10000,   // properties in one object (literal or grown by assignment)
  maxModules: 50,         // modules loaded in one run
  maxProjectFiles: 50,    // files in one project
  maxProjectChars: 1000000, // total characters across a project's files
  maxPathLength: 80,      // characters in a file path
  maxPathDepth: 6,        // folders + file name in a path
};

/* ---------- 1. Errors ---------- */
/* Error model. `kind` is the specific name (NameError, ArgumentError ...);
   `category` is one of LexicalError | ParseError | RuntimeError | ResourceLimitError | InternalError;
   `stage` is lexer | parser | runtime; `trace` lists the function calls the error passed through. */
const CATEGORY_OF = { NameError: 'RuntimeError', TypeError: 'RuntimeError', ArgumentError: 'RuntimeError', IndexError: 'RuntimeError', KeyError: 'RuntimeError', ImportError: 'RuntimeError', LimitError: 'ResourceLimitError' };
class NFError extends Error {
  constructor(kind, message, line, col, stage) {
    super(message);
    this.kind = kind;
    this.category = CATEGORY_OF[kind] || kind;
    this.stage = stage || (kind === 'LexicalError' ? 'lexer' : kind === 'ParseError' ? 'parser' : 'runtime');
    this.line = line || null;
    this.col = col || null;
    this.trace = [];       // calls and imports this error passed through
    this.traceMore = 0;
    this.file = null;      // project file the error occurred in
  }
}
class ReturnSignal { constructor(value) { this.value = value; } }
// Loop control. Only runBody() catches these; the parser rejects break/continue outside a loop, so they never cross a function call.
class BreakSignal {}
class ContinueSignal {}

/* ---------- 2. Lexer ---------- */
const KEYWORDS = new Set(['flow', 'let', 'say', 'if', 'else', 'while', 'fun', 'return',
  'true', 'false', 'null', 'and', 'or', 'not', 'for', 'in', 'break', 'continue', 'import', 'export']);
const ESCAPES = { n: '\n', t: '\t', r: '\r', '\\': '\\', '"': '"', "'": "'" };

class Lexer {
  constructor(src) { this.s = src; this.i = 0; this.line = 1; this.col = 1; this.toks = []; }
  adv() {
    const ch = this.s[this.i++];
    if (ch === '\n') { this.line++; this.col = 1; } else { this.col++; }
    return ch;
  }
  peek(o = 0) { return this.s[this.i + o] || ''; }
  tokenize() {
    let nl = false;
    const push = (type, value, line, col) => { this.toks.push({ type, value, line, col, nl }); nl = false; };
    while (this.i < this.s.length) {
      const ch = this.peek(), line = this.line, col = this.col;
      if (ch === '\n') { this.adv(); nl = true; continue; }
      if (ch === ' ' || ch === '\t' || ch === '\r') { this.adv(); continue; }
      if (ch === '/' && this.peek(1) === '/') {
        while (this.i < this.s.length && this.peek() !== '\n') this.adv();
        continue;
      }
      if (/[0-9]/.test(ch)) {
        let t = '';
        while (/[0-9]/.test(this.peek())) t += this.adv();
        if (this.peek() === '.' && /[0-9]/.test(this.peek(1))) {
          t += this.adv();
          while (/[0-9]/.test(this.peek())) t += this.adv();
        }
        if (/[A-Za-z_.]/.test(this.peek())) {   // 12abc, 1.2.3, 5.
          while (/[A-Za-z0-9_.]/.test(this.peek())) t += this.adv();
          throw new NFError('LexicalError', "Invalid numeric literal '" + t + "'", line, col);
        }
        const value = parseFloat(t);
        if (!isFinite(value)) throw new NFError('LexicalError', 'Number literal is too large', line, col);
        push('number', value, line, col);
        continue;
      }
      if (/[A-Za-z_]/.test(ch)) {
        let t = '';
        while (/[A-Za-z0-9_]/.test(this.peek())) t += this.adv();
        push(KEYWORDS.has(t) ? 'kw' : 'ident', t, line, col);
        continue;
      }
      if (ch === '"' || ch === "'") {
        const quote = this.adv();
        let t = '';
        for (;;) {
          if (this.i >= this.s.length || this.peek() === '\n') {
            throw new NFError('LexicalError', 'Unterminated string: missing closing ' + quote, line, col);
          }
          const c = this.adv();
          if (c === quote) break;
          if (c === '\\') {
            const eline = this.line, ecol = this.col - 1;
            const e = this.peek();
            if (!(e in ESCAPES) || e === '') throw new NFError('LexicalError', 'Invalid escape sequence \\' + e, eline, ecol);
            t += ESCAPES[this.adv()];
          } else {
            t += c;
          }
        }
        push('string', t, line, col);
        continue;
      }
      const two = ch + this.peek(1);
      if (two === '==' || two === '!=' || two === '<=' || two === '>=') {
        this.adv(); this.adv(); push('op', two, line, col); continue;
      }
      if ('+-*/%(){}[],=<>:.'.includes(ch)) { this.adv(); push('op', ch, line, col); continue; }
      throw new NFError('LexicalError', "Unexpected character '" + ch + "'", line, col);
    }
    push('eof', null, this.line, this.col);
    return this.toks;
  }
}

/* ---------- 3. Parser (recursive descent, precedence climbing by level) ---------- */
class Parser {
  constructor(tokens) { this.t = tokens; this.p = 0; this.depth = 0; this.fnDepth = 0; this.level = 0; this.loopDepth = 0; this.imports = []; this.exports = []; }
  // Guards the JS call stack: every recursive construct calls enter(), and decrements this.level when done.
  enter(tok) {
    if (++this.level > LIMITS.maxNesting) {
      throw new NFError('LimitError', 'Source is nested too deeply (limit ' + LIMITS.maxNesting + ' levels)', tok.line, tok.col, 'parser');
    }
  }
  get cur() { return this.t[this.p]; }
  describe(k) {
    if (k.type === 'eof') return 'end of file';
    if (k.type === 'string') return 'a string';
    if (k.type === 'number') return 'number ' + k.value;
    return "'" + k.value + "'";
  }
  fail(msg, tok = this.cur) {
    throw new NFError('ParseError', msg + ', found ' + this.describe(tok), tok.line, tok.col);
  }
  isOp(v) { return this.cur.type === 'op' && this.cur.value === v; }
  isKw(v) { return this.cur.type === 'kw' && this.cur.value === v; }
  expectOp(v, ctx) {
    if (this.isOp(v)) return this.t[this.p++];
    this.fail("Expected '" + v + "'" + (ctx ? ' ' + ctx : ''));
  }
  cont(tok) { return !tok.nl || this.depth > 0; }

  parseProgram() {
    let title = null;
    if (this.isKw('flow')) {
      this.p++;
      if (this.cur.type !== 'string') this.fail("Expected a string after 'flow'");
      title = this.t[this.p++].value;
    }
    const body = [];
    while (this.cur.type !== 'eof') body.push(this.statement(true));   // true: top level, where import/export are allowed
    return { type: 'Program', title, body, imports: this.imports, exports: this.exports };
  }

  loopBlock() {
    this.loopDepth++;
    const body = this.block();
    this.loopDepth--;
    return body;
  }

  block() {
    const open = this.expectOp('{', 'to start a block');
    this.enter(open);
    const body = [];
    while (!this.isOp('}')) {
      if (this.cur.type === 'eof') {
        throw new NFError('ParseError', "Missing '}' to close the block opened here", open.line, open.col);
      }
      body.push(this.statement());
    }
    this.p++;
    this.level--;
    return body;
  }

  statement(top = false) {
    const c = this.cur;
    if (c.type === 'kw') {
      switch (c.value) {
        case 'let': {
          this.p++;
          if (this.cur.type !== 'ident') this.fail("Expected a variable name after 'let'");
          const name = this.t[this.p++];
          this.expectOp('=', "after '" + name.value + "'");
          return { type: 'Let', name: name.value, init: this.expr(), line: c.line, col: c.col };
        }
        case 'say':
          this.p++;
          return { type: 'Say', value: this.expr(), line: c.line, col: c.col };
        case 'if': return this.ifStatement();
        case 'while': {
          this.p++;
          const cond = this.expr();
          return { type: 'While', cond, body: this.loopBlock(), line: c.line, col: c.col };
        }
        case 'for': {
          this.p++;
          if (this.cur.type !== 'ident') this.fail("Expected a loop variable name after 'for'");
          const name = this.t[this.p++];
          if (!this.isKw('in')) this.fail("Expected 'in' after the loop variable");
          this.p++;
          const iter = this.expr();
          return { type: 'For', name: name.value, iter, body: this.loopBlock(), line: c.line, col: c.col };
        }
        case 'break': case 'continue':
          if (this.loopDepth === 0) throw new NFError('ParseError', "'" + c.value + "' can only be used inside a loop", c.line, c.col);
          this.p++;
          return { type: c.value === 'break' ? 'Break' : 'Continue', line: c.line, col: c.col };
        case 'import': case 'export':
          if (!top) throw new NFError('ParseError', "'" + c.value + "' can only be used at the top level of a file", c.line, c.col);
          return c.value === 'import' ? this.importDecl() : this.exportDecl();
        case 'fun': return this.funDecl();
        case 'return': {
          if (this.fnDepth === 0) throw new NFError('ParseError', "'return' can only be used inside a function", c.line, c.col);
          this.p++;
          const n = this.cur;
          const bare = n.type === 'eof' || n.nl || (n.type === 'op' && n.value === '}');
          return { type: 'Return', value: bare ? null : this.expr(), line: c.line, col: c.col };
        }
        case 'flow':
          throw new NFError('ParseError', "'flow' may only appear once, at the start of the program", c.line, c.col);
        case 'else':
          throw new NFError('ParseError', "'else' without a matching 'if'", c.line, c.col);
        default: break;
      }
    }
    const nx = this.t[this.p + 1];
    if (c.type === 'ident' && nx.type === 'op' && nx.value === '=') {
      this.p += 2;
      return { type: 'Assign', name: c.value, value: this.expr(), line: c.line, col: c.col };
    }
    const e = this.expr();
    if (e.type === 'Index' && this.isOp('=') && !this.cur.nl) {   // items[i] = value
      this.p++;
      return { type: 'IndexAssign', object: e.object, index: e.index, value: this.expr(), line: e.line, col: e.col };
    }
    if (e.type === 'Member' && this.isOp('=') && !this.cur.nl) {   // object.name = value
      this.p++;
      return { type: 'MemberAssign', object: e.object, name: e.name, value: this.expr(), line: e.line, col: e.col };
    }
    if (e.type !== 'Call') {
      throw new NFError('ParseError', "This expression has no effect. Use 'say' to display a value", c.line, c.col);
    }
    return { type: 'ExprStmt', expr: e, line: c.line, col: c.col };
  }

  // import { a, b } from "path.nf"   (imports are hoisted: see Interpreter.loadModule)
  importDecl() {
    const c = this.t[this.p++];
    this.expectOp('{', "after 'import'");
    if (this.isOp('}')) this.fail('Expected at least one name to import');
    const names = [], seen = new Set();
    for (;;) {
      if (this.cur.type !== 'ident') this.fail('Expected a name to import');
      const t = this.t[this.p++];
      if (seen.has(t.value)) throw new NFError('ParseError', "Duplicate import '" + t.value + "'", t.line, t.col);
      seen.add(t.value);
      names.push({ name: t.value, line: t.line, col: t.col });
      if (this.isOp(',')) { this.p++; if (this.isOp('}')) break; continue; }   // one trailing comma is allowed
      break;
    }
    this.expectOp('}', 'to close the import list');
    if (!(this.cur.type === 'ident' && this.cur.value === 'from')) this.fail("Expected 'from' after the import list");   // 'from' is not reserved
    this.p++;
    if (this.cur.type !== 'string') this.fail("Expected a module path in quotes after 'from'");
    const pathTok = this.t[this.p++];
    const node = { type: 'Import', names, path: pathTok.value, pathLine: pathTok.line, pathCol: pathTok.col, line: c.line, col: c.col };
    this.imports.push(node);
    return node;
  }
  // export fun name(...) { ... }   or   export let name = value
  exportDecl() {
    const c = this.t[this.p++];
    if (!this.isKw('fun') && !this.isKw('let')) this.fail("Expected 'fun' or 'let' after 'export'");
    const decl = this.statement(false);
    if (this.exports.includes(decl.name)) throw new NFError('ParseError', "Duplicate export '" + decl.name + "'", c.line, c.col);
    this.exports.push(decl.name);
    return { type: 'Export', decl, name: decl.name, line: c.line, col: c.col };
  }

  ifStatement() {
    const c = this.t[this.p++];
    this.enter(c);
    const cond = this.expr();
    const then = this.block();
    let otherwise = null;
    if (this.isKw('else')) {
      this.p++;
      otherwise = this.isKw('if') ? [this.ifStatement()] : this.block();
    }
    this.level--;
    return { type: 'If', cond, then, otherwise, line: c.line, col: c.col };
  }

  funDecl() {
    const c = this.t[this.p++];
    if (this.cur.type !== 'ident') this.fail("Expected a function name after 'fun'");
    const name = this.t[this.p++].value;
    this.expectOp('(', 'after the function name');
    const params = [];
    if (!this.isOp(')')) {
      for (;;) {
        if (this.cur.type !== 'ident') this.fail('Expected a parameter name');
        const p = this.t[this.p++];
        if (params.includes(p.value)) throw new NFError('ParseError', "Duplicate parameter '" + p.value + "'", p.line, p.col);
        params.push(p.value);
        if (this.isOp(',')) { this.p++; continue; }
        break;
      }
    }
    this.expectOp(')', 'to close the parameter list');
    this.fnDepth++;
    const savedLoops = this.loopDepth;
    this.loopDepth = 0;   // break/continue never reach through a function boundary
    const body = this.block();
    this.loopDepth = savedLoops;
    this.fnDepth--;
    return { type: 'FunDecl', name, params, body, line: c.line, col: c.col };
  }

  expr() { return this.or(); }
  bin(next, ops, kind) {
    let l = next.call(this);
    for (;;) {
      const c = this.cur;
      if ((c.type === 'op' || c.type === 'kw') && ops.includes(c.value) && this.cont(c)) {
        this.p++;
        const r = next.call(this);
        l = { type: kind, op: c.value, left: l, right: r, line: c.line, col: c.col };
      } else return l;
    }
  }
  or() { return this.bin(this.and, ['or'], 'Logical'); }
  and() { return this.bin(this.not, ['and'], 'Logical'); }
  not() {
    const c = this.cur;
    if (c.type === 'kw' && c.value === 'not') {
      this.p++;
      this.enter(c);
      const arg = this.not();
      this.level--;
      return { type: 'Unary', op: 'not', arg, line: c.line, col: c.col };
    }
    return this.equality();
  }
  equality() { return this.bin(this.comparison, ['==', '!='], 'Binary'); }
  comparison() { return this.bin(this.additive, ['<', '>', '<=', '>='], 'Binary'); }
  additive() { return this.bin(this.term, ['+', '-'], 'Binary'); }
  term() { return this.bin(this.unary, ['*', '/', '%'], 'Binary'); }
  unary() {
    const c = this.cur;
    if (c.type === 'op' && c.value === '-') {
      this.p++;
      this.enter(c);
      const arg = this.unary();
      this.level--;
      return { type: 'Unary', op: '-', arg, line: c.line, col: c.col };
    }
    return this.call();
  }
  // Postfix operators, left to right: f(args) and a[index], chainable (a[0][1], f()[0]).
  // Neither may start on a new line, so a line starting with '(' or '[' is a new statement.
  call() {
    let e = this.primary();
    for (;;) {
      if (this.isOp('(') && !this.cur.nl) {
        const open = this.t[this.p++];
        this.depth++;
        this.enter(open);
        const args = [];
        if (!this.isOp(')')) {
          for (;;) {
            args.push(this.expr());
            if (this.isOp(',')) { this.p++; continue; }
            break;
          }
        }
        this.expectOp(')', 'to close the call');
        this.depth--;
        this.level--;
        e = { type: 'Call', callee: e, args, line: open.line, col: open.col };
      } else if (this.isOp('[') && !this.cur.nl) {
        const open = this.t[this.p++];
        this.depth++;
        this.enter(open);
        const index = this.expr();
        this.expectOp(']', 'to close the index');
        this.depth--;
        this.level--;
        e = { type: 'Index', object: e, index, line: open.line, col: open.col };
      } else if (this.isOp('.') && !this.cur.nl) {   // object.name (the name may be an identifier or a keyword)
        const dot = this.t[this.p++];
        const nameTok = this.cur;
        if (nameTok.type !== 'ident' && nameTok.type !== 'kw') this.fail("Expected a property name after '.'");
        this.p++;
        e = { type: 'Member', object: e, name: nameTok.value, line: dot.line, col: dot.col };
      } else return e;
    }
  }
  // Object literals only start in expression position. Blocks are only parsed by block() after if/while/for/fun/else,
  // so the two uses of '{' can never be confused.
  objectLiteral() {
    const open = this.t[this.p++];
    this.depth++;
    this.enter(open);
    const entries = [], seen = new Set();
    while (!this.isOp('}')) {
      if (entries.length >= LIMITS.maxObjectKeys) {
        throw new NFError('LimitError', 'Object literal has more than ' + LIMITS.maxObjectKeys + ' properties', open.line, open.col, 'parser');
      }
      const k = this.cur;
      if (k.type !== 'ident' && k.type !== 'kw' && k.type !== 'string') this.fail('Expected a property name');
      this.p++;
      if (seen.has(k.value)) throw new NFError('ParseError', "Duplicate property '" + k.value + "' in object literal", k.line, k.col);
      seen.add(k.value);
      this.expectOp(':', "after the property name '" + k.value + "'");
      entries.push({ key: k.value, value: this.expr(), line: k.line, col: k.col });
      if (this.isOp(',')) { this.p++; continue; }   // one trailing comma is allowed
      break;
    }
    this.expectOp('}', 'to close the object');
    this.depth--;
    this.level--;
    return { type: 'ObjectLit', entries, line: open.line, col: open.col };
  }
  arrayLiteral() {
    const open = this.t[this.p++];
    this.depth++;                 // line breaks are allowed inside [ ]
    this.enter(open);
    const items = [];
    while (!this.isOp(']')) {
      if (items.length >= LIMITS.maxArrayLength) {
        throw new NFError('LimitError', 'Array literal has more than ' + LIMITS.maxArrayLength + ' elements', open.line, open.col, 'parser');
      }
      items.push(this.expr());
      if (this.isOp(',')) { this.p++; continue; }   // one trailing comma is allowed
      break;
    }
    this.expectOp(']', 'to close the array');
    this.depth--;
    this.level--;
    return { type: 'ArrayLit', items, line: open.line, col: open.col };
  }
  primary() {
    const c = this.cur;
    switch (c.type) {
      case 'number': case 'string':
        this.p++; return { type: 'Lit', value: c.value, line: c.line, col: c.col };
      case 'ident':
        this.p++; return { type: 'Var', name: c.value, line: c.line, col: c.col };
      case 'kw':
        if (c.value === 'true' || c.value === 'false') { this.p++; return { type: 'Lit', value: c.value === 'true', line: c.line, col: c.col }; }
        if (c.value === 'null') { this.p++; return { type: 'Lit', value: null, line: c.line, col: c.col }; }
        break;
      case 'op':
        if (c.value === '[') return this.arrayLiteral();
        if (c.value === '{') return this.objectLiteral();
        if (c.value === '(') {
          this.p++; this.depth++;
          this.enter(c);
          const e = this.expr();
          this.expectOp(')', 'to close the parenthesis');
          this.depth--;
          this.level--;
          return e;
        }
        break;
      default: break;
    }
    this.fail('Expected a value or expression');
  }
}

/* ---------- 4. Values and Environment ---------- */
class NFFunction { constructor(name, params, body, closure, module) { this.name = name; this.params = params; this.body = body; this.closure = closure; this.module = module; } }
// Objects are Maps behind a wrapper: keys are plain strings, nothing is inherited, and no JavaScript property is ever exposed.
class NFObject { constructor() { this.props = new Map(); } }
class Builtin { constructor(name, min, max, fn) { this.name = name; this.min = min; this.max = max; this.fn = fn; } }

function typeName(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (v instanceof NFObject) return 'object';
  if (v instanceof NFFunction || v instanceof Builtin) return 'function';
  return typeof v;
}
// Display text. Top-level strings print raw; strings inside arrays are quoted.
// Arrays and objects print at most 2000 entries and 20 levels deep, so even a self-containing array cannot hang the display.
function quote(s) {
  return '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\t/g, '\\t').replace(/\r/g, '\\r') + '"';
}
function fmt(v) { return fmtVal(v, 0, { left: 2000 }, true); }
function fmtVal(v, depth, ctx, top) {
  if (v === null) return 'null';
  if (Array.isArray(v)) {
    if (depth >= 20) return '[...]';
    const parts = [];
    for (const x of v) {
      if (ctx.left-- <= 0) { parts.push('...'); break; }
      parts.push(fmtVal(x, depth + 1, ctx, false));
    }
    return '[' + parts.join(', ') + ']';
  }
  if (v instanceof NFObject) {
    if (depth >= 20) return '{...}';
    const parts = [];
    for (const [k, x] of v.props) {
      if (ctx.left-- <= 0) { parts.push('...'); break; }
      parts.push((/^[A-Za-z_][A-Za-z0-9_]*$/.test(k) ? k : quote(k)) + ': ' + fmtVal(x, depth + 1, ctx, false));
    }
    return '{' + parts.join(', ') + '}';
  }
  if (typeof v === 'number') {
    if (!isFinite(v)) return isNaN(v) ? 'NaN' : v > 0 ? 'Infinity' : '-Infinity';
    return String(parseFloat(v.toPrecision(12)));
  }
  if (typeof v === 'string') return top ? v : quote(v);
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  return '<function ' + v.name + '>';
}

class Environment {
  constructor(parent = null) { this.vars = new Map(); this.parent = parent; }
  declare(name, value, node) {
    if (this.vars.has(name)) throw new NFError('NameError', "'" + name + "' is already declared in this scope", node.line, node.col);
    this.vars.set(name, value);
  }
  find(name) {
    for (let e = this; e; e = e.parent) if (e.vars.has(name)) return e;
    return null;
  }
  lookup(name, node) {
    const e = this.find(name);
    if (!e) throw new NFError('NameError', "Undefined variable '" + name + "'", node.line, node.col);
    return e.vars.get(name);
  }
  assign(name, value, node) {
    const e = this.find(name);
    if (!e) throw new NFError('NameError', "Cannot assign to undeclared variable '" + name + "'. Declare it with 'let' first", node.line, node.col);
    e.vars.set(name, value);
  }
}

/* ---------- 5. Interpreter (tree-walking) ---------- */
// Execution is written as generators so a debugger can suspend a program between steps. Normal runs never yield:
// drain() just runs the generator to completion. (Yielded values only exist for the debugger.)
function drain(gen) { let r = gen.next(); while (!r.done) r = gen.next(); return r.value; }
const SLICE = { type: 'slice' };     // "let the browser breathe": yielded every few thousand steps while debugging
const LOOP_TAG = { kind: 'loop' };   // labels the scope that holds a for-loop variable
function brief(v) { const t = fmtVal(v, 0, { left: 20 }, false); return t.length > 60 ? t.slice(0, 57) + '...' : t; }

class Interpreter {
  constructor(opts = {}) {
    this.maxSteps = opts.maxSteps || LIMITS.maxSteps;
    this.maxMs = LIMITS.maxMs;
    this.maxDepth = LIMITS.maxDepth;
    this.out = [];
    this.truncated = false;
    this.steps = 0;
    this.depth = 0;       // active user-function calls
    this.evalDepth = 0;   // active nested ev() frames
    this.t0 = 0;
    this.files = opts.files || {};        // project files: path -> source text
    this.entry = opts.entry || 'main.nf'; // the file a run starts from
    this.curModule = this.entry;          // module whose code is running now
    this.modules = new Map();             // module cache, lives for ONE run only: path -> {status, exports}
    this.loadStack = [];                  // modules currently loading (circular-import detection)
    this.title = null;                    // the entry file's flow title
    this.debug = opts.debug || null;      // an attached DebugSession, or null for a normal run
    this.frames = [];                     // debug only: active module/function frames, outermost first
    this.frameSeq = 0;
    this.sliceEvery = opts.sliceEvery || (this.debug ? this.debug.sliceEvery : 0);   // yield to the browser every N steps (debugger or stoppable Run)
    this.sliceDue = false;
    this.base = new Environment();
    this.installBuiltins();
    this.globals = new Environment(this.base);
  }
  // Native functions. They are Builtin objects called through Interpreter.call(), which checks the
  // argument count and turns any stray JavaScript exception into a NodeFlow RuntimeError.
  installBuiltins() {
    const def = (name, min, max, fn) => this.base.vars.set(name, new Builtin(name, min, max, fn));
    const bad = (kind, msg, n) => new NFError(kind, msg, n.line, n.col);
    const need = (name, a, i, type, n) => {
      const v = a[i];
      const okType = type === 'array' ? Array.isArray(v) : type === 'object' ? v instanceof NFObject : typeof v === type;
      if (!okType) {
        throw bad('TypeError', name + '() argument ' + (i + 1) + ' must be ' + (type === 'array' || type === 'object' ? 'an ' : 'a ') + type + ' but got ' + typeName(v), n);
      }
      return v;
    };
    // length(value): string -> UTF-16 code units; array -> element count. `len` is the v0.1 name for the same function.
    const length = (a, n) => {
      if (typeof a[0] === 'string' || Array.isArray(a[0])) return a[0].length;
      throw bad('TypeError', 'length() argument 1 must be a string or an array but got ' + typeName(a[0]), n);
    };
    def('length', 1, 1, length);
    def('len', 1, 1, length);
    // Conversions. str/num are the original names; toString/toNumber are the same functions under clearer names.
    const toText = (a) => fmt(a[0]);
    def('toString', 1, 1, toText);
    def('str', 1, 1, toText);
    // toNumber: a number stays as it is; a string must be decimal notation (optional sign, digits, optional fraction,
    // optional exponent; surrounding spaces are ignored). Anything else, including hex ("0x10"), is an ArgumentError.
    const toNum = (name) => (a, n) => {
      const v = a[0];
      if (typeof v === 'number') return v;
      if (typeof v === 'string') {
        const t = v.trim();
        if (/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(t)) { const x = Number(t); if (isFinite(x)) return x; }
        throw bad('ArgumentError', name + '() cannot convert "' + (v.length > 30 ? v.slice(0, 30) + '...' : v) + '" to a number', n);
      }
      throw bad('ArgumentError', name + '() cannot convert a value of type ' + typeName(v) + ' to a number', n);
    };
    def('toNumber', 1, 1, toNum('toNumber'));
    def('num', 1, 1, toNum('num'));
    def('type', 1, 1, (a) => typeName(a[0]));   // number, string, boolean, null, array, object or function
    const tooLong = (len, n) => {
      if (len > LIMITS.maxStringLength) throw bad('LimitError', 'String length limit of ' + LIMITS.maxStringLength + ' characters reached', n);
    };
    def('startsWith', 2, 2, (a, n) => need('startsWith', a, 0, 'string', n).startsWith(need('startsWith', a, 1, 'string', n)));
    def('endsWith', 2, 2, (a, n) => need('endsWith', a, 0, 'string', n).endsWith(need('endsWith', a, 1, 'string', n)));
    // replace: every occurrence, case-sensitive, plain text (no patterns, so "." and "$" are ordinary characters).
    def('replace', 3, 3, (a, n) => {
      const text = need('replace', a, 0, 'string', n), search = need('replace', a, 1, 'string', n), rep = need('replace', a, 2, 'string', n);
      if (search === '') throw bad('ArgumentError', 'replace() search text must not be empty', n);
      const parts = text.split(search);
      tooLong(text.length + (parts.length - 1) * (rep.length - search.length), n);
      return parts.join(rep);
    });
    // split: an empty separator gives one piece per UTF-16 character; split("", ",") is [""], split("", "") is [].
    def('split', 2, 2, (a, n) => {
      const parts = need('split', a, 0, 'string', n).split(need('split', a, 1, 'string', n));
      if (parts.length > LIMITS.maxArrayLength) throw bad('LimitError', 'split() would produce more than ' + LIMITS.maxArrayLength + ' pieces', n);
      return parts;
    });
    // join: elements must be strings, numbers, booleans or null (written as str() would); nested arrays and objects are a TypeError.
    def('join', 2, 2, (a, n) => {
      const arr = need('join', a, 0, 'array', n), sep = need('join', a, 1, 'string', n);
      const parts = [];
      let total = 0;
      for (let i = 0; i < arr.length; i++) {
        const v = arr[i];
        if (typeof v !== 'string' && typeof v !== 'number' && typeof v !== 'boolean' && v !== null) {
          throw bad('TypeError', 'join() cannot join an element of type ' + typeName(v) + ' (at index ' + i + ')', n);
        }
        const t = fmt(v);
        total += t.length + sep.length;
        tooLong(total, n);
        parts.push(t);
      }
      return parts.join(sep);
    });
    def('sqrt', 1, 1, (a, n) => {
      const x = need('sqrt', a, 0, 'number', n);
      if (x < 0) throw bad('ArgumentError', 'sqrt() needs a number that is 0 or more but got ' + fmt(x), n);
      return Math.sqrt(x);
    });
    def('pow', 2, 2, (a, n) => {   // the result must be a finite number: pow(10, 400) and pow(-8, 0.5) are errors, not Infinity or NaN
      const base = need('pow', a, 0, 'number', n), exp = need('pow', a, 1, 'number', n);
      const r = Math.pow(base, exp);
      if (!isFinite(r)) throw bad('ArgumentError', 'pow(' + fmt(base) + ', ' + fmt(exp) + ') does not give a finite number', n);
      return r;
    });
    def('keys', 1, 1, (a, n) => Array.from(need('keys', a, 0, 'object', n).props.keys()));   // insertion order
    def('has', 2, 2, (a, n) => need('has', a, 0, 'object', n).props.has(need('has', a, 1, 'string', n)));
    def('upper', 1, 1, (a, n) => need('upper', a, 0, 'string', n).toUpperCase());
    def('lower', 1, 1, (a, n) => need('lower', a, 0, 'string', n).toLowerCase());
    def('trim', 1, 1, (a, n) => need('trim', a, 0, 'string', n).trim());
    def('contains', 2, 2, (a, n) => need('contains', a, 0, 'string', n).includes(need('contains', a, 1, 'string', n)));
    def('abs', 1, 1, (a, n) => Math.abs(need('abs', a, 0, 'number', n)));
    def('floor', 1, 1, (a, n) => Math.floor(need('floor', a, 0, 'number', n)));
    def('ceil', 1, 1, (a, n) => Math.ceil(need('ceil', a, 0, 'number', n)));
    // round(x, digits): halves round away from zero (2.5 -> 3, -2.5 -> -3); digits is a whole number 0..15, default 0.
    def('round', 1, 2, (a, n) => {
      const x = need('round', a, 0, 'number', n);
      const d = a.length > 1 ? need('round', a, 1, 'number', n) : 0;
      if (!Number.isInteger(d) || d < 0 || d > 15) throw bad('ArgumentError', 'round() digits must be a whole number from 0 to 15', n);
      if (!isFinite(x)) return x;
      const ax = Math.abs(x), sign = x < 0 ? -1 : 1;
      let r = Number(Math.round(Number(ax + 'e' + d)) + 'e-' + d);   // decimal-exponent trick: round(1.005, 2) is 1.01
      if (!isFinite(r)) { const f = Math.pow(10, d); r = Math.round(ax * f) / f; }   // exponent-form numbers
      return sign * r;
    });
    def('min', 2, 2, (a, n) => Math.min(need('min', a, 0, 'number', n), need('min', a, 1, 'number', n)));
    def('max', 2, 2, (a, n) => Math.max(need('max', a, 0, 'number', n), need('max', a, 1, 'number', n)));
    // push(array, value) appends in place and returns the new length. pop(array) removes and returns the last element.
    def('push', 2, 2, (a, n) => {
      const arr = need('push', a, 0, 'array', n);
      if (arr.length >= LIMITS.maxArrayLength) throw bad('LimitError', 'Array length limit of ' + LIMITS.maxArrayLength + ' elements reached', n);
      arr.push(a[1]);
      return arr.length;
    });
    def('pop', 1, 1, (a, n) => {
      const arr = need('pop', a, 0, 'array', n);
      if (arr.length === 0) throw bad('IndexError', 'Cannot pop from an empty array', n);
      return arr.pop();
    });
  }
  // One step = one statement executed, one expression node evaluated, or one loop iteration.
  tick(n) {
    if (++this.steps > this.maxSteps) {
      throw new NFError('LimitError', 'Execution stopped after ' + this.maxSteps + ' steps (the step limit). A loop may never end', n.line, n.col);
    }
    if (this.sliceEvery && this.steps % this.sliceEvery === 0) this.sliceDue = true;
    if ((this.steps & 1023) === 0 && Date.now() - this.t0 > this.maxMs) {
      throw new NFError('LimitError', 'Execution stopped after ' + (this.maxMs / 1000) + ' seconds (the time limit)', n.line, n.col);
    }
  }
  // Run one already-parsed program as a standalone module (no project files).
  run(program) {
    this.t0 = Date.now();
    this.curModule = 'main.nf';
    try { drain(this.execList(program.body, this.globals)); } catch (e) {
      if (e instanceof NFError && !e.file) e.file = 'main.nf';
      throw e;
    }
  }
  // Run a project: a generator that loads the entry module (and, first, everything it imports).
  *runEntry() {
    this.t0 = Date.now();
    yield* this.loadModule(this.entry, null);
  }
  /* Module loading. One Interpreter = one run = one module cache, so edits are always picked up on the next run.
     Order for a module: parse it, load every import (depth first, in order), bind the imported names, run its body,
     then record its exports. Every module shares this interpreter, so step, time and call limits cover the whole project.
     `from` is {line, col, file} of the import path in the importing file (null for the entry). */
  *loadModule(path, from) {
    const known = this.modules.get(path);
    if (known) {
      if (known.status === 'loading') {
        const chain = this.loadStack.slice(this.loadStack.indexOf(path)).concat(path).join(' -> ');
        throw new NFError('ImportError', 'Circular import: ' + chain, from && from.line, from && from.col);
      }
      return known;
    }
    if (!hasOwn(this.files, path)) {
      throw new NFError('ImportError', from ? "Module '" + path + "' was not found in the project" : "The project has no file '" + path + "' to run", from && from.line, from && from.col);
    }
    if (this.modules.size >= LIMITS.maxModules) {
      throw new NFError('LimitError', 'A run may load at most ' + LIMITS.maxModules + ' modules', from && from.line, from && from.col);
    }
    const rec = { path, status: 'loading', exports: new Map() };
    this.modules.set(path, rec);
    this.loadStack.push(path);
    try {
      let program;
      try {
        const src = this.files[path];
        if (typeof src !== 'string') throw new NFError('ImportError', "File '" + path + "' has no text", 1, 1);
        if (src.length > LIMITS.maxSourceChars) throw new NFError('LimitError', 'Source is longer than ' + LIMITS.maxSourceChars + ' characters', 1, 1, 'lexer');
        program = new Parser(new Lexer(src).tokenize()).parseProgram();
      } catch (e) {
        if (e instanceof NFError && !e.file) e.file = path;
        throw e;
      }
      if (path === this.entry) this.title = program.title;
      const env = new Environment(this.base);   // each module has its own scope; builtins sit underneath it
      let frame = null;
      if (this.debug) {   // a module is a frame too, so the call stack shows the import chain
        env.tag = { kind: 'module', file: path };
        frame = this.pushFrame({ kind: 'module', name: path, file: path, root: env, env, line: 1, col: 1, callFile: from ? from.file : null, callLine: from ? from.line : null, callCol: from ? from.col : null });
        this.debug.trace('module', { file: path, line: 1, text: 'module ' + path });
      }
      const prev = this.curModule;
      try {
        try {
          for (const imp of program.imports) {
            if (frame) { frame.line = imp.line; frame.col = imp.col; }
            yield* this.bindImport(path, env, imp);
          }
          this.curModule = path;
          yield* this.execList(program.body, env);
        } catch (e) {
          if (e instanceof NFError && !e.file) e.file = path;
          if (frame) yield* this.errorPause(e);
          throw e;
        } finally { this.curModule = prev; }
      } finally { if (frame) this.frames.pop(); }
      // Importers receive the value each export has now that the module has finished: primitives are snapshots,
      // arrays and objects are shared references.
      for (const name of program.exports) rec.exports.set(name, env.vars.get(name));
      rec.status = 'done';
      return rec;
    } finally { this.loadStack.pop(); }
  }
  *bindImport(path, env, imp) {
    let dep;
    try {
      const target = resolvePath(imp.path, dirOf(path));
      if (target.error) throw new NFError('ImportError', 'Cannot import "' + imp.path + '": ' + target.error, imp.pathLine, imp.pathCol);
      dep = yield* this.loadModule(target.path, { line: imp.pathLine, col: imp.pathCol, file: path });
    } catch (e) {
      if (e instanceof NFError) {
        if (!e.file) e.file = path;   // raised by this import itself
        else if (e.file !== path) e.trace.push({ import: true, file: path, line: imp.line, col: imp.col });   // raised inside the imported module
      }
      throw e;
    }
    for (const nm of imp.names) {
      let err = null;
      if (!dep.exports.has(nm.name)) {
        const have = Array.from(dep.exports.keys()).join(', ');
        err = new NFError('ImportError', "Module '" + dep.path + "' has no export '" + nm.name + "'" + (have ? ' (it exports: ' + have + ')' : ' (it exports nothing)'), nm.line, nm.col);
      } else {
        try { env.declare(nm.name, dep.exports.get(nm.name), nm); } catch (e) { err = e; }
      }
      if (err) { if (err instanceof NFError && !err.file) err.file = path; throw err; }
    }
  }
  // Runs one loop iteration. Catches only break/continue; errors and function returns pass straight through.
  *runBody(body, env) {
    try { yield* this.execList(body, env); } catch (e) {
      if (e instanceof BreakSignal) return 'break';
      if (e instanceof ContinueSignal) return 'continue';
      throw e;
    }
    return null;
  }
  *execList(list, env) { for (const s of list) yield* this.exec(s, env); }
  *cond(n, env) {
    const v = yield* this.ev(n, env);
    if (typeof v !== 'boolean') throw new NFError('TypeError', 'A condition must be a boolean but got ' + typeName(v), n.line, n.col);
    return v;
  }

  // ---- Debugger hooks. They are only reached when a DebugSession is attached (this.debug); they never tick the
  // step counter, so debugging cannot change what a program does or how many steps it costs.
  pushFrame(f) { f.id = ++this.frameSeq; this.frames.push(f); return f; }
  stackSummary() {   // plain data, innermost frame first
    return this.frames.slice().reverse().map((f) => ({
      kind: f.kind, name: f.kind === 'module' ? f.name + ' (module)' : f.name + '()', file: f.file, line: f.line, col: f.col,
      callFile: f.callFile || null, callLine: f.callLine || null, callCol: f.callCol || null,
    }));
  }
  // Before each statement: record where this frame is, then ask the session whether to pause here.
  *stmtHook(n, env) {
    const f = this.frames[this.frames.length - 1];
    if (!f) return;
    f.line = n.line; f.col = n.col; f.env = env;
    const reason = this.debug.shouldPause(f, n, this.frames.length);
    if (reason) yield { type: 'pause', reason, file: f.file, line: n.line, col: n.col, node: n };
  }
  // Once per loop iteration: lets Pause land inside loops whose body has no statements (while true { }).
  *loopBoundary(n, env) {
    const f = this.frames[this.frames.length - 1];
    if (!f || !this.debug.pauseRequested) return;
    f.line = n.line; f.col = n.col; f.env = env;
    this.debug.pauseRequested = false;
    yield { type: 'pause', reason: 'pause', file: f.file, line: n.line, col: n.col, node: n };
  }
  // The first frame an error passes through: remember the call stack and, if enabled, stay paused there so the
  // variables of the failing code can be inspected before the error is reported.
  *errorPause(e) {
    if (!(e instanceof NFError) || e.dbgSeen) return;
    e.dbgSeen = true;
    e.stackSummary = this.stackSummary();
    this.debug.trace('error', { file: e.file, line: e.line, text: e.message });
    if (this.debug.pauseOnError && e.line) {
      const f = this.frames[this.frames.length - 1];
      if (f) { f.line = e.line; f.col = e.col; }
      yield { type: 'pause', reason: 'error', file: e.file, line: e.line, col: e.col, error: e };
    }
  }

  *exec(n, env) {
    if (this.sliceDue) { this.sliceDue = false; yield SLICE; }
    if (this.debug && n.type !== 'Export' && n.type !== 'Import') yield* this.stmtHook(n, env);
    this.tick(n);
    switch (n.type) {
      case 'Let': { const v = yield* this.ev(n.init, env); env.declare(n.name, v, n); break; }
      case 'Assign': { const v = yield* this.ev(n.value, env); env.assign(n.name, v, n); break; }
      case 'Say': {
        const text = fmt(yield* this.ev(n.value, env));
        if (this.out.length < LIMITS.maxOutputLines) this.out.push(text); else this.truncated = true;
        break;
      }
      case 'If':
        if (yield* this.cond(n.cond, env)) yield* this.execList(n.then, new Environment(env));
        else if (n.otherwise) yield* this.execList(n.otherwise, new Environment(env));
        break;
      case 'While':
        while (yield* this.cond(n.cond, env)) {
          this.tick(n);
          if (this.debug) yield* this.loopBoundary(n, env);
          if ((yield* this.runBody(n.body, new Environment(env))) === 'break') break;
        }
        break;
      case 'For': {   // the iterable is evaluated once; the loop walks a snapshot, so push() inside the body cannot extend it
        const items = yield* this.ev(n.iter, env);
        if (!Array.isArray(items)) {
          throw new NFError('TypeError', 'Cannot iterate over ' + (items instanceof NFObject ? 'an object; use keys(object) to loop over its keys' : 'a value of type ' + typeName(items) + '; only arrays can be iterated'), n.iter.line, n.iter.col);
        }
        for (const item of items.slice()) {
          this.tick(n);
          const loopEnv = new Environment(env);   // holds the loop variable; the body gets its own child scope
          if (this.debug) loopEnv.tag = LOOP_TAG;
          loopEnv.vars.set(n.name, item);
          if (this.debug) yield* this.loopBoundary(n, loopEnv);
          if ((yield* this.runBody(n.body, new Environment(loopEnv))) === 'break') break;
        }
        break;
      }
      case 'Break': throw new BreakSignal();
      case 'Continue': throw new ContinueSignal();
      case 'FunDecl': {
        const fn = new NFFunction(n.name, n.params, n.body, env, this.curModule);
        fn.line = n.line; fn.col = n.col;
        env.declare(n.name, fn, n);
        break;
      }
      case 'Return': { const v = n.value ? yield* this.ev(n.value, env) : null; throw new ReturnSignal(v); }
      case 'ExprStmt': yield* this.ev(n.expr, env); break;
      case 'Import': break;   // already linked before the module body ran
      case 'Export': yield* this.exec(n.decl, env); break;
      case 'IndexAssign': {   // order: array, index, value; then the index is validated and the element replaced
        const target = yield* this.ev(n.object, env);
        const idx = yield* this.ev(n.index, env);
        const val = yield* this.ev(n.value, env);
        if (target instanceof NFObject) this.setProp(n, target, this.objKey(n, idx), val);
        else target[this.checkIndex(n, target, idx)] = val;
        break;
      }
      case 'MemberAssign': {   // order: object, then value
        const target = yield* this.ev(n.object, env);
        const val = yield* this.ev(n.value, env);
        this.setProp(n, target, n.name, val);
        break;
      }
      default: throw new NFError('InternalError', 'Unknown statement ' + n.type, n.line, n.col);
    }
  }
  // ev() also guards the JS stack against very deep expressions.
  *ev(n, env) {
    if (this.sliceDue) { this.sliceDue = false; yield SLICE; }
    if (++this.evalDepth > LIMITS.maxEvalDepth) {
      throw new NFError('LimitError', 'Expression is nested too deeply (limit ' + LIMITS.maxEvalDepth + ')', n.line, n.col);
    }
    try {
      this.tick(n);
      switch (n.type) {
        case 'Lit': return n.value;
        case 'Var': return env.lookup(n.name, n);
        case 'Unary': {
          const v = yield* this.ev(n.arg, env);
          if (n.op === '-') {
            if (typeof v !== 'number') throw new NFError('TypeError', "Cannot apply '-' to " + typeName(v), n.line, n.col);
            return -v;
          }
          if (typeof v !== 'boolean') throw new NFError('TypeError', "'not' needs a boolean but got " + typeName(v), n.line, n.col);
          return !v;
        }
        case 'Logical': {
          const l = yield* this.ev(n.left, env);
          if (typeof l !== 'boolean') throw new NFError('TypeError', "'" + n.op + "' needs booleans but got " + typeName(l), n.left.line, n.left.col);
          if (n.op === 'and' ? !l : l) return l;
          const r = yield* this.ev(n.right, env);
          if (typeof r !== 'boolean') throw new NFError('TypeError', "'" + n.op + "' needs booleans but got " + typeName(r), n.right.line, n.right.col);
          return r;
        }
        case 'Binary': {
          const l = yield* this.ev(n.left, env);
          const r = yield* this.ev(n.right, env);
          return this.binary(n, l, r);
        }
        case 'Call': return yield* this.call(n, env);
        case 'ArrayLit': {
          const out = [];
          for (const item of n.items) out.push(yield* this.ev(item, env));   // left to right
          return out;
        }
        case 'Index': {
          const target = yield* this.ev(n.object, env);
          const idx = yield* this.ev(n.index, env);
          if (target instanceof NFObject) return this.getProp(n, target, this.objKey(n, idx));
          return target[this.checkIndex(n, target, idx)];
        }
        case 'ObjectLit': {
          const obj = new NFObject();
          for (const en of n.entries) obj.props.set(en.key, yield* this.ev(en.value, env));   // source order
          return obj;
        }
        case 'Member': { const o = yield* this.ev(n.object, env); return this.getProp(n, o, n.name); }
        default: throw new NFError('InternalError', 'Unknown expression ' + n.type, n.line, n.col);
      }
    } finally { this.evalDepth--; }
  }
  // Arrays are zero-based. The index must be a whole number from 0 to length-1: no negative indexes,
  // no auto-grow, no out-of-range reads. Only arrays can be indexed; nothing else is ever looked up on a value.
  checkIndex(n, arr, idx) {
    if (!Array.isArray(arr)) throw new NFError('TypeError', 'Cannot index a ' + typeName(arr) + '; only arrays and objects can be indexed', n.line, n.col);
    if (typeof idx !== 'number') throw new NFError('TypeError', 'An array index must be a number but got ' + typeName(idx), n.line, n.col);
    if (!Number.isInteger(idx)) throw new NFError('IndexError', 'An array index must be a whole number but got ' + fmt(idx), n.line, n.col);
    if (idx < 0 || idx >= arr.length) {
      throw new NFError('IndexError', 'Index ' + idx + ' is out of range' + (arr.length ? ' (valid indexes are 0 to ' + (arr.length - 1) + ')' : ': the array is empty'), n.line, n.col);
    }
    return idx;
  }
  // Property access works on objects only, and only on keys the object itself holds.
  objKey(n, key) {
    if (typeof key !== 'string') throw new NFError('TypeError', 'An object key must be a string but got ' + typeName(key), n.line, n.col);
    return key;
  }
  getProp(n, obj, name) {
    if (!(obj instanceof NFObject)) throw new NFError('TypeError', "Cannot read property '" + name + "' of a value of type " + typeName(obj), n.line, n.col);
    if (!obj.props.has(name)) {
      const have = Array.from(obj.props.keys()).slice(0, 5).join(', ');
      throw new NFError('KeyError', "The object has no property '" + name + "'" + (have ? ' (it has: ' + have + (obj.props.size > 5 ? ', ...' : '') + ')' : ' (it is empty)'), n.line, n.col);
    }
    return obj.props.get(name);
  }
  setProp(n, obj, name, value) {
    if (!(obj instanceof NFObject)) throw new NFError('TypeError', "Cannot set property '" + name + "' on a value of type " + typeName(obj), n.line, n.col);
    if (!obj.props.has(name) && obj.props.size >= LIMITS.maxObjectKeys) {
      throw new NFError('LimitError', 'Object property limit of ' + LIMITS.maxObjectKeys + ' reached', n.line, n.col);
    }
    obj.props.set(name, value);
  }
  binary(n, a, b) {
    const op = n.op;
    if (op === '==') return a === b;
    if (op === '!=') return a !== b;
    if (op === '+' && (typeof a === 'string' || typeof b === 'string')) {
      const joined = fmt(a) + fmt(b);
      if (joined.length > LIMITS.maxStringLength) throw new NFError('LimitError', 'String length limit of ' + LIMITS.maxStringLength + ' characters reached', n.line, n.col);
      return joined;
    }
    if (op === '<' || op === '>' || op === '<=' || op === '>=') {
      const ok = (typeof a === 'number' && typeof b === 'number') || (typeof a === 'string' && typeof b === 'string');
      if (!ok) throw new NFError('TypeError', "Cannot compare " + typeName(a) + " with " + typeName(b) + " using '" + op + "'", n.line, n.col);
      return op === '<' ? a < b : op === '>' ? a > b : op === '<=' ? a <= b : a >= b;
    }
    if (typeof a !== 'number' || typeof b !== 'number') {
      throw new NFError('TypeError', "Cannot apply '" + op + "' to " + typeName(a) + " and " + typeName(b), n.line, n.col);
    }
    let r;
    switch (op) {
      case '+': r = a + b; break;
      case '-': r = a - b; break;
      case '*': r = a * b; break;
      case '/':
        if (b === 0) throw new NFError('RuntimeError', 'Division by zero', n.line, n.col);
        r = a / b;
        break;
      case '%':
        if (b === 0) throw new NFError('RuntimeError', 'Remainder by zero', n.line, n.col);
        r = a % b;
        break;
      default: throw new NFError('InternalError', 'Unknown operator ' + op, n.line, n.col);
    }
    // Numbers are always finite: a result beyond the range of a number is an error, never Infinity or NaN.
    if (!isFinite(r)) throw new NFError('RuntimeError', "Number overflow: the result of '" + op + "' is too large", n.line, n.col);
    return r;
  }
  *call(n, env) {
    const f = yield* this.ev(n.callee, env);
    const args = [];
    for (const a of n.args) args.push(yield* this.ev(a, env));
    if (f instanceof NFFunction) {
      if (args.length !== f.params.length) {
        throw new NFError('ArgumentError', f.name + '() expects ' + f.params.length + ' argument(s) but got ' + args.length, n.line, n.col);
      }
      if (this.depth >= this.maxDepth) {
        throw new NFError('LimitError', 'Recursion limit of ' + this.maxDepth + ' calls reached', n.line, n.col);
      }
      const local = new Environment(f.closure);
      f.params.forEach((p, i) => local.vars.set(p, args[i]));
      const callerModule = this.curModule;
      this.curModule = f.module || callerModule;   // the function runs in the module that declared it
      this.depth++;
      let frame = null;
      if (this.debug) {
        local.tag = { kind: 'function', name: f.name };
        frame = this.pushFrame({ kind: 'function', name: f.name, file: this.curModule, root: local, env: local, line: f.line || n.line, col: f.col || n.col, callFile: callerModule, callLine: n.line, callCol: n.col });
        this.debug.trace('enter', { file: callerModule, line: n.line, text: f.name + '(' + args.map(brief).join(', ') + ')' });
      }
      try {
        yield* this.execList(f.body, local);
        if (frame) this.debug.trace('return', { file: this.curModule, line: frame.line, text: f.name + ' returned null' });
        return null;
      } catch (e) {
        if (e instanceof ReturnSignal) {
          if (frame) this.debug.trace('return', { file: this.curModule, line: frame.line, text: f.name + ' returned ' + brief(e.value) });
          return e.value;
        }
        if (e instanceof NFError) {
          if (!e.file) e.file = this.curModule;   // the innermost function frame decides which file the error is in
          if (frame) yield* this.errorPause(e);
          // record the call site; the error keeps its original line/column
          if (e.trace.length < 10) e.trace.push({ fn: f.name, line: n.line, col: n.col, file: callerModule }); else e.traceMore++;
        }
        throw e;
      } finally {
        if (frame) this.frames.pop();
        this.curModule = callerModule;
        this.depth--;
      }
    }
    if (f instanceof Builtin) {
      if (args.length < f.min || args.length > f.max) {
        throw new NFError('ArgumentError', f.name + '() expects ' + (f.min === f.max ? f.min : f.min + ' to ' + f.max) + ' argument(s) but got ' + args.length, n.line, n.col);
      }
      try { return f.fn(args, n); } catch (e) {
        if (e instanceof NFError) throw e;
        throw new NFError('RuntimeError', 'Built-in ' + f.name + '() failed: ' + String((e && e.message) || e), n.line, n.col);
      }
    }
    throw new NFError('TypeError', 'Cannot call a value of type ' + typeName(f), n.line, n.col);
  }
}

/* ---------- 6. Runner (shared by the Run button and the test suite) ---------- */
function diagText(err) {
  const where = err.line ? ' (' + (err.file ? err.file + ', ' : '') + 'line ' + err.line + ', column ' + (err.col || 1) + ')' : (err.file ? ' (' + err.file + ')' : '');
  return err.category + (err.kind !== err.category ? '/' + err.kind : '') + ': ' + err.message + where;
}
// NodeFlow errors pass through; a JavaScript stack overflow becomes a LimitError; anything else is an InternalError
// (a bug in NodeFlow itself, shown as a plain message and never as a raw stack trace).
function toNFError(e) {
  if (e instanceof NFError) return e;
  if (e instanceof RangeError && /call stack|too much recursion/i.test(e.message)) {
    return new NFError('LimitError', 'The JavaScript call stack was exhausted. Simplify the deeply nested code');
  }
  return new NFError('InternalError', String((e && e.message) || e));
}
// Runs a project: `files` maps path -> source text, `entry` is the file to start from.
function runProject(files, entry, opts = {}) {
  const t0 = performance.now();
  const res = { out: [], err: null, steps: 0, truncated: false, title: null, ms: 0 };
  let it = null;
  try {
    it = new Interpreter({ maxSteps: opts.maxSteps, files, entry });   // fresh interpreter: no state survives between runs
    drain(it.runEntry());
  } catch (e) {
    res.err = toNFError(e);
  }
  if (it) { res.out = it.out; res.steps = it.steps; res.truncated = it.truncated; res.title = it.title; }
  res.ms = performance.now() - t0;
  return res;
}
// A single program is a one-file project, so every run uses the same pipeline.
function runProgram(src, opts = {}) { return runProject({ 'main.nf': src }, 'main.nf', opts); }

/* ---------- 6b. Debugger: execution controller, inspector, breakpoint helpers (no DOM) ---------- */
// A DebugSession owns one Interpreter running ONE program, attached through `debug: session`. The interpreter is a
// generator that yields at statement boundaries; the session decides (breakpoint? step finished? pause requested?)
// whether to stay suspended, and otherwise keeps pulling steps, handing the browser back every few thousand steps.
const DEBUG_LIMITS = {
  maxTraceEvents: 500,   // execution trace is a ring buffer: older events are dropped
  sliceSteps: 2000,      // evaluation steps between chances for the browser to update and for Stop to be heard
  maxInspectDepth: 4,    // nesting levels shown when inspecting arrays and objects
  maxInspectItems: 30,   // elements or properties shown per array or object
  maxInspectVars: 100,   // variables shown per scope
  maxStringChars: 200,   // characters of a string value shown
};

// A safe, plain-data picture of a NodeFlow value for the inspector: no JavaScript objects, prototypes or functions
// leave the interpreter. Cycles are marked, and size and depth are capped.
function describeValue(v, depth, seen) {
  if (v === null) return { t: 'null', s: 'null' };
  if (typeof v === 'number') return { t: 'number', s: fmt(v) };
  if (typeof v === 'boolean') return { t: 'boolean', s: fmt(v) };
  if (typeof v === 'string') {
    const cut = v.length > DEBUG_LIMITS.maxStringChars;
    return { t: 'string', s: quote(cut ? v.slice(0, DEBUG_LIMITS.maxStringChars) : v) + (cut ? ' ... (' + v.length + ' characters)' : '') };
  }
  if (v instanceof NFFunction || v instanceof Builtin) return { t: 'function', s: '<function ' + v.name + '>' };
  const isArr = Array.isArray(v);
  if (isArr || v instanceof NFObject) {
    const size = isArr ? v.length : v.props.size;
    const label = (isArr ? 'array(' : 'object(') + size + ')';
    const t = isArr ? 'array' : 'object';
    if (seen.has(v)) return { t: 'circular', s: label + ' [circular reference]' };
    if (depth >= DEBUG_LIMITS.maxInspectDepth) return { t, s: label + ' ...', items: null, more: size > 0 };
    seen.add(v);
    const items = [];
    if (isArr) {
      for (let i = 0; i < v.length && items.length < DEBUG_LIMITS.maxInspectItems; i++) items.push({ k: String(i), v: describeValue(v[i], depth + 1, seen) });
    } else {
      for (const [k, x] of v.props) {
        if (items.length >= DEBUG_LIMITS.maxInspectItems) break;
        items.push({ k, v: describeValue(x, depth + 1, seen) });
      }
    }
    seen.delete(v);
    return { t, s: label, items, more: size > items.length };
  }
  return { t: 'unknown', s: '?' };
}

// ---- Breakpoint helpers
function collectStatementLines(stmts, out) {
  for (const s of stmts) {
    if (s.type === 'Import') continue;   // imports are linked before a module runs; they are not steps
    const node = s.type === 'Export' ? s.decl : s;
    out.add(node.line);
    if (node.type === 'If') {
      collectStatementLines(node.then, out);
      if (node.otherwise) collectStatementLines(node.otherwise, out);
    } else if (node.type === 'While' || node.type === 'For' || node.type === 'FunDecl') collectStatementLines(node.body, out);
  }
}
// Lines where a statement starts, i.e. where a breakpoint can actually fire. {ok:false} if the file does not parse.
function statementLines(src) {
  try {
    const prog = new Parser(new Lexer(src).tokenize()).parseProgram();
    const set = new Set();
    collectStatementLines(prog.body, set);
    return { ok: true, lines: Array.from(set).sort((a, b) => a - b) };
  } catch (e) { return { ok: false, lines: [] }; }
}
// Keep breakpoints attached to their code when a file is edited: lines after the edit move, deleted lines drop.
function shiftBreakpoints(lines, oldText, newText) {
  if (oldText === newText) return lines.slice();
  const a = oldText.split('\n'), b = newText.split('\n');
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  let s = 0;
  while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
  const newMid = b.length - p - s, delta = b.length - a.length;
  const out = [];
  for (const ln of lines) {
    if (ln <= p) out.push(ln);
    else if (ln > a.length - s) out.push(ln + delta);
    else if (ln - p <= newMid) out.push(ln);   // inside the edited region and the line still exists
  }
  return Array.from(new Set(out)).sort((x, y) => x - y);
}

class DebugSession {
  /* files: path -> source (copied: the session debugs this snapshot); entry: file to start from.
     opts: maxSteps, hasBreakpoint(file, line) (read live, so breakpoints can change while debugging), sliceSteps,
     schedule() -> Promise (how to hand the browser back; tests use a microtask), onChange(session), pauseOnError,
     traceStatements, maxTrace. */
  constructor(files, entry, opts) {
    const o = opts || {};
    this.files = Object.assign({}, files);
    this.entry = entry;
    this.maxSteps = o.maxSteps;
    this.hasBreakpoint = o.hasBreakpoint || (() => false);
    this.sliceEvery = o.sliceSteps || DEBUG_LIMITS.sliceSteps;
    this.schedule = o.schedule || (() => new Promise((r) => setTimeout(r, 0)));
    this.onChange = o.onChange || null;
    this.pauseOnError = o.pauseOnError !== false;
    this.traceStatements = o.traceStatements !== false;
    this.maxTrace = o.maxTrace || DEBUG_LIMITS.maxTraceEvents;
    this.state = 'idle';            // idle | running | paused | finished | failed | stopped
    this.mode = 'continue';         // how to run after a pause: continue | over | into | out
    this.refDepth = 0;              // call depth when a step started
    this.pauseRequested = false;
    this.skip = null;               // where we just resumed from; a DIFFERENT statement on that same line must not pause again
    this.pausedNode = null;
    this.pausedAt = null;           // {file, line, col, reason, error}
    this.error = null;              // the final NFError when state is 'failed'
    this.events = [];
    this.traceSeq = 0;
    this.traceDropped = 0;
    this.statements = 0;
    this.interp = null;
    this.gen = null;
    this.stopRequested = false;
    this.pausedClock = 0;
  }

  // ---- control
  start() {
    if (this.state !== 'idle') throw new Error('This debug session has already been started');
    this.interp = new Interpreter({ maxSteps: this.maxSteps, files: this.files, entry: this.entry, debug: this });
    this.gen = this.interp.runEntry();
    this.trace('start', { file: this.entry, line: 1, text: 'program started: ' + this.entry });
    return this.pump();
  }
  resume(mode) {   // mode: continue | over | into | out. Resolves when the program next stops or ends.
    if (this.state !== 'paused') return Promise.resolve();
    const frames = this.interp.frames, top = frames[frames.length - 1], at = this.pausedAt;
    this.mode = mode;
    this.refDepth = frames.length;
    this.skip = at.reason === 'error' || !top ? null : { file: at.file, line: at.line, frame: top.id, node: this.pausedNode };
    this.pausedAt = null;
    this.interp.t0 += Date.now() - this.pausedClock;   // time spent paused does not count towards the time limit
    return this.pump();
  }
  requestPause() { if (this.state === 'running') this.pauseRequested = true; }
  stop() {
    if (this.state === 'running') this.stopRequested = true;   // heard at the next slice boundary
    else if (this.state === 'paused') this.end('stopped');
  }
  get active() { return this.state === 'running' || this.state === 'paused'; }

  async pump() {
    this.setState('running');
    for (;;) {
      if (this.stopRequested) { this.end('stopped'); return; }
      let r;
      try { r = this.gen.next(); } catch (e) { this.fail(e); return; }
      if (r.done) { this.end('finished'); return; }
      const ev = r.value;
      if (ev.type === 'slice') {
        const t = Date.now();
        this.notify();                                  // the UI can show output produced so far
        await this.schedule();                          // the browser handles taps (Stop!) and repaints here
        this.interp.t0 += Date.now() - t;               // yielding is not running time
        continue;
      }
      this.pausedAt = { file: ev.file, line: ev.line, col: ev.col, reason: ev.reason, error: ev.error || null };
      this.pausedNode = ev.node || null;
      this.pausedClock = Date.now();
      this.pauseRequested = false;
      if (ev.reason !== 'error') this.trace(ev.reason === 'breakpoint' ? 'breakpoint' : 'pause', { file: ev.file, line: ev.line, text: ev.reason === 'breakpoint' ? 'breakpoint reached' : ev.reason === 'step' ? 'stepped' : 'paused' });
      this.setState('paused');
      return;
    }
  }
  fail(e) {
    this.error = toNFError(e);
    this.end('failed');
  }
  end(state) {
    this.pausedAt = null;
    if (this.gen) { try { this.gen.return(); } catch (e) { /* the generator is only closed to run its cleanup */ } }
    this.trace('end', { file: this.error && this.error.file, line: this.error && this.error.line, text: state === 'failed' ? 'failed: ' + this.error.message : state });
    this.setState(state);
  }
  setState(s) { this.state = s; this.notify(); }
  notify() { if (this.onChange) this.onChange(this); }

  // ---- decisions made at each statement (called by the interpreter, never ticks the step counter)
  shouldPause(frame, n, depth) {
    this.statements++;
    if (this.traceStatements) this.trace('stmt', { file: frame.file, line: n.line, text: n.type });
    const skip = this.skip;
    this.skip = null;
    // Two statements on one line pause once. The very same statement running again (the next loop iteration) is a new execution.
    if (skip && skip.node !== n && skip.file === frame.file && skip.line === n.line && skip.frame === frame.id) return null;
    let reason = null;
    if (this.hasBreakpoint(frame.file, n.line)) reason = 'breakpoint';
    else if (this.pauseRequested) reason = 'pause';
    else if (this.mode === 'into') reason = 'step';
    else if (this.mode === 'over' && depth <= this.refDepth) reason = 'step';
    else if (this.mode === 'out' && depth < this.refDepth) reason = 'step';
    if (reason) this.pauseRequested = false;
    return reason;
  }

  // ---- trace (bounded ring buffer)
  trace(kind, data) {
    if (kind === 'stmt' && !this.traceStatements) return;
    const d = data || {};
    this.events.push({ seq: ++this.traceSeq, kind, file: d.file || null, line: d.line || null, text: d.text || '', steps: this.interp ? this.interp.steps : 0 });
    if (this.events.length > this.maxTrace) { this.events.shift(); this.traceDropped++; }
  }
  getTrace() { return this.events.slice(); }
  clearTrace() { this.events = []; this.traceDropped = 0; }

  // ---- inspection. Variables are only available while paused, so a value is never shown after the program moved on.
  stack() {   // innermost frame first
    if (this.state === 'paused') return this.interp.stackSummary();
    return this.error && this.error.stackSummary ? this.error.stackSummary : [];
  }
  inspect(index) {   // scopes of one frame (0 = innermost): [{label, local, vars:[{name, value}]}], or null
    if (this.state !== 'paused') return null;
    const frames = this.interp.frames, f = frames[frames.length - 1 - index];
    if (!f) return null;
    const scopes = [];
    let e = f.env, outer = false;
    while (e && e !== this.interp.base) {
      const tag = e.tag;
      const label = !tag ? 'Block' : tag.kind === 'module' ? 'Module scope: ' + tag.file : tag.kind === 'function' ? 'Function ' + tag.name : 'Loop variable';
      const vars = [];
      for (const [name, value] of e.vars) {
        if (vars.length >= DEBUG_LIMITS.maxInspectVars) break;
        vars.push({ name, value: describeValue(value, 0, new Set()) });
      }
      scopes.push({ label, local: !outer, vars });
      if (e === f.root) outer = true;   // everything beyond the frame's own root scope is an outer scope
      e = e.parent;
    }
    return scopes;
  }
  output() { return this.interp ? this.interp.out : []; }
}

/* ---------- 6c. Run session: a normal Run that can be stopped ---------- */
// The same interpreter as runProject(), driven in slices of RUN_SLICE_STEPS steps. The first slice runs at once, so a short
// program finishes inside the tap that started it; a long one carries on between browser turns, which keeps the page
// responsive and lets Stop take effect. runProject() (used by tests and Help examples) is the all-at-once version.
const RUN_SLICE_STEPS = 2000;
class RunSession {
  constructor(files, entry, opts) {
    const o = opts || {};
    this.files = Object.assign({}, files);
    this.entry = entry;
    this.state = 'running';          // running | finished | failed | stopped
    this.error = null;
    this.busyMs = 0;                 // time spent actually running (not waiting for the browser)
    this.lastEnd = 0;
    this.interp = new Interpreter({ maxSteps: o.maxSteps, files: this.files, entry, sliceEvery: o.sliceSteps || RUN_SLICE_STEPS });
    this.gen = this.interp.runEntry();
  }
  // Runs until the next slice boundary or the end of the program. Returns the state; while it is 'running', call again later.
  advance() {
    if (this.state !== 'running') return this.state;
    const t = performance.now();
    if (this.lastEnd) this.interp.t0 += Date.now() - this.lastEnd;   // waiting between slices does not count towards the time limit
    try {
      if (this.gen.next().done) this.finish('finished');
    } catch (e) {
      this.error = toNFError(e);
      this.finish('failed');
    }
    this.busyMs += performance.now() - t;
    this.lastEnd = Date.now();
    return this.state;
  }
  stop() { if (this.state === 'running') this.finish('stopped'); }   // between slices the program is suspended, so this is always safe
  finish(state) {
    if (this.gen) { try { this.gen.return(); } catch (e) { /* closing the generator only runs its cleanup */ } }
    this.state = state;
  }
  output() { return this.interp.out; }
  get steps() { return this.interp.steps; }
  get truncated() { return this.interp.truncated; }
  get title() { return this.interp.title; }
}

/* ---------- 7. Examples ---------- */
const EXAMPLES = [
  { id: 'hello', title: 'Hello World', src:
'flow "Hello World"\n\nsay "Hello, NodeFlow!"\nsay "Think clearly. Build freely."\n' },
  { id: 'calc', title: 'Arithmetic calculator', src:
'flow "Arithmetic"\n\nlet a = 12\nlet b = 5\n\nsay "Sum: " + (a + b)\nsay "Difference: " + (a - b)\nsay "Product: " + a * b\nsay "Quotient: " + a / b\nsay "Remainder: " + a % b\nsay "Precedence: " + (2 + 3 * 4)\nsay "Parentheses: " + (2 + 3) * 4\nsay "Unary minus: " + -a\n' },
  { id: 'vars', title: 'Variables and strings', src:
'flow "Variables"\n\nlet name = "NodeFlow"\nlet version = 0.1\nlet ready = true\n\nsay "Welcome to " + name\nsay "Version " + version\nsay "Ready: " + ready\nsay "Name length: " + len(name)\nsay "Quote: \\"hello\\""\nsay "Column A\\tColumn B"\nsay "<b>tags stay literal</b>"\n' },
  { id: 'cond', title: 'Conditions', src:
'flow "Conditions"\n\nlet score = 75\n\nif score >= 90 {\n    say "Excellent"\n} else if score >= 50 and score < 90 {\n    say "Passed"\n} else {\n    say "Try again"\n}\n\nsay not (score == 75)\nsay score != 75 or score > 70\n' },
  { id: 'loops', title: 'Loops', src:
'flow "Loops"\n\nlet count = 0\nwhile count < 3 {\n    say "count is " + count\n    count = count + 1\n}\n\nlet total = 0\nlet n = 1\nwhile n <= 10 {\n    total = total + n\n    n = n + 1\n}\nsay "Sum of 1 to 10: " + total\n' },
  { id: 'funcs', title: 'Functions', src:
'flow "Functions"\n\nfun add(a, b) {\n    return a + b\n}\n\nfun factorial(n) {\n    if n <= 1 {\n        return 1\n    }\n    return n * factorial(n - 1)\n}\n\nfun isEven(n) {\n    return n % 2 == 0\n}\n\nsay add(4, 6)\nsay "10! = " + factorial(10)\nsay "7 is even: " + isEven(7)\n' },
  { id: 'guess', title: 'Number guessing logic', src:
'flow "Number guessing"\n\n// The secret is fixed, so no keyboard input is needed. The program\n// plays the guessing game for you with a binary search.\nlet secret = 37\nlet low = 1\nlet high = 100\nlet guesses = 0\n\nwhile low <= high {\n    let guess = floor((low + high) / 2)\n    guesses = guesses + 1\n    if guess == secret {\n        say "Found " + guess + " in " + guesses + " guesses"\n        break\n    } else if guess < secret {\n        say guess + " is too low"\n        low = guess + 1\n    } else {\n        say guess + " is too high"\n        high = guess - 1\n    }\n}\n' },
  { id: 'scores', title: 'Student score analyzer', src:
'flow "Score analyzer"\n\nlet scores = [72, 85, 91, 58, 66, 94]\nlet total = 0\nlet best = scores[0]\nlet worst = scores[0]\nlet passed = 0\n\nfor score in scores {\n    total = total + score\n    best = max(best, score)\n    worst = min(worst, score)\n    if score >= 60 {\n        passed = passed + 1\n    }\n}\n\nsay "Students: " + length(scores)\nsay "Average: " + round(total / length(scores), 1)\nsay "Highest: " + best\nsay "Lowest: " + worst\nsay "Passed: " + passed + " of " + length(scores)\n\nlet grades = []\nfor score in scores {\n    if score >= 90 {\n        push(grades, "A")\n    } else if score >= 80 {\n        push(grades, "B")\n    } else if score >= 70 {\n        push(grades, "C")\n    } else if score >= 60 {\n        push(grades, "D")\n    } else {\n        push(grades, "F")\n    }\n}\nsay "Grades: " + join(grades, ", ")\n' },
  { id: 'stats', title: 'Array statistics', src:
'flow "Array statistics"\n\nfun sum(values) {\n    let total = 0\n    for v in values {\n        total = total + v\n    }\n    return total\n}\n\n// Insertion sort on a copy, so the original array is not changed.\n// "j >= 0 and ..." never reads result[-1]: and stops at the first false.\nfun sorted(values) {\n    let result = []\n    for v in values {\n        push(result, v)\n    }\n    let i = 1\n    while i < length(result) {\n        let current = result[i]\n        let j = i - 1\n        while j >= 0 and result[j] > current {\n            result[j + 1] = result[j]\n            j = j - 1\n        }\n        result[j + 1] = current\n        i = i + 1\n    }\n    return result\n}\n\nfun median(values) {\n    let s = sorted(values)\n    let n = length(s)\n    let mid = floor(n / 2)\n    if n % 2 == 1 {\n        return s[mid]\n    }\n    return (s[mid - 1] + s[mid]) / 2\n}\n\nfun variance(values) {\n    let mean = sum(values) / length(values)\n    let squares = []\n    for v in values {\n        push(squares, pow(v - mean, 2))\n    }\n    return sum(squares) / length(values)\n}\n\nlet data = [4, 8, 15, 16, 23, 42]\nsay "Count: " + length(data)\nsay "Sum: " + sum(data)\nsay "Mean: " + sum(data) / length(data)\nsay "Median: " + median(data)\nsay "Sorted: " + str(sorted([5, 2, 9, 1]))\nsay "Std dev: " + round(sqrt(variance(data)), 3)\n' },
  { id: 'strings', title: 'String processing', src:
'flow "String processing"\n\nlet sentence = "  The quick brown fox jumps over the lazy dog  "\nlet clean = trim(sentence)\nlet words = split(clean, " ")\n\nsay "Words: " + length(words)\nsay "Upper: " + upper(clean)\nsay "Starts with The: " + startsWith(clean, "The")\nsay "Ends with dog: " + endsWith(clean, "dog")\nsay "Has \'fox\': " + contains(clean, "fox")\n\n// Strings cannot be indexed, so split a word into letters to change one.\nfun capitalize(word) {\n    if length(word) == 0 {\n        return word\n    }\n    let letters = split(word, "")\n    letters[0] = upper(letters[0])\n    return join(letters, "")\n}\n\nlet titled = []\nfor word in words {\n    push(titled, capitalize(word))\n}\nsay join(titled, " ")\nsay replace(clean, "the", "a")\nsay join(split("a,b,c", ","), "-")\n' },
  { id: 'records', title: 'Object-based student records', src:
'flow "Student records"\n\nfun makeStudent(name, scores) {\n    return {name: name, scores: scores, passed: false}\n}\n\nfun average(values) {\n    let total = 0\n    for v in values {\n        total = total + v\n    }\n    return total / length(values)\n}\n\nlet students = [\n    makeStudent("Ada", [92, 88, 95]),\n    makeStudent("Tunde", [55, 62, 48]),\n    makeStudent("Zainab", [78, 81, 69])\n]\n\n// The loop variable refers to the same object, so changing it updates the list.\nfor student in students {\n    student.average = round(average(student.scores), 1)\n    student.passed = student.average >= 60\n}\n\nfor student in students {\n    let status = "retake"\n    if student.passed {\n        status = "pass"\n    }\n    say student.name + ": " + student.average + " (" + status + ")"\n}\n\nlet best = students[0]\nfor student in students {\n    if student.average > best.average {\n        best = student\n    }\n}\nsay "Top student: " + best.name\nsay keys(best)\n' },
  { id: 'utils', title: 'Function-based utilities', src:
'flow "Utility functions"\n\nfun clamp(value, low, high) {\n    return max(low, min(high, value))\n}\n\nfun isEven(n) {\n    return n % 2 == 0\n}\n\nfun factorial(n) {\n    if n <= 1 {\n        return 1\n    }\n    return n * factorial(n - 1)\n}\n\nfun fibonacci(count) {\n    let result = []\n    let a = 0\n    let b = 1\n    while length(result) < count {\n        push(result, a)\n        let next = a + b\n        a = b\n        b = next\n    }\n    return result\n}\n\nfun range(start, stop) {\n    let result = []\n    let i = start\n    while i < stop {\n        push(result, i)\n        i = i + 1\n    }\n    return result\n}\n\nfun filterEven(values) {\n    let result = []\n    for v in values {\n        if isEven(v) {\n            push(result, v)\n        }\n    }\n    return result\n}\n\nsay clamp(15, 0, 10)\nsay clamp(-3, 0, 10)\nsay factorial(6)\nsay fibonacci(10)\nsay filterEven(range(1, 11))\nsay join(fibonacci(5), "+")\n' },
  { id: 'safe', title: 'Defensive programming (avoiding errors)', src:
'flow "Defensive programming"\n\n// NodeFlow has no try/catch: a runtime error ends the program.\n// So check values first and the error never happens.\n\nfun safeDivide(a, b) {\n    if b == 0 {\n        return null\n    }\n    return a / b\n}\n\nfun isDigits(text) {\n    if length(text) == 0 {\n        return false\n    }\n    for ch in split(text, "") {\n        if not contains("0123456789", ch) {\n            return false\n        }\n    }\n    return true\n}\n\nlet inputs = ["42", "abc", "", "7"]\nlet total = 0\nfor text in inputs {\n    if isDigits(text) {\n        total = total + toNumber(text)\n    } else {\n        say "Skipping invalid input: \'" + text + "\'"\n    }\n}\nsay "Total: " + total\n\nlet user = {name: "Ada"}\nif has(user, "email") {\n    say user.email\n} else {\n    say "No email on file"\n}\n\nlet items = []\nif length(items) > 0 {\n    say pop(items)\n} else {\n    say "Nothing to pop"\n}\n\nsay safeDivide(10, 0)\nsay safeDivide(10, 4)\nsay type(safeDivide(1, 0)) + " and " + type(safeDivide(1, 2))\n' },
  { id: 'arrays', title: 'Arrays', src:
'flow "Arrays"\n\nlet scores = [72, 85, 91]\nsay scores\nsay "First: " + scores[0]\nsay "Last: " + scores[length(scores) - 1]\n\nscores[0] = 100\npush(scores, 64)\nsay scores\nsay "Popped: " + pop(scores)\nsay "Length: " + length(scores)\n\nlet grid = [[1, 2], [3, 4]]\nsay grid[1][0]\n' },
  { id: 'stdlib', title: 'Standard library', src:
'flow "Standard library"\n\nsay upper("node") + lower("FLOW")\nsay "[" + trim("  padded  ") + "]"\nsay contains("NodeFlow", "Flow")\nsay length("hello")\n\nsay abs(-7.5)\nsay floor(2.9)\nsay ceil(2.1)\nsay round(3.14159, 2)\nsay min(4, 9)\nsay max(4, 9)\n' },
  { id: 'average', title: 'Average of scores', src:
'flow "Average of scores"\n\nfun average(values) {\n    if length(values) == 0 {\n        return 0\n    }\n    let total = 0\n    let i = 0\n    while i < length(values) {\n        total = total + values[i]\n        i = i + 1\n    }\n    return total / length(values)\n}\n\nlet scores = [72, 85, 91]\nsay "Scores: " + str(scores)\nsay "Average: " + average(scores)\nsay "Rounded: " + round(average(scores), 1)\n' },
  { id: 'objects', title: 'Objects, loops, break and continue', src:
'flow "Gradebook"\n\nlet classroom = {\n    name: "Year 1",\n    students: [\n        {name: "Emmanuel", score: 85, active: true},\n        {name: "Tunde", score: 40, active: false},\n        {name: "Ada", score: 92, active: true},\n        {name: "Zainab", score: 67, active: true}\n    ]\n}\n\nlet total = 0\nlet counted = 0\n\nfor student in classroom.students {\n    if not student.active {\n        say "Skipping " + student.name\n        continue\n    }\n    total = total + student.score\n    counted = counted + 1\n    if student.score >= 90 {\n        say "Top student found: " + student.name\n        break\n    }\n}\nsay "Counted " + counted + " active students"\nsay "Average so far: " + round(total / counted, 1)\n\nclassroom.students[2].score = 55\nlet summary = {title: classroom.name, passed: [], fields: keys(classroom)}\nfor student in classroom.students {\n    if student.score >= 50 {\n        push(summary.passed, student.name)\n    }\n}\nsay summary\n' },
  { id: 'debugdemo', title: 'Debugger practice (try breakpoints on lines 6 and 12)', src:
'flow "Debugger practice"\n\nfun average(values) {\n    let total = 0\n    for v in values {\n        total = total + v\n    }\n    return total / length(values)\n}\n\nfun describe(student) {\n    let avg = average(student.scores)\n    if avg >= 80 {\n        return student.name + ": pass"\n    }\n    return student.name + ": retake"\n}\n\nlet students = [\n    {name: "Ada", scores: [90, 85, 95]},\n    {name: "Tunde", scores: [60, 70, 65]}\n]\n\nlet report = []\nfor s in students {\n    push(report, describe(s))\n}\n\nfor line in report {\n    say line\n}\n' },
  { id: 'limit', title: 'Execution limit demo', src:
'flow "Runaway loop"\n\n// This loop never ends. The step limit stops it.\nwhile true {\n    say "loop"\n}\n' },
];

// What each example teaches and what it prints. The tests run every example and compare, so this text cannot drift from the real behaviour.
const EXAMPLE_INFO = {
  hello: { about: "Printing with say, strings, comments and a flow title.", out: ["Hello, NodeFlow!", "Think clearly. Build freely."] },
  calc: { about: "Arithmetic operators, parentheses, precedence and unary minus.", out: ["Sum: 17", "Difference: 7", "Product: 60", "Quotient: 2.4", "Remainder: 2", "Precedence: 14", "Parentheses: 20", "Unary minus: -12"] },
  vars: { about: "let, joining text, escape sequences, and length. HTML in text is printed literally.", out: ["Welcome to NodeFlow", "Version 0.1", "Ready: true", "Name length: 8", "Quote: \"hello\"", "Column A\tColumn B", "<b>tags stay literal</b>"] },
  cond: { about: "if / else if / else with and, or and not.", out: ["Passed", "false", "true"] },
  loops: { about: "while loops with a counter and a running total.", out: ["count is 0", "count is 1", "count is 2", "Sum of 1 to 10: 55"] },
  funcs: { about: "Functions, parameters, return values and recursion.", out: ["10", "10! = 3628800", "7 is even: false"] },
  guess: { about: "Number guessing logic: a binary-search player (no keyboard input) using while, break, floor and an else-if chain.", out: ["50 is too high", "25 is too low", "Found 37 in 3 guesses"] },
  scores: { about: "Student score analyzer: for loops over an array, max, min, round, push and join.", out: ["Students: 6", "Average: 77.7", "Highest: 94", "Lowest: 58", "Passed: 5 of 6", "Grades: C, B, A, F, D, A"] },
  stats: { about: "Array statistics: functions calling functions, a sort written in NodeFlow, short-circuit and, pow and sqrt.", out: ["Count: 6", "Sum: 108", "Mean: 18", "Median: 15.5", "Sorted: [1, 2, 5, 9]", "Std dev: 12.315"] },
  strings: { about: "String processing: trim, split, join, upper, startsWith, endsWith, contains and replace.", out: ["Words: 9", "Upper: THE QUICK BROWN FOX JUMPS OVER THE LAZY DOG", "Starts with The: true", "Ends with dog: true", "Has 'fox': true", "The Quick Brown Fox Jumps Over The Lazy Dog", "The quick brown fox jumps over a lazy dog", "a-b-c"] },
  records: { about: "Object-based student records: objects inside arrays, adding properties, shared references, keys.", out: ["Ada: 91.7 (pass)", "Tunde: 55 (retake)", "Zainab: 76 (pass)", "Top student: Ada", "[\"name\", \"scores\", \"passed\", \"average\"]"] },
  utils: { about: "A function-based utility library: clamp, recursion, building and filtering arrays.", out: ["10", "0", "720", "[0, 1, 1, 2, 3, 5, 8, 13, 21, 34]", "[2, 4, 6, 8, 10]", "0+1+1+2+3"] },
  safe: { about: "Avoiding runtime errors by checking first (has, length, type, toNumber, null results). NodeFlow has no try/catch.", out: ["Skipping invalid input: 'abc'", "Skipping invalid input: ''", "Total: 49", "No email on file", "Nothing to pop", "null", "2.5", "null and number"] },
  arrays: { about: "Array literals, indexing, assignment, push, pop and nested arrays.", out: ["[72, 85, 91]", "First: 72", "Last: 91", "[100, 85, 91, 64]", "Popped: 64", "Length: 3", "3"] },
  stdlib: { about: "A short tour of the string and number functions.", out: ["NODEflow", "[padded]", "true", "5", "7.5", "2", "3", "3.14", "4", "9"] },
  average: { about: "A function that averages an array, with str() and round().", out: ["Scores: [72, 85, 91]", "Average: 82.6666666667", "Rounded: 82.7"] },
  objects: { about: "Objects, nested data, for loops, break and continue together.", out: ["Skipping Tunde", "Top student found: Ada", "Counted 2 active students", "Average so far: 88.5", "{title: \"Year 1\", passed: [\"Emmanuel\", \"Ada\", \"Zainab\"], fields: [\"name\", \"students\"]}"] },
  debugdemo: { about: "Practice for the debugger: set breakpoints on lines 6 and 12, step into average(), and inspect student and total.", out: ["Ada: pass", "Tunde: retake"] },
  limit: { about: "An endless loop. The step limit stops it with a ResourceLimitError: this example is meant to fail.", err: 'ResourceLimitError' },
};
EXAMPLES.forEach((ex) => Object.assign(ex, EXAMPLE_INFO[ex.id]));

/* ---------- 7a. Help content: the standard library reference and the language guide ----------
   One table feeds the in-app Help (search, categories, runnable examples) and the tests, which run every example and
   compare it with its documented output, and check that every built-in function is documented and nothing else is. */
const HELP_CATS = ['Language syntax', 'Strings', 'Numbers', 'Arrays', 'Objects', 'Type conversion', 'Modules and debugging', 'About'];
const FN = (name, cats, text, args, returns, notes, example, out, aliases) => ({
  id: name, kind: 'function', name, cats, title: name, sig: name + '(' + args.map((a) => a[0]).join(', ') + ')', text: [text], args, returns, notes,
  example, out, aliases: aliases || [],
});
const TOPIC = (id, cat, title, text, example, out, extra) => Object.assign({
  id, kind: 'topic', name: id, cats: [cat], title, sig: title, text, args: [], returns: null, notes: [], example: example || null, out: out || null, aliases: [],
}, extra || {});

const HELP = [
  // ---------------- Language syntax
  TOPIC('structure', 'Language syntax', 'Program structure and comments', [
    'A program is a list of statements run from top to bottom. An optional first line, flow "Title", names the program (the title must be a string).',
    '// starts a comment that runs to the end of the line.',
    'A statement ends at the end of its line, so an expression does not carry on to the next line. It does carry on when the line ends with an operator, or when it is inside ( ), [ ], { } or the arguments of a call. Several statements may share one line.',
  ], 'flow "Structure"\n// comments run to the end of the line\nlet total = 1 +\n    2\nsay total\nsay (4\n    + 5)', ['3', '9']),
  TOPIC('variables', 'Language syntax', 'Variables and reassignment', [
    'let name = value creates a variable in the current scope. name = value changes an existing variable.',
    'Declaring the same name twice in one scope is a NameError, and so is assigning to a name that was never declared with let. Names use letters, digits and _, and cannot start with a digit.',
    'Reserved words (they cannot be names): flow let say if else while for in break continue fun return import export true false null and or not.',
  ], 'let count = 1\ncount = count + 1\nlet name = "Ada"\nsay name + " " + count', ['Ada 2']),
  TOPIC('numbers', 'Language syntax', 'Numbers and arithmetic', [
    'Numbers are 64-bit floating point. + - * / % are add, subtract, multiply, divide and remainder; the remainder takes the sign of the left side. Dividing or taking a remainder by zero is a RuntimeError. Unary minus works on numbers.',
    'Numbers print with up to 12 significant digits and no trailing zeros. Because they are floating point, 0.1 + 0.2 prints as 0.3 but is not equal to 0.3. Compare with a tolerance instead. A number is always finite: a literal or a result too large for a number (overflow) is an error, never Infinity or NaN.',
  ], 'say 7 / 2\nsay 7 % 3\nsay -7 % 3\nsay 0.1 + 0.2\nsay 0.1 + 0.2 == 0.3\nsay abs(0.1 + 0.2 - 0.3) < 0.000001', ['3.5', '1', '-1', '0.3', 'false', 'true']),
  TOPIC('precedence', 'Language syntax', 'Operator precedence', [
    'From the tightest binding to the loosest: calls, indexing and property access ( ) [ ] . then unary minus, then * / %, then + -, then < > <= >=, then == !=, then not, then and, then or.',
    'Binary operators group from the left, so 10 - 4 - 3 is (10 - 4) - 3. Parentheses always win. Note that not binds more loosely than comparison: not 1 < 2 means not (1 < 2).',
  ], 'say 10 - 4 - 3\nsay 2 + 3 * 4 - 1\nsay -2 * 3\nsay not 1 < 2 or 3 < 4\nsay 1 < 2 == true', ['3', '13', '-6', 'true', 'true']),
  TOPIC('strings', 'Language syntax', 'Strings', [
    'Write strings in double or single quotes on one line. Escapes: \\n \\t \\r \\\\ \\" \\\'. Any other escape is a LexicalError. Strings are immutable and cannot be indexed; use split to get the letters.',
    '+ joins text: if either side is a string, the other side is converted the way say would print it (numbers, true, false, null, arrays, objects). If neither side is a string, both must be numbers.',
    'Strings compare with < > <= >= against other strings, and == compares the text exactly.',
  ], 'let name = \'Ada\'\nsay "Hello, " + name + "!"\nsay "Line 1\\nLine 2"\nsay "Score: " + 95 + " " + true + " " + null\nsay "apple" < "banana"', ['Hello, Ada!', 'Line 1\nLine 2', 'Score: 95 true null', 'true']),
  TOPIC('logic', 'Language syntax', 'Comparisons, equality and logic', [
    '< > <= >= compare two numbers or two strings; mixing types is a TypeError. == and != never convert: 1 == "1" is false. Arrays, objects and functions are equal only if they are the very same value (identity), so [1] == [1] is false.',
    'Conditions and the operands of and, or and not must be real booleans: there is no "truthiness", so if 1 { } is a TypeError. and / or stop at the first answer (short-circuit) and always give true or false.',
  ], 'say 1 == "1"\nsay [1] == [1]\nlet a = [1]\nlet b = a\nsay a == b\nsay false and 1 / 0 > 0\nsay true or 1 / 0 > 0\nsay null == null', ['false', 'false', 'true', 'false', 'true', 'true']),
  TOPIC('conditions', 'Language syntax', 'Conditions: if, else if, else', [
    'if condition { ... } else if condition { ... } else { ... }. The braces are required and the opening { stays on the same line. Each block has its own scope.',
  ], 'let score = 75\nif score >= 90 {\n    say "A"\n} else if score >= 70 {\n    say "C or better"\n} else {\n    say "Keep going"\n}', ['C or better']),
  TOPIC('while', 'Language syntax', 'while loops', [
    'while condition { ... } repeats while the condition is true. Every pass counts towards the step limit, so a loop that never ends is stopped with a ResourceLimitError instead of freezing the browser.',
  ], 'let n = 3\nwhile n > 0 {\n    say n\n    n = n - 1\n}\nsay "liftoff"', ['3', '2', '1', 'liftoff']),
  TOPIC('for', 'Language syntax', 'for loops, break and continue', [
    'for name in array { ... } runs the block once for each element, in order (an empty array runs it zero times). The array is evaluated once and the loop walks a snapshot, so push inside the loop does not make it longer. The loop variable exists only inside the loop. Only arrays can be looped over: use keys(object) to loop over an object.',
    'break leaves the nearest loop and continue skips to its next pass, in both for and while. They are only allowed directly inside a loop (not in a function body, even one declared inside a loop).',
  ], 'for n in [1, 2, 3, 4, 5, 6] {\n    if n % 2 == 0 {\n        continue\n    }\n    if n > 4 {\n        break\n    }\n    say n\n}', ['1', '3']),
  TOPIC('functions', 'Language syntax', 'Functions', [
    'fun name(a, b) { ... } declares a function; return value gives a result, and a function that ends without return (or with a bare return) gives null. The number of arguments must match exactly: there are no default values.',
    'A function is a value and can be stored, passed and returned. It runs in the scope where it was declared, so it can read and change the variables around it (closures). A function exists from the moment its declaration runs, so declare it before calling it. Calls may nest up to 100 deep; deeper recursion is a ResourceLimitError.',
  ], 'fun add(a, b) {\n    return a + b\n}\nfun makeCounter() {\n    let count = 0\n    fun next() {\n        count = count + 1\n        return count\n    }\n    return next\n}\nsay add(2, 3)\nlet counter = makeCounter()\nsay counter()\nsay counter()', ['5', '1', '2']),
  TOPIC('arrays', 'Language syntax', 'Arrays and indexing', [
    '[1, "two", [3]] makes an array of any values. Indexes start at 0 and must be whole numbers from 0 to length - 1; there are no negative indexes, and reading or writing outside that range is an IndexError (use push to add). Arrays are mutable and shared: let b = a gives two names for one array, and a function that changes its argument changes the caller\'s array.',
  ], 'let scores = [72, 85, 91]\nscores[0] = 100\npush(scores, 64)\nsay scores\nsay scores[length(scores) - 1]\nlet copy = scores\ncopy[1] = 0\nsay scores[1]\nsay [[1, 2], [3, 4]][1][0]', ['[100, 85, 91, 64]', '64', '0', '3']),
  TOPIC('objects', 'Language syntax', 'Objects and property access', [
    '{name: "Ada", age: 20} makes an object. Keys are names (keywords are allowed) or strings, and a repeated key is a ParseError. Read with object.name or object["name"]; assign with object.name = value, which creates the property if it is new. Reading a missing property is a KeyError (check with has first). Using . on anything that is not an object is a TypeError.',
    'Objects are mutable and shared, exactly like arrays, and == compares them by identity. A { that starts an expression is an object; the { after if, while, for, else or a function header is always a block.',
  ], 'let student = {name: "Ada", scores: [90, 85]}\nstudent.age = 20\nstudent["city"] = "Lagos"\nsay student.name + " " + student.age\nsay student\nsay has(student, "email")\nsay keys(student)', ['Ada 20', '{name: "Ada", scores: [90, 85], age: 20, city: "Lagos"}', 'false', '["name", "scores", "age", "city"]']),
  TOPIC('scope', 'Language syntax', 'Scope and mutability', [
    'Every { } block, every function call and every for-loop variable gets its own scope that can see the scopes around it; an inner let hides an outer one without changing it. Each file (module) has its own top-level scope.',
    'Numbers, strings, booleans and null are copied when assigned or passed. Arrays and objects are shared references, so changing one through any name changes it everywhere it is visible.',
  ], 'let level = "module"\nfun show() {\n    let level = "function"\n    if true {\n        let level = "block"\n        say level\n    }\n    say level\n}\nshow()\nsay level', ['block', 'function', 'module']),
  TOPIC('errors', 'Language syntax', 'Errors and messages', [
    'There is no try/catch: an error ends the program, so check values first (has, length, type, toNumber on checked text). Every error shows a category, a message, the file, the line and the column, and lists the calls (or imports) it passed through.',
    'Categories: LexicalError (bad characters, strings, escapes, numbers), ParseError (invalid syntax), RuntimeError (kinds NameError, TypeError, ArgumentError, IndexError, KeyError, ImportError) and ResourceLimitError (a limit was reached). Messages follow fixed patterns, for example "Undefined variable \'x\'", "add() expects 2 argument(s) but got 1" and "upper() argument 1 must be a string but got number".',
  ], 'let items = [1, 2]\nsay items[5]', null, { err: { kind: 'IndexError', line: 2, col: 10 } }),
  TOPIC('limits', 'Language syntax', 'Limits', [
    'Every run is bounded: 200,000 evaluation steps (changeable in Settings), 5 seconds of running time, 100 nested calls, 1,000 nested expression evaluations, 100 levels of nesting in the source, 200,000 characters per file, 10,000 elements in an array, 10,000 properties in an object, 1,000,000 characters in a string, 2,000 lines of output, 50 modules and 50 files per project.',
    'When a limit is reached the program stops with a ResourceLimitError that names the limit. The limits live in one place, the LIMITS object at the top of script.js.',
    'Run works in short slices so the page stays responsive: a Stop button appears next to Run while a program is running, and it ends the program at once. Time spent waiting between slices does not count towards the 5 second limit.',
  ], 'fun forever(n) {\n    return forever(n + 1)\n}\nsay forever(0)', null, { err: { kind: 'LimitError', msg: 'Recursion limit' } }),

  // ---------------- Standard library
  FN('length', ['Strings', 'Arrays'], 'Number of characters in a string, or number of elements in an array.', [['value', 'a string or an array']], 'a number',
    ['Characters are UTF-16 units, so an emoji counts as 2.', 'length("") and length([]) are 0.', 'Any other type is a TypeError. len is the older name for this function.'],
    'say length("NodeFlow")\nsay length([4, 5, 6])\nsay length("")', ['8', '3', '0'], ['len']),
  FN('upper', ['Strings'], 'The text in upper case.', [['text', 'a string']], 'a new string', ['upper("") is "". Strings only.'], 'say upper("node flow")', ['NODE FLOW']),
  FN('lower', ['Strings'], 'The text in lower case.', [['text', 'a string']], 'a new string', ['lower("") is "". Strings only.'], 'say lower("NodeFLOW")', ['nodeflow']),
  FN('trim', ['Strings'], 'The text without spaces, tabs and line breaks at both ends.', [['text', 'a string']], 'a new string', ['A string of only spaces becomes "". Strings only.'],
    'say "[" + trim("  hi  ") + "]"', ['[hi]']),
  FN('contains', ['Strings'], 'Whether one string occurs inside another.', [['text', 'the string to search in'], ['search', 'the string to look for']], 'true or false',
    ['Case-sensitive. An empty search is always found. Both arguments must be strings; arrays are not supported.'],
    'say contains("NodeFlow", "Flow")\nsay contains("NodeFlow", "flow")', ['true', 'false']),
  FN('startsWith', ['Strings'], 'Whether a string begins with a prefix.', [['text', 'a string'], ['prefix', 'a string']], 'true or false',
    ['Case-sensitive. An empty prefix is always true.'], 'say startsWith("NodeFlow", "Node")\nsay startsWith("NodeFlow", "flow")', ['true', 'false']),
  FN('endsWith', ['Strings'], 'Whether a string ends with a suffix.', [['text', 'a string'], ['suffix', 'a string']], 'true or false',
    ['Case-sensitive. An empty suffix is always true.'], 'say endsWith("report.nf", ".nf")\nsay endsWith("report.nf", ".js")', ['true', 'false']),
  FN('replace', ['Strings'], 'Replaces every occurrence of one string with another.', [['text', 'a string'], ['search', 'a non-empty string'], ['replacement', 'a string']], 'a new string',
    ['Case-sensitive and plain text: "." and "$" have no special meaning.', 'An empty search is an ArgumentError. A result longer than 1,000,000 characters is a ResourceLimitError.'],
    'say replace("a-b-c", "-", "+")\nsay replace("banana", "an", "")', ['a+b+c', 'ba']),
  FN('split', ['Strings', 'Arrays'], 'Cuts a string into an array of pieces at each separator.', [['text', 'a string'], ['separator', 'a string']], 'an array of strings',
    ['An empty separator gives one piece per character. split("", ",") is [""] and split("", "") is []. More than 10,000 pieces is a ResourceLimitError.'],
    'say split("a,b,c", ",")\nsay split("abc", "")', ['["a", "b", "c"]', '["a", "b", "c"]']),
  FN('join', ['Strings', 'Arrays'], 'Joins the elements of an array into one string with a separator between them.', [['array', 'an array of strings, numbers, booleans or null'], ['separator', 'a string']], 'a string',
    ['Elements are written the way say would print them. A nested array, object or function is a TypeError. join([], ",") is "".'],
    'say join(["a", "b", "c"], "-")\nsay join([1, 2, 3], ", ")', ['a-b-c', '1, 2, 3']),
  FN('toString', ['Type conversion', 'Strings'], 'Any value as text, exactly as say prints it.', [['value', 'any value']], 'a string',
    ['Strings inside arrays and objects are shown in quotes. str is the older name for this function.'],
    'say toString(42) + "!"\nsay toString([1, "a"])\nsay toString(null)', ['42!', '[1, "a"]', 'null'], ['str']),
  FN('abs', ['Numbers'], 'The distance of a number from zero.', [['number', 'a number']], 'a number', ['Numbers only.'], 'say abs(-7.5)\nsay abs(3)', ['7.5', '3']),
  FN('floor', ['Numbers'], 'The largest whole number that is not above the value.', [['number', 'a number']], 'a whole number', ['floor(-2.1) is -3 (towards smaller numbers).'],
    'say floor(2.9)\nsay floor(-2.1)', ['2', '-3']),
  FN('ceil', ['Numbers'], 'The smallest whole number that is not below the value.', [['number', 'a number']], 'a whole number', ['ceil(-2.9) is -2 (towards larger numbers).'],
    'say ceil(2.1)\nsay ceil(-2.9)', ['3', '-2']),
  FN('round', ['Numbers'], 'Rounds a number to a whole number or to a number of decimal places.', [['number', 'a number'], ['digits', 'optional: decimal places, a whole number from 0 to 15 (default 0)']], 'a number',
    ['Halves round away from zero: 2.5 gives 3 and -2.5 gives -3. Invalid digits are an ArgumentError.'], 'say round(2.5)\nsay round(-2.5)\nsay round(3.14159, 2)', ['3', '-3', '3.14']),
  FN('min', ['Numbers'], 'The smaller of two numbers.', [['a', 'a number'], ['b', 'a number']], 'a number', ['Exactly two numbers; use a loop for more.'], 'say min(4, 9)\nsay min(-1, -5)', ['4', '-5']),
  FN('max', ['Numbers'], 'The larger of two numbers.', [['a', 'a number'], ['b', 'a number']], 'a number', ['Exactly two numbers; use a loop for more.'], 'say max(4, 9)\nsay max(2.5, 2)', ['9', '2.5']),
  FN('sqrt', ['Numbers'], 'The square root of a number.', [['number', 'a number that is 0 or more']], 'a number', ['A negative number is an ArgumentError.'], 'say sqrt(144)\nsay round(sqrt(2), 4)', ['12', '1.4142']),
  FN('pow', ['Numbers'], 'A number raised to a power.', [['base', 'a number'], ['exponent', 'a number']], 'a number',
    ['pow(0, 0) is 1. A result that is not a finite number is an ArgumentError, for example pow(10, 400), pow(0, -1) or pow(-8, 0.5).'], 'say pow(2, 10)\nsay pow(9, 0.5)\nsay pow(2, -2)', ['1024', '3', '0.25']),
  FN('push', ['Arrays'], 'Adds a value to the end of an array, in place.', [['array', 'an array'], ['value', 'any value']], 'the new length of the array',
    ['The array itself changes (arrays are shared). An array can hold at most 10,000 elements.'], 'let a = [1]\nsay push(a, 2)\nsay a', ['2', '[1, 2]']),
  FN('pop', ['Arrays'], 'Removes the last element of an array and returns it.', [['array', 'an array']], 'the removed value', ['Popping an empty array is an IndexError, so check length first.'],
    'let a = [1, 2, 3]\nsay pop(a)\nsay a', ['3', '[1, 2]']),
  FN('keys', ['Objects'], 'The names of an object\'s properties, in the order they were added.', [['object', 'an object']], 'an array of strings', ['keys({}) is [].'],
    'say keys({b: 1, a: 2})\nsay keys({})', ['["b", "a"]', '[]']),
  FN('has', ['Objects'], 'Whether an object has a property with that name.', [['object', 'an object'], ['key', 'a string']], 'true or false', ['Use it before reading a property that might be missing.'],
    'let o = {name: "Ada"}\nsay has(o, "name")\nsay has(o, "age")', ['true', 'false']),
  FN('type', ['Type conversion'], 'The name of a value\'s type.', [['value', 'any value']], 'one of "number", "string", "boolean", "null", "array", "object", "function"',
    ['Built-in and user-defined functions are both "function".'], 'say type(1)\nsay type("a")\nsay type(true)\nsay type(null)\nsay type([])\nsay type({})\nsay type(length)', ['number', 'string', 'boolean', 'null', 'array', 'object', 'function']),
  FN('toNumber', ['Type conversion', 'Numbers'], 'Converts text to a number.', [['value', 'a number or a string of decimal digits']], 'a number',
    ['A number is returned unchanged. Text may have a sign, a fraction and an exponent, and surrounding spaces are ignored: "42", " 3.5 ", "-2", ".5", "1e3".', 'Anything else is an ArgumentError, including "", "abc", "1,5", "0x10", booleans, null, arrays and objects. num is the older name for this function.'],
    'say toNumber("42") + 1\nsay toNumber(" 3.5 ")\nsay toNumber("1e3")', ['43', '3.5', '1000'], ['num']),

  // ---------------- Modules and debugging
  TOPIC('modules', 'Modules and debugging', 'Imports and exports', [
    'export fun name(...) { ... } and export let name = value publish a name from a file; import { a, b } from "path.nf" brings names in. Both belong at the top level of a file. Paths are relative to the importing file ("../x.nf" goes up a folder, a leading / starts at the project root), must end in .nf, and cannot leave the project.',
    'A module runs once, before the file that imports it. Each module has its own scope; importers receive the value an export had when its module finished (numbers and strings are copies, arrays, objects and functions are shared). A missing module or name, a repeated export or import name, and a circular import are errors that name the file and line.',
  ], null, ['49', '6.28318'], { files: { 'math.nf': 'export fun square(n) {\n    return n * n\n}\nexport let TAU = 6.28318', 'main.nf': 'import { square, TAU } from "math.nf"\nsay square(7)\nsay TAU' }, main: 'main.nf' }),
  TOPIC('projects', 'Modules and debugging', 'Projects and files', [
    'A project is a name, up to 50 .nf files (folders such as lib/tools.nf are allowed) and one main file, which Run starts. Files opens the explorer: tap a file to edit it; Rename, Delete, Set as main and Run file act on the selected file. Edits in every file are kept while you switch, and changed files are marked unsaved.',
    'Save keeps the project in this browser (IndexedDB, or localStorage if that is missing) and asks before overwriting a project of the same name; your working copy is also autosaved. Project, then Export project file, downloads one .json file with every source file, and Import reads it back after validating it. Download saves only the open file. Browser storage can be cleared by the browser, so keep an exported copy of anything important.',
  ]),
  TOPIC('debugger', 'Modules and debugging', 'The debugger', [
    'Debug runs the main file under the debugger with the same interpreter as Run. Tap a line number to set or remove a breakpoint (it moves to the next line that holds a statement). Continue runs to the next breakpoint, Pause stops a running program, Step over runs the current statement without stopping inside calls, Step into stops inside a called function, Step out runs until the function returns, Stop ends the program and Restart begins again.',
    'While paused, Variables shows the real values (local scopes, then outer scopes) of the frame chosen in Stack; Trace lists the last 500 events; Breakpoints lists every breakpoint. On an error the debugger pauses on it so you can inspect the failing code, then reports it. The code is read-only while a session runs. Debugging uses the same limits as Run.',
  ]),

  // ---------------- About
  TOPIC('start', 'About', 'Getting started', [
    'NodeFlow runs entirely in this page: no install, no account and no network. Write a program in the editor, tap Run, and read the result under Output. Tap Debug to step through a program, Files to work with several files, Save to keep the project in this browser, and Project, then Export project file, to make a backup.',
    'Your work is autosaved as you type, but a browser can clear its storage, so export a copy of anything important. Help has a reference for the language and every built-in function, and each example can be run in place or added to your project.',
  ], 'flow "My first program"\nlet name = "NodeFlow"\nsay "Hello, " + name + "!"\nfor n in [1, 2, 3] {\n    say n * n\n}', ['Hello, NodeFlow!', '1', '4', '9']),
  TOPIC('install', 'About', 'Installing NodeFlow and using it offline', [
    'NodeFlow can be installed like an app: it gets its own icon and opens full screen. Installing needs the page to be served over HTTPS (or from localhost). Android: open the browser menu and tap Install app (or Add to Home screen). Windows, Mac and Linux: use the install icon in the address bar of Chrome or Edge. iPhone and iPad: in Safari tap Share, then Add to Home Screen. When your browser offers it, an Install button also appears at the top of NodeFlow; if you dismiss it, it stays away for 14 days.',
    'After the first visit over HTTPS, NodeFlow keeps its own files in an offline cache and starts without a network. It never needs the network to run programs. Your projects and working copy stay in the browser\'s own storage either way: installing, updating and clearing the offline cache never touch them.',
    'When a new version has been published and downloaded, an Update button appears at the top; tapping it saves your working copy and reloads. On localhost the offline cache is off so that edits show at once (add ?pwa=1 to the address to test it); adding ?pwa=0 removes the offline cache. An installed app is not a downloaded program file: it is this same web page, kept on your device by the browser.',
  ]),
  TOPIC('release', 'About', 'Release status: NodeFlow 1.0', [
    'NodeFlow 1.0 is the first stable release of the language and this editor. It has been checked in three ways: the built-in test suite (Run Tests) exercises the real lexer, parser, interpreter, module loader, project storage layer, debugger controller and Run controller; seeded randomised tests compare thousands of generated programs with independent calculations and with themselves under the debugger; and the project owner has used it on an Android phone.',
    'The installable app and offline start (version 1.0.1) were tested with simulated service-worker and install events and still need checking on real devices. Not verified: browsers and devices other than that Android phone (for example iPhone Safari, Firefox and desktop browsers), assistive technology such as screen readers, and very low-memory devices. No formal security audit has been carried out.',
    'Known limitations: there is no try/catch, no sort, no string indexing, no import renaming and no negative array indexes; there is no file or network access; code is read-only while a program runs or is being debugged; undo history is lost when you switch files; imports are not rewritten when a file is renamed; open NodeFlow in one tab at a time.',
  ]),
  TOPIC('quirks', 'About', 'Language notes: things that may surprise you', [
    'Numbers print with 12 significant digits but compare exactly, so 0.1 + 0.2 prints 0.3 yet 0.1 + 0.2 == 0.3 is false. Recommended practice: compare with abs(a - b) < 0.000001.',
    '+ joins text when either side is a string ("a" + 1 is "a1") but 1 + true is a TypeError. There is no truthiness: conditions and and / or / not need real booleans. == never converts types, and arrays and objects compare by identity.',
    'Numbers cannot overflow into Infinity: a result that is too large is a RuntimeError. Imports run before the file that imports them, but functions only exist once their declaration has run. A statement ends at the end of its line. The older names len, str and num still work as aliases of length, toString and toNumber. toNumber is stricter than num was in version 0.8: hexadecimal and binary text such as "0x10" is now an error.',
  ]),
];
const HELP_TEXT = new Map();   // lower-case search text per entry, built once
function helpHaystack(e) {
  if (!HELP_TEXT.has(e.id)) {
    HELP_TEXT.set(e.id, [e.name, e.title, e.sig, e.aliases.join(' '), e.cats.join(' '), e.text.join(' '), e.args.map((a) => a.join(' ')).join(' '), e.returns || '', e.notes.join(' ')].join(' ').toLowerCase());
  }
  return HELP_TEXT.get(e.id);
}
// Entries matching every word of the query (and the category, unless it is All); an exact name match comes first.
function helpSearch(query, cat) {
  const q = String(query || '').trim().toLowerCase();
  const words = q.split(/\s+/).filter(Boolean);
  const found = HELP.filter((e) => (!cat || cat === 'All' || e.cats.indexOf(cat) !== -1) && words.every((w) => helpHaystack(e).indexOf(w) !== -1));
  const rank = (e) => (q && (e.name.toLowerCase() === q || e.aliases.indexOf(q) !== -1) ? 0 : 1);
  return found.map((e, i) => [rank(e), i, e]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[2]);
}

/* ---------- 7b. Projects: paths, validation, file operations, storage (no DOM, so the tests can run it) ---------- */
const PROJECT_FORMAT = 'nodeflow-project', PROJECT_VERSION = 1;
const SEGMENT_RE = /^[A-Za-z0-9_][A-Za-z0-9_.\-]*$/;           // one path segment; cannot start with '.' or '-'
const PROJECT_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9 _.\-]{0,39}$/;

function dirOf(path) { const i = path.lastIndexOf('/'); return i < 0 ? '' : path.slice(0, i); }

// Resolve a path against a folder of the project ('' is the project root). A leading '/' means "from the root".
// '.' and '..' are normalised; going above the root is refused. Returns {path} or {error}.
function resolvePath(spec, baseDir) {
  if (typeof spec !== 'string' || spec === '') return { error: 'the path is empty' };
  if (/[\\\u0000-\u001f]/.test(spec)) return { error: 'the path contains invalid characters' };
  const parts = spec.charAt(0) === '/' || !baseDir ? [] : baseDir.split('/');
  for (const seg of spec.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (!parts.length) return { error: 'the path escapes the project folder' };
      parts.pop();
      continue;
    }
    if (!SEGMENT_RE.test(seg)) return { error: "'" + seg.slice(0, 30) + "' is not a valid file or folder name" };
    parts.push(seg);
  }
  const path = parts.join('/');
  if (!/\.nf$/.test(path)) return { error: 'module files must end in .nf' };
  if (path.length > LIMITS.maxPathLength || parts.length > LIMITS.maxPathDepth) return { error: 'the path is too long or too deeply nested' };
  return { path };
}
// What the user types for a new or renamed file: ".nf" is added when missing. Returns {path} or {error}.
function cleanFileName(input) {
  let s = String(input == null ? '' : input).trim();
  if (s === '') return { error: 'Enter a file name' };
  if (!/\.nf$/.test(s)) s += '.nf';
  const r = resolvePath(s, '');
  return r.error ? { error: r.error.charAt(0).toUpperCase() + r.error.slice(1) } : r;
}
function validateProjectName(name) {
  const n = String(name == null ? '' : name);
  if (n !== n.trim() || !PROJECT_NAME_RE.test(n)) return 'Project names use letters, numbers, spaces, _ - . (1 to 40 characters, starting with a letter or number)';
  return null;
}

// ---- Portable format: one JSON document holding the metadata and every file.
function serializeProject(p) {
  return {
    format: PROJECT_FORMAT, version: PROJECT_VERSION, app: 'NodeFlow ' + NF_VERSION,
    name: p.name, main: p.main || null,
    files: Object.keys(p.files).sort().map((path) => ({ path, content: p.files[path] })),
  };
}
// Never trust imported or stored data: returns {ok:true, project:{name, main, files}} or {ok:false, error}.
function validateProjectData(data) {
  const bad = (error) => ({ ok: false, error });
  if (!data || typeof data !== 'object' || Array.isArray(data)) return bad('The data is not a project');
  if (data.format !== PROJECT_FORMAT) return bad('This is not a NodeFlow project file');
  if (data.version !== PROJECT_VERSION) return bad('Unsupported project version: ' + String(data.version).slice(0, 20));
  const nameErr = typeof data.name === 'string' ? validateProjectName(data.name) : 'The project name is missing';
  if (nameErr) return bad(nameErr);
  if (!Array.isArray(data.files)) return bad('The file list is missing');
  if (data.files.length > LIMITS.maxProjectFiles) return bad('The project has more than ' + LIMITS.maxProjectFiles + ' files');
  const files = {};
  let total = 0;
  for (const f of data.files) {
    if (!f || typeof f !== 'object' || typeof f.path !== 'string' || typeof f.content !== 'string') return bad('A file entry is malformed');
    const r = resolvePath(f.path, '');
    if (r.error || r.path !== f.path) return bad("Invalid file path '" + f.path.slice(0, 40) + "'");
    if (hasOwn(files, f.path)) return bad("Duplicate file '" + f.path + "'");
    if (f.content.length > LIMITS.maxSourceChars) return bad("File '" + f.path + "' is too large");
    total += f.content.length;
    if (total > LIMITS.maxProjectChars) return bad('The project is too large');
    files[f.path] = f.content;
  }
  if (data.main !== null && data.main !== undefined && (typeof data.main !== 'string' || !hasOwn(files, data.main))) {
    return bad('The main file is not one of the project files');
  }
  return { ok: true, project: { name: data.name, main: data.main || null, files } };
}
function exportProjectText(p) { return JSON.stringify(serializeProject(p), null, 2); }
function parseProjectText(text) {
  if (typeof text !== 'string' || text.length > 2000000) return { ok: false, error: 'The file is too large' };
  let data;
  try { data = JSON.parse(text); } catch (e) { return { ok: false, error: 'The file is not valid JSON' }; }
  return validateProjectData(data);
}

// ---- Dirty tracking: a small hash of the project's saved form.
function hashText(s) { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(16); }
function hashProject(p) { return hashText(JSON.stringify(serializeProject(p))); }

// ---- File operations on a project object {name, files, main, active, exampleOf}. Each returns {ok:true} or {error}.
function projAddFile(p, path, content) {
  if (hasOwn(p.files, path)) return { error: "A file named '" + path + "' already exists" };
  if (Object.keys(p.files).length >= LIMITS.maxProjectFiles) return { error: 'A project can hold at most ' + LIMITS.maxProjectFiles + ' files' };
  p.files[path] = content || '';
  if (!p.main) p.main = path;
  p.active = path;
  return { ok: true };
}
function projRenameFile(p, from, to) {
  if (!hasOwn(p.files, from)) return { error: "There is no file '" + from + "'" };
  if (from === to) return { ok: true };
  if (hasOwn(p.files, to)) return { error: "A file named '" + to + "' already exists" };
  p.files[to] = p.files[from];
  delete p.files[from];
  if (p.main === from) p.main = to;
  if (p.active === from) p.active = to;
  if (p.exampleOf && hasOwn(p.exampleOf, from)) { p.exampleOf[to] = p.exampleOf[from]; delete p.exampleOf[from]; }
  if (p.breakpoints && hasOwn(p.breakpoints, from)) { p.breakpoints[to] = p.breakpoints[from]; delete p.breakpoints[from]; }
  return { ok: true };
}
function projDeleteFile(p, path) {
  if (!hasOwn(p.files, path)) return { error: "There is no file '" + path + "'" };
  delete p.files[path];
  if (p.exampleOf) delete p.exampleOf[path];
  if (p.breakpoints) delete p.breakpoints[path];
  if (p.main === path) p.main = null;   // the project then has no main file until the user picks one
  if (p.active === path) p.active = Object.keys(p.files).sort()[0] || null;
  return { ok: true };
}
function projSetMain(p, path) {
  if (!hasOwn(p.files, path)) return { error: "There is no file '" + path + "'" };
  p.main = path;
  return { ok: true };
}
function uniquePath(p, wanted) {
  if (!hasOwn(p.files, wanted)) return wanted;
  const base = wanted.replace(/\.nf$/, '');
  for (let i = 2; i < 100; i++) if (!hasOwn(p.files, base + '-' + i + '.nf')) return base + '-' + i + '.nf';
  return base + '-' + Date.now() + '.nf';
}

// ---- Sample project (opened from Examples)
const PROJECT_SAMPLES = [
  { id: 'modules', title: 'Modules: main.nf, math.nf and lib/greet.nf', name: 'Modules Demo', main: 'main.nf', files: {
    'main.nf': 'flow "Modules demo"\n\nimport { square, average, PI_ISH } from "math.nf"\nimport { greet, lucky } from "lib/greet.nf"\n\nsay greet("NodeFlow")\nsay "Lucky number: " + lucky()\nsay "5 squared is " + square(5)\nsay "Average: " + average([72, 85, 91])\nsay "Circle area (r=2): " + round(PI_ISH * square(2), 2)\n',
    'math.nf': '// math.nf: shared helpers. Only names marked export can be imported.\nexport let PI_ISH = 3.14159\n\nexport fun square(n) {\n    return n * n\n}\n\nexport fun average(values) {\n    let total = 0\n    for v in values {\n        total = total + v\n    }\n    return total / length(values)\n}\n',
    'lib/greet.nf': '// lib/greet.nf: import paths are relative to the importing file ("../" goes up one folder)\nimport { square } from "../math.nf"\n\nexport fun greet(name) {\n    return "Hello, " + name + "!"\n}\n\nexport fun lucky() {\n    return square(7)\n}\n',
  } },
];

// ---- Storage. Three interchangeable backends behind one small interface: getAll(), put(name, data), delete(name).
class MemoryBackend {   // tests, and the last-resort fallback (lost when the page closes)
  constructor() { this.kind = 'memory'; this.m = new Map(); }
  async getAll() { return Array.from(this.m.values(), (v) => JSON.parse(v)); }
  async put(name, data) { this.m.set(name, JSON.stringify(data)); }
  async delete(name) { this.m.delete(name); }
}
class LocalStorageBackend {   // fallback when IndexedDB is unavailable
  constructor(storage, key) {
    this.kind = 'localstorage';
    this.storage = storage;
    this.key = key || 'nf.projects';
  }
  read() {
    try {
      const v = JSON.parse(this.storage.getItem(this.key) || '{}');
      return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
    } catch (e) { return {}; }
  }
  write(map) {
    try { this.storage.setItem(this.key, JSON.stringify(map)); } catch (e) { throw new Error('browser storage is full or blocked'); }
  }
  async getAll() { const m = this.read(); return Object.keys(m).map((k) => m[k]); }
  async put(name, data) { const m = this.read(); m[name] = data; this.write(m); }
  async delete(name) { const m = this.read(); delete m[name]; this.write(m); }
}
class IndexedDBBackend {   // preferred: larger quota, one record per project
  constructor(db) { this.kind = 'indexeddb'; this.db = db; }
  static open() {
    return new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') { reject(new Error('IndexedDB is not available')); return; }
      let req;
      try { req = indexedDB.open('nodeflow', 1); } catch (e) { reject(e); return; }
      req.onupgradeneeded = () => { req.result.createObjectStore('projects', { keyPath: 'name' }); };
      req.onsuccess = () => resolve(new IndexedDBBackend(req.result));
      req.onerror = () => reject(req.error || new Error('IndexedDB could not be opened'));
      req.onblocked = () => reject(new Error('IndexedDB is blocked'));
    });
  }
  tx(mode, fn) {
    return new Promise((resolve, reject) => {
      let result;
      try {
        const t = this.db.transaction('projects', mode);
        result = fn(t.objectStore('projects'));
        t.oncomplete = () => resolve(result && result.result);
        t.onerror = () => reject(t.error || new Error('storage error'));
        t.onabort = () => reject(t.error || new Error('storage was interrupted'));
      } catch (e) { reject(e); }
    });
  }
  getAll() { return this.tx('readonly', (s) => s.getAll()); }
  put(name, data) { return this.tx('readwrite', (s) => s.put(data)); }
  delete(name) { return this.tx('readwrite', (s) => s.delete(name)); }
}
async function openBackend() {
  try { return await IndexedDBBackend.open(); } catch (e) { /* fall through */ }
  try {
    localStorage.setItem('nf.probe', '1');
    localStorage.removeItem('nf.probe');
    return new LocalStorageBackend(localStorage);
  } catch (e) { /* fall through */ }
  return new MemoryBackend();
}
class ProjectStore {
  constructor(backend) { this.backend = backend; }
  get persistent() { return this.backend.kind !== 'memory'; }
  async list() {   // damaged records are skipped, never trusted
    const out = [];
    for (const d of await this.backend.getAll()) {
      const v = validateProjectData(d);
      if (v.ok) out.push({ name: v.project.name, files: Object.keys(v.project.files).length, t: (d && d.t) || 0 });
    }
    return out.sort((a, b) => b.t - a.t);
  }
  async exists(name) { return (await this.backend.getAll()).some((d) => d && d.name === name); }
  async load(name) {
    const d = (await this.backend.getAll()).find((x) => x && x.name === name);
    if (!d) throw new Error("No saved project named '" + name + "'");
    const v = validateProjectData(d);
    if (!v.ok) throw new Error('The saved project is damaged: ' + v.error);
    return v.project;
  }
  async save(project) {
    const data = serializeProject(project);
    data.t = Date.now();
    await this.backend.put(project.name, data);
  }
  async remove(name) { await this.backend.delete(name); }
}

/* ---------- 7c. Editor helpers (pure functions, so the tests can exercise them) ---------- */
const LH = 22, PAD = 12;       // editor line height and top padding in px (must match style.css)
const HIGHLIGHT_MAX = 50000;   // above this many characters the editor shows plain text: colouring every keystroke would lag a phone
function esc(s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
const HL_RE = /(\/\/[^\n]*)|("(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?)|(\b\d+(?:\.\d+)?\b)|([A-Za-z_]\w*)|([\s\S])/g;
// HTML for the colour layer behind the editor. Every piece of source text goes through esc(), so program text can never inject markup.
function highlight(src) {
  if (src.length > HIGHLIGHT_MAX) return esc(src) + '\n';
  let out = '';
  src.replace(HL_RE, (m, com, str, num, word) => {
    if (com) out += '<span class="tk-c">' + esc(com) + '</span>';
    else if (str) out += '<span class="tk-s">' + esc(str) + '</span>';
    else if (num) out += '<span class="tk-n">' + num + '</span>';
    else if (word) {
      if (word === 'true' || word === 'false' || word === 'null') out += '<span class="tk-l">' + word + '</span>';
      else if (KEYWORDS.has(word)) out += '<span class="tk-k">' + word + '</span>';
      else out += word;
    } else out += esc(m);
    return '';
  });
  return out + '\n';
}
// Enter key: keep the current line's indentation, add 4 spaces after "{", and split "{|}" onto three lines.
// Returns the text to insert and where the caret goes afterwards (null: just after the inserted text).
function enterEdit(v, s, en) {
  const ls = s === 0 ? 0 : v.lastIndexOf('\n', s - 1) + 1;
  const indent = (v.slice(ls, s).match(/^[ \t]*/) || [''])[0];
  let insert = '\n' + indent, caret = null;
  if (v[s - 1] === '{') {
    insert += '    ';
    if (v[en] === '}') { caret = s + insert.length; insert += '\n' + indent; }
  }
  return { insert, caret };
}
// Shift+Tab: remove up to 4 spaces of indentation from the caret's line. Returns {from, to, caret} or null.
function dedentEdit(v, s) {
  const ls = s === 0 ? 0 : v.lastIndexOf('\n', s - 1) + 1;
  const m = v.slice(ls).match(/^ {1,4}/);
  return m ? { from: ls, to: ls + m[0].length, caret: Math.max(ls, s - m[0].length) } : null;
}
// Which 1-based line a tap at screen height y in the gutter hits, or null when it is below the last line.
function lineFromY(y, boxTop, scrollTop, lineCount) {
  const line = Math.floor((y - boxTop + scrollTop - PAD) / LH) + 1;
  return line >= 1 && line <= lineCount ? line : null;
}
function caretLine(v, pos) { return v.slice(0, pos).split('\n').length; }

/* ---------- 7d. Installation helpers (pure functions, so the tests can exercise them) ---------- */
const INSTALL_SNOOZE_DAYS = 14;                       // after the user dismisses the install prompt, do not offer it again for this long
const KEY_INSTALL_DISMISSED = 'nf.installDismissed';  // when the install prompt was last dismissed (a timestamp)
// Should the Install button be visible? Only if the browser has offered an install prompt, NodeFlow is not already
// installed or running as an app, and the user has not dismissed the prompt recently. Nothing else ever shows the button.
function installOffer(s) {
  if (!s.hasPrompt || s.standalone || s.installed) return false;
  if (s.dismissedAt && s.now - s.dismissedAt < INSTALL_SNOOZE_DAYS * 86400000) return false;
  return true;
}
// What to do with the service worker on this page load:
//   'register'    set up the offline cache
//   'unregister'  the address ends with ?pwa=0: remove the offline cache (a way out if anything ever looks stale)
//   'development' on localhost the offline cache is OFF so that edits show up at once; add ?pwa=1 to test it there
//   'unsupported' | 'insecure'  the browser cannot or will not run service workers here (for example file://)
function serviceWorkerPlan(env) {
  if (!env.hasSW) return 'unsupported';
  const search = env.search || '';
  if (/[?&]pwa=0(&|$)/.test(search)) return 'unregister';
  if (!env.secure) return 'insecure';
  const local = ['localhost', '127.0.0.1', '[::1]', '::1'].indexOf(env.hostname) !== -1;
  if (local && !/[?&]pwa=1(&|$)/.test(search)) return 'development';
  return 'register';
}
// Only caches that NodeFlow created (names starting nodeflow-v) may ever be deleted.
function isNodeFlowCache(name) { return typeof name === 'string' && name.indexOf('nodeflow-v') === 0; }
// Short manual installation steps for the browser described by a user-agent string.
function installInstructions(ua, touchPoints) {
  const u = String(ua || ''), touch = Number(touchPoints) || 0;
  if (/iPhone|iPad|iPod/.test(u) || (/Macintosh/.test(u) && touch > 1)) {
    return { title: 'iPhone or iPad (Safari)', steps: ['Open NodeFlow in Safari.', 'Tap the Share button.', 'Choose Add to Home Screen, then tap Add.'], note: 'Other browsers on iOS cannot install web apps; use Safari.' };
  }
  if (/Android/.test(u) && /Firefox\//.test(u)) {
    return { title: 'Android (Firefox)', steps: ['Open the Firefox menu.', 'Tap Install.', 'Confirm.'] };
  }
  if (/Android/.test(u)) {
    return { title: 'Android (Chrome, Edge, Samsung Internet and similar)', steps: ['Open NodeFlow in the browser (the page must be served over HTTPS).', 'Open the browser menu (the three dots).', 'Tap Install app, or Add to Home screen.', 'Confirm. NodeFlow gets its own icon and opens full screen.'] };
  }
  if (/Edg\//.test(u)) {
    return { title: 'Windows, Mac or Linux (Microsoft Edge)', steps: ['Open NodeFlow in Edge (the page must be served over HTTPS).', 'Click the install icon at the right end of the address bar, or open the menu (three dots), then Apps, then Install this site as an app.', 'Confirm.'] };
  }
  if (/Firefox\//.test(u)) {
    return { title: 'Desktop Firefox', steps: ['Desktop Firefox cannot install web apps.', 'NodeFlow still works in a normal tab, and offline after the first visit.', 'To install it as an app, open the same address in Chrome or Edge.'] };
  }
  if (/Chrome\/|Chromium\//.test(u)) {
    return { title: 'Windows, Mac or Linux (Chrome and other Chromium browsers)', steps: ['Open NodeFlow in the browser (the page must be served over HTTPS).', 'Click the install icon at the right end of the address bar, or open the menu (three dots), then Cast, save and share (or Save and share), then Install page as app.', 'Confirm.'] };
  }
  if (/Safari\//.test(u)) {
    return { title: 'Mac (Safari 17 or later)', steps: ['Open NodeFlow in Safari.', 'Choose File, then Add to Dock.', 'Confirm.'] };
  }
  return { title: 'Other browsers', steps: ['Look for Install, Install app or Add to Home screen in the browser menu.', 'If there is none, this browser cannot install web apps. NodeFlow still works in a normal tab.'] };
}

/* ---------- 8. Test suite (runs the real lexer, parser and interpreter) ---------- */
// Each case gets a fresh Interpreter through runProgram(); nothing touches the editor or saved files.
const TEST_MAX_STEPS = 20000;   // small budget so the runaway-loop tests finish quickly
const T_FN_ADD = 'fun add(a, b) {\n    return a + b\n}\n\n';

// Expected-output case. `out` is the list of lines `say` must print.
const pass = (id, name, src, out) => ({ id, name, category: 'A. Language', src, out });
// Expected-error case. `err` may hold category, kind, stage, line, col ('any' = must exist), msg, trace.
const fail = (id, name, category, src, err) => ({ id, name, category, src, err });
const B = 'B. Error detection', C = 'C. Recursion and limits', D = 'D. Repeated runs';

// A small seeded random number generator, so every "random" test is the same on every run and every device.
function seededRandom(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

const TESTS = [
  pass('A01', 'Basic output', 'say "Hello, NodeFlow!"', ['Hello, NodeFlow!']),
  pass('A02', 'Operator precedence', 'say 2 + 3 * 4', ['14']),
  pass('A03', 'Parentheses', 'say (2 + 3) * 4', ['20']),
  pass('A04', 'Variable assignment', 'let total = 10\ntotal = total + 5\nsay total', ['15']),
  pass('A05', 'if / else', 'let score = 75\n\nif score >= 50 {\n    say "Passed"\n} else {\n    say "Failed"\n}', ['Passed']),
  pass('A06', 'while loop', 'let i = 0\n\nwhile i < 3 {\n    say i\n    i = i + 1\n}', ['0', '1', '2']),
  pass('A07', 'Function with return', T_FN_ADD + 'say add(4, 6)', ['10']),
  pass('A08', 'Function-local variables',
    'fun calculate(price, quantity) {\n    let total = price * quantity\n    return total\n}\n\nsay calculate(250, 4)\nsay calculate(150, 3)', ['1000', '450']),
  pass('A09', 'Repeated function calls', 'fun square(n) {\n    return n * n\n}\n\nsay square(3)\nsay square(5)', ['9', '25']),
  pass('A10', 'String joining and escapes', 'say "a" + 1 + true + null\nsay "Q: \\"hi\\""', ['a1truenull', 'Q: "hi"']),
  pass('A11', 'and/or short-circuit', 'say false and (1 / 0 > 1)\nsay true or (1 / 0 > 1)', ['false', 'true']),
  pass('A12', 'Number formatting and remainder', 'say 0.1 + 0.2\nsay 10 / 4\nsay 7 % 3\nsay -7 % 3', ['0.3', '2.5', '1', '-1']),
  pass('A13', 'Block scope and closures',
    'let x = 1\nif true {\n    let x = 2\n    say x\n}\nsay x\nfun outer() {\n    let n = 10\n    fun inner() {\n        return n + 1\n    }\n    return inner()\n}\nsay outer()', ['2', '1', '11']),
  pass('A14', 'Comments only (empty program)', '// nothing to do\n', []),
  pass('A15', 'flow title', 'flow "Title"\nsay 1', ['1']),
  pass('A16', 'Bare return gives null', 'fun f() {\n    return\n}\nsay f()', ['null']),

  fail('B01', 'Unexpected character', B, 'let a = 1\nsay a @ 2', { category: 'LexicalError', stage: 'lexer', line: 2, col: 7 }),
  fail('B02', 'Unterminated string', B, 'say "hello', { category: 'LexicalError', line: 1, col: 5 }),
  fail('B03', 'Invalid escape sequence', B, 'say "a\\qb"', { category: 'LexicalError', line: 1, col: 7 }),
  fail('B04', 'Invalid numeric literal', B, 'say 12abc', { category: 'LexicalError', line: 1, col: 5 }),
  fail('B05', 'Invalid let', B, 'let = 10', { category: 'ParseError', stage: 'parser', line: 1, col: 5 }),
  fail('B06', 'Missing closing parenthesis', B, 'say (2 + 3', { category: 'ParseError', line: 1, col: 11 }),
  fail('B07', 'Missing closing brace (function)', B, 'fun f() {\n    say 1\n', { category: 'ParseError', line: 1, col: 9 }),
  fail('B08', 'Missing closing brace (else)', B, 'if true {\n    say 1\n} else {\n    say 2\n', { category: 'ParseError', line: 3, col: 8 }),
  fail('B09', 'Missing assignment value', B, 'let x =', { category: 'ParseError', line: 1, col: 8 }),
  fail('B10', 'while without block', B, 'while true say 1', { category: 'ParseError', line: 1, col: 12 }),
  fail('B11', 'Missing comma in parameters', B, 'fun f(a b) {\n}', { category: 'ParseError', line: 1, col: 9 }),
  fail('B12', 'return outside function', B, 'return 1', { category: 'ParseError', line: 1, col: 1 }),
  fail('B13', 'else without if', B, 'else {\n}', { category: 'ParseError', line: 1, col: 1 }),
  fail('B14', 'Expression with no effect', B, '5', { category: 'ParseError', line: 1, col: 1 }),
  fail('B15', 'Undefined variable', B, 'say unknownValue', { category: 'RuntimeError', kind: 'NameError', stage: 'runtime', line: 1, col: 5, msg: 'unknownValue' }),
  fail('B16', 'Assignment to undeclared variable', B, 'y = 1', { category: 'RuntimeError', kind: 'NameError', line: 1, col: 1 }),
  fail('B17', 'Duplicate declaration', B, 'let a = 1\nlet a = 2', { category: 'RuntimeError', kind: 'NameError', line: 2, col: 1 }),
  fail('B18', 'Wrong argument count', B, T_FN_ADD + 'say add(1)', { category: 'RuntimeError', kind: 'ArgumentError', line: 5, col: 8 }),
  fail('B19', 'Division by zero', B, 'say 10 / 0', { category: 'RuntimeError', line: 1, col: 8, msg: 'Division by zero' }),
  fail('B20', 'Remainder by zero', B, 'say 5 % 0', { category: 'RuntimeError', line: 1, col: 7, msg: 'Remainder by zero' }),
  fail('B21', 'Unsupported operand types', B, 'say 1 + true', { category: 'RuntimeError', kind: 'TypeError', line: 1, col: 7 }),
  fail('B22', 'Non-boolean condition', B, 'if 1 {\n}', { category: 'RuntimeError', kind: 'TypeError', line: 1, col: 4 }),
  fail('B23', 'Calling a non-function', B, 'let x = 1\nx()', { category: 'RuntimeError', kind: 'TypeError', line: 2, col: 2 }),
  fail('B24', 'Location kept through a call', B, 'fun f() {\n    say missing\n}\nf()', { category: 'RuntimeError', line: 2, col: 9, trace: true }),

  pass('C01', 'Valid recursion (factorial)', 'fun fact(n) {\n    if n <= 1 {\n        return 1\n    }\n    return n * fact(n - 1)\n}\nsay fact(5)', ['120']),
  fail('C02', 'Infinite recursion', C, 'fun recurse() {\n    return recurse()\n}\n\nsay recurse()', { category: 'ResourceLimitError', kind: 'LimitError', stage: 'runtime', line: 2, col: 19, msg: 'Recursion limit', trace: true }),
  fail('C03', 'Infinite loop', C, 'while true {\n    say "loop"\n}', { category: 'ResourceLimitError', line: 'any', msg: 'step limit' }),
  fail('C04', 'Loop iterations use the step budget', C, 'let i = 0\nwhile i < 100000 {\n    i = i + 1\n}', { category: 'ResourceLimitError', msg: 'step limit' }),
  fail('C05', 'Deeply nested parentheses', C, 'say ' + '('.repeat(5000) + '1' + ')'.repeat(5000), { category: 'ResourceLimitError', stage: 'parser', line: 1 }),
  fail('C06', 'Deeply nested unary minus', C, 'say ' + '-'.repeat(5000) + '1', { category: 'ResourceLimitError', stage: 'parser', line: 1 }),
  fail('C07', 'Deeply nested blocks', C, 'if true { '.repeat(200) + 'say 1' + ' }'.repeat(200), { category: 'ResourceLimitError', stage: 'parser' }),
  fail('C08', 'Very long expression chain', C, 'say 1' + '+1'.repeat(3000), { category: 'ResourceLimitError', stage: 'runtime', line: 1 }),
  fail('C09', 'Oversized source', C, 'say 1\n'.repeat(40000), { category: 'ResourceLimitError', stage: 'lexer', line: 1, col: 1 }),
  { id: 'C10', name: 'Stop interrupts a normal Run', category: C, async acheck() {
    const run = new RunSession({ 'main.nf': 'while true {\n    let x = 1\n}' }, 'main.nf', { maxSteps: 1000000, sliceSteps: 100 });
    let slices = 0;
    while (run.advance() === 'running' && ++slices < 3) await Promise.resolve();
    run.stop();
    const it = run.interp;
    const ok = run.state === 'stopped' && it.steps < 5000 && it.depth === 0 && it.evalDepth === 0 && run.advance() === 'stopped';
    return { pass: ok, expected: 'stopped after a few slices, nothing left running', actual: run.state + ' after ' + it.steps + ' steps' };
  } },
  { id: 'C11', name: 'State isolation between runs', category: C, check() {
    const a = runProgram('let secret = 42\nsay secret', { maxSteps: TEST_MAX_STEPS });
    const b = runProgram('say secret', { maxSteps: TEST_MAX_STEPS });
    const ok = !a.err && a.out.join() === '42' && !!b.err && b.err.kind === 'NameError';
    return { pass: ok, expected: 'run 1 prints 42; run 2 fails with NameError', actual: 'run 1: ' + (a.err ? diagText(a.err) : a.out.join()) + '; run 2: ' + (b.err ? diagText(b.err) : 'no error') };
  } },

  { id: 'D01', name: 'Repeated suite runs are consistent', category: D, check() {
    const sig = () => JSON.stringify(runCore());
    const first = sig(), second = sig(), third = sig();
    return { pass: first === second && second === third, expected: 'three identical result lists', actual: first === second && second === third ? 'identical' : 'results differ between runs' };
  } },
  { id: 'D02', name: 'Editor, working copy and project are untouched', category: D, check() {
    const editor = () => el.ta.value;
    const draft = () => { try { return localStorage.getItem(KEY_WORKSPACE); } catch (e) { return null; } };
    const proj = () => (typeof project !== 'undefined' && project ? hashProject(project) : '');
    const e0 = editor(), d0 = draft(), p0 = proj();
    runCore();
    const ok = editor() === e0 && draft() === d0 && proj() === p0;
    return { pass: ok, expected: 'editor text, saved working copy and project unchanged', actual: ok ? 'unchanged' : 'changed' };
  } },
  { id: 'D03', name: 'Valid run after a failed run', category: D, check() {
    const bad = runProgram('let = 10', { maxSteps: TEST_MAX_STEPS });
    const good = runProgram('say 7', { maxSteps: TEST_MAX_STEPS });
    const again = runProgram('say 7', { maxSteps: TEST_MAX_STEPS });
    const ok = !!bad.err && !good.err && good.out.join() === '7' && again.out.join() === '7';
    return { pass: ok, expected: 'invalid run errors; two later runs each print exactly 7', actual: 'invalid: ' + (bad.err ? bad.err.category : 'no error') + '; valid: ' + good.out.join() + ' / ' + again.out.join() };
  } },
  { id: 'D04', name: 'Runtime errors do not break later runs', category: D, check() {
    const e1 = runProgram('say missing', { maxSteps: TEST_MAX_STEPS });
    const e2 = runProgram('let a = [1]\nsay a[5]', { maxSteps: TEST_MAX_STEPS });
    const good = runProgram('let a = [1, 2]\npush(a, 3)\nsay a', { maxSteps: TEST_MAX_STEPS });
    const ok = !!e1.err && !!e2.err && e2.err.kind === 'IndexError' && !good.err && good.out.join() === '[1, 2, 3]';
    return { pass: ok, expected: 'two runtime errors, then a clean run printing [1, 2, 3]', actual: (e1.err ? e1.err.kind : 'no error') + ', ' + (e2.err ? e2.err.kind : 'no error') + ', then ' + (good.err ? diagText(good.err) : good.out.join()) };
  } },

  // ---- E. Arrays and standard library (v0.5)
  ...[
    ['E01', 'Empty array', 'let empty = []\nsay empty\nsay length(empty)', ['[]', '0']],
    ['E02', 'Array of numbers', 'let scores = [72, 85, 91]\nsay scores', ['[72, 85, 91]']],
    ['E03', 'Mixed types and expressions', 'let x = 3\nsay [x * 2, x + 1, "a" + x, true, null]', ['[6, 4, "a3", true, null]']],
    ['E04', 'Read first element', 'let scores = [72, 85, 91]\nsay scores[0]', ['72']],
    ['E05', 'Read last element', 'let scores = [72, 85, 91]\nsay scores[2]\nsay scores[length(scores) - 1]', ['91', '91']],
    ['E06', 'Assign to an index', 'let scores = [72, 85, 91]\nscores[0] = 100\nsay scores', ['[100, 85, 91]']],
    ['E07', 'Element in arithmetic', 'let scores = [72, 85, 91]\nsay scores[0] + scores[1] * 2', ['242']],
    ['E08', 'length of strings and arrays', 'say length([72, 85, 91])\nsay length("hello")\nsay len([1, 2])', ['3', '5', '2']],
    ['E09', 'push returns the new length', 'let a = [1]\nsay push(a, 2)\npush(a, 3)\nsay length(a)\nsay a', ['2', '3', '[1, 2, 3]']],
    ['E10', 'pop returns the last value', 'let a = [1, 2, 3]\nsay pop(a)\nsay length(a)\nsay a', ['3', '2', '[1, 2]']],
    ['E11', 'Nested arrays', 'let g = [[1, 2], [3, 4]]\nsay g[1][0]\ng[0][1] = 20\nsay g', ['3', '[[1, 20], [3, 4]]']],
    ['E12', 'Multi-line literal, trailing comma', 'let a = [\n    1,\n    2,\n]\nsay length(a)', ['2']],
    ['E13', 'Strings quoted inside arrays', 'say ["a\\"b", "x"]\nsay "x" + [1, "y"]', ['["a\\"b", "x"]', 'x[1, "y"]']],
    ['E14', 'Assignment shares the array', 'let a = [1]\nlet b = a\nb[0] = 9\nsay a[0]', ['9']],
    ['E15', 'Function mutation is visible to the caller', 'fun addOne(list) {\n    push(list, 1)\n}\nlet a = []\naddOne(a)\naddOne(a)\nsay length(a)', ['2']],
    ['E16', 'Array passed to a function (sum)', 'fun sum(items) {\n    let total = 0\n    let i = 0\n    while i < length(items) {\n        total = total + items[i]\n        i = i + 1\n    }\n    return total\n}\nsay sum([1, 2, 3, 4])', ['10']],
    ['E17', '== compares arrays by identity', 'let a = [1]\nlet b = [1]\nsay a == b\nsay a == a\nsay a != b', ['false', 'true', 'true']],
    ['E18', 'Elements evaluate left to right', 'fun t(x) {\n    say x\n    return x\n}\nlet a = [t(1), t(2), t(3)]\nsay length(a)', ['1', '2', '3', '3']],
    ['E19', 'Index assignment order: index, then value', 'fun t(x) {\n    say x\n    return x\n}\nlet a = [0, 0]\na[t(1)] = t(7)\nsay a', ['1', '7', '[0, 7]']],
    ['E20', 'upper, lower, trim, contains', 'say upper("Hello")\nsay lower("Hello")\nsay "[" + trim("  hi  ") + "]"\nsay contains("NodeFlow", "Flow")\nsay contains("NodeFlow", "flow")\nsay contains("abc", "")', ['HELLO', 'hello', '[hi]', 'true', 'false', 'true']],
    ['E21', 'floor, ceil, round, min, max, abs', 'say floor(2.7)\nsay floor(-2.1)\nsay ceil(2.1)\nsay ceil(-2.9)\nsay round(2.5)\nsay round(-2.5)\nsay round(3.14159, 2)\nsay round(1.005, 2)\nsay min(3, 7)\nsay max(3, 7)\nsay abs(-5)\nsay abs(5)', ['2', '-3', '3', '-2', '3', '-3', '3.14', '1.01', '3', '7', '5', '5']],
    ['E22', 'str and num', 'say str([1, 2]) + "!"\nsay num("3.5") + 1\nsay length(str(12345))', ['[1, 2]!', '4.5', '5']],
    ['E23', 'Index a literal', 'say [10, 20][1]', ['20']],
    ['E24', 'Builtins are values', 'say length', ['<function length>']],
  ].map(([id, name, src, out]) => ({ id, name, category: 'E. Arrays and standard library', src, out })),

  ...[
    ['E30', 'Read past the end', 'let s = [1, 2, 3]\nsay s[3]', { kind: 'IndexError', line: 2, col: 6 }],
    ['E31', 'Negative index', 'let s = [1, 2, 3]\nsay s[-1]', { kind: 'IndexError', line: 2, col: 6 }],
    ['E32', 'Fractional index', 'let s = [1, 2]\nsay s[1.5]', { kind: 'IndexError', line: 2, col: 6 }],
    ['E33', 'String as index', 'let s = [1, 2]\nsay s["a"]', { kind: 'TypeError', line: 2, col: 6 }],
    ['E34', 'Indexing a number', 'let n = 5\nsay n[0]', { kind: 'TypeError', line: 2, col: 6 }],
    ['E35', 'Write past the end', 'let s = [1]\ns[1] = 5', { kind: 'IndexError', line: 2, col: 2 }],
    ['E36', 'Read from an empty array', 'let e = []\nsay e[0]', { kind: 'IndexError', line: 2, col: 6, msg: 'empty' }],
    ['E37', 'pop on an empty array', 'say pop([])', { kind: 'IndexError', line: 1, col: 8 }],
    ['E38', 'Missing closing bracket', 'let a = [1, 2', { category: 'ParseError', line: 1, col: 14 }],
    ['E39', 'Missing comma', 'let a = [1 2]', { category: 'ParseError', line: 1, col: 12 }],
    ['E40', 'Missing closing bracket in index', 'let a = [1]\nsay a[0', { category: 'ParseError', line: 2, col: 8 }],
    ['E41', 'Arrays have no properties', 'let a = [1]\nsay a.length', { kind: 'TypeError', line: 2, col: 6 }],
    ['E42', 'Browser globals are not defined', 'say window', { kind: 'NameError', line: 1, col: 5 }],
    ['E43', 'document is not defined', 'say document', { kind: 'NameError', line: 1, col: 5 }],
    ['E44', 'JS object names are not defined', 'say constructor', { kind: 'NameError', line: 1, col: 5 }],
  ].map(([id, name, src, err]) => fail(id, name, 'E. Arrays and standard library', src, Object.assign({ category: 'RuntimeError' }, err))),

  // Invalid built-in calls: [call, kind, column of the "("]
  ...[
    ['upper(5)', 'TypeError', 10], ['lower(true)', 'TypeError', 10], ['trim(null)', 'TypeError', 9],
    ['length(5)', 'TypeError', 11], ['push(5, 1)', 'TypeError', 9], ['pop(5)', 'TypeError', 8],
    ['abs("x")', 'TypeError', 8], ['floor("x")', 'TypeError', 10], ['ceil([])', 'TypeError', 9],
    ['min(1, "a")', 'TypeError', 8], ['max("a", 2)', 'TypeError', 8],
    ['contains(1, "a")', 'TypeError', 13], ['contains("a", 1)', 'TypeError', 13],
    ['round(1.5, "x")', 'TypeError', 10], ['round(1.5, 1.5)', 'ArgumentError', 10], ['round(1.5, 99)', 'ArgumentError', 10],
    ['max(1)', 'ArgumentError', 8], ['round()', 'ArgumentError', 10], ['pop()', 'ArgumentError', 8],
    ['upper("a", "b")', 'ArgumentError', 10], ['num("abc")', 'ArgumentError', 8], ['num([])', 'ArgumentError', 8],
  ].map(([call, kind, col], i) => fail('E' + (50 + i), 'Invalid built-in call: ' + call, 'E. Arrays and standard library', 'say ' + call, { category: 'RuntimeError', kind, line: 1, col })),

  Object.assign(fail('E80', 'Array literal over the size limit', 'E. Arrays and standard library', 'let a = [' + '0,'.repeat(10001) + '0]', { category: 'ResourceLimitError', stage: 'parser', line: 1 })),
  Object.assign(fail('E81', 'push stops at the array length limit', 'E. Arrays and standard library',
    'let a = []\nlet i = 0\nwhile i < 10001 {\n    push(a, i)\n    i = i + 1\n}', { category: 'ResourceLimitError', stage: 'runtime', msg: 'Array length limit' }), { maxSteps: 1000000 }),
  fail('E82', 'Deeply nested array literals', 'E. Arrays and standard library', 'say ' + '['.repeat(5000), { category: 'ResourceLimitError', stage: 'parser', line: 1 }),
  { id: 'E83', name: 'Native JavaScript exceptions become NodeFlow errors', category: 'E. Arrays and standard library', check() {
    const it = new Interpreter({ maxSteps: TEST_MAX_STEPS });
    it.base.vars.set('boom', new Builtin('boom', 0, 0, () => { throw new TypeError('internal'); }));
    let err = null;
    try { it.run(new Parser(new Lexer('say boom()').tokenize()).parseProgram()); } catch (e) { err = e; }
    const ok = err instanceof NFError && err.category === 'RuntimeError' && err.line === 1 && err.col === 9;
    return { pass: ok, expected: 'RuntimeError at line 1, column 9', actual: err instanceof NFError ? diagText(err) : String(err) };
  } },
  { id: 'E84', name: 'Every example program runs without error', category: 'E. Arrays and standard library', check() {
    const failures = [];
    for (const ex of EXAMPLES) {
      if (ex.id === 'limit') continue;   // that one is meant to hit the step limit
      const r = runProgram(ex.src, { maxSteps: TEST_MAX_STEPS });
      if (r.err) failures.push(ex.id + ': ' + diagText(r.err));
    }
    return { pass: !failures.length, expected: 'no errors from any example', actual: failures.length ? failures.join('; ') : 'all examples ran' };
  } },
  { id: 'E85', name: 'Average example prints the expected result', category: 'E. Arrays and standard library', check() {
    const ex = EXAMPLES.find((x) => x.id === 'average');
    const r = runProgram(ex.src, { maxSteps: TEST_MAX_STEPS });
    const want = 'Scores: [72, 85, 91]|Average: 82.6666666667|Rounded: 82.7';
    return { pass: !r.err && r.out.join('|') === want, expected: want, actual: r.err ? diagText(r.err) : r.out.join('|') };
  } },

  // ---- F. Objects, for loops, break and continue (v0.6)
  ...[
    ['F01', 'Object creation and property access', 'let student = {\n    name: "Emmanuel",\n    score: 85,\n    active: true\n}\nsay student.name\nsay student.score\nsay student.active', ['Emmanuel', '85', 'true']],
    ['F02', 'Object display', 'say {name: "E", score: 85, tags: ["a", "b"], none: null}', ['{name: "E", score: 85, tags: ["a", "b"], none: null}']],
    ['F03', 'Empty object', 'let o = {}\nsay o\nsay keys(o)', ['{}', '[]']],
    ['F04', 'Property reassignment', 'let s = {score: 85}\ns.score = 90\nsay s.score\ns.score = s.score + 5\nsay s.score', ['90', '95']],
    ['F05', 'Assigning a new property', 'let s = {}\ns.name = "x"\nsay s\nsay has(s, "name")', ['{name: "x"}', 'true']],
    ['F06', 'Nested objects', 'let s = {info: {city: "Lagos", geo: {lat: 6}}}\nsay s.info.city\ns.info.geo.lat = 7\nsay s.info.geo.lat\nsay s', ['Lagos', '7', '{info: {city: "Lagos", geo: {lat: 7}}}']],
    ['F07', 'Array of objects', 'let people = [{name: "A", age: 1}, {name: "B", age: 2}]\nsay people[1].name\npeople[0].age = 10\nsay people[0].age\nsay length(people)', ['B', '10', '2']],
    ['F08', 'Object containing an array', 'let t = {scores: [1, 2, 3]}\npush(t.scores, 4)\nsay t.scores[3]\nt.scores[0] = 9\nsay t.scores\nsay length(t.scores)', ['4', '[9, 2, 3, 4]', '4']],
    ['F09', 'Expression values and quoted keys', 'let x = 4\nlet o = {"two words": x * 2, sum: x + 1}\nsay o["two words"]\nsay o.sum\nsay o', ['8', '5', '{"two words": 8, sum: 5}']],
    ['F10', 'Object passed to a function is shared', 'fun birthday(p) {\n    p.age = p.age + 1\n}\nlet me = {age: 30}\nbirthday(me)\nsay me.age', ['31']],
    ['F11', 'Object returned from a function', 'fun make(n, s) {\n    return {name: n, score: s}\n}\nlet a = make("A", 1)\nlet b = make("B", 2)\nsay a.name + b.name\nsay a.score + b.score', ['AB', '3']],
    ['F12', 'Reference semantics and identity equality', 'let a = {n: 1}\nlet b = a\nb.n = 2\nsay a.n\nsay a == b\nsay a == {n: 2}', ['2', 'true', 'false']],
    ['F13', 'keys and has', 'let o = {a: 1, b: 2}\nsay keys(o)\nsay has(o, "a")\nsay has(o, "z")\nsay length(keys(o))', ['["a", "b"]', 'true', 'false', '2']],
    ['F14', 'Dynamic string keys', 'let o = {a: 1}\nlet k = "a"\nsay o[k]\no["b"] = 2\nsay o.b', ['1', '2']],
    ['F15', 'Keywords as property names', 'let o = {if: 1, "in": 2}\nsay o.if\nsay o.in', ['1', '2']],
    ['F16', 'Multi-line literal, trailing comma', 'let o = {\n    a: 1,\n    b: 2,\n}\nsay keys(o)', ['["a", "b"]']],
    ['F17', 'Object literal after return and in an if condition', 'fun f(x) {\n    if x == {} {\n        return {}\n    }\n    return {a: x}\n}\nsay f(1)', ['{a: 1}']],
    ['F18', 'Null values and null equality', 'let o = {v: null}\nsay o.v == null\nsay o', ['true', '{v: null}']],
    ['F40', 'Basic array iteration', 'let scores = [72, 85, 91]\nfor score in scores {\n    say score\n}', ['72', '85', '91']],
    ['F41', 'Empty-array iteration', 'for x in [] {\n    say "never"\n}\nsay "done"', ['done']],
    ['F42', 'Nested for loops', 'for a in [1, 2] {\n    for b in ["x", "y"] {\n        say a + b\n    }\n}', ['1x', '1y', '2x', '2y']],
    ['F43', 'break exits the loop', 'for n in [1, 2, 3, 4, 5] {\n    if n == 4 {\n        break\n    }\n    say n\n}\nsay "after"', ['1', '2', '3', 'after']],
    ['F44', 'continue skips an iteration', 'for n in [1, 2, 3, 4, 5] {\n    if n % 2 == 0 {\n        continue\n    }\n    say n\n}', ['1', '3', '5']],
    ['F45', 'break leaves only the nearest loop', 'for a in [1, 2] {\n    for b in [1, 2, 3] {\n        if b == 2 {\n            break\n        }\n        say a * 10 + b\n    }\n}', ['11', '21']],
    ['F46', 'break and continue in while', 'let i = 0\nwhile true {\n    i = i + 1\n    if i == 2 {\n        continue\n    }\n    if i > 4 {\n        break\n    }\n    say i\n}', ['1', '3', '4']],
    ['F47', 'return inside a loop is not swallowed', 'fun firstBig(items) {\n    for x in items {\n        if x > 10 {\n            return x\n        }\n    }\n    return null\n}\nsay firstBig([1, 20, 30])\nsay firstBig([1, 2])', ['20', 'null']],
    ['F48', 'Loop variable shadows, then the outer value returns', 'let x = "outer"\nfor x in [1, 2] {\n    say x\n}\nsay x', ['1', '2', 'outer']],
    ['F49', 'Loop iterates over a snapshot', 'let a = [1, 2]\nfor x in a {\n    if length(a) < 5 {\n        push(a, 0)\n    }\n    say x\n}\nsay length(a)', ['1', '2', '4']],
    ['F50', 'Objects inside a for loop', 'let people = [{name: "A", score: 80}, {name: "B", score: 60}]\nlet total = 0\nfor p in people {\n    total = total + p.score\n}\nsay total', ['140']],
    ['F51', 'Iterating over keys(object)', 'let o = {a: 1, b: 2}\nfor k in keys(o) {\n    say k + "=" + o[k]\n}', ['a=1', 'b=2']],
    ['F52', 'let inside a loop body is fresh each time', 'for n in [1, 2] {\n    let doubled = n * 2\n    say doubled\n}', ['2', '4']],
  ].map(([id, name, src, out]) => ({ id, name, category: 'F. Objects and loops', src, out })),

  ...[
    ['F20', 'Missing property', 'let s = {a: 1}\nsay s.b', { kind: 'KeyError', line: 2, col: 6, msg: "'b'" }],
    ['F21', 'Property of a number', 'let n = 5\nsay n.x', { kind: 'TypeError', line: 2, col: 6 }],
    ['F22', 'Property of a string', 'say "abc".length', { kind: 'TypeError', line: 1, col: 10 }],
    ['F23', 'Property of null', 'let n = null\nsay n.x', { kind: 'TypeError', line: 2, col: 6 }],
    ['F24', 'Property assignment on a number', 'let n = 5\nn.x = 1', { kind: 'TypeError', line: 2, col: 2 }],
    ['F25', 'Number as object key', 'let o = {a: 1}\nsay o[0]', { kind: 'TypeError', line: 2, col: 6 }],
    ['F26', 'Missing key by index', 'let o = {a: 1}\nsay o["z"]', { kind: 'KeyError', line: 2, col: 6 }],
    ['F27', 'Property of a function result that is null', 'fun f() {\n}\nsay f().x', { kind: 'TypeError', line: 3, col: 8 }],
    ['F60', 'Iterating over a number', 'for x in 5 {\n}', { kind: 'TypeError', line: 1, col: 10 }],
    ['F61', 'Iterating over a string', 'for c in "abc" {\n}', { kind: 'TypeError', line: 1, col: 10 }],
    ['F62', 'Iterating over an object', 'for k in {a: 1} {\n}', { kind: 'TypeError', line: 1, col: 10, msg: 'keys' }],
    ['F63', 'Iterating over null', 'let n = null\nfor x in n {\n}', { kind: 'TypeError', line: 2, col: 10 }],
    ['F64', 'Loop variable does not leak', 'for x in [1] {\n}\nsay x', { kind: 'NameError', line: 3, col: 5 }],
  ].map(([id, name, src, err]) => fail(id, name, 'F. Objects and loops', src, Object.assign({ category: 'RuntimeError' }, err))),

  ...[
    ['F30', 'Duplicate property in a literal', 'let o = {a: 1, a: 2}', 1, 16],
    ['F31', 'Missing colon', 'let o = {a 1}', 1, 12],
    ['F32', 'Missing closing brace of an object', 'let o = {a: 1', 1, 14],
    ['F33', 'Missing property value', 'let o = {a: }', 1, 13],
    ['F34', 'Object literal as a statement', '{a: 1}', 1, 1],
    ['F35', 'Missing property name after the dot', 'say a.', 1, 7],
    ['F36', 'Invalid property key', 'let o = {1: 2}', 1, 10],
    ['F70', 'for without a variable', 'for in [1] {\n}', 1, 5],
    ['F71', 'for without in', 'for x [1] {\n}', 1, 7],
    ['F72', 'for without a block', 'for x in [1]\n    say x', 2, 5],
    ['F73', 'break outside a loop', 'break', 1, 1],
    ['F74', 'continue outside a loop', 'continue', 1, 1],
    ['F75', 'break inside a function but not a loop', 'fun f() {\n    break\n}', 2, 5],
    ['F76', 'break in a function declared inside a loop', 'for x in [1] {\n    fun f() {\n        break\n    }\n}', 3, 9],
  ].map(([id, name, src, line, col]) => fail(id, name, 'F. Objects and loops', src, { category: 'ParseError', stage: 'parser', line, col })),

  fail('F80', 'Object literal over the size limit', 'F. Objects and loops',
    'let o = {' + Array.from({ length: 10001 }, (_, i) => 'k' + i + ': 0').join(', ') + '}', { category: 'ResourceLimitError', stage: 'parser', line: 1 }),
  Object.assign(fail('F81', 'Property assignment stops at the key limit', 'F. Objects and loops',
    'let o = {}\nlet i = 0\nwhile i < 10001 {\n    o["k" + i] = i\n    i = i + 1\n}', { category: 'ResourceLimitError', stage: 'runtime', msg: 'Object property limit' }), { maxSteps: 1000000 }),
  fail('F82', 'Deeply nested object literals', 'F. Objects and loops', 'say ' + '{a: '.repeat(5000), { category: 'ResourceLimitError', stage: 'parser', line: 1 }),
  fail('F83', 'Step limit stops nested for loops', 'F. Objects and loops',
    'let big = []\nlet i = 0\nwhile i < 200 {\n    push(big, i)\n    i = i + 1\n}\nfor a in big {\n    for b in big {\n        for c in big {\n            say c\n        }\n    }\n}', { category: 'ResourceLimitError', msg: 'step limit', line: 'any' }),
  fail('F84', 'Step limit stops a while inside a for', 'F. Objects and loops', 'for a in [1, 2, 3] {\n    while true {\n        say a\n    }\n}', { category: 'ResourceLimitError', msg: 'step limit' }),
  { id: 'F90', name: 'Variables do not leak between runs', category: 'F. Objects and loops', check() {
    const a = runProgram('let o = {a: 1}\nfor x in [1] {\n}\nsay o.a', { maxSteps: TEST_MAX_STEPS });
    const b = runProgram('say o', { maxSteps: TEST_MAX_STEPS });
    const c = runProgram('say x', { maxSteps: TEST_MAX_STEPS });
    const ok = !a.err && a.out.join() === '1' && !!b.err && b.err.kind === 'NameError' && !!c.err && c.err.kind === 'NameError';
    return { pass: ok, expected: 'run 1 prints 1; runs 2 and 3 fail with NameError', actual: [a, b, c].map((r) => (r.err ? r.err.kind : r.out.join())).join('; ') };
  } },
  { id: 'F91', name: 'Runtime error, then a clean run with objects and loops', category: 'F. Objects and loops', check() {
    const bad = runProgram('let o = {}\nsay o.missing', { maxSteps: TEST_MAX_STEPS });
    const bad2 = runProgram('for x in 5 {\n}', { maxSteps: TEST_MAX_STEPS });
    const good = runProgram('let o = {n: 2}\nfor i in [1, 2] {\n    o.n = o.n * 2\n}\nsay o', { maxSteps: TEST_MAX_STEPS });
    const ok = !!bad.err && !!bad2.err && !good.err && good.out.join() === '{n: 8}';
    return { pass: ok, expected: 'two errors, then {n: 8}', actual: (bad.err ? bad.err.kind : 'no error') + ', ' + (bad2.err ? bad2.err.kind : 'no error') + ', then ' + (good.err ? diagText(good.err) : good.out.join()) };
  } },
  { id: 'F92', name: 'Gradebook example prints the expected result', category: 'F. Objects and loops', check() {
    const ex = EXAMPLES.find((x) => x.id === 'objects');
    const r = runProgram(ex.src, { maxSteps: TEST_MAX_STEPS });
    const want = 'Skipping Tunde|Top student found: Ada|Counted 2 active students|Average so far: 88.5|{title: "Year 1", passed: ["Emmanuel", "Ada", "Zainab"], fields: ["name", "students"]}';
    return { pass: !r.err && r.out.join('|') === want, expected: want, actual: r.err ? diagText(r.err) : r.out.join('|') };
  } },

  // ---- G. Modules (v0.7): every case runs the real loader and interpreter on a map of project files
  ...(() => {
    const G = 'G. Modules';
    const SQ = 'export fun square(n) {\n    return n * n\n}\n';
    const mod = (id, name, files, out, entry) => ({ id, name, category: G, files, out, entry });
    const modErr = (id, name, files, err, entry) => ({ id, name, category: G, files, err, entry });
    const IMP = (what, from) => 'import { ' + what + ' } from "' + from + '"';
    const spin = (fn, n) => 'export fun ' + fn + '() {\n    let i = 0\n    while i < ' + n + ' {\n        i = i + 1\n    }\n}';
    const chain = {};
    for (let i = 0; i <= 50; i++) chain['m' + i + '.nf'] = (i < 50 ? IMP('v', 'm' + (i + 1) + '.nf') + '\n' : '') + 'export let v = ' + i;
    return [
      mod('G01', 'Project with one file', { 'main.nf': 'say "one file"' }, ['one file']),
      mod('G02', 'Import a named function', { 'math.nf': SQ, 'main.nf': IMP('square', 'math.nf') + '\n\nsay square(5)' }, ['25']),
      mod('G03', 'Export several names, import several', { 'math.nf': SQ + 'export fun cube(n) {\n    return n * n * n\n}\nexport let RATE = 3\n', 'main.nf': IMP('square, cube, RATE', 'math.nf') + '\nsay square(3)\nsay cube(2)\nsay RATE' }, ['9', '8', '3']),
      mod('G04', 'Multi-line import list with a trailing comma', { 'math.nf': SQ + 'export fun cube(n) {\n    return n * n * n\n}', 'main.nf': 'import {\n    square,\n    cube,\n} from "math.nf"\nsay cube(3)' }, ['27']),
      mod('G05', 'Imported function uses its module\'s private helper', { 'math.nf': 'fun helper(n) {\n    return n + 1\n}\nexport fun inc(n) {\n    return helper(n)\n}', 'main.nf': IMP('inc', 'math.nf') + '\nsay inc(1)' }, ['2']),
      mod('G06', 'Relative import from a subfolder', { 'math.nf': SQ, 'lib/util.nf': IMP('square', '../math.nf') + '\nexport fun twice(n) {\n    return square(n) * 2\n}', 'main.nf': IMP('twice', 'lib/util.nf') + '\nsay twice(3)' }, ['18']),
      mod('G07', 'Root-relative import paths', { 'math.nf': SQ, 'lib/util.nf': IMP('square', '/math.nf') + '\nexport fun twice(n) {\n    return square(n) * 2\n}', 'main.nf': IMP('twice', '/lib/util.nf') + '\nsay twice(3)' }, ['18']),
      mod('G08', 'Imported names are usable inside functions of the importer', { 'math.nf': SQ, 'main.nf': IMP('square', 'math.nf') + '\nfun other() {\n    return square(3)\n}\nsay other()' }, ['9']),
      mod('G09', 'A file can be run as the entry (run file)', { 'math.nf': SQ, 'lib/util.nf': IMP('square', '../math.nf') + '\nsay square(4)', 'main.nf': 'say "not run"' }, ['16'], 'lib/util.nf'),
      mod('G10', 'Imports run before the importing module body', { 'math.nf': 'say "math runs first"\nexport let x = 1', 'main.nf': 'say "main starts"\n' + IMP('x', 'math.nf') + '\nsay x' }, ['math runs first', 'main starts', '1']),
      mod('G11', 'A module initialises once, however often it is imported', { 'math.nf': 'say "math loaded"\nexport fun f() {\n    return 1\n}', 'a.nf': IMP('f', 'math.nf') + '\nexport fun g() {\n    return f() + 1\n}', 'main.nf': IMP('f', 'math.nf') + '\n' + IMP('g', 'a.nf') + '\nsay f()\nsay g()' }, ['math loaded', '1', '2']),
      mod('G12', 'Different spellings of one path share one module', { 'math.nf': 'say "math loaded"\nexport fun f() {\n    return 1\n}', 'a.nf': IMP('f', './math.nf') + '\nexport fun g() {\n    return f() + 1\n}', 'main.nf': IMP('g', './a.nf') + '\nsay g()' }, ['math loaded', '2']),
      mod('G13', 'Diamond imports are not circular', { 'c.nf': 'say "c loaded"\nexport let c = 10', 'a.nf': IMP('c', 'c.nf') + '\nexport let a = c + 1', 'b.nf': IMP('c', 'c.nf') + '\nexport let b = c + 2', 'main.nf': IMP('a', 'a.nf') + '\n' + IMP('b', 'b.nf') + '\nsay a + b' }, ['c loaded', '23']),
      mod('G14', 'Module scopes are independent', { 'math.nf': 'let secret = 5\nexport fun get() {\n    return secret\n}', 'main.nf': 'let secret = 1\n' + IMP('get', 'math.nf') + '\nsay secret\nsay get()' }, ['1', '5']),
      mod('G15', 'Exported arrays are shared references', { 'counter.nf': 'export let items = []\nexport fun add(x) {\n    push(items, x)\n}', 'main.nf': IMP('items, add', 'counter.nf') + '\nadd(1)\nadd(2)\nsay items\nsay length(items)' }, ['[1, 2]', '2']),
      mod('G16', 'Exported numbers are snapshots', { 'counter.nf': 'export let count = 0\nexport fun inc() {\n    count = count + 1\n    return count\n}', 'main.nf': IMP('count, inc', 'counter.nf') + '\nsay inc()\nsay inc()\nsay count' }, ['1', '2', '0']),
      mod('G17', 'An exported object is one shared object', { 'config.nf': 'export let settings = {debug: false}', 'reader.nf': IMP('settings', 'config.nf') + '\nexport fun isDebug() {\n    return settings.debug\n}', 'main.nf': IMP('settings', 'config.nf') + '\n' + IMP('isDebug', 'reader.nf') + '\nsettings.debug = true\nsay isDebug()' }, ['true']),
      mod('G18', 'flow titles and comments in modules are fine', { 'math.nf': 'flow "Math"\n// helper\nexport let x = 2', 'main.nf': IMP('x', 'math.nf') + '\nsay x' }, ['2']),
      mod('G19', "'from' is not reserved", { 'main.nf': 'let from = 3\nsay from' }, ['3']),

      modErr('G30', 'Import path that escapes the project', { 'main.nf': IMP('a', '../x.nf') }, { category: 'RuntimeError', kind: 'ImportError', file: 'main.nf', line: 1, col: 19, msg: 'escapes' }),
      modErr('G31', 'Missing module', { 'main.nf': IMP('a', 'nope.nf') + '\nsay 1' }, { kind: 'ImportError', file: 'main.nf', line: 1, col: 19, msg: 'nope.nf' }),
      modErr('G32', 'Import path without .nf', { 'main.nf': IMP('a', 'math') }, { kind: 'ImportError', file: 'main.nf', line: 1, col: 19, msg: '.nf' }),
      modErr('G33', 'Missing export', { 'math.nf': SQ, 'main.nf': IMP('cube', 'math.nf') }, { kind: 'ImportError', file: 'main.nf', line: 1, col: 10, msg: 'cube' }),
      modErr('G34', 'Private names cannot be imported', { 'math.nf': 'fun helper() {\n}\nexport let x = 1', 'main.nf': IMP('helper', 'math.nf') }, { kind: 'ImportError', file: 'main.nf', line: 1, col: 10, msg: 'helper' }),
      modErr('G35', 'Duplicate export', { 'math.nf': 'export fun a() {\n}\nexport let a = 1', 'main.nf': IMP('a', 'math.nf') }, { category: 'ParseError', file: 'math.nf', line: 3, col: 1, msg: 'Duplicate export' }),
      modErr('G36', 'Duplicate import name', { 'm.nf': 'export let a = 1', 'main.nf': IMP('a, a', 'm.nf') }, { category: 'ParseError', file: 'main.nf', line: 1, col: 13 }),
      modErr('G37', 'Import conflicts with a local declaration', { 'math.nf': SQ, 'main.nf': IMP('square', 'math.nf') + '\nlet square = 3' }, { kind: 'NameError', file: 'main.nf', line: 2, col: 1 }),
      modErr('G38', 'Two imports with the same name', { 'a.nf': 'export let x = 1', 'b.nf': 'export let x = 2', 'main.nf': IMP('x', 'a.nf') + '\n' + IMP('x', 'b.nf') }, { kind: 'NameError', file: 'main.nf', line: 2, col: 10 }),
      ...[
        ['import square from "math.nf"', 1, 8],
        ['import { square } "math.nf"', 1, 19],
        ['import { square } from math', 1, 24],
        ['import {} from "m.nf"', 1, 9],
        ['import { 5 } from "m.nf"', 1, 10],
        ['say 1\nexport say 2', 2, 8],
        ['if true {\n    import { a } from "m.nf"\n}', 2, 5],
        ['fun f() {\n    export let x = 1\n}', 2, 5],
      ].map(([src, line, col], i) => modErr('G4' + i, 'Invalid import/export syntax ' + (i + 1), { 'main.nf': src }, { category: 'ParseError', file: 'main.nf', line, col })),
      modErr('G50', 'Syntax error inside an imported file', { 'bad.nf': 'let = 1\nexport let a = 1', 'main.nf': IMP('a', 'bad.nf') }, { category: 'ParseError', file: 'bad.nf', line: 1, col: 5, trace: true }),
      modErr('G51', 'Lexical error inside an imported file', { 'bad.nf': 'export let a = "oops', 'main.nf': IMP('a', 'bad.nf') }, { category: 'LexicalError', file: 'bad.nf', line: 1, col: 16, trace: true }),
      modErr('G52', 'Runtime error while an imported module initialises', { 'bad.nf': 'export let a = 1\nsay missing', 'main.nf': IMP('a', 'bad.nf') }, { kind: 'NameError', file: 'bad.nf', line: 2, col: 5, trace: true }),
      modErr('G53', 'Runtime error inside an imported function', { 'math.nf': 'export fun boom() {\n    return missing\n}', 'main.nf': IMP('boom', 'math.nf') + '\nsay boom()' }, { kind: 'NameError', file: 'math.nf', line: 2, col: 12, trace: true }),
      modErr('G54', 'Circular import (a -> b -> a)', { 'a.nf': IMP('b1', 'b.nf') + '\nexport let a1 = 1', 'b.nf': IMP('a1', 'a.nf') + '\nexport let b1 = 2', 'main.nf': IMP('a1', 'a.nf') }, { kind: 'ImportError', file: 'b.nf', line: 1, col: 20, msg: 'Circular import: a.nf -> b.nf -> a.nf' }),
      modErr('G55', 'A module cannot import itself', { 'main.nf': IMP('x', 'main.nf') + '\nexport let x = 1' }, { kind: 'ImportError', file: 'main.nf', line: 1, col: 19, msg: 'main.nf -> main.nf' }),
      modErr('G56', 'Recursion limit applies across modules', { 'm.nf': 'export fun loop(n) {\n    return loop(n + 1)\n}', 'main.nf': IMP('loop', 'm.nf') + '\nsay loop(0)' }, { category: 'ResourceLimitError', kind: 'LimitError', file: 'm.nf', line: 2, col: 16, msg: 'Recursion limit', trace: true }),
      modErr('G57', 'Step budget is shared by every module', { 'a.nf': spin('spinA', 1500), 'b.nf': spin('spinB', 1500), 'main.nf': IMP('spinA', 'a.nf') + '\n' + IMP('spinB', 'b.nf') + '\nspinA()\nspinB()' }, { category: 'ResourceLimitError', msg: 'step limit' }),
      mod('G58', 'Each of those modules alone fits the budget', { 'a.nf': spin('spinA', 1500), 'main.nf': IMP('spinA', 'a.nf') + '\nspinA()\nsay "done"' }, ['done']),
      mod('G66', 'One module doing its initialisation work fits the budget', { 'a.nf': 'let i = 0\nwhile i < 1500 {\n    i = i + 1\n}\nexport let x = 1', 'main.nf': IMP('x', 'a.nf') + '\nsay x' }, ['1']),
      modErr('G67', 'Initialisation work in two modules shares one budget', { 'a.nf': 'let i = 0\nwhile i < 1500 {\n    i = i + 1\n}\nexport let x = 1', 'b.nf': 'let i = 0\nwhile i < 1500 {\n    i = i + 1\n}\nexport let y = 2', 'main.nf': IMP('x', 'a.nf') + '\n' + IMP('y', 'b.nf') + '\nsay x + y' }, { category: 'ResourceLimitError', msg: 'step limit', file: 'b.nf' }),
      modErr('G59', 'Too many modules in one run', chain, { category: 'ResourceLimitError', msg: 'at most 50 modules' }, 'm0.nf'),
      modErr('G60', 'Empty project', {}, { kind: 'ImportError', msg: 'no file' }),
      { id: 'G61', name: 'Missing module prints nothing first', category: G, check() {
        const r = runProject({ 'main.nf': 'say "before"\n' + IMP('a', 'nope.nf') }, 'main.nf', { maxSteps: TEST_MAX_STEPS });
        return { pass: !!r.err && r.err.kind === 'ImportError' && r.out.length === 0, expected: 'ImportError and no output', actual: (r.err ? r.err.kind : 'no error') + ', ' + r.out.length + ' output line(s)' };
      } },
      { id: 'G62', name: 'Error trace names the calling file', category: G, check() {
        const r = runProject({ 'math.nf': 'export fun boom() {\n    return missing\n}', 'main.nf': IMP('boom', 'math.nf') + '\nsay boom()' }, 'main.nf', { maxSteps: TEST_MAX_STEPS });
        const t = r.err && r.err.trace[0];
        const ok = !!t && t.fn === 'boom' && t.file === 'main.nf' && t.line === 2 && t.col === 9;
        return { pass: ok, expected: 'boom called from main.nf line 2, column 9', actual: t ? t.fn + ' called from ' + t.file + ' line ' + t.line + ', column ' + t.col : 'no trace' };
      } },
      { id: 'G63', name: 'Editing a module and rerunning picks up the change', category: G, check() {
        const files = { 'math.nf': 'export fun v() {\n    return 1\n}', 'main.nf': IMP('v', 'math.nf') + '\nsay v()' };
        const a = runProject(files, 'main.nf', { maxSteps: TEST_MAX_STEPS });
        files['math.nf'] = 'export fun v() {\n    return 2\n}';
        const b = runProject(files, 'main.nf', { maxSteps: TEST_MAX_STEPS });
        files['math.nf'] = 'export fun v() {\n    return missing\n}';
        const c = runProject(files, 'main.nf', { maxSteps: TEST_MAX_STEPS });
        const ok = a.out.join() === '1' && b.out.join() === '2' && !!c.err && c.err.file === 'math.nf';
        return { pass: ok, expected: '1, then 2, then an error in math.nf', actual: a.out.join() + ', ' + b.out.join() + ', ' + (c.err ? 'error in ' + c.err.file : 'no error') };
      } },
      { id: 'G64', name: 'Recovery after a failed project run', category: G, check() {
        const bad = runProject({ 'bad.nf': 'let = 1', 'main.nf': IMP('a', 'bad.nf') }, 'main.nf', { maxSteps: TEST_MAX_STEPS });
        const good = runProject({ 'math.nf': SQ, 'main.nf': IMP('square', 'math.nf') + '\nsay square(6)' }, 'main.nf', { maxSteps: TEST_MAX_STEPS });
        return { pass: !!bad.err && !good.err && good.out.join() === '36', expected: 'a ParseError, then 36', actual: (bad.err ? bad.err.category : 'no error') + ', then ' + (good.err ? diagText(good.err) : good.out.join()) };
      } },
      { id: 'G65', name: 'Path resolution', category: G, check() {
        const cases = [
          ['math.nf', '', 'math.nf'], ['./math.nf', 'lib', 'lib/math.nf'], ['../math.nf', 'lib', 'math.nf'],
          ['/lib/a.nf', 'x/y', 'lib/a.nf'], ['a//b/./c.nf', '', 'a/b/c.nf'], ['sub/../x.nf', '', 'x.nf'], ['../../x.nf', 'a/b', 'x.nf'],
          ['../x.nf', '', null], ['../../x.nf', 'a', null], ['x', '', null], ['a\\b.nf', '', null], ['.hidden.nf', '', null],
          ['', '', null], ['a/b/c/d/e/f/g.nf', '', null], ['bad name.nf', '', null], ['x.nf/..', '', null],
        ];
        const wrong = cases.filter(([spec, base, want]) => { const r = resolvePath(spec, base); return want === null ? !r.error : r.path !== want; }).map((c) => c[0]);
        return { pass: !wrong.length, expected: 'all ' + cases.length + ' paths resolve or fail as documented', actual: wrong.length ? 'wrong for: ' + wrong.join(' | ') : 'all correct' };
      } },
    ];
  })(),

  // ---- H. Projects: validation, file operations, storage and the portable format (v0.7)
  ...(() => {
    const H = 'H. Projects and storage';
    const sample = () => { const s = PROJECT_SAMPLES[0]; return { name: s.name, main: s.main, files: Object.assign({}, s.files), active: s.main, exampleOf: {} }; };
    const SAMPLE_OUT = 'Hello, NodeFlow!|Lucky number: 49|5 squared is 25|Average: 82.6666666667|Circle area (r=2): 12.57';
    const runSample = (p) => { const r = runProject(p.files, p.main, { maxSteps: TEST_MAX_STEPS }); return r.err ? diagText(r.err) : r.out.join('|'); };
    const fakeStorage = (failWrites) => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { if (failWrites) throw new Error('QuotaExceededError'); m.set(k, String(v)); }, removeItem: (k) => m.delete(k) }; };
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    return [
      { id: 'H01', name: 'Project serialises and validates back unchanged', category: H, check() {
        const p = sample();
        const v = validateProjectData(JSON.parse(JSON.stringify(serializeProject(p))));
        const ok = v.ok && v.project.name === p.name && v.project.main === p.main && same(Object.keys(v.project.files).sort(), Object.keys(p.files).sort()) && Object.keys(p.files).every((k) => v.project.files[k] === p.files[k]);
        return { pass: ok, expected: 'same name, main and file contents', actual: v.ok ? 'round trip ' + (ok ? 'identical' : 'DIFFERS') : v.error };
      } },
      { id: 'H02', name: 'Save, reopen, overwrite and delete (storage layer)', category: H, async acheck() {
        const st = new ProjectStore(new MemoryBackend());
        const p = sample();
        await st.save(p);
        const names1 = (await st.list()).map((x) => x.name);
        const back = await st.load(p.name);
        p.files['main.nf'] += '// edited\n';
        await st.save(p);
        const back2 = await st.load(p.name);
        const count = (await st.list()).length;
        await st.remove(p.name);
        const after = (await st.list()).length;
        const ok = same(names1, [p.name]) && back.files['math.nf'] === PROJECT_SAMPLES[0].files['math.nf'] && back2.files['main.nf'].endsWith('// edited\n') && count === 1 && after === 0 && (await st.exists(p.name)) === false;
        return { pass: ok, expected: 'saved, reloaded, overwritten in place, then removed', actual: 'listed ' + names1.join() + '; overwrite kept ' + count + ' project; after delete ' + after };
      } },
      { id: 'H03', name: 'Invalid project data is rejected', category: H, check() {
        const good = () => serializeProject(sample());
        const mut = (fn) => { const d = JSON.parse(JSON.stringify(good())); fn(d); return d; };
        const cases = {
          'null': null, 'array': [], 'empty object': {}, 'string': 'x',
          'wrong format': mut((d) => { d.format = 'other'; }), 'wrong version': mut((d) => { d.version = 2; }),
          'no name': mut((d) => { delete d.name; }), 'bad name': mut((d) => { d.name = '../evil'; }), 'name with edges': mut((d) => { d.name = ' x '; }),
          'files not array': mut((d) => { d.files = {}; }), 'file not object': mut((d) => { d.files[0] = 5; }),
          'content not string': mut((d) => { d.files[0].content = 5; }), 'path escapes': mut((d) => { d.files[0].path = '../x.nf'; }),
          'path not .nf': mut((d) => { d.files[0].path = 'x.txt'; }), 'absolute path': mut((d) => { d.files[0].path = '/main.nf'; }),
          'non-canonical path': mut((d) => { d.files[0].path = './lib//greet.nf'; }), 'backslash path': mut((d) => { d.files[0].path = 'a\\b.nf'; }),
          'duplicate path': mut((d) => { d.files[1].path = d.files[0].path; }), 'main missing': mut((d) => { d.main = 'nope.nf'; }),
          'main not a string': mut((d) => { d.main = 5; }),
          'too many files': mut((d) => { d.files = Array.from({ length: 51 }, (_, i) => ({ path: 'f' + i + '.nf', content: '' })); }),
          'file too large': mut((d) => { d.files[0].content = 'x'.repeat(LIMITS.maxSourceChars + 1); }),
          'project too large': mut((d) => { d.files = Array.from({ length: 6 }, (_, i) => ({ path: 'f' + i + '.nf', content: 'x'.repeat(190000) })); }),
        };
        const accepted = Object.keys(cases).filter((k) => validateProjectData(cases[k]).ok);
        return { pass: !accepted.length && validateProjectData(good()).ok, expected: 'all ' + Object.keys(cases).length + ' bad inputs rejected, the good one accepted', actual: accepted.length ? 'wrongly accepted: ' + accepted.join(', ') : 'all rejected' };
      } },
      { id: 'H04', name: 'Invalid project text is rejected', category: H, check() {
        const bad = ['not json', '', '{"a":1}', '[1,2]', 'null', '{"format":"nodeflow-project"}'].filter((t) => parseProjectText(t).ok);
        return { pass: !bad.length && !parseProjectText(5).ok, expected: 'every malformed text rejected with a message', actual: bad.length ? 'accepted: ' + bad.join(' | ') : 'all rejected' };
      } },
      { id: 'H05', name: 'Export, import, save and reload, then run', category: H, async acheck() {
        const p = sample();
        const text = exportProjectText(p);
        const imp = parseProjectText(text);
        if (!imp.ok) return { pass: false, expected: 'import to succeed', actual: imp.error };
        const st = new ProjectStore(new LocalStorageBackend(fakeStorage(false)));
        await st.save(imp.project);
        const loaded = await st.load(p.name);
        const out = runSample({ files: loaded.files, main: loaded.main });
        return { pass: out === SAMPLE_OUT, expected: SAMPLE_OUT, actual: out };
      } },
      { id: 'H06', name: 'Storage failure leaves earlier data intact', category: H, async acheck() {
        const storage = fakeStorage(false);
        const st = new ProjectStore(new LocalStorageBackend(storage));
        const p = sample();
        await st.save(p);
        const broken = new ProjectStore(new LocalStorageBackend(Object.assign({}, storage, { setItem() { throw new Error('QuotaExceededError'); } })));
        let msg = '';
        try { await broken.save(Object.assign({}, p, { name: 'Other' })); } catch (e) { msg = e.message; }
        const still = await st.list();
        return { pass: /full or blocked/.test(msg) && still.length === 1 && still[0].name === p.name, expected: 'save fails with a clear message; the earlier project survives', actual: (msg || 'no error') + '; projects: ' + still.map((x) => x.name).join() };
      } },
      { id: 'H07', name: 'Damaged stored data is ignored, never trusted', category: H, async acheck() {
        const backend = new MemoryBackend();
        const st = new ProjectStore(backend);
        await st.save(sample());
        await backend.put('Broken', { name: 'Broken', format: 'nodeflow-project', version: 1, files: [{ path: '../x.nf', content: '' }] });
        let msg = '';
        try { await st.load('Broken'); } catch (e) { msg = e.message; }
        const names = (await st.list()).map((x) => x.name);
        return { pass: same(names, ['Modules Demo']) && /damaged/.test(msg), expected: 'list shows only the valid project; loading the bad one fails', actual: 'list: ' + names.join() + '; load: ' + (msg || 'no error') };
      } },
      { id: 'H08', name: 'Sample project is valid and prints the expected output', category: H, check() {
        const p = sample();
        const v = validateProjectData(serializeProject(p));
        const out = runSample(p);
        return { pass: v.ok && out === SAMPLE_OUT, expected: SAMPLE_OUT, actual: v.ok ? out : v.error };
      } },
      { id: 'H09', name: 'File and project name validation', category: H, check() {
        const names = [['math', 'math.nf'], [' lib/x ', 'lib/x.nf'], ['a/b/c.nf', 'a/b/c.nf'], ['./x', 'x.nf'], ['UPPER_case-1.nf', 'UPPER_case-1.nf']];
        const badNames = ['', '   ', '../x', 'a b', '.nf', 'a\\b', '/', 'a/../../x', '-x', 'q"uote'];
        const wrong = names.filter(([i, w]) => cleanFileName(i).path !== w).map((x) => x[0]).concat(badNames.filter((b) => !cleanFileName(b).error));
        const pn = ['Demo', 'My Project 2', 'a.b-c_d'].some((n) => validateProjectName(n)) || ['', ' x', 'x ', '../a', 'x'.repeat(41), '-x'].some((n) => !validateProjectName(n));
        return { pass: !wrong.length && !pn, expected: 'valid names accepted, invalid refused', actual: wrong.length ? 'wrong for: ' + wrong.join(' | ') : pn ? 'project name check wrong' : 'all correct' };
      } },
      { id: 'H10', name: 'Add, rename, set main and delete files', category: H, check() {
        const p = { name: 'T', files: { 'main.nf': 'a' }, main: 'main.nf', active: 'main.nf', exampleOf: { 'main.nf': 'hello' } };
        const steps = [];
        steps.push(projAddFile(p, 'main.nf', '').error ? 'dup-rejected' : 'dup-ACCEPTED');
        steps.push(projAddFile(p, 'lib/m.nf', 'b').ok && p.active === 'lib/m.nf' ? 'added' : 'add-FAILED');
        steps.push(projRenameFile(p, 'main.nf', 'lib/m.nf').error ? 'clash-rejected' : 'clash-ACCEPTED');
        steps.push(projRenameFile(p, 'main.nf', 'app.nf').ok && p.main === 'app.nf' && p.exampleOf['app.nf'] === 'hello' && !hasOwn(p.files, 'main.nf') ? 'renamed-main' : 'rename-FAILED');
        steps.push(projSetMain(p, 'lib/m.nf').ok && p.main === 'lib/m.nf' ? 'main-set' : 'setmain-FAILED');
        steps.push(projSetMain(p, 'zzz.nf').error ? 'missing-rejected' : 'missing-ACCEPTED');
        steps.push(projDeleteFile(p, 'lib/m.nf').ok && p.main === null && p.active === 'app.nf' ? 'deleted-main' : 'delete-FAILED');
        steps.push(projDeleteFile(p, 'app.nf').ok && p.active === null && Object.keys(p.files).length === 0 ? 'emptied' : 'empty-FAILED');
        steps.push(projAddFile(p, 'first.nf', '').ok && p.main === 'first.nf' ? 'first-becomes-main' : 'first-FAILED');
        steps.push(uniquePath(p, 'first.nf') === 'first-2.nf' && uniquePath(p, 'x.nf') === 'x.nf' ? 'unique' : 'unique-FAILED');
        const q = { name: 'T', files: {}, main: null, active: null };
        for (let i = 0; i < LIMITS.maxProjectFiles; i++) projAddFile(q, 'f' + i + '.nf', '');
        steps.push(projAddFile(q, 'extra.nf', '').error ? 'limit' : 'limit-FAILED');
        const want = 'dup-rejected,added,clash-rejected,renamed-main,main-set,missing-rejected,deleted-main,emptied,first-becomes-main,unique,limit';
        return { pass: steps.join() === want, expected: want, actual: steps.join() };
      } },
      { id: 'H11', name: 'Unsaved-change hash tracks edits, renames and main', category: H, check() {
        const p = sample();
        const h0 = hashProject(p);
        const stable = hashProject(sample()) === h0;
        p.files['main.nf'] += ' ';
        const edited = hashProject(p) !== h0;
        p.files['main.nf'] = PROJECT_SAMPLES[0].files['main.nf'];
        const restored = hashProject(p) === h0;
        projRenameFile(p, 'math.nf', 'm2.nf');
        const renamed = hashProject(p) !== h0;
        const q = sample(); q.main = null;
        return { pass: stable && edited && restored && renamed && hashProject(q) !== h0, expected: 'same content same hash; any edit, rename or main change differs', actual: [stable, edited, restored, renamed].join() };
      } },
    ];
  })(),

  // ---- I. Debugger (v0.8): every case drives a real DebugSession, i.e. the real interpreter, to pause and step
  ...(() => {
    const I = 'I. Debugger';
    const SRC = 'let total = 0\nfun add(a, b) {\n    let sum = a + b\n    return sum\n}\nlet nums = [1, 2, 3]\nfor n in nums {\n    total = add(total, n)\n}\nsay total';
    const FACT = 'fun fact(n) {\n    if n <= 1 {\n        return 1\n    }\n    return n * fact(n - 1)\n}\nsay fact(4)';
    const SQ = 'export fun square(n) {\n    return n * n\n}';
    const mk = (files, bps, o) => new DebugSession(typeof files === 'string' ? { 'main.nf': files } : files, (o && o.entry) || 'main.nf',
      Object.assign({ hasBreakpoint: (f, l) => ((bps || {})[f] || []).indexOf(l) !== -1, schedule: () => Promise.resolve(), maxSteps: TEST_MAX_STEPS }, o || {}));
    const vmap = (s, i, local) => { const o = {}; for (const sc of (s.inspect(i) || [])) if (sc.local === local) for (const v of sc.vars) o[v.name] = v.value.s; return o; };
    const at = (s) => (s.pausedAt ? s.pausedAt.file + ':' + s.pausedAt.line : s.state);
    const T = (id, name, fn) => ({ id, name, category: I, acheck: fn });
    const res = (pass, expected, actual) => ({ pass, expected, actual });
    const sig = (e) => (e ? [e.category, e.kind, e.stage, e.file, e.line, e.col, e.message].join('|') : '');
    const ES = { 'main.nf': [1] };
    return [
      T('I01', 'Debug-driven runs match normal runs for every language test', async () => {
        const bad = [];
        let n = 0;
        for (const t of TESTS) {
          if (t.check || t.acheck || t.deferred) continue;
          n++;
          const o = { maxSteps: t.maxSteps || TEST_MAX_STEPS };
          const files = t.files || { 'main.nf': t.src }, entry = t.entry || 'main.nf';
          const base = runProject(files, entry, o);
          const s = mk(files, null, { maxSteps: o.maxSteps, entry, pauseOnError: false, sliceSteps: 37 });
          await s.start();
          const out = s.output().join('\n');
          if (out !== base.out.join('\n') || sig(s.error) !== sig(base.err) || s.interp.steps !== base.steps || s.state !== (base.err ? 'failed' : 'finished')) bad.push(t.id);
        }
        return res(!bad.length && n > 150, 'all ' + n + ' programs give the same output, error and step count', bad.length ? 'differs: ' + bad.join(', ') : 'identical (' + n + ' programs)');
      }),
      T('I02', 'Pauses at a breakpoint', async () => {
        const s = mk(SRC, { 'main.nf': [3] });
        await s.start();
        const l = vmap(s, 0, true);
        return res(s.state === 'paused' && s.pausedAt.reason === 'breakpoint' && s.pausedAt.line === 3 && l.a === '0' && l.b === '1' && s.output().length === 0, 'paused at main.nf:3 with a=0, b=1, no output yet', s.state + ' ' + at(s) + ' ' + JSON.stringify(l));
      }),
      T('I03', 'Continue resumes and stops at the next hit', async () => {
        const bps = { 'main.nf': [3] };
        const s = mk(SRC, bps);
        await s.start(); await s.resume('continue');
        const l = vmap(s, 0, true), second = s.state === 'paused' && l.a === '1' && l.b === '2';
        bps['main.nf'] = [];
        await s.resume('continue');
        return res(second && s.state === 'finished' && s.output().join() === '6', 'second hit has a=1, b=2; then the program finishes printing 6', 'second=' + second + ', ' + s.state + ', ' + s.output().join());
      }),
      T('I04', 'A breakpoint is not hit twice for one execution', async () => {
        const s = mk(SRC, { 'main.nf': [3, 8] });
        const hits = [];
        await s.start();
        while (s.state === 'paused') { hits.push(s.pausedAt.line); await s.resume('continue'); }
        return res(hits.join() === '8,3,8,3,8,3' && s.state === 'finished' && s.output().join() === '6', 'lines 8,3,8,3,8,3 (each statement once per execution)', hits.join() + ' ' + s.state);
      }),
      T('I05', 'Step Over runs a call without stopping inside it', async () => {
        const s = mk(SRC, { 'main.nf': [8] });
        await s.start();
        const first = at(s), t0 = vmap(s, 0, true).total;
        await s.resume('over');
        const stops = s.getTrace().filter((e) => e.kind === 'breakpoint' || e.kind === 'pause').map((e) => e.line);
        const entered = s.getTrace().some((e) => e.kind === 'enter');
        return res(first === 'main.nf:8' && at(s) === 'main.nf:8' && t0 === '0' && vmap(s, 0, true).total === '1' && s.stack().length === 1 && stops.join() === '8,8' && entered, 'moved from line 8 to line 8 of the next iteration, add() ran but was never stopped in', first + ' -> ' + at(s) + ' stops ' + stops.join() + ' entered ' + entered);
      }),
      T('I06', 'Step Into enters a user-defined function', async () => {
        const s = mk(SRC, { 'main.nf': [8] });
        await s.start(); await s.resume('into');
        const st = s.stack();
        return res(at(s) === 'main.nf:3' && st.length === 2 && st[0].name === 'add()' && st[1].callLine === null && st[0].callLine === 8, 'paused at line 3 inside add(), called from line 8', at(s) + ' ' + st.map((f) => f.name).join(' < '));
      }),
      T('I07', 'Step Out returns to the caller', async () => {
        const s = mk(SRC, { 'main.nf': [8] });
        await s.start(); await s.resume('into'); await s.resume('out');
        return res(at(s) === 'main.nf:8' && s.stack().length === 1 && vmap(s, 0, true).total === '1', 'back in the caller (module frame) at line 8 with total=1', at(s) + ' depth ' + s.stack().length);
      }),
      T('I08', 'Step Into/Over on plain statements (a for line enters its body), Step Out at top level finishes', async () => {
        const s = mk(SRC, { 'main.nf': [6] });
        await s.start(); const a = at(s);
        await s.resume('into'); const b = at(s);
        await s.resume('over'); const c = at(s), total = vmap(s, 0, true).total;
        await s.resume('out');
        return res(a === 'main.nf:6' && b === 'main.nf:7' && c === 'main.nf:8' && total === '0' && s.state === 'finished' && s.output().join() === '6', '6 -> 7 -> 8 (first body statement, total=0) -> Step Out runs to the end printing 6', [a, b, c, total, s.state, s.output().join()].join(' '));
      }),
      T('I09', 'Stop ends a running program promptly and cleanly', async () => {
        let slices = 0, s;
        s = mk('while true {\n    let x = 1\n}', null, { maxSteps: 1000000, sliceSteps: 50, schedule: () => { if (++slices === 3) s.stop(); return Promise.resolve(); } });
        await s.start();
        const it = s.interp;
        return res(s.state === 'stopped' && it.steps < 5000 && it.frames.length === 0 && it.depth === 0 && it.evalDepth === 0, 'stopped after a few slices with all bookkeeping unwound', s.state + ' steps ' + it.steps + ' frames ' + it.frames.length);
      }),
      T('I10', 'Stop while paused; later controls do nothing', async () => {
        const s = mk(SRC, { 'main.nf': [3] });
        await s.start(); s.stop();
        const after = s.state;
        await s.resume('continue'); s.stop(); s.requestPause();
        return res(after === 'stopped' && s.state === 'stopped' && s.inspect(0) === null && s.interp.frames.length === 0, 'stopped, inspection unavailable, nothing resumes', after + ' ' + s.state);
      }),
      T('I11', 'Variables show current values after assignments', async () => {
        const s = mk('let a = 1\nlet b = a + 1\na = 10\nsay a', { 'main.nf': [4] });
        await s.start();
        const l = vmap(s, 0, true);
        return res(l.a === '10' && l.b === '2', 'a=10, b=2', JSON.stringify(l));
      }),
      T('I12', 'Locals are separated from outer scopes', async () => {
        const s = mk(SRC, { 'main.nf': [3] });
        await s.start();
        const loc = vmap(s, 0, true), out = vmap(s, 0, false), caller = vmap(s, 1, true);
        const labels = s.inspect(0).map((x) => x.label + (x.local ? '[local]' : '[outer]')).join();
        return res(Object.keys(loc).sort().join() === 'a,b' && out.total === '0' && out.nums === 'array(3)' && out.add === '<function add>' && caller.total === '0' && labels === 'Function add[local],Module scope: main.nf[outer]', 'locals a,b; outer total,nums,add; the caller frame sees total as its own', labels + ' ' + JSON.stringify(loc));
      }),
      T('I13', 'Arrays and objects are inspected with nesting', async () => {
        const s = mk('let data = {name: "A", tags: ["x", [1, 2]], inner: {n: 1}}\nsay 1', { 'main.nf': [2] });
        await s.start();
        const d = s.inspect(0)[0].vars.find((v) => v.name === 'data').value;
        const tags = d.items[1].v;
        return res(d.t === 'object' && d.items.map((i) => i.k).join() === 'name,tags,inner' && d.items[0].v.s === '"A"' && tags.t === 'array' && tags.items[1].v.items[1].v.s === '2' && d.items[2].v.items[0].v.s === '1', 'object(3) with name, tags (array holding an inner array) and inner', d.s + ' ' + d.items.map((i) => i.k + ':' + i.v.s).join(' '));
      }),
      T('I14', 'Cycles and functions are shown safely, no JavaScript internals', async () => {
        const s = mk('let a = []\npush(a, a)\nlet o = {}\no.me = o\nfun f() {\n}\nsay 1', { 'main.nf': [7] });
        await s.start();
        const v = Object.fromEntries(s.inspect(0)[0].vars.map((x) => [x.name, x.value]));
        const json = JSON.stringify(s.inspect(0));
        return res(v.a.items[0].v.t === 'circular' && v.o.items[0].v.t === 'circular' && v.f.t === 'function' && v.f.s === '<function f>' && !/closure|props|params|"body"/.test(json), 'cycles marked circular; f shown as <function f>; nothing internal leaks', v.a.items[0].v.s + ' | ' + v.f.s);
      }),
      T('I15', 'Large values are capped', async () => {
        const s = mk('let big = []\nlet i = 0\nwhile i < 100 {\n    push(big, i)\n    i = i + 1\n}\nlet text = "' + 'x'.repeat(500) + '"\nlet d = [[[[[[1]]]]]]\nsay 1', { 'main.nf': [9] });
        await s.start();
        const v = Object.fromEntries(s.inspect(0)[0].vars.map((x) => [x.name, x.value]));
        let depth = 0, n = v.d;
        while (n.items && n.items.length) { n = n.items[0].v; depth++; }
        return res(v.big.items.length === 30 && v.big.more === true && v.text.s.length < 260 && /characters/.test(v.text.s) && depth === DEBUG_LIMITS.maxInspectDepth, '30 of 100 elements, a shortened string, nesting cut at depth 4', v.big.items.length + ' items, text ' + v.text.s.length + ' chars, depth ' + depth);
      }),
      T('I16', 'Nested loops keep accurate locations and values', async () => {
        const s = mk('for a in [1, 2] {\n    for b in [10, 20] {\n        say a + b\n    }\n}', { 'main.nf': [3] });
        const seen = [];
        await s.start();
        while (s.state === 'paused') { const l = vmap(s, 0, true); seen.push(s.pausedAt.line + ':' + (vmap(s, 0, true).b || '?') + ':' + s.inspect(0).map((x) => Object.keys(Object.fromEntries(x.vars.map((v) => [v.name, 1])))).flat().join('/')); await s.resume('continue'); }
        const vals = [];
        const s2 = mk('for a in [1, 2] {\n    for b in [10, 20] {\n        say a + b\n    }\n}', { 'main.nf': [3] });
        await s2.start();
        while (s2.state === 'paused') { const all = s2.inspect(0).flatMap((x) => x.vars); vals.push(s2.pausedAt.line + ':' + all.find((v) => v.name === 'a').value.s + ',' + all.find((v) => v.name === 'b').value.s); await s2.resume('continue'); }
        return res(vals.join(' ') === '3:1,10 3:1,20 3:2,10 3:2,20' && s2.output().join() === '11,21,12,22' && seen.length === 4, 'four stops, all on line 3, with (a,b) = (1,10) (1,20) (2,10) (2,20)', vals.join(' ') + ' | ' + s2.output().join());
      }),
      T('I17', 'Recursive calls give a correct call stack', async () => {
        const s = mk(FACT, { 'main.nf': [3] });
        await s.start();
        const st = s.stack();
        const ns = [0, 1, 2, 3].map((i) => vmap(s, i, true).n);
        return res(st.length === 5 && st.map((f) => f.name).join() === 'fact(),fact(),fact(),fact(),main.nf (module)' && ns.join() === '1,2,3,4' && st.slice(0, 3).every((f) => f.callLine === 5 && f.line === (f === st[0] ? 3 : 5)) && st[3].callLine === 7 && st[4].line === 7, 'four fact() frames (n = 1,2,3,4) above the module; inner calls from line 5, the outer one from line 7', st.map((f) => f.name + '@' + f.line + (f.callLine ? '<' + f.callLine : '')).join(' ') + ' n=' + ns.join());
      }),
      T('I18', 'An error pauses with its location, stack and variables, then fails cleanly', async () => {
        const s = mk('fun f(x) {\n    return missing\n}\nf(7)');
        await s.start();
        const paused = s.state === 'paused' && s.pausedAt.reason === 'error' && s.pausedAt.file === 'main.nf' && s.pausedAt.line === 2 && s.pausedAt.col === 12;
        const st = s.stack().map((f) => f.name).join(), x = vmap(s, 0, true).x;
        await s.resume('continue');
        return res(paused && st === 'f(),main.nf (module)' && x === '7' && s.state === 'failed' && s.error.kind === 'NameError' && s.error.line === 2 && s.error.stackSummary.length === 2, 'paused on the error at 2:12 with f(7) on the stack, then failed with NameError', paused + ' ' + st + ' x=' + x + ' ' + s.state);
      }),
      T('I19', 'Stepping cannot bypass the step limit', async () => {
        const bps = { 'main.nf': [2] };
        const s = mk('while true {\n    let x = 1\n}', bps, { maxSteps: 3000, pauseOnError: false });
        let pauses = 0;
        await s.start();
        while (s.state === 'paused' && pauses < 20) { pauses++; await s.resume('into'); }
        bps['main.nf'] = [];
        await s.resume('continue');
        return res(pauses === 20 && s.state === 'failed' && s.error.category === 'ResourceLimitError' && s.interp.steps > 3000 && /step limit/.test(s.error.message), '20 steps taken, then the step limit ends the run', pauses + ' ' + s.state + ' ' + (s.error && s.error.category) + ' steps ' + s.interp.steps);
      }),
      T('I20', 'The recursion limit still applies while debugging', async () => {
        const s = mk('fun r() {\n    return r()\n}\nr()');
        await s.start();
        const stack = s.stack().length, reason = s.pausedAt && s.pausedAt.reason;
        await s.resume('continue');
        return res(reason === 'error' && stack === LIMITS.maxDepth + 1 && s.state === 'failed' && s.error.category === 'ResourceLimitError' && /Recursion limit/.test(s.error.message), 'paused on the limit with ' + (LIMITS.maxDepth + 1) + ' frames, then failed', reason + ' frames ' + stack + ' ' + s.state);
      }),
      T('I21', 'Repeated sessions do not leak state', async () => {
        const a = mk('let secret = 5\nsay secret'); await a.start();
        const b = mk('say secret', null, { pauseOnError: false }); await b.start();
        const c = mk('let secret = 5\nsay secret'); await c.start();
        const sameTrace = JSON.stringify(a.getTrace().map((e) => [e.seq, e.kind, e.line])) === JSON.stringify(c.getTrace().map((e) => [e.seq, e.kind, e.line]));
        return res(a.state === 'finished' && b.state === 'failed' && b.error.kind === 'NameError' && c.output().join() === '5' && sameTrace && a.interp !== c.interp && b.getTrace()[0].seq === 1, 'a later session cannot see an earlier one\'s variables; identical sessions behave identically', [a.state, b.state, c.state, sameTrace].join());
      }),
      T('I22', 'Normal Run is unaffected by debugging', async () => {
        const p = PROJECT_SAMPLES[0];
        const before = runProject(p.files, p.main, { maxSteps: TEST_MAX_STEPS }).out.join('|');
        const s = mk(p.files, { 'math.nf': [4] }, { entry: p.main });
        await s.start();
        const during = runProject(p.files, p.main, { maxSteps: TEST_MAX_STEPS }).out.join('|');
        s.stop();
        const after = runProject(p.files, p.main, { maxSteps: TEST_MAX_STEPS }).out.join('|');
        return res(before === during && during === after && before.indexOf('Lucky number: 49') !== -1, 'Run gives the same output before, during and after a debug session', before === after ? 'identical' : before + ' / ' + after);
      }),
      T('I23', 'Breakpoint inside an imported module', async () => {
        const files = { 'math.nf': SQ, 'main.nf': 'import { square } from "math.nf"\nsay square(6)' };
        const s = mk(files, { 'math.nf': [2] });
        await s.start();
        const where = at(s), st = s.stack(), n = vmap(s, 0, true).n;
        await s.resume('continue');
        const ok = where === 'math.nf:2' && st[0].name === 'square()' && st[0].file === 'math.nf' && st[1].name === 'main.nf (module)' && st[0].callFile === 'main.nf' && st[0].callLine === 2 && n === '6' && s.state === 'finished' && s.output().join() === '36';
        return res(ok, 'paused at math.nf:2 in square() called from main.nf line 2 with n=6; then output 36', where + ' ' + st.map((f) => f.name + '@' + f.file + ':' + f.line).join(' < ') + ' n=' + n + ' ' + s.state);
      }),
      T('I24', 'Breakpoint while a module initialises', async () => {
        const files = { 'math.nf': 'say "init"\nexport let x = 1', 'main.nf': 'import { x } from "math.nf"\nsay x' };
        const s = mk(files, { 'math.nf': [1] });
        await s.start();
        const st = s.stack().map((f) => f.name + '@' + f.file + ':' + f.line).join(' < ');
        await s.resume('continue');
        return res(st === 'math.nf (module)@math.nf:1 < main.nf (module)@main.nf:1' && s.state === 'finished' && s.output().join() === 'init,1', 'stack shows math.nf initialising from the import at main.nf:1; output init, 1', st + ' ' + s.state);
      }),
      T('I25', 'Step Into crosses into another file; Step Out leaves it', async () => {
        const files = { 'math.nf': SQ, 'main.nf': 'import { square } from "math.nf"\nsay square(6)' };
        const s = mk(files, { 'main.nf': [2] });
        await s.start(); const a = at(s);
        await s.resume('into'); const b = at(s), depth = s.stack().length;
        await s.resume('out');
        return res(a === 'main.nf:2' && b === 'math.nf:2' && depth === 2 && s.state === 'finished' && s.output().join() === '36', 'main.nf:2 -> math.nf:2 (depth 2) -> finished with 36', [a, b, depth, s.state, s.output().join()].join(' '));
      }),
      T('I26', 'After a failed run the debugger is usable again', async () => {
        const bad = mk('say missing', null, { pauseOnError: false });
        await bad.start();
        const failed = bad.state === 'failed' && bad.stack().length === 1;
        await bad.resume('continue'); bad.stop();
        const good = mk(SRC, { 'main.nf': [10] });
        await good.start();
        return res(failed && bad.state === 'failed' && good.state === 'paused' && vmap(good, 0, true).total === '6', 'the failed session stays failed; a new session pauses normally', [failed, bad.state, good.state].join());
      }),
      T('I27', 'Pause request stops a running loop at a statement', async () => {
        let slices = 0, s;
        s = mk('let i = 0\nwhile i < 100000 {\n    i = i + 1\n}', null, { maxSteps: 2000000, sliceSteps: 100, schedule: () => { if (++slices === 2) s.requestPause(); return Promise.resolve(); } });
        await s.start();
        const ok = s.state === 'paused' && s.pausedAt.reason === 'pause' && (s.pausedAt.line === 3 || s.pausedAt.line === 2);
        const i = Number(vmap(s, 0, true).i);
        await s.resume('continue');
        return res(ok && i > 0 && s.state === 'finished', 'paused mid-loop (i > 0), then ran to the end', s.state + ' i=' + i);
      }),
      T('I28', 'Pause request lands in a loop with an empty body', async () => {
        let slices = 0, s;
        s = mk('while true {\n}', null, { maxSteps: 1000000, sliceSteps: 50, schedule: () => { if (++slices === 2) s.requestPause(); return Promise.resolve(); } });
        await s.start();
        const ok = s.state === 'paused' && s.pausedAt.reason === 'pause' && s.pausedAt.line === 1;
        s.stop();
        return res(ok && s.state === 'stopped', 'paused at line 1, then stopped', s.state);
      }),
      T('I29', 'Trace: events, ring limit, clear and statement switch', async () => {
        const s = mk(SRC, { 'main.nf': [3] }, { maxTrace: 20 });
        await s.start();
        const kinds = new Set(s.getTrace().map((e) => e.kind));
        await s.resume('continue'); await s.resume('continue'); await s.resume('continue');
        const n = s.getTrace().length, dropped = s.traceDropped;
        s.clearTrace();
        const off = mk(SRC, null, { traceStatements: false }); await off.start();
        const offKinds = new Set(off.getTrace().map((e) => e.kind));
        const full = mk(SRC, null); await full.start();
        const fk = new Set(full.getTrace().map((e) => e.kind));
        return res(n <= 20 && dropped > 0 && s.getTrace().length === 0 && !offKinds.has('stmt') && offKinds.has('enter') && offKinds.has('return') && ['start', 'stmt', 'enter', 'return', 'end'].every((k) => fk.has(k)) && kinds.has('breakpoint'), 'capped at 20 events with older ones dropped; clear works; statements can be switched off', 'n=' + n + ' dropped=' + dropped + ' off=' + Array.from(offKinds).join());
      }),
      T('I30', 'Paused time does not count towards the time limit', async () => {
        const s = mk('let i = 0\nwhile i < 400 {\n    i = i + 1\n}\nsay i', { 'main.nf': [1] });
        await s.start();
        s.interp.maxMs = 100;
        const t0 = s.interp.t0;
        await new Promise((r) => setTimeout(r, 250));
        await s.resume('continue');
        return res(s.state === 'finished' && s.output().join() === '400' && s.interp.t0 - t0 >= 200, 'finished normally after a 250 ms pause with a 100 ms time limit', s.state + ' shifted ' + (s.interp.t0 - t0) + ' ms');
      }),
      T('I31', 'Breakpoint helpers: valid lines and edits', async () => {
        const src = '// c\nlet a = 1\n\nfun f() {\n    return 1\n}\nif a == 1 {\n    say a\n} else {\n    say 2\n}\nexport let z = 3';
        const sl = statementLines(src).lines.join();
        const bad = statementLines('let = 1');
        const sh = [
          shiftBreakpoints([3, 5], 'a\nb\nc\nd\ne', 'a\nNEW\nb\nc\nd\ne').join(),
          shiftBreakpoints([2, 4], 'a\nb\nc\nd\ne', 'a\nd\ne').join(),
          shiftBreakpoints([2], 'a\nb\nc', 'a\nbb\nc').join(),
          shiftBreakpoints([1, 3], 'a\nb\nc', 'a\nb\nc\nd').join(),
        ];
        return res(sl === '2,4,5,7,8,10,12' && bad.ok === false && sh.join('|') === '4,6|2|2|1,3', 'statement lines 2,4,5,7,8,10,12; edits move or drop breakpoints correctly', sl + ' ' + sh.join('|'));
      }),
      T('I32', 'break, continue and loops step consistently', async () => {
        const s = mk('for n in [1, 2, 3] {\n    if n == 2 {\n        continue\n    }\n    say n\n}\nsay "done"', { 'main.nf': [1] });
        const lines = [];
        await s.start();
        while (s.state === 'paused') { lines.push(s.pausedAt.line); await s.resume('into'); }
        return res(lines.join() === '1,2,5,2,3,2,5,7' && s.state === 'finished' && s.output().join() === '1,3,done', 'lines 1,2,5,2,3,2,5,7 then finished (1, 3, done)', lines.join() + ' ' + s.output().join());
      }),
      T('I33', 'return inside a loop inside a function steps correctly', async () => {
        const s = mk('fun first(items) {\n    for x in items {\n        if x > 1 {\n            return x\n        }\n    }\n    return 0\n}\nsay first([1, 2, 3])', { 'main.nf': [9] });
        const lines = [];
        await s.start();
        while (s.state === 'paused') { lines.push(s.pausedAt.line); await s.resume('into'); }
        return res(lines.join() === '9,2,3,3,4' && s.output().join() === '2' && s.state === 'finished', 'lines 9,2,3,3,4 then the return ends the call (output 2)', lines.join() + ' ' + s.output().join());
      }),
      T('I34', 'Step Out at the top level runs to the end', async () => {
        const s = mk(SRC, { 'main.nf': [1] });
        await s.start(); await s.resume('out');
        return res(s.state === 'finished' && s.output().join() === '6', 'finished with 6', s.state);
      }),
      T('I35', 'Statements sharing a line pause once there', async () => {
        const s = mk('say 1 say 2', { 'main.nf': [1] });
        await s.start(); const first = at(s);
        await s.resume('continue');
        return res(first === 'main.nf:1' && s.state === 'finished' && s.output().join() === '1,2', 'one pause on line 1, then finished', first + ' ' + s.state);
      }),
      T('I36', 'Breakpoint inside a function called twice in one expression', async () => {
        const s = mk('fun f(x) {\n    return x * 2\n}\nsay f(1) + f(2)', { 'main.nf': [2] });
        const xs = [];
        await s.start();
        while (s.state === 'paused') { xs.push(vmap(s, 0, true).x); await s.resume('continue'); }
        return res(xs.join() === '1,2' && s.output().join() === '6', 'two stops with x=1 then x=2, output 6', xs.join() + ' ' + s.output().join());
      }),
      T('I39', 'Debugger practice example: breakpoints, stack and values', async () => {
        const ex = EXAMPLES.find((x) => x.id === 'debugdemo');
        const s = mk(ex.src, { 'main.nf': [6, 12] });
        await s.start();
        const first = at(s), st1 = s.stack().map((f) => f.name).join(' < ');
        const student = s.inspect(0).flatMap((x) => x.vars).find((v) => v.name === 'student').value;
        const named = student.items[0].v.s === '"Ada"' && student.items[1].v.items.length === 3;
        await s.resume('continue');
        const second = at(s), st2 = s.stack().map((f) => f.name).join(' < '), loc = vmap(s, 0, true);
        const outer = vmap(s, 0, false);
        while (s.state === 'paused') await s.resume('continue');
        const ok = first === 'main.nf:12' && st1 === 'describe() < main.nf (module)' && named && second === 'main.nf:6' && st2 === 'average() < describe() < main.nf (module)' && loc.total === '0' && loc.v === '90' && outer.average === '<function average>' && s.state === 'finished' && s.output().join() === 'Ada: pass,Tunde: retake';
        return res(ok, 'stops at line 12 in describe() (student = Ada with 3 scores), then at line 6 in average() with total=0, v=90; prints Ada: pass and Tunde: retake', [first, st1, named, second, st2, 'total=' + loc.total, 'v=' + loc.v, s.state, s.output().join()].join(' | '));
      }),
      T('I38', 'Variables and stack are withheld while running, so they are never stale', async () => {
        const seen = [];
        let s;
        s = mk('let i = 0\nwhile i < 300 {\n    i = i + 1\n}', null, { sliceSteps: 100, schedule: () => { seen.push(s.state + ':' + (s.inspect(0) === null) + ':' + s.stack().length); return Promise.resolve(); } });
        await s.start();
        return res(seen.length > 3 && seen.every((x) => x === 'running:true:0') && s.state === 'finished', 'while running, inspect() is null and the stack is empty at every slice', seen.length + ' slices, first: ' + seen[0]);
      }),
      T('I37', 'Syntax errors fail before running anything', async () => {
        const s = mk('say 1\nlet = 2', { 'main.nf': [1] });
        await s.start();
        return res(s.state === 'failed' && s.error.category === 'ParseError' && s.error.line === 2 && s.output().length === 0 && s.stack().length === 0, 'failed with a ParseError at line 2 and no output', s.state + ' ' + (s.error && s.error.category));
      }),
    ];
  })(),

  // ---- J. Lexer and parser (unit tests on tokens and the AST)
  ...(() => {
    const J = 'J. Lexer and parser';
    const lex = (src) => new Lexer(src).tokenize();
    const parse = (src) => new Parser(lex(src)).parseProgram();
    const T = (id, name, fn) => ({ id, name, category: J, check: fn });
    const r = (pass, expected, actual) => ({ pass, expected, actual });
    // S-expression of an expression node, so tree shapes are easy to compare.
    const sx = (n) => {
      switch (n.type) {
        case 'Lit': return JSON.stringify(n.value);
        case 'Var': return n.name;
        case 'Binary': case 'Logical': return '(' + n.op + ' ' + sx(n.left) + ' ' + sx(n.right) + ')';
        case 'Unary': return '(' + n.op + ' ' + sx(n.arg) + ')';
        case 'Call': return '(call ' + sx(n.callee) + n.args.map((a) => ' ' + sx(a)).join('') + ')';
        case 'Index': return '(index ' + sx(n.object) + ' ' + sx(n.index) + ')';
        case 'Member': return '(member ' + sx(n.object) + ' ' + n.name + ')';
        case 'ArrayLit': return '[' + n.items.map(sx).join(' ') + ']';
        case 'ObjectLit': return '{' + n.entries.map((e) => e.key + ':' + sx(e.value)).join(' ') + '}';
        default: return '?' + n.type;
      }
    };
    const exprOf = (src) => sx(parse('say ' + src).body[0].value);
    const lexErr = (src) => { try { lex(src); return null; } catch (e) { return e; } };
    const parseErr = (src) => { try { parse(src); return null; } catch (e) { return e; } };
    return [
      T('J01', 'Tokens carry type, value, line and column', () => {
        const t = lex('let x = 10 // note\nsay "a\\tb"');
        const got = t.map((k) => k.type + ':' + String(k.value).replace('\t', '<tab>') + '@' + k.line + ':' + k.col).join(' ');
        const want = 'kw:let@1:1 ident:x@1:5 op:=@1:7 number:10@1:9 kw:say@2:1 string:a<tab>b@2:5 eof:null@2:11';
        return r(got === want, want, got);
      }),
      T('J02', 'Number tokens', () => {
        const v = lex('1 2.5 0.25 100').filter((k) => k.type === 'number').map((k) => k.value).join();
        return r(v === '1,2.5,0.25,100', '1,2.5,0.25,100', v);
      }),
      T('J03', 'Invalid numeric literals are lexical errors at their start', () => {
        const bad = ['1.', '1.2.3', '12abc', '5_5'].filter((s) => { const e = lexErr('say ' + s); return !(e && e.category === 'LexicalError' && e.line === 1 && e.col === 5); });
        return r(!bad.length, 'all four rejected at column 5', bad.length ? 'not rejected correctly: ' + bad.join(' ') : 'all rejected');
      }),
      T('J04', 'String tokens: quotes and escapes', () => {
        const t = lex('"a\\nb" \'c\\\'d\' "q\\"q" "t\\\\t"').filter((k) => k.type === 'string').map((k) => k.value);
        const ok = t.length === 4 && t[0] === 'a\nb' && t[1] === "c'd" && t[2] === 'q"q' && t[3] === 't\\t';
        return r(ok, 'four strings with escapes resolved', JSON.stringify(t));
      }),
      T('J05', 'Invalid escapes and unterminated strings', () => {
        const a = lexErr('say "a\\qb"'), b = lexErr('say "abc'), c = lexErr("say 'abc\nsay 1");
        const ok = a && a.col === 7 && /Invalid escape/.test(a.message) && b && b.col === 5 && /Unterminated/.test(b.message) && c && c.line === 1 && c.col === 5;
        return r(!!ok, 'escape at 1:7, unterminated at 1:5 (also across a line break)', [a && a.col, b && b.col, c && c.col].join(','));
      }),
      T('J06', 'Operators and punctuation', () => {
        const ops = lex('<= >= == != < > = + - * / % ( ) { } [ ] , : .').filter((k) => k.type === 'op').map((k) => k.value).join(' ');
        const want = '<= >= == != < > = + - * / % ( ) { } [ ] , : .';
        return r(ops === want, want, ops);
      }),
      T('J07', 'Reserved words are keywords; other names are identifiers', () => {
        const kws = ['flow', 'let', 'say', 'if', 'else', 'while', 'for', 'in', 'break', 'continue', 'fun', 'return', 'import', 'export', 'true', 'false', 'null', 'and', 'or', 'not'];
        const bad = kws.filter((w) => lex(w)[0].type !== 'kw').concat(['from', 'type', 'length', 'keys', 'x1', '_x'].filter((w) => lex(w)[0].type !== 'ident'));
        return r(!bad.length, 'every reserved word is a keyword; from, type, length are identifiers', bad.join(' ') || 'correct');
      }),
      T('J08', 'Newline flags mark where lines begin', () => {
        const t = lex('a\nb c');
        return r(t[0].nl === false && t[1].nl === true && t[2].nl === false, 'b starts a line, c does not', t.map((k) => k.nl).join());
      }),
      T('J09', 'Columns count tabs as one; CRLF line breaks', () => {
        const t = lex('\tlet x = 1\r\nsay x');
        return r(t[0].col === 2 && t[0].line === 1 && t[4].line === 2 && t[4].col === 1, 'let at 1:2 (a tab is one column), say at 2:1', t[0].line + ':' + t[0].col + ' ' + t[4].line + ':' + t[4].col);
      }),
      T('J10', 'Comments are skipped', () => {
        const t = lex('// only a comment\nsay 1 // trailing').map((k) => k.type).join();
        return r(t === 'kw,number,eof', 'kw,number,eof', t);
      }),
      T('J11', 'Illegal characters are reported at their position', () => {
        const bad = [['@', 5], ['#', 5], ['$', 5], ['!', 5], ['&', 5], ['`', 5]].filter(([ch, col]) => { const e = lexErr('say ' + ch); return !(e && e.category === 'LexicalError' && e.col === col && e.message.indexOf("Unexpected character '" + ch + "'") === 0); });
        return r(!bad.length, 'six illegal characters rejected with their position', bad.map((x) => x[0]).join(' ') || 'all rejected');
      }),
      T('J12', 'Precedence: * binds tighter than +, parentheses override', () => {
        const a = exprOf('1 + 2 * 3'), b = exprOf('(1 + 2) * 3');
        return r(a === '(+ 1 (* 2 3))' && b === '(* (+ 1 2) 3)', '(+ 1 (* 2 3)) and (* (+ 1 2) 3)', a + ' ' + b);
      }),
      T('J13', 'Left associativity', () => {
        const a = exprOf('1 - 2 - 3'), b = exprOf('8 / 4 / 2'), c = exprOf('1 < 2 == true');
        return r(a === '(- (- 1 2) 3)' && b === '(/ (/ 8 4) 2)' && c === '(== (< 1 2) true)', '(- (- 1 2) 3), (/ (/ 8 4) 2), (== (< 1 2) true)', [a, b, c].join(' '));
      }),
      T('J14', 'Unary minus binds tighter than *; not binds looser than comparison', () => {
        const a = exprOf('-2 * 3'), b = exprOf('not a == b'), c = exprOf('- -2'), d = exprOf('not not x');
        return r(a === '(* (- 2) 3)' && b === '(not (== a b))' && c === '(- (- 2))' && d === '(not (not x))', '(* (- 2) 3), (not (== a b)), (- (- 2)), (not (not x))', [a, b, c, d].join(' '));
      }),
      T('J15', 'and binds tighter than or', () => {
        const a = exprOf('a and b or c'), b = exprOf('a or b and c');
        return r(a === '(or (and a b) c)' && b === '(or a (and b c))', '(or (and a b) c) and (or a (and b c))', a + ' ' + b);
      }),
      T('J16', 'Calls, indexing and property access chain left to right', () => {
        const a = exprOf('f(1)(2)'), b = exprOf('a[0].b'), c = exprOf('a.b[1](x)'), d = exprOf('[[1], 2][0][0]');
        return r(a === '(call (call f 1) 2)' && b === '(member (index a 0) b)' && c === '(call (index (member a b) 1) x)' && d === '(index (index [[1] 2] 0) 0)', 'postfix operators nest from the left', [a, b, c, d].join(' '));
      }),
      T('J17', 'Array and object literals', () => {
        const a = exprOf('[1, "a", [2]]'), b = exprOf('{a: 1, "b c": [2], if: x}'), c = exprOf('[]'), d = exprOf('{}');
        return r(a === '[1 "a" [2]]' && b === '{a:1 b c:[2] if:x}' && c === '[]' && d === '{}', '[1 "a" [2]], {a:1 b c:[2] if:x}, [], {}', [a, b, c, d].join(' | '));
      }),
      T('J18', 'Program parts: title, imports, exports', () => {
        const p = parse('flow "T"\nimport { a, b } from "m.nf"\nexport let x = 1\nexport fun f() {\n}');
        const ok = p.title === 'T' && p.imports.length === 1 && p.imports[0].names.map((n) => n.name).join() === 'a,b' && p.imports[0].path === 'm.nf' && p.exports.join() === 'x,f' && p.body.length === 3;
        return r(ok, 'title T, one import of a,b from m.nf, exports x and f, three statements', JSON.stringify([p.title, p.imports.length, p.exports]));
      }),
      T('J19', 'Statement nodes carry their keyword position', () => {
        const p = parse('let a = 1\n  say a\nwhile a < 2 {\n}\nfor x in [1] {\n}\nfun f(p, q) {\n    return p\n}');
        const got = p.body.map((s) => s.type + '@' + s.line + ':' + s.col).join(' ');
        const want = 'Let@1:1 Say@2:3 While@3:1 For@5:1 FunDecl@7:1';
        const f = p.body[4];
        return r(got === want && f.params.join() === 'p,q' && f.body[0].type === 'Return', want, got);
      }),
      T('J20', 'else-if chains nest in the else branch', () => {
        const p = parse('if a {\n}\nelse if b {\n}\nelse {\n}');
        const i = p.body[0];
        const ok = i.type === 'If' && i.otherwise.length === 1 && i.otherwise[0].type === 'If' && Array.isArray(i.otherwise[0].otherwise) && i.otherwise[0].otherwise.length === 0;
        return r(ok, 'If whose otherwise holds one If (with an empty else block)', JSON.stringify(i.otherwise.map((x) => x.type)));
      }),
      T('J21', 'Object literals and blocks are never confused', () => {
        const a = parse('if x == {} {\n}').body[0];
        const b = parseErr('{a: 1}');
        const c = parse('for k in {a: 1} {\n}').body[0];
        const ok = a.type === 'If' && sx(a.cond) === '(== x {})' && b && b.category === 'ParseError' && b.col === 1 && c.type === 'For' && sx(c.iter) === '{a:1}';
        return r(!!ok, 'an object after == and in for; a line cannot start with one', sx(a.cond) + ' / ' + (b ? b.message : 'no error'));
      }),
      T('J22', 'An operator at the start of a line begins a new statement; one at the end continues', () => {
        const a = parse('let a = 1 +\n    2');
        const b = parseErr('let a = 1\n+ 2');
        const c = parse('say (1\n    + 2)');
        return r(sx(a.body[0].init) === '(+ 1 2)' && b && b.category === 'ParseError' && sx(c.body[0].value) === '(+ 1 2)', 'trailing operator and brackets continue; a leading operator starts a statement (an error here)', sx(a.body[0].init) + ' / ' + (b ? b.message : 'no error'));
      }),
      T('J23', 'Operator and call nodes point at the operator or the opening bracket', () => {
        const p = parse('say 1 + 2\nsay f(3)\nsay a[0]\nsay o.k');
        const pos = p.body.map((s) => s.value.type + '@' + s.value.line + ':' + s.value.col).join(' ');
        const want = 'Binary@1:7 Call@2:6 Index@3:6 Member@4:6';
        return r(pos === want, want, pos);
      }),
      T('J24', 'Syntax errors are reported, never skipped', () => {
        const cases = ['let', 'let x', 'let x =', 'say', 'if {\n}', 'while {\n}', 'fun {\n}', 'fun f( {\n}', 'say (', 'say [1', 'say {a', 'say f(1', 'for x {\n}', 'import', 'export', 'x = ', 'say 1 +'];
        const bad = cases.filter((c) => { const e = parseErr(c); return !(e && e.category === 'ParseError' && e.line >= 1 && e.col >= 1); });
        return r(!bad.length, 'all 17 incomplete programs give a ParseError with a position', bad.length ? 'not rejected: ' + bad.join(' | ') : 'all rejected');
      }),
    ];
  })(),

  // ---- K. Standard library
  ...(() => {
    const K = 'K. Standard library';
    let n = 0;
    const id = () => 'K' + String(++n).padStart(3, '0');
    const okRows = [
      ['startsWith', 'say startsWith("NodeFlow", "Node")\nsay startsWith("NodeFlow", "flow")\nsay startsWith("abc", "")\nsay startsWith("", "")\nsay startsWith("", "a")\nsay startsWith("ab", "abc")\nsay startsWith("NodeFlow", "node")', ['true', 'false', 'true', 'true', 'false', 'false', 'false']],
      ['endsWith', 'say endsWith("report.nf", ".nf")\nsay endsWith("report.nf", ".js")\nsay endsWith("abc", "")\nsay endsWith("", "")\nsay endsWith("", "a")\nsay endsWith("bc", "abc")\nsay endsWith("report.NF", ".nf")', ['true', 'false', 'true', 'true', 'false', 'false', 'false']],
      ['replace replaces every occurrence', 'say replace("a-b-c", "-", "+")\nsay replace("aaa", "a", "b")\nsay replace("abc", "x", "y")\nsay replace("abc", "b", "")', ['a+b+c', 'bbb', 'abc', 'ac']],
      ['replace is plain text, not a pattern', 'say replace("a.b.c", ".", "!")\nsay replace("aXb", "X", "$&")\nsay replace("a+b", "+", "-")', ['a!b!c', 'a$&b', 'a-b']],
      ['replace on empty text and an overlong search', 'say "[" + replace("", "a", "b") + "]"\nsay replace("ab", "abc", "x")', ['[]', 'ab']],
      ['replace is case-sensitive', 'say replace("The the THE", "the", "a")', ['The a THE']],
      ['split', 'say split("a,b,c", ",")\nsay split("abc", "")\nsay split("abc", "x")\nsay split("a, b", ", ")\nsay split("a,,b", ",")', ['["a", "b", "c"]', '["a", "b", "c"]', '["abc"]', '["a", "b"]', '["a", "", "b"]']],
      ['split edge cases', 'say split("", ",")\nsay length(split("", ","))\nsay split("", "")\nsay length(split("", ""))\nsay split(",", ",")', ['[""]', '1', '[]', '0', '["", ""]']],
      ['join', 'say join(["a", "b", "c"], "-")\nsay join([1, 2, 3], ", ")\nsay join(["a"], ",")\nsay "[" + join([], ",") + "]"\nsay join([1, true, null, "x"], " ")', ['a-b-c', '1, 2, 3', 'a', '[]', '1 true null x']],
      ['join and split round trip', 'let parts = split("x=1;y=2", ";")\nsay join(parts, " | ")\nsay join(split("a b c", " "), "")', ['x=1 | y=2', 'abc']],
      ['upper, lower and trim on empty or blank text', 'say "[" + upper("") + "]"\nsay "[" + lower("") + "]"\nsay "[" + trim("   ") + "]"\nsay "[" + trim("\\n\\t x \\n") + "]"\nsay lower("ÀB")', ['[]', '[]', '[]', '[x]', 'àb']],
      ['contains', 'say contains("NodeFlow", "Flow")\nsay contains("NodeFlow", "flow")\nsay contains("abc", "")\nsay contains("", "")\nsay contains("", "a")', ['true', 'false', 'true', 'true', 'false']],
      ['length of strings and arrays', 'say length("")\nsay length("héllo")\nsay length([])\nsay length("😀")\nsay length([[], []])', ['0', '5', '0', '2', '2']],
      ['older names are aliases of the new ones', 'say len("abc") == length("abc")\nsay str([1, "a"]) == toString([1, "a"])\nsay num("4") == toNumber("4")', ['true', 'true', 'true']],
      ['toString of every type', 'say toString(5)\nsay toString(true)\nsay toString(null)\nsay toString("x")\nsay toString([1, "a", [2]])\nsay toString({a: 1})\nsay toString(length)', ['5', 'true', 'null', 'x', '[1, "a", [2]]', '{a: 1}', '<function length>']],
      ['type of every value', 'say type(1)\nsay type("a")\nsay type(true)\nsay type(null)\nsay type([])\nsay type({})\nsay type(length)\nsay type(type)\nsay type(type(1))', ['number', 'string', 'boolean', 'null', 'array', 'object', 'function', 'function', 'string']],
      ['type of user functions and results', 'fun f() {\n}\nsay type(f)\nsay type(f())\nsay type(1 == 1)\nsay type([1][0])', ['function', 'null', 'boolean', 'number']],
      ['toNumber accepts decimal text', 'say toNumber("42")\nsay toNumber(" 7 ")\nsay toNumber("-2")\nsay toNumber("+3")\nsay toNumber(".5")\nsay toNumber("5.")\nsay toNumber("1e3")\nsay toNumber("2.5E-1")\nsay toNumber(5)', ['42', '7', '-2', '3', '0.5', '5', '1000', '0.25', '5']],
      ['abs, floor and ceil', 'say abs(-0.5)\nsay abs(0)\nsay floor(-0.5)\nsay floor(7)\nsay ceil(-0.5)\nsay ceil(0.2)', ['0.5', '0', '-1', '7', '0', '1']],
      ['round: halves, digits and negatives', 'say round(0.5)\nsay round(-0.5)\nsay round(1.5)\nsay round(1.005, 2)\nsay round(1234.5678, 2)\nsay round(5, 2)\nsay round(2.675, 2)\nsay round(-1.005, 2)\nsay round(0.1 + 0.2, 1)', ['1', '-1', '2', '1.01', '1234.57', '5', '2.68', '-1.01', '0.3']],
      ['min and max', 'say min(2, -3)\nsay max(2.5, 2)\nsay min(1, 1)\nsay max(-1, -2)', ['-3', '2.5', '1', '-1']],
      ['sqrt', 'say sqrt(16)\nsay sqrt(0)\nsay sqrt(2)\nsay sqrt(0.25)\nsay round(sqrt(10), 4)', ['4', '0', '1.41421356237', '0.5', '3.1623']],
      ['pow', 'say pow(2, 10)\nsay pow(2, 0.5)\nsay pow(2, -1)\nsay pow(0, 0)\nsay pow(-2, 3)\nsay pow(-2, 2)\nsay pow(5, 0)\nsay pow(10, 2.5) > 316', ['1024', '1.41421356237', '0.5', '1', '-8', '4', '1', 'true']],
      ['keys and has', 'let o = {b: 1, a: 2}\nsay keys(o)\nsay has(o, "a")\nsay has(o, "z")\nsay has({}, "a")\nsay keys({})\nsay has({"two words": 1}, "two words")', ['["b", "a"]', 'true', 'false', 'false', '[]', 'true']],
      ['push returns the length, pop returns the value', 'let a = []\nsay push(a, "x")\nsay push(a, "y")\nsay pop(a)\nsay pop(a)\nsay length(a)', ['1', '2', 'y', 'x', '0']],
      ['built-ins are ordinary values', 'let f = length\nsay f("abc")\nlet fns = [upper, lower]\nsay fns[1]("ABC")\nsay type(fns)', ['3', 'abc', 'array']],
      ['shadowing a built-in only affects your program', 'let max = 5\nsay max + 1\nfun upper(t) {\n    return "mine"\n}\nsay upper("a")\nsay lower("A")', ['6', 'mine', 'a']],
      ['built-ins compose', 'say join(split(upper(trim("  a b  ")), " "), "_")\nsay length(replace("abcabc", "b", "")) + 1\nsay toNumber(join(["1", "2"], "")) + 1', ['A_B', '5', '13']],
      ['built-ins work inside functions and loops', 'fun initials(text) {\n    let out = ""\n    for word in split(text, " ") {\n        out = out + upper(split(word, "")[0])\n    }\n    return out\n}\nsay initials("node flow language")', ['NFL']],
    ].map(([name, src, out]) => ({ id: id(), name, category: K, src, out }));
    const errRows = [
      ['startsWith(1, "a")', 'TypeError'], ['startsWith("a", 1)', 'TypeError'], ['startsWith("a")', 'ArgumentError'],
      ['endsWith(1, "a")', 'TypeError'], ['endsWith("a")', 'ArgumentError'],
      ['replace("a", "", "b")', 'ArgumentError'], ['replace("a", "a")', 'ArgumentError'], ['replace(1, "a", "b")', 'TypeError'], ['replace("a", 1, "b")', 'TypeError'], ['replace("a", "a", 1)', 'TypeError'],
      ['split(1, ",")', 'TypeError'], ['split("a", 1)', 'TypeError'], ['split("a")', 'ArgumentError'],
      ['join("a", ",")', 'TypeError'], ['join(["a"], 1)', 'TypeError'], ['join([[1]], ",")', 'TypeError'], ['join([{}], ",")', 'TypeError'], ['join([upper], ",")', 'TypeError'], ['join(["a"])', 'ArgumentError'],
      ['sqrt(-1)', 'ArgumentError'], ['sqrt("4")', 'TypeError'], ['sqrt()', 'ArgumentError'], ['sqrt(1, 2)', 'ArgumentError'],
      ['pow(2)', 'ArgumentError'], ['pow("2", 2)', 'TypeError'], ['pow(2, "2")', 'TypeError'], ['pow(10, 400)', 'ArgumentError'], ['pow(-8, 0.5)', 'ArgumentError'], ['pow(0, -1)', 'ArgumentError'],
      ['type()', 'ArgumentError'], ['type(1, 2)', 'ArgumentError'],
      ['toNumber("abc")', 'ArgumentError'], ['toNumber("")', 'ArgumentError'], ['toNumber("  ")', 'ArgumentError'], ['toNumber("0x10")', 'ArgumentError'], ['toNumber("0b11")', 'ArgumentError'], ['toNumber("1,5")', 'ArgumentError'],
      ['toNumber("--1")', 'ArgumentError'], ['toNumber("Infinity")', 'ArgumentError'], ['toNumber("1e999")', 'ArgumentError'], ['toNumber("5px")', 'ArgumentError'], ['toNumber(true)', 'ArgumentError'], ['toNumber(null)', 'ArgumentError'],
      ['toNumber([])', 'ArgumentError'], ['toNumber({})', 'ArgumentError'], ['toNumber()', 'ArgumentError'], ['num("0x10")', 'ArgumentError'],
      ['toString()', 'ArgumentError'], ['toString(1, 2)', 'ArgumentError'],
      ['keys([])', 'TypeError'], ['keys(1)', 'TypeError'], ['keys()', 'ArgumentError'], ['has({}, 1)', 'TypeError'], ['has([], "a")', 'TypeError'], ['has({})', 'ArgumentError'],
      ['abs("1")', 'TypeError'], ['floor(null)', 'TypeError'], ['ceil([])', 'TypeError'], ['round({})', 'TypeError'], ['min(1)', 'ArgumentError'], ['max(1, 2, 3)', 'ArgumentError'],
      ['upper(1, 2)', 'ArgumentError'], ['trim()', 'ArgumentError'], ['contains("a")', 'ArgumentError'], ['push([])', 'ArgumentError'], ['pop([], 1)', 'ArgumentError'],
    ].map(([call, kind]) => fail(id(), 'Invalid call: ' + call, K, 'say ' + call, { category: 'RuntimeError', kind, line: 1, col: 5 + call.indexOf('(') }));
    const big = 'let s = "x"\nlet i = 0\nwhile i < 19 {\n    s = s + s\n    i = i + 1\n}\n';
    return [
      ...okRows, ...errRows,
      fail(id(), 'String concatenation is length-limited', K, 'let s = "x"\nlet i = 0\nwhile i < 40 {\n    s = s + s\n    i = i + 1\n}', { category: 'ResourceLimitError', kind: 'LimitError', msg: 'String length limit', line: 4 }),
      fail(id(), 'replace cannot build an over-long string', K, big + 'say length(replace(s, "x", "yy"))', { category: 'ResourceLimitError', kind: 'LimitError', msg: 'String length limit' }),
      fail(id(), 'split cannot build too many pieces', K, 'let s = "x"\nwhile length(s) < 20001 {\n    s = s + s\n}\nsay length(split(s, ""))', { category: 'ResourceLimitError', kind: 'LimitError', msg: 'more than 10000 pieces' }),
      Object.assign(fail(id(), 'join cannot build an over-long string', K, 'let a = []\nlet i = 0\nwhile i < 10000 {\n    push(a, "x")\n    i = i + 1\n}\nsay length(join(a, "' + 'y'.repeat(120) + '"))', { category: 'ResourceLimitError', kind: 'LimitError', msg: 'String length limit' }), { maxSteps: 1000000 }),
      { id: id(), name: 'A string just under the limit is allowed', category: K, check() {
        const r = runProgram(big + 'say length(s)\nsay length(s + "abc")', { maxSteps: TEST_MAX_STEPS });
        return { pass: !r.err && r.out.join() === '524288,524291', expected: '524288 and 524291 characters', actual: r.err ? diagText(r.err) : r.out.join() };
      } },
    ];
  })(),

  // ---- L. Documentation accuracy: the Help and the examples are executed and compared with the real behaviour
  ...(() => {
    const L = 'L. Documentation';
    const T = (id, name, fn) => ({ id, name, category: L, check: fn });
    const commas = (v) => String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    return [
      T('L01', 'Every Help example prints exactly what the Help says', () => {
        const bad = [];
        let n = 0;
        for (const e of HELP) {
          if (!e.example && !e.files) continue;
          n++;
          const files = e.files || { 'main.nf': e.example }, main = e.main || 'main.nf';
          const r = runProject(files, main, { maxSteps: TEST_MAX_STEPS });
          if (e.err) {
            const x = e.err;
            const ok = r.err && (!x.kind || r.err.kind === x.kind) && (!x.line || r.err.line === x.line) && (!x.col || r.err.col === x.col) && (!x.msg || r.err.message.indexOf(x.msg) !== -1);
            if (!ok) bad.push(e.id + ' (' + (r.err ? diagText(r.err) : 'no error') + ')');
          } else if (r.err || r.out.join('\n') !== e.out.join('\n')) bad.push(e.id + ' (' + (r.err ? diagText(r.err) : r.out.join('|')) + ')');
        }
        return { pass: !bad.length && n > 40, expected: 'all ' + n + ' Help examples match their documented output or error', actual: bad.length ? bad.join('; ') : 'all ' + n + ' match' };
      }),
      T('L02', 'Every built-in function is documented, and nothing else is', () => {
        const have = Array.from(new Interpreter({}).base.vars.keys()).sort();
        const docs = new Set();
        HELP.filter((e) => e.kind === 'function').forEach((e) => { docs.add(e.name); e.aliases.forEach((a) => docs.add(a)); });
        const missing = have.filter((x) => !docs.has(x)), extra = Array.from(docs).filter((x) => have.indexOf(x) === -1);
        return { pass: !missing.length && !extra.length && have.length === 28, expected: '28 built-ins, each documented, none invented', actual: 'undocumented: ' + (missing.join(',') || 'none') + '; documented but missing: ' + (extra.join(',') || 'none') + '; built-ins: ' + have.length };
      }),
      T('L03', 'Help entries are complete and well formed', () => {
        const ids = new Set(), problems = [];
        for (const e of HELP) {
          if (ids.has(e.id)) problems.push('duplicate id ' + e.id);
          ids.add(e.id);
          if (!e.cats.length || e.cats.some((c) => HELP_CATS.indexOf(c) === -1)) problems.push(e.id + ': bad category');
          if (!e.text.length || e.text.some((t) => !t)) problems.push(e.id + ': no description');
          if (e.kind === 'function') {
            if (e.sig.indexOf(e.name + '(') !== 0) problems.push(e.id + ': signature');
            if (!e.args.length || !e.returns || !e.example || !e.out || !e.out.length) problems.push(e.id + ': needs arguments, return value and an example with output');
            if (!Array.from(new Interpreter({}).base.vars.keys()).includes(e.name)) problems.push(e.id + ': not a real function');
          }
        }
        const empty = HELP_CATS.filter((c) => !HELP.some((e) => e.cats.indexOf(c) !== -1));
        return { pass: !problems.length && !empty.length, expected: 'unique ids, valid categories, every category used, complete function entries', actual: problems.concat(empty.map((c) => 'empty category ' + c)).join('; ') || 'all well formed' };
      }),
      T('L04', 'Search finds entries by name, alias, category and words', () => {
        const ids = (q, c) => helpSearch(q, c).map((e) => e.id).join();
        const cases = [
          [ids('split').indexOf('split') === 0, 'split first for "split"'],
          [ids('str').split(',').indexOf('toString') !== -1, 'alias str finds toString'],
          [ids('NUM').split(',').indexOf('toNumber') !== -1, 'case-insensitive alias num'],
          [ids('precedence') === 'precedence', 'precedence topic'],
          [helpSearch('xyzzy').length === 0, 'nonsense finds nothing'],
          [helpSearch('', 'Numbers').every((e) => e.cats.indexOf('Numbers') !== -1) && helpSearch('', 'Numbers').length >= 9, 'Numbers category'],
          [helpSearch('', 'All').length === HELP.length && helpSearch('').length === HELP.length, 'empty query lists everything'],
          [ids('break loop').split(',').indexOf('for') !== -1, 'all words must match, in any order'],
          [ids('ceiling') === '', 'no stray matches'],
        ];
        const bad = cases.filter((c) => !c[0]).map((c) => c[1]);
        return { pass: !bad.length, expected: 'all ' + cases.length + ' searches behave', actual: bad.join('; ') || 'all behave' };
      }),
      T('L05', 'Every example program runs and prints its documented output', () => {
        const bad = [];
        for (const ex of EXAMPLES) {
          const r = runProgram(ex.src, { maxSteps: ex.id === 'limit' ? TEST_MAX_STEPS : 200000 });
          if (ex.err) { if (!r.err || r.err.category !== ex.err) bad.push(ex.id + ' should fail with ' + ex.err); }
          else if (!ex.out || !ex.about || r.err || !same(r.out, ex.out)) bad.push(ex.id + (r.err ? ' (' + diagText(r.err) + ')' : ''));
        }
        return { pass: !bad.length && EXAMPLES.length >= 19, expected: 'all ' + EXAMPLES.length + ' examples match, each with an explanation', actual: bad.join('; ') || 'all ' + EXAMPLES.length + ' match' };
      }),
      T('L06', 'The documented number-display quirk is real', () => {
        const r = runProgram('say 0.1 + 0.2\nsay 0.1 + 0.2 == 0.3\nsay abs(0.1 + 0.2 - 0.3) < 0.000001', { maxSteps: TEST_MAX_STEPS });
        return { pass: same(r.out, ['0.3', 'false', 'true']), expected: '0.3, false, true', actual: r.out.join(', ') };
      }),
      T('L07', 'The Help states the real limits', () => {
        const text = HELP.find((e) => e.id === 'limits').text.join(' ');
        const wanted = [commas(LIMITS.maxSteps) + ' evaluation steps', (LIMITS.maxMs / 1000) + ' seconds', LIMITS.maxDepth + ' nested calls', commas(LIMITS.maxEvalDepth) + ' nested expression', LIMITS.maxNesting + ' levels',
          commas(LIMITS.maxSourceChars) + ' characters per file', commas(LIMITS.maxArrayLength) + ' elements', commas(LIMITS.maxObjectKeys) + ' properties', commas(LIMITS.maxStringLength) + ' characters in a string',
          commas(LIMITS.maxOutputLines) + ' lines', LIMITS.maxModules + ' modules', LIMITS.maxProjectFiles + ' files'];
        const missing = wanted.filter((w) => text.indexOf(w) === -1);
        return { pass: !missing.length, expected: 'every limit in the Help equals its value in LIMITS', actual: missing.length ? 'out of date: ' + missing.join('; ') : 'all current' };
      }),
      T('L08', 'The Help lists every reserved word', () => {
        const text = HELP.find((e) => e.id === 'variables').text.join(' ');
        const missing = Array.from(KEYWORDS).filter((k) => new RegExp('\\b' + k + '\\b').test(text) === false);
        return { pass: !missing.length && KEYWORDS.size === 20, expected: 'all 20 reserved words listed', actual: missing.join(',') || 'all listed (' + KEYWORDS.size + ')' };
      }),
      T('L09', 'The version and release notes say what is and is not verified', () => {
        const rel = HELP.find((e) => e.id === 'release'), text = rel ? rel.text.join(' ') : '';
        return { pass: /^1\.0\.\d+$/.test(NF_VERSION) && /NodeFlow 1\.0/.test(rel.title) && /No formal security audit/.test(text) && /Not verified/.test(text) && /Known limitations/.test(text), expected: 'a 1.0.x version; the About entry lists unverified areas, no audit and known limitations', actual: NF_VERSION };
      }),
    ];
  })(),

  // ---- M. Error messages follow fixed formats
  ...(() => {
    const M = 'M. Error messages';
    const rows = [
      ['say x', 'RuntimeError', 'NameError', "Undefined variable 'x'"],
      ['x = 1', 'RuntimeError', 'NameError', "Cannot assign to undeclared variable 'x'. Declare it with 'let' first"],
      ['let a = 1\nlet a = 2', 'RuntimeError', 'NameError', "'a' is already declared in this scope"],
      ['fun f(a) {\n}\nf()', 'RuntimeError', 'ArgumentError', 'f() expects 1 argument(s) but got 0'],
      ['say max(1)', 'RuntimeError', 'ArgumentError', 'max() expects 2 argument(s) but got 1'],
      ['say round()', 'RuntimeError', 'ArgumentError', 'round() expects 1 to 2 argument(s) but got 0'],
      ['say upper(5)', 'RuntimeError', 'TypeError', 'upper() argument 1 must be a string but got number'],
      ['say push(5, 1)', 'RuntimeError', 'TypeError', 'push() argument 1 must be an array but got number'],
      ['say keys(1)', 'RuntimeError', 'TypeError', 'keys() argument 1 must be an object but got number'],
      ['say length(5)', 'RuntimeError', 'TypeError', 'length() argument 1 must be a string or an array but got number'],
      ['say toNumber("abc")', 'RuntimeError', 'ArgumentError', 'toNumber() cannot convert "abc" to a number'],
      ['say 1 / 0', 'RuntimeError', 'RuntimeError', 'Division by zero'],
      ['say 1 % 0', 'RuntimeError', 'RuntimeError', 'Remainder by zero'],
      ['say 1 + true', 'RuntimeError', 'TypeError', "Cannot apply '+' to number and boolean"],
      ['say -"a"', 'RuntimeError', 'TypeError', "Cannot apply '-' to string"],
      ['say not 1', 'RuntimeError', 'TypeError', "'not' needs a boolean but got number"],
      ['say 1 and true', 'RuntimeError', 'TypeError', "'and' needs booleans but got number"],
      ['if 1 {\n}', 'RuntimeError', 'TypeError', 'A condition must be a boolean but got number'],
      ['say 1 < "a"', 'RuntimeError', 'TypeError', "Cannot compare number with string using '<'"],
      ['let n = 5\nsay n[0]', 'RuntimeError', 'TypeError', 'Cannot index a number; only arrays and objects can be indexed'],
      ['let a = [1, 2, 3]\nsay a[3]', 'RuntimeError', 'IndexError', 'Index 3 is out of range (valid indexes are 0 to 2)'],
      ['say [][0]', 'RuntimeError', 'IndexError', 'Index 0 is out of range: the array is empty'],
      ['say [1]["a"]', 'RuntimeError', 'TypeError', 'An array index must be a number but got string'],
      ['say [1][0.5]', 'RuntimeError', 'IndexError', 'An array index must be a whole number but got 0.5'],
      ['let o = {a: 1}\nsay o.b', 'RuntimeError', 'KeyError', "The object has no property 'b' (it has: a)"],
      ['say {}.x', 'RuntimeError', 'KeyError', "The object has no property 'x' (it is empty)"],
      ['let n = 5\nsay n.x', 'RuntimeError', 'TypeError', "Cannot read property 'x' of a value of type number"],
      ['let n = 5\nn.x = 1', 'RuntimeError', 'TypeError', "Cannot set property 'x' on a value of type number"],
      ['say 5()', 'RuntimeError', 'TypeError', 'Cannot call a value of type number'],
      ['for x in 5 {\n}', 'RuntimeError', 'TypeError', 'Cannot iterate over a value of type number; only arrays can be iterated'],
      ['for x in {a: 1} {\n}', 'RuntimeError', 'TypeError', 'Cannot iterate over an object; use keys(object) to loop over its keys'],
      ['fun r() {\n    return r()\n}\nr()', 'ResourceLimitError', 'LimitError', 'Recursion limit of 100 calls reached'],
      ['while true {\n}', 'ResourceLimitError', 'LimitError', 'Execution stopped after 20000 steps (the step limit). A loop may never end'],
      ['say @', 'LexicalError', 'LexicalError', "Unexpected character '@'"],
      ['say "abc', 'LexicalError', 'LexicalError', 'Unterminated string: missing closing "'],
      ['say "a\\qb"', 'LexicalError', 'LexicalError', 'Invalid escape sequence \\q'],
      ['say 12abc', 'LexicalError', 'LexicalError', "Invalid numeric literal '12abc'"],
      ['let = 1', 'ParseError', 'ParseError', "Expected a variable name after 'let', found '='"],
      ['say (1', 'ParseError', 'ParseError', "Expected ')' to close the parenthesis, found end of file"],
      ['else {\n}', 'ParseError', 'ParseError', "'else' without a matching 'if'"],
      ['return 1', 'ParseError', 'ParseError', "'return' can only be used inside a function"],
      ['break', 'ParseError', 'ParseError', "'break' can only be used inside a loop"],
      ['5', 'ParseError', 'ParseError', "This expression has no effect. Use 'say' to display a value"],
      ['let o = {a: 1, a: 2}', 'ParseError', 'ParseError', "Duplicate property 'a' in object literal"],
      ['say ' + '9'.repeat(400), 'LexicalError', 'LexicalError', 'Number literal is too large'],
      ['let big = ' + '9'.repeat(300) + '\nsay big * big', 'RuntimeError', 'RuntimeError', "Number overflow: the result of '*' is too large"],
      ['let big = ' + '9'.repeat(300) + '\nsay 1 + big * big', 'RuntimeError', 'RuntimeError', "Number overflow: the result of '*' is too large"],
    ];
    const tests = rows.map(([src, category, kind, message], i) => ({
      id: 'M' + String(i + 1).padStart(2, '0'), name: 'Message: ' + message.slice(0, 50), category: M,
      check() {
        const r = runProgram(src, { maxSteps: TEST_MAX_STEPS });
        const e = r.err;
        return { pass: !!e && e.category === category && e.kind === kind && e.message === message, expected: category + '/' + kind + ': ' + message, actual: e ? e.category + '/' + e.kind + ': ' + e.message : 'no error' };
      },
    }));
    const files = (id, name, fs, entry, category, kind, message) => ({ id, name: 'Message: ' + name, category: M, check() {
      const e = runProject(fs, entry, { maxSteps: TEST_MAX_STEPS }).err;
      return { pass: !!e && e.category === category && e.kind === kind && e.message === message, expected: category + '/' + kind + ': ' + message, actual: e ? e.category + '/' + e.kind + ': ' + e.message : 'no error' };
    } });
    return [
      ...tests,
      files('M50', 'missing module', { 'main.nf': 'import { a } from "nope.nf"' }, 'main.nf', 'RuntimeError', 'ImportError', "Module 'nope.nf' was not found in the project"),
      files('M51', 'missing export', { 'math.nf': 'export let square = 1', 'main.nf': 'import { cube } from "math.nf"' }, 'main.nf', 'RuntimeError', 'ImportError', "Module 'math.nf' has no export 'cube' (it exports: square)"),
      files('M52', 'path leaving the project', { 'main.nf': 'import { a } from "../x.nf"' }, 'main.nf', 'RuntimeError', 'ImportError', 'Cannot import "../x.nf": the path escapes the project folder'),
      files('M53', 'circular import', { 'a.nf': 'import { b } from "b.nf"\nexport let a = 1', 'b.nf': 'import { a } from "a.nf"\nexport let b = 1' }, 'a.nf', 'RuntimeError', 'ImportError', 'Circular import: a.nf -> b.nf -> a.nf'),
      { id: 'M54', name: 'Message: the displayed form names category, kind, file, line and column', category: M, check() {
        const e = runProgram('let items = [1]\nsay items[4]', { maxSteps: TEST_MAX_STEPS }).err;
        const want = 'RuntimeError/IndexError: Index 4 is out of range (valid indexes are 0 to 0) (main.nf, line 2, column 10)';
        return { pass: !!e && diagText(e) === want, expected: want, actual: e ? diagText(e) : 'no error' };
      } },
      { id: 'M55', name: 'Message: function errors list the calls they passed through', category: M, check() {
        const e = runProgram('fun inner() {\n    return missing\n}\nfun outer() {\n    return inner()\n}\nsay outer()', { maxSteps: TEST_MAX_STEPS }).err;
        const t = e && e.trace.map((f) => f.fn + '@' + f.line).join(' < ');
        return { pass: !!e && e.line === 2 && e.file === 'main.nf' && t === 'inner@5 < outer@7', expected: 'error at 2 with calls inner@5 < outer@7', actual: e ? e.line + ' ' + t : 'no error' };
      } },
    ];
  })(),

  // ---- N. Oracles: random expressions checked against an independent calculation (seeded, so every run is identical)
  ...(() => {
    const N = 'N. Oracle tests';
    const T = (id, name, fn) => ({ id, name, category: N, check: fn });
    return [
      T('N01', 'Random arithmetic (precedence, associativity, unary minus, zero division) agrees with plain JavaScript maths', () => {
        const rng = seededRandom(4242), P = { '+': 1, '-': 1, '*': 2, '/': 2, '%': 2 };
        const tree = (d) => (d <= 0 || rng() < 0.25 ? { v: Math.floor(rng() * 20) } : { op: ['+', '-', '*', '/', '%'][Math.floor(rng() * 5)], l: tree(d - 1), r: tree(d - 1), neg: rng() < 0.1 });
        const calc = (t) => {
          if (t.v !== undefined) return t.v;
          const a = calc(t.l), b = calc(t.r);
          let r;
          if (t.op === '+') r = a + b; else if (t.op === '-') r = a - b; else if (t.op === '*') r = a * b;
          else { if (b === 0) throw new Error('zero'); r = t.op === '/' ? a / b : a % b; }
          return t.neg ? -r : r;
        };
        const show = (t, parent, right) => {
          if (t.v !== undefined) return String(t.v);
          const inner = show(t.l, P[t.op], false) + ' ' + t.op + ' ' + show(t.r, P[t.op], true);
          if (t.neg) return '-(' + inner + ')';
          return parent !== undefined && (P[t.op] < parent || (P[t.op] === parent && right)) ? '(' + inner + ')' : inner;
        };
        const bad = [];
        let zero = 0;
        for (let i = 0; i < 1200; i++) {
          const t = tree(4);
          let want = null, divZero = false;
          try { want = calc(t); } catch (e) { divZero = true; zero++; }
          const src = 'say ' + show(t), r = runProgram(src, { maxSteps: 5000 });
          if (divZero) { if (!r.err || r.err.message.indexOf('by zero') === -1) bad.push(src); continue; }
          const got = Number(r.out[0]);
          if (r.err || !(Math.abs(got - want) <= 1e-9 * Math.max(1, Math.abs(want)))) bad.push(src + ' -> ' + (r.err ? r.err.message : r.out[0]) + ' (expected ' + want + ')');
        }
        return { pass: !bad.length && zero > 50, expected: '1200 expressions agree (' + zero + ' of them divide by zero)', actual: bad.length ? bad.slice(0, 3).join(' | ') : 'all 1200 agree' };
      }),
      T('N02', 'Random comparisons and and / or / not (precedence and short-circuit) agree with plain JavaScript logic', () => {
        const rng = seededRandom(99);
        const cmp = () => {
          const a = Math.floor(rng() * 5), b = Math.floor(rng() * 5), op = ['<', '>', '<=', '>=', '==', '!='][Math.floor(rng() * 6)];
          const val = { '<': a < b, '>': a > b, '<=': a <= b, '>=': a >= b, '==': a === b, '!=': a !== b }[op];
          return { k: 'leaf', text: a + ' ' + op + ' ' + b, val };
        };
        const val = (t) => (t.k === 'leaf' ? t.val : t.k === 'not' ? !val(t.x) : t.k === 'and' ? val(t.l) && val(t.r) : val(t.l) || val(t.r));
        const gen = (d) => {
          if (d <= 0 || rng() < 0.3) { if (rng() < 0.2) { const b = rng() < 0.5; return { k: 'leaf', text: b ? 'true' : 'false', val: b }; } return cmp(); }
          const r = rng();
          if (r < 0.25) return { k: 'not', x: gen(d - 1) };
          const k = r < 0.625 ? 'and' : 'or', l = gen(d - 1);
          const lv = val(l);
          // a division by zero that is only safe because the left side already decides the answer: tests short-circuit
          const bomb = (k === 'and' && !lv) || (k === 'or' && lv);
          return { k, l, r: bomb && rng() < 0.4 ? { k: 'leaf', text: '1 / 0 > 0', val: false } : gen(d - 1) };
        };
        const LV = { or: 1, and: 2, not: 3, leaf: 4 };
        const show = (t) => {
          if (t.k === 'leaf') return t.text;
          if (t.k === 'not') return 'not ' + (LV[t.x.k] < 3 ? '(' + show(t.x) + ')' : show(t.x));
          const w = (c, right) => (LV[c.k] < LV[t.k] ? '(' + show(c) + ')' : right && LV[c.k] === LV[t.k] ? '(' + show(c) + ')' : show(c));
          return w(t.l, false) + ' ' + t.k + ' ' + w(t.r, true);
        };
        const bad = [];
        for (let i = 0; i < 600; i++) {
          const t = gen(4), src = 'say ' + show(t), r = runProgram(src, { maxSteps: 5000 });
          if (r.err || r.out.join() !== String(val(t))) bad.push(src + ' -> ' + (r.err ? r.err.message : r.out.join()) + ' (expected ' + val(t) + ')');
        }
        return { pass: !bad.length, expected: '600 logic expressions agree', actual: bad.length ? bad.slice(0, 3).join(' | ') : 'all 600 agree' };
      }),
    ];
  })(),

  // ---- O. Robustness: seeded random and damaged programs must never crash the interpreter
  ...(() => {
    const O = 'O. Robustness';
    const T = (id, name, fn) => (fn.constructor.name === 'AsyncFunction' ? { id, name, category: O, acheck: fn } : { id, name, category: O, check: fn });
    const sigOf = (e) => (e ? [e.category, e.kind, e.file, e.line, e.col, e.message].join('|') : '');
    // A generator of valid programs: numbers, arrays, objects, strings, functions, loops with break/continue, conditions.
    const generate = (rng) => {
      let id = 0;
      const pick = (a) => a[Math.floor(rng() * a.length)], int = () => String(Math.floor(rng() * 9));
      const num = (d) => (d <= 0 || rng() < 0.3 ? pick([int(), int(), 'a', 'b', 'c', 'length(arr)', 'arr[0]', 'obj.k', 'f1(a)', 'f2(b)']) : '(' + num(d - 1) + ' ' + pick(['+', '-', '*', '/', '%']) + ' ' + num(d - 1) + ')');
      const cond = (d) => pick([num(d) + ' < ' + num(d), num(d) + ' == ' + num(d), 'not (' + num(d) + ' > ' + num(d) + ')', '(' + num(d) + ' <= ' + num(d) + ') and (' + num(d) + ' != ' + num(d) + ')', 'has(obj, "k")']);
      const stmts = (d, ind, inLoop) => { const n = 1 + Math.floor(rng() * 3), r = []; for (let i = 0; i < n; i++) r.push(stmt(d, ind, inLoop)); return r.join('\n'); };
      const stmt = (d, ind, inLoop) => {
        const pad = '    '.repeat(ind), k = rng();
        if (d <= 0 || k < 0.3) return pad + pick(['say ' + num(2), 'say ' + num(1) + ' + " " + s', 'a = ' + num(2), 'b = ' + num(2), 'c = ' + num(1), 'push(arr, ' + num(1) + ')', 'obj.k = ' + num(1), 'arr[0] = ' + num(1), 's = s + "y"', 'say arr', 'say obj', 'say length(s)', 'say type(' + num(1) + ')']);
        if (k < 0.45) return pad + 'if ' + cond(2) + ' {\n' + stmts(d - 1, ind + 1, inLoop) + '\n' + pad + '} else {\n' + stmts(d - 1, ind + 1, inLoop) + '\n' + pad + '}';
        if (k < 0.65) { const v = 'i' + (++id); return pad + 'let ' + v + ' = 0\n' + pad + 'while ' + v + ' < ' + (1 + Math.floor(rng() * 3)) + ' {\n' + pad + '    ' + v + ' = ' + v + ' + 1\n' + stmts(d - 1, ind + 1, true) + '\n' + pad + '}'; }
        if (k < 0.8) { const v = 'v' + (++id); return pad + 'for ' + v + ' in [1, 2, 3] {\n' + stmts(d - 1, ind + 1, true) + '\n' + pad + '    say ' + v + '\n' + pad + '}'; }
        if (k < 0.88 && inLoop) return pad + 'if ' + cond(1) + ' {\n' + pad + '    ' + pick(['break', 'continue']) + '\n' + pad + '}';
        if (k < 0.94) return pad + 'say f2(' + num(1) + ')';
        return pad + 'say join(split("a-b", "-"), "+") + str(' + num(1) + ')';
      };
      return ['let a = ' + int(), 'let b = ' + int(), 'let c = ' + int(), 'let arr = [1, 2, 3]', 'let obj = {k: 1}', 'let s = "x"',
        'fun f1(p) {\n    return p + 1\n}', 'fun f2(p) {\n    if p > 3 {\n        return p * 2\n    }\n    return p\n}', stmts(3, 0, false)].join('\n') + '\n';
    };
    return [
      T('O01', 'Random token soup gives NodeFlow errors, never a crash', () => {
        const V = ['let', 'say', 'if', 'else', 'while', 'for', 'in', 'break', 'continue', 'fun', 'return', 'import', 'export', 'true', 'false', 'null', 'and', 'or', 'not', 'a', 'b', 'x', 'f', 'from', '1', '2.5', '0', '"s"', '"a\\n"', '(', ')', '{', '}', '[', ']', ',', ':', '.', '=', '==', '!=', '<', '>', '<=', '>=', '+', '-', '*', '/', '%', '\n', '\n', '//c\n', '@', '"unterminated', 'length', 'push', 'keys', '9999999999999999999999', '1.', '.5'];
        const rng = seededRandom(12345), bad = [];
        const t0 = performance.now();
        for (let i = 0; i < 1000; i++) {
          let p = '';
          const len = 1 + Math.floor(rng() * 25);
          for (let j = 0; j < len; j++) p += V[Math.floor(rng() * V.length)] + (rng() < 0.5 ? ' ' : '');
          let r;
          try { r = runProgram(p, { maxSteps: 3000 }); } catch (e) { bad.push('threw: ' + p); continue; }
          if (r.err && r.err.category === 'InternalError') bad.push(p + ' => ' + r.err.message);
        }
        return { pass: !bad.length, expected: '1000 random programs, none crash', actual: bad.length ? bad.slice(0, 3).join(' | ') : 'none crashed (' + Math.round(performance.now() - t0) + ' ms)' };
      }),
      T('O02', 'Damaged copies of the real examples give NodeFlow errors, never a crash', () => {
        const rng = seededRandom(99), seeds = EXAMPLES.filter((e) => e.id !== 'limit').map((e) => e.src);
        const chars = ['(', ')', '{', '}', '[', ']', '"', "'", ',', '.', ':', '=', '+', '-', '*', '/', '%', '<', '>', '!', '\n', ' ', 'a', '1', '0', 'x', '//', '\\'];
        const bad = [], seen = {};
        for (let i = 0; i < 500; i++) {
          let p = seeds[Math.floor(rng() * seeds.length)];
          const m = 1 + Math.floor(rng() * 3);
          for (let k = 0; k < m; k++) {
            const pos = Math.floor(rng() * p.length), t = rng();
            if (t < 0.35) p = p.slice(0, pos) + p.slice(pos + 1 + Math.floor(rng() * 3));
            else if (t < 0.7) p = p.slice(0, pos) + chars[Math.floor(rng() * chars.length)] + p.slice(pos);
            else { const ls = p.split('\n'), a = Math.floor(rng() * ls.length), b = Math.floor(rng() * ls.length), x = ls[a]; ls[a] = ls[b]; ls[b] = x; p = ls.join('\n'); }
          }
          const r = runProgram(p, { maxSteps: 30000 });
          seen[r.err ? r.err.category : 'ok'] = true;
          if (r.err && r.err.category === 'InternalError') bad.push(r.err.message);
        }
        return { pass: !bad.length && Object.keys(seen).length >= 4, expected: '500 damaged programs, none crash, several kinds of outcome', actual: bad.length ? bad.slice(0, 3).join(' | ') : 'none crashed; outcomes: ' + Object.keys(seen).join(', ') };
      }),
      T('O03', 'Generated programs behave identically in Run, in the stoppable Run and under random debugger stepping', async () => {
        const rng = seededRandom(777), bad = [];
        let pauses = 0, errors = 0;
        for (let i = 0; i < 100; i++) {
          const p = generate(rng), base = runProgram(p, { maxSteps: 20000 });
          if (base.err) errors++;
          const rs = new RunSession({ 'main.nf': p }, 'main.nf', { maxSteps: 20000, sliceSteps: 37 });
          while (rs.advance() === 'running') await Promise.resolve();
          const lines = p.split('\n').length, bps = new Set([1 + Math.floor(rng() * lines), 1 + Math.floor(rng() * lines), 1 + Math.floor(rng() * lines)]);
          const d = new DebugSession({ 'main.nf': p }, 'main.nf', { maxSteps: 20000, pauseOnError: rng() < 0.5, sliceSteps: 50, schedule: () => Promise.resolve(), hasBreakpoint: (f, l) => bps.has(l) });
          await d.start();
          let guard = 0;
          while (d.state === 'paused' && guard++ < 3000) { pauses++; await d.resume(['continue', 'over', 'into', 'out'][Math.floor(rng() * 4)]); }
          if (d.state === 'paused') await d.resume('continue');
          const want = base.out.join('\n') + '|' + sigOf(base.err) + '|' + base.steps;
          const gotRun = rs.output().join('\n') + '|' + sigOf(rs.error) + '|' + rs.steps;
          const gotDbg = d.output().join('\n') + '|' + sigOf(d.error) + '|' + d.interp.steps;
          const clean = d.interp.frames.length === 0 && d.interp.depth === 0 && d.interp.evalDepth === 0 && rs.interp.depth === 0 && rs.interp.evalDepth === 0;
          if (gotRun !== want || gotDbg !== want || !clean) bad.push('program #' + i);
        }
        return { pass: !bad.length && pauses > 500 && errors < 100, expected: '100 programs identical in all three modes (and bookkeeping unwound)', actual: bad.length ? bad.slice(0, 5).join(', ') : 'identical; ' + pauses + ' debugger pauses driven, ' + errors + ' programs ended in an error' };
      }),
    ];
  })(),

  // ---- P. Security and resource safety (no formal audit: these are regression tests for the protections that exist)
  ...(() => {
    const P = 'P. Security and limits';
    const T = (id, name, fn) => (fn.constructor.name === 'AsyncFunction' ? { id, name, category: P, acheck: fn } : { id, name, category: P, check: fn });
    const protoSnapshot = () => [Object.prototype, Array.prototype, Function.prototype, String.prototype, Map.prototype].map((o) => Object.getOwnPropertyNames(o).sort().join(',')).join('|');
    const run = (src, steps) => runProgram(src, { maxSteps: steps || TEST_MAX_STEPS });
    return [
      T('P01', 'No JavaScript global is visible to a program', () => {
        const names = ['window', 'document', 'globalThis', 'self', 'eval', 'Function', 'process', 'require', 'console', 'localStorage', 'sessionStorage', 'indexedDB', 'fetch', 'XMLHttpRequest', 'setTimeout', 'setInterval', 'alert', 'Object', 'Array', 'Math', 'JSON', 'Date', 'Promise', 'Symbol', 'Reflect', 'Proxy', 'navigator', 'location', 'parent', 'top', 'frames', 'Error', 'Map', 'Set'];
        const bad = names.filter((n) => { const r = run('say ' + n); return !(r.err && r.err.kind === 'NameError' && r.err.message === "Undefined variable '" + n + "'"); });
        return { pass: !bad.length, expected: names.length + ' JavaScript names are all undefined variables', actual: bad.join(', ') || 'all undefined' };
      }),
      T('P02', 'JavaScript prototype names are ordinary names and never reach the JavaScript objects', () => {
        const before = protoSnapshot();
        const progs = [
          ['let o = {}\nsay has(o, "__proto__")\nsay has(o, "constructor")\nsay has(o, "toString")\nsay has(o, "hasOwnProperty")', ['false', 'false', 'false', 'false']],
          ['let o = {}\nsay o.__proto__', null], ['let o = {}\nsay o.constructor', null], ['let o = {}\nsay o["toString"]', null], ['say [].constructor', null], ['say "abc".constructor', null], ['say length.constructor', null], ['say toString.call', null],
          ['let o = {}\no.__proto__ = {polluted: true}\nsay has({}, "polluted")\nsay keys(o)', ['false', '["__proto__"]']],
          ['let o = {__proto__: 1, constructor: 2, prototype: 3}\nsay keys(o)\nsay o.__proto__ + o.constructor + o.prototype', ['["__proto__", "constructor", "prototype"]', '6']],
          ['let __proto__ = 5\nlet constructor = 6\nsay __proto__ + constructor', ['11']],
          ['fun toString2() {\n    return "ok"\n}\nsay toString2()', ['ok']],
        ];
        const bad = [];
        for (const [src, want] of progs) {
          const r = run(src);
          if (want === null) { if (!(r.err && (r.err.kind === 'KeyError' || r.err.kind === 'TypeError'))) bad.push(src.split('\n').pop()); }
          else if (r.err || r.out.join('|') !== want.join('|')) bad.push(src.split('\n').pop() + ' -> ' + (r.err ? r.err.message : r.out.join('|')));
        }
        const polluted = ({}).polluted !== undefined || ({}).__proto__ === 5 || protoSnapshot() !== before;
        return { pass: !bad.length && !polluted, expected: 'all 12 programs behave; no JavaScript prototype changed', actual: bad.length ? bad.join(' | ') : polluted ? 'a JavaScript prototype changed!' : 'all behave; prototypes unchanged' };
      }),
      T('P03', 'Program output is plain text; the colour layer escapes every character of source', () => {
        const r = run('say "<script>alert(1)</script>"\nsay "<b>bold</b> & \\"q\\""');
        const html = highlight('say "<img src=x onerror=alert(1)>" // <b>\nlet a = 1 < 2 && 3 > 2');
        const stripped = html.replace(/<span class="tk-[a-z]">/g, '').replace(/<\/span>/g, '').replace(/&lt;|&gt;|&amp;/g, '');
        return { pass: !r.err && r.out[0] === '<script>alert(1)</script>' && r.out[1] === '<b>bold</b> & "q"' && !/[<>]/.test(stripped), expected: 'markup in output stays text; no raw < or > in the highlighted HTML', actual: r.out.join(' | ') };
      }),
      T('P04', 'Module paths cannot leave the project: 30 hostile spellings and 2000 random paths', () => {
        const hostile = ['../x.nf', '/../x.nf', 'a/../../x.nf', './../x.nf', 'lib/../../x.nf', 'a/b/../../../x.nf', '..\\x.nf', 'a\\..\\..\\x.nf', ' ../x.nf', '../', '..', '../..', '/..', '//..//x.nf', 'a/./../../x.nf', '%2e%2e/x.nf', '..%2fx.nf', 'x.nf/../../y.nf', 'lib/..//..//x.nf', '.\\..\\x.nf', 'a/b/c/../../../../x.nf', '~/x.nf', 'C:/x.nf', 'file:///x.nf', 'http://x.nf', '\u0000../x.nf', '../x.nf\u0000', 'a/..\u2215../x.nf', '....//x.nf', '.../x.nf'];
        const leaked = hostile.filter((h) => { const r = resolvePath(h, 'lib'); return !r.error && !/^[A-Za-z0-9_][A-Za-z0-9_.\-]*(\/[A-Za-z0-9_][A-Za-z0-9_.\-]*)*\.nf$/.test(r.path); });
        const rng = seededRandom(2024), parts = ['..', '.', 'a', 'b', 'lib', '', 'x.nf', '..', '\\', '%2e', 'q r'];
        let badRandom = 0, accepted = 0;
        for (let i = 0; i < 2000; i++) {
          let spec = '';
          const n = 1 + Math.floor(rng() * 6);
          for (let j = 0; j < n; j++) spec += parts[Math.floor(rng() * parts.length)] + '/';
          spec += 'z.nf';
          const r = resolvePath(spec, ['', 'lib', 'a/b'][Math.floor(rng() * 3)]);
          if (!r.error) { accepted++; if (r.path.split('/').some((seg) => seg === '' || seg === '.' || seg === '..') || r.path.charAt(0) === '/' || r.path.indexOf('\\') !== -1) badRandom++; }
        }
        return { pass: !leaked.length && !badRandom && accepted > 100, expected: 'no path escapes or comes back unnormalised', actual: leaked.length ? 'leaked: ' + leaked.join(' ') : badRandom + ' bad of ' + accepted + ' accepted random paths' };
      }),
      T('P05', 'Imported project data cannot reach JavaScript prototypes', () => {
        const before = protoSnapshot();
        const text = '{"__proto__": {"polluted": true}, "constructor": {"prototype": {"polluted": true}}, "format": "nodeflow-project", "version": 1, "name": "Evil", "main": "main.nf", "files": [{"path": "main.nf", "content": "import { x } from \\"__proto__.nf\\"\\nsay x"}, {"path": "__proto__.nf", "content": "export let x = 42"}, {"path": "constructor.nf", "content": "say 1"}]}';
        const v = parseProjectText(text);
        const r = v.ok ? runProject(v.project.files, v.project.main, { maxSteps: TEST_MAX_STEPS }) : null;
        const notPolluted = ({}).polluted === undefined && protoSnapshot() === before && !hasOwn(v.project || {}, 'polluted');
        return { pass: v.ok && !!r && !r.err && r.out.join() === '42' && notPolluted, expected: 'accepted as ordinary data; files named __proto__.nf and constructor.nf work; nothing polluted', actual: v.ok ? (r.err ? diagText(r.err) : r.out.join()) + ', clean=' + notPolluted : v.error };
      }),
      T('P06', 'Hostile programs are stopped by the limits, quickly, and leave nothing behind', () => {
        const before = protoSnapshot(), globalsBefore = Object.keys(globalThis).length;
        const progs = {
          'endless loop': 'while true {\n}',
          'endless recursion': 'fun f() {\n    return f()\n}\nf()',
          'array growth': 'let a = []\nwhile true {\n    push(a, 1)\n}',
          'string doubling': 'let s = "x"\nwhile true {\n    s = s + s\n}',
          'object growth': 'let o = {}\nlet i = 0\nwhile true {\n    o["k" + i] = i\n    i = i + 1\n}',
          'nested loops': 'let big = []\nlet i = 0\nwhile i < 300 {\n    push(big, i)\n    i = i + 1\n}\nfor a in big {\n    for b in big {\n        for c in big {\n            say c\n        }\n    }\n}',
          'overflow': 'let x = 10\nwhile true {\n    x = x * x\n}',
          'endless say': 'while true {\n    say "spam"\n}',
          'deep expression': 'say ' + '('.repeat(500) + '1' + ')'.repeat(500),
          'huge source': 'say 1\n'.repeat(40000),
        };
        const bad = [];
        for (const k of Object.keys(progs)) {
          const t0 = performance.now(), r = runProgram(progs[k], { maxSteps: 200000 }), ms = performance.now() - t0;
          if (!r.err || (r.err.category !== 'ResourceLimitError' && !(k === 'overflow' && r.err.message.indexOf('overflow') !== -1)) || ms > 4000 || r.out.length > LIMITS.maxOutputLines) bad.push(k + ' (' + (r.err ? r.err.category : 'no error') + ', ' + Math.round(ms) + ' ms)');
        }
        return { pass: !bad.length && protoSnapshot() === before && Object.keys(globalThis).length === globalsBefore, expected: '10 hostile programs end with a limit error in under 4 s; no JavaScript state changes', actual: bad.join('; ') || 'all stopped cleanly' };
      }),
      T('P07', 'The interpreter never evaluates source as JavaScript', () => {
        const probes = ['say "1 + 1" == "2"', 'let code = "say 99"\nsay code', 'say [].constructor', 'let f = "alert(1)"\nsay f'];
        const trap = [];
        const saved = { eval: globalThis.eval, Function: globalThis.Function };
        // If the interpreter ever reached for eval or the Function constructor, these traps would record it.
        let usedEval = false;
        try { globalThis.eval = function () { usedEval = true; return saved.eval.apply(this, arguments); }; } catch (e) { /* read-only: nothing to trap */ }
        for (const p of probes) { const r = runProgram(p, { maxSteps: 2000 }); trap.push(r.err ? r.err.kind : r.out.join()); }
        try { globalThis.eval = saved.eval; } catch (e) { /* ignore */ }
        return { pass: !usedEval && trap[0] === 'false' && trap[1] === 'say 99' && trap[3] === 'alert(1)', expected: 'strings stay strings; eval is never called', actual: trap.join(' | ') + ', eval used: ' + usedEval };
      }),
    ];
  })(),

  // ---- Q. Editor helpers (the pure logic behind the mobile editor)
  ...(() => {
    const Q = 'Q. Editor helpers';
    const T = (id, name, fn) => ({ id, name, category: Q, check: fn });
    const r = (pass, expected, actual) => ({ pass, expected, actual });
    const plain = (html) => html.replace(/<span class="tk-[a-z]">/g, '').replace(/<\/span>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    return [
      T('Q01', 'The colour layer reproduces the text exactly and never lets markup through', () => {
        const rng = seededRandom(8), ch = ['<', '>', '&', '"', "'", '/', 'script', 'b', '1', '.', '//', '\n', ' ', 'let ', 'x', '\t', 'é', '😀', '&amp;', '&lt;'];
        const bad = [];
        for (let i = 0; i < 800; i++) {
          let t = '';
          const n = Math.floor(rng() * 60);
          for (let j = 0; j < n; j++) t += ch[Math.floor(rng() * ch.length)];
          const html = highlight(t);
          const stripped = html.replace(/<span class="tk-[a-z]">/g, '').replace(/<\/span>/g, '');
          if (plain(html) !== t + '\n' || /[<>]/.test(stripped.replace(/&lt;|&gt;/g, ''))) bad.push(JSON.stringify(t));
        }
        return r(!bad.length, '800 random texts round-trip and stay escaped', bad.slice(0, 3).join(' | ') || 'all round-trip');
      }),
      T('Q02', 'Colours: keywords, literals, numbers, strings and comments', () => {
        const h = highlight('let n = 12.5 // c\nsay "s" + true');
        const ok = h.indexOf('<span class="tk-k">let</span>') !== -1 && h.indexOf('<span class="tk-n">12.5</span>') !== -1 && h.indexOf('<span class="tk-c">// c</span>') !== -1 && h.indexOf('<span class="tk-s">"s"</span>') !== -1 && h.indexOf('<span class="tk-l">true</span>') !== -1 && h.indexOf('<span class="tk-k">say</span>') !== -1 && h.indexOf('n =') !== -1;
        return r(ok, 'keyword, number, comment, string and literal spans; plain identifiers', h.slice(0, 120));
      }),
      T('Q03', 'Very large files are shown without colours so typing stays fast', () => {
        const big = 'let x = "<b>"\n'.repeat(Math.ceil((HIGHLIGHT_MAX + 1) / 14));
        const h = highlight(big);
        return r(big.length > HIGHLIGHT_MAX && h.indexOf('<span') === -1 && plain(h) === big + '\n' && h.indexOf('<b>') === -1, 'plain, escaped text above ' + HIGHLIGHT_MAX + ' characters', h.length + ' chars, spans: ' + (h.indexOf('<span') !== -1));
      }),
      T('Q04', 'Enter keeps the indentation, indents after { and opens a pair of braces', () => {
        const cases = [
          ['say 1', 5, 5, '\n', null], ['    say 1', 9, 9, '\n    ', null], ['if x {', 6, 6, '\n    ', null], ['    if x {', 10, 10, '\n        ', null],
          ['if x {}', 6, 6, '\n    \n', 11], ['\tx', 2, 2, '\n\t', null], ['abc', 0, 0, '\n', null], ['a\n  b', 5, 5, '\n  ', null], ['say 1', 1, 5, '\n', null],
        ];
        const bad = cases.filter(([v, s, e, ins, caret]) => { const g = enterEdit(v, s, e); return g.insert !== ins || g.caret !== caret; }).map((c) => JSON.stringify(c[0]));
        return r(!bad.length, 'nine cases behave', bad.join(' ') || 'all nine behave');
      }),
      T('Q05', 'Shift+Tab removes up to four spaces from the caret line', () => {
        const a = dedentEdit('        x', 9), b = dedentEdit('  x', 3), c = dedentEdit('x', 1), d = dedentEdit('a\n    b', 7), e = dedentEdit('     x', 6);
        const ok = a && a.from === 0 && a.to === 4 && a.caret === 5 && b && b.to === 2 && b.caret === 1 && c === null && d && d.from === 2 && d.to === 6 && d.caret === 3 && e && e.to === 4;
        return r(!!ok, 'dedents 4, 2, 0, 4 (second line) and 4 spaces', JSON.stringify([a, b, c, d, e]));
      }),
      T('Q06', 'A gutter tap maps to the right line; the caret line is counted correctly', () => {
        const at = (line) => PAD + (line - 1) * LH + 5;
        const ok = lineFromY(at(1), 0, 0, 10) === 1 && lineFromY(at(5), 0, 0, 10) === 5 && lineFromY(at(10), 0, 0, 10) === 10 && lineFromY(at(11), 0, 0, 10) === null && lineFromY(5, 0, 0, 10) === null
          && lineFromY(at(3) + 100, 100, 0, 10) === 3 && lineFromY(at(4) - 2 * LH, 0, 2 * LH, 10) === 4
          && caretLine('a\nb\nc', 0) === 1 && caretLine('a\nb\nc', 2) === 2 && caretLine('a\nb\nc', 5) === 3 && caretLine('', 0) === 1;
        return r(ok, 'taps and carets map to the right lines', 'see Q06');
      }),
    ];
  })(),

  // ---- R. The stoppable Run (the same interpreter, driven in slices)
  ...(() => {
    const R = 'R. Run and Stop';
    const T = (id, name, fn) => ({ id, name, category: R, acheck: fn });
    const res = (pass, expected, actual) => ({ pass, expected, actual });
    const sig = (e) => (e ? [e.category, e.kind, e.stage, e.file, e.line, e.col, e.message].join('|') : '');
    const drive = async (s) => { while (s.advance() === 'running') await Promise.resolve(); return s; };
    return [
      T('R01', 'A sliced Run matches the all-at-once Run for every language test', async () => {
        const bad = [];
        let n = 0;
        for (const t of TESTS) {
          if (t.check || t.acheck || t.deferred) continue;
          n++;
          const o = { maxSteps: t.maxSteps || TEST_MAX_STEPS }, files = t.files || { 'main.nf': t.src }, entry = t.entry || 'main.nf';
          const base = runProject(files, entry, o);
          const s = await drive(new RunSession(files, entry, { maxSteps: o.maxSteps, sliceSteps: 37 }));
          if (s.output().join('\n') !== base.out.join('\n') || sig(s.error) !== sig(base.err) || s.steps !== base.steps || s.state !== (base.err ? 'failed' : 'finished') || s.truncated !== base.truncated) bad.push(t.id);
        }
        return res(!bad.length && n > 150, 'all ' + n + ' programs give the same output, error, step count and state', bad.length ? 'differs: ' + bad.join(', ') : 'identical (' + n + ' programs)');
      }),
      T('R02', 'A short program finishes inside the first slice (no waiting)', async () => {
        const s = new RunSession({ 'main.nf': 'say 1\nsay 2' }, 'main.nf', {});
        const state = s.advance();
        return res(state === 'finished' && s.output().join() === '1,2', 'finished by the first advance()', state + ' ' + s.output().join());
      }),
      T('R03', 'A long program needs several slices and still gives the same answer', async () => {
        const src = 'let total = 0\nlet i = 0\nwhile i < 3000 {\n    total = total + i\n    i = i + 1\n}\nsay total';
        const s = new RunSession({ 'main.nf': src }, 'main.nf', { maxSteps: 1000000, sliceSteps: 2000 });
        let slices = 1;
        while (s.advance() === 'running') slices++;
        const base = runProgram(src, { maxSteps: 1000000 });
        return res(slices > 3 && s.output().join() === '4498500' && s.output().join() === base.out.join() && s.steps === base.steps, 'several slices; total 4498500; same steps as one go', slices + ' slices, ' + s.output().join());
      }),
      T('R04', 'Stop ends an endless loop, cleanly, and a later Run is unaffected', async () => {
        const s = new RunSession({ 'main.nf': 'while true {\n    let x = 1\n}' }, 'main.nf', { maxSteps: 1000000, sliceSteps: 100 });
        let slices = 0;
        while (s.advance() === 'running' && ++slices < 3) await Promise.resolve();
        s.stop();
        const it = s.interp, after = s.advance();
        const next = await drive(new RunSession({ 'main.nf': 'say "after"' }, 'main.nf', {}));
        return res(s.state === 'stopped' && after === 'stopped' && it.steps < 5000 && it.depth === 0 && it.evalDepth === 0 && next.output().join() === 'after', 'stopped within a few slices, bookkeeping unwound, the next Run is normal', s.state + ' steps ' + it.steps + '; next: ' + next.output().join());
      }),
      T('R05', 'Stop works in the middle of recursion and loops inside functions', async () => {
        const src = 'fun deep(n) {\n    let i = 0\n    while i < 1000000 {\n        i = i + 1\n    }\n    return deep(n + 1)\n}\ndeep(0)';
        const s = new RunSession({ 'main.nf': src }, 'main.nf', { maxSteps: 5000000, sliceSteps: 200 });
        for (let k = 0; k < 5; k++) s.advance();
        s.stop();
        return res(s.state === 'stopped' && s.interp.depth === 0 && s.interp.evalDepth === 0 && s.output().length === 0, 'stopped inside a function; depth and expression depth unwound', s.state + ' depth ' + s.interp.depth);
      }),
      T('R06', 'The step limit still ends a sliced endless loop', async () => {
        const s = await drive(new RunSession({ 'main.nf': 'while true {\n}' }, 'main.nf', { maxSteps: 20000, sliceSteps: 100 }));
        return res(s.state === 'failed' && s.error.category === 'ResourceLimitError' && /step limit/.test(s.error.message), 'failed with the step limit', s.state + ' ' + (s.error && s.error.message));
      }),
      T('R07', 'Waiting between slices does not count towards the time limit', async () => {
        const s = new RunSession({ 'main.nf': 'let i = 0\nwhile i < 400 {\n    i = i + 1\n}\nsay i' }, 'main.nf', { maxSteps: 100000, sliceSteps: 500 });
        s.advance();
        s.interp.maxMs = 100;
        while (s.state === 'running') { await new Promise((r) => setTimeout(r, 150)); s.advance(); }
        return res(s.state === 'finished' && s.output().join() === '400', 'finished normally although the gaps were longer than the 100 ms limit', s.state + ' ' + (s.error ? s.error.message : s.output().join()));
      }),
      T('R08', 'Runs, debug sessions and normal runs can interleave without sharing state', async () => {
        const a = new RunSession({ 'main.nf': 'let n = 0\nwhile n < 600 {\n    n = n + 1\n}\nsay "A" + n' }, 'main.nf', { sliceSteps: 300 });
        const d = new DebugSession({ 'main.nf': 'let n = 1\nsay "B" + n' }, 'main.nf', { hasBreakpoint: (f, l) => l === 2, schedule: () => Promise.resolve() });
        a.advance();
        await d.start();
        const mid = runProject({ 'main.nf': 'let n = 7\nsay "C" + n' }, 'main.nf', {}).out.join();
        await drive(a);
        await d.resume('continue');
        return res(a.output().join() === 'A600' && d.output().join() === 'B1' && mid === 'C7' && d.state === 'finished', 'A600, B1 and C7, each unaffected by the others', [a.output().join(), d.output().join(), mid].join(' '));
      }),
      T('R09', 'Errors in a sliced Run keep their file, line, column and call trace', async () => {
        const s = await drive(new RunSession({ 'lib.nf': 'export fun boom() {\n    return missing\n}', 'main.nf': 'import { boom } from "lib.nf"\nsay boom()' }, 'main.nf', { sliceSteps: 3 }));
        const e = s.error;
        return res(s.state === 'failed' && e.kind === 'NameError' && e.file === 'lib.nf' && e.line === 2 && e.col === 12 && e.trace[0].fn === 'boom' && e.trace[0].file === 'main.nf', 'NameError at lib.nf 2:12 called from main.nf', e ? diagText(e) : s.state);
      }),
    ];
  })(),

  // ---- S. Installation logic (the page-side decisions; the service worker itself is checked separately, see the README)
  ...(() => {
    const S = 'S. Installation';
    const T = (id, name, fn) => ({ id, name, category: S, check: fn });
    const r = (pass, expected, actual) => ({ pass, expected, actual });
    const DAY = 86400000, now = 1000 * DAY;
    return [
      T('S01', 'The Install button appears only when it is honest to offer it', () => {
        const base = { hasPrompt: true, standalone: false, installed: false, dismissedAt: 0, now };
        const cases = [
          [{}, true, 'prompt available'], [{ hasPrompt: false }, false, 'no prompt: no button'], [{ standalone: true }, false, 'already running as an app'], [{ installed: true }, false, 'just installed'],
          [{ dismissedAt: now - 1 * DAY }, false, 'dismissed yesterday'], [{ dismissedAt: now - 13 * DAY }, false, 'dismissed 13 days ago'], [{ dismissedAt: now - 15 * DAY }, true, 'dismissed 15 days ago'],
          [{ dismissedAt: now + DAY }, false, 'clock moved back'], [{ hasPrompt: false, standalone: true, installed: true }, false, 'nothing applies'],
        ];
        const bad = cases.filter(([o, want]) => installOffer(Object.assign({}, base, o)) !== want).map((c) => c[2]);
        return r(!bad.length, 'nine situations decided correctly', bad.join('; ') || 'all correct');
      }),
      T('S02', 'Service-worker registration plan: where the offline cache is and is not set up', () => {
        const cases = [
          [{ hasSW: false, secure: false, hostname: 'x', search: '' }, 'unsupported'], [{ hasSW: false, secure: true, hostname: 'example.org', search: '' }, 'unsupported'],
          [{ hasSW: true, secure: true, hostname: 'example.org', search: '' }, 'register'], [{ hasSW: true, secure: true, hostname: 'user.github.io', search: '?x=1' }, 'register'],
          [{ hasSW: true, secure: true, hostname: 'example.org', search: '?pwa=10' }, 'register'], [{ hasSW: true, secure: false, hostname: 'example.org', search: '' }, 'insecure'],
          [{ hasSW: true, secure: true, hostname: 'localhost', search: '' }, 'development'], [{ hasSW: true, secure: true, hostname: '127.0.0.1', search: '' }, 'development'], [{ hasSW: true, secure: true, hostname: '[::1]', search: '' }, 'development'],
          [{ hasSW: true, secure: true, hostname: 'localhost', search: '?pwa=1' }, 'register'], [{ hasSW: true, secure: true, hostname: 'localhost', search: '?a=b&pwa=1' }, 'register'], [{ hasSW: true, secure: true, hostname: 'localhost', search: '?pwa=10' }, 'development'],
          [{ hasSW: true, secure: true, hostname: 'example.org', search: '?pwa=0' }, 'unregister'], [{ hasSW: true, secure: true, hostname: 'localhost', search: '?a=1&pwa=0' }, 'unregister'], [{ hasSW: true, secure: false, hostname: 'example.org', search: '?pwa=0' }, 'unregister'],
        ];
        const bad = cases.filter(([env, want]) => serviceWorkerPlan(env) !== want).map((c) => JSON.stringify(c[0]) + ' -> ' + serviceWorkerPlan(c[0]));
        return r(!bad.length, 'fifteen environments planned correctly', bad.join(' | ') || 'all correct');
      }),
      T('S03', 'Only NodeFlow\'s own caches may be deleted', () => {
        const yes = ['nodeflow-v1-0-1', 'nodeflow-v2', 'nodeflow-v1-0-1-test'], no = ['other-cache', 'nodeflow-data', 'nodeflow', '', 'xnodeflow-v1', 'workbox-precache-v2', 'my-nodeflow-v1', null, undefined, 5];
        const bad = yes.filter((n) => !isNodeFlowCache(n)).concat(no.filter((n) => isNodeFlowCache(n)).map(String));
        return r(!bad.length, 'three NodeFlow names match, ten other names do not', bad.join(', ') || 'all correct');
      }),
      T('S04', 'Manual installation steps exist for each kind of browser', () => {
        const UA = {
          androidChrome: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
          samsung: 'Mozilla/5.0 (Linux; Android 13; SAMSUNG SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/23.0 Chrome/115.0.0.0 Mobile Safari/537.36',
          androidFirefox: 'Mozilla/5.0 (Android 14; Mobile; rv:121.0) Gecko/121.0 Firefox/121.0',
          winChrome: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          winEdge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 Edg/120.0.0.0',
          winFirefox: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:121.0) Gecko/20100101 Firefox/121.0',
          iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1',
          macSafari: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Safari/605.1.15',
          other: 'SomethingElse/1.0',
        };
        const got = (k, touch) => installInstructions(UA[k], touch);
        const text = (k, touch) => { const g = got(k, touch); return g.title + ' ' + g.steps.join(' ') + ' ' + (g.note || ''); };
        const ok = /Android/.test(got('androidChrome').title) && /Install app/.test(text('androidChrome')) && /Android/.test(got('samsung').title)
          && /Firefox/.test(got('androidFirefox').title) && /Install\./.test(text('androidFirefox'))
          && /install icon/.test(text('winChrome')) && !/Edge/.test(got('winChrome').title) && /Edge/.test(got('winEdge').title)
          && /cannot install/.test(text('winFirefox')) && /Share/.test(text('iphone')) && /Add to Home Screen/.test(text('iphone'))
          && /iPhone or iPad/.test(got('macSafari', 5).title) && /Add to Dock/.test(text('macSafari', 0)) && /Look for Install/.test(text('other'))
          && Object.keys(UA).every((k) => got(k).steps.length >= 2 && got(k).steps.every((t) => t.length > 5));
        return r(ok, 'sensible steps for Android, Windows (Chrome, Edge, Firefox), iPhone, iPad-as-Mac, macOS Safari and unknown browsers', ok ? 'all sensible' : Object.keys(UA).map((k) => k + ': ' + got(k).title).join(' | '));
      }),
      T('S05', 'The Help explains installing and offline use, and the version matches the cache version rules', () => {
        const e = HELP.find((x) => x.id === 'install');
        const text = e ? e.text.join(' ') : '';
        const ok = !!e && /HTTPS/.test(text) && /Android/.test(text) && /Add to Home Screen/.test(text) && /offline/.test(text) && /never touch/.test(text) && /14 days/.test(text) && /\?pwa=0/.test(text) && /^\d+\.\d+\.\d+$/.test(NF_VERSION);
        return r(ok, 'an install topic covering HTTPS, Android, iOS, offline use, data safety, the 14-day snooze and ?pwa=0; a plain x.y.z version', ok ? 'complete' : 'incomplete');
      }),
    ];
  })(),
];

const lineText = (e) => 'category ' + e.category + (e.kind ? ', kind ' + e.kind : '') + (e.stage ? ', stage ' + e.stage : '') + (e.file ? ', file ' + e.file : '') +
  (e.line ? ', line ' + e.line : '') + (e.col ? ', column ' + e.col : '') + (e.msg ? ', message contains "' + e.msg + '"' : '') + (e.trace ? ', call trace present' : '');

// Compare a finished run against a test's expectations. Returns {pass, expected, actual}.
function judge(t, r) {
  const actual = r.err ? diagText(r.err) + (r.out.length ? ' [' + r.out.length + ' output line(s) before the error]' : '') : r.out.join('\n');
  if (!t.err) {
    const expected = t.out.join('\n');
    return { pass: !r.err && actual === expected, expected: expected === '' ? '(no output)' : expected, actual: actual === '' ? '(no output)' : actual };
  }
  const x = t.err, e = r.err;
  let ok = !!e;
  if (e) {
    if (x.category && e.category !== x.category) ok = false;
    if (x.kind && e.kind !== x.kind) ok = false;
    if (x.stage && e.stage !== x.stage) ok = false;
    if (x.file && e.file !== x.file) ok = false;
    if (x.line === 'any' ? !e.line : x.line !== undefined && e.line !== x.line) ok = false;
    if (x.col !== undefined && e.col !== x.col) ok = false;
    if (x.msg && e.message.indexOf(x.msg) === -1) ok = false;
    if (x.trace && !e.trace.length) ok = false;
  }
  return { pass: ok, expected: lineText(x), actual: e ? diagText(e) + ' [stage ' + e.stage + (e.trace.length ? ', ' + e.trace.length + ' traced call(s)' : '') + ']' : 'program finished without an error' };
}

function runCase(t) {
  const base = { id: t.id, name: t.name, category: t.category };
  if (t.deferred) return Object.assign(base, { status: 'deferred', reason: t.deferred });
  try {
    let j;
    if (t.check) j = t.check();
    else {
      const o = { maxSteps: t.maxSteps || TEST_MAX_STEPS };
      j = judge(t, t.files ? runProject(t.files, t.entry || 'main.nf', o) : runProgram(t.src, o));
    }
    return Object.assign(base, { status: j.pass ? 'pass' : 'fail', expected: j.expected, actual: j.actual });
  } catch (e) {
    return Object.assign(base, { status: 'fail', expected: 'test to run', actual: 'test crashed: ' + String((e && e.message) || e) });
  }
}
// Storage tests are asynchronous (acheck); everything else is synchronous.
async function runCaseAny(t) {
  if (!t.acheck) return runCase(t);
  const base = { id: t.id, name: t.name, category: t.category };
  try {
    const j = await t.acheck();
    return Object.assign(base, { status: j.pass ? 'pass' : 'fail', expected: j.expected, actual: j.actual });
  } catch (e) {
    return Object.assign(base, { status: 'fail', expected: 'test to run', actual: 'test crashed: ' + String((e && e.message) || e) });
  }
}
// Cases that only call runProgram (no editor access, no recursion into the suite).
function runCore() { return TESTS.filter((t) => !t.check && !t.acheck && !t.deferred).map((t) => { const r = runCase(t); return [r.id, r.status, r.actual]; }); }
async function runSuite(opts) {
  const o = opts || {};   // in the app: yieldEvery lets the page repaint (and show progress) while the suite runs
  const t0 = performance.now();
  const results = [];
  for (const t of TESTS) {
    results.push(await runCaseAny(t));   // a failing case never stops the rest
    if (o.yieldEvery && results.length % o.yieldEvery === 0) {
      if (o.onProgress) o.onProgress(results.length, TESTS.length);
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  const count = (s) => results.filter((r) => r.status === s).length;
  return { results, total: results.length, passed: count('pass'), failed: count('fail'), deferred: count('deferred'), ms: performance.now() - t0 };
}

/* ---------- 9. IDE ---------- */
const $ = (id) => document.getElementById(id);
const el = {
  name: $('fileName'), save: $('saveState'), ta: $('code'), hl: $('hl'),
  gut: $('gutter'), gutIn: $('gutterInner'), con: $('console'), status: $('status'),
  toast: $('toast'), steps: $('inpSteps'), importInput: $('importInput'),
  ws: document.querySelector('.workspace'), tree: $('fileTree'), pname: $('projectName'),
  pstate: $('projectState'), empty: $('emptyEditor'), pnameInput: $('inpProjectName'),
  modeBadge: $('modeBadge'), debugBar: $('debugBar'), dbgStatus: $('dbgStatus'), curLine: $('curLine'), bpMarks: $('bpMarks'),
  panelVars: $('panelVars'), panelStack: $('panelStack'), panelTrace: $('panelTrace'), panelBps: $('panelBps'),
  traceList: $('traceList'), traceInfo: $('traceInfo'), traceStmts: $('traceStmts'), bpList: $('bpList'), bpLine: $('bpLine'), clearBtn: $('clearBtn'),
  tabs: { output: $('tabOutput'), vars: $('tabVars'), stack: $('tabStack'), trace: $('tabTrace'), bps: $('tabBps') },
  runStop: $('runStop'), runBtn: $('runBtn'), runFileBtn: $('runFileBtn'), debugBtn: $('debugBtn'),
  installBtn: $('installBtn'), updateBtn: $('updateBtn'),
};
const KEY_WORKSPACE = 'nf.workspace', KEY_LEGACY_DRAFT = 'nf.current', KEY_FILES = 'nf.files', KEY_SETTINGS = 'nf.settings';
const MAX_IMPORT_BYTES = 2000000;

const kv = {   // small synchronous settings and working-copy storage (localStorage)
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } },
};
const settings = Object.assign({ maxSteps: LIMITS.maxSteps }, kv.get(KEY_SETTINGS, {}));
let project = null;          // the open project: {name, files, main, active, exampleOf, savedKey, baseline, savedAs, pristine}
let storePromise = null;     // resolves to the ProjectStore (IndexedDB, localStorage or memory)
let quotaWarned = false;

/* Toast */
let toastTimer = 0;
function toast(msg, isError) {
  el.toast.textContent = msg;
  el.toast.className = 'toast' + (isError ? ' error' : '');
  el.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.toast.hidden = true; }, isError ? 6000 : 2400);
}
function showFail(e) { toast(String((e && e.message) || e), true); }

/* Editor sync */
function renderEditor() {
  const v = el.ta.value;
  el.hl.innerHTML = highlight(v);
  const n = v.split('\n').length;
  let g = '';
  for (let i = 1; i <= n; i++) g += i + '\n';
  el.gutIn.textContent = g;
  syncScroll();
}
function syncScroll() {
  el.hl.scrollTop = el.ta.scrollTop;
  el.hl.scrollLeft = el.ta.scrollLeft;
  el.gut.scrollTop = el.ta.scrollTop;
  updateCurLine();
}

/* ---- Project state ---- */
function newWorkspace(data, extra) {
  const x = extra || {};
  const files = Object.assign({}, data.files);
  const names = Object.keys(files).sort();
  return {
    name: data.name, files, main: data.main && hasOwn(files, data.main) ? data.main : null,
    active: x.active && hasOwn(files, x.active) ? x.active : (data.main && hasOwn(files, data.main) ? data.main : names[0] || null),
    exampleOf: x.exampleOf || {}, savedKey: x.savedKey || null, baseline: x.baseline || {},
    savedAs: !!x.savedAs, pristine: !!x.pristine, breakpoints: x.breakpoints || {},
  };
}
function savedState(p) {   // what "saved" looks like for project data p
  const baseline = {};
  Object.keys(p.files).forEach((k) => { baseline[k] = hashText(p.files[k]); });
  return { savedKey: hashProject(p), baseline, savedAs: true };
}
function defaultProject() {
  return newWorkspace({ name: 'My Project', files: { 'main.nf': EXAMPLES[0].src }, main: 'main.nf' }, { exampleOf: { 'main.nf': EXAMPLES[0].id }, pristine: true });
}
function migrateLegacy() {   // v0.6 kept one program in 'nf.current'; it becomes main.nf of a new project
  const cur = kv.get(KEY_LEGACY_DRAFT, null);
  if (!cur || typeof cur.src !== 'string' || cur.src.length > LIMITS.maxSourceChars) return null;
  const ex = EXAMPLES.some((e) => e.id === cur.exampleId) ? { 'main.nf': cur.exampleId } : {};
  return newWorkspace({ name: 'My Project', files: { 'main.nf': cur.src }, main: 'main.nf' }, { exampleOf: ex });
}
function restoreWorkspace() {
  const ws = kv.get(KEY_WORKSPACE, null);
  if (!ws || ws.v !== 1) return null;
  const v = validateProjectData(ws.project);
  if (!v.ok) return null;
  const baseline = {}, ex = {};
  if (ws.baseline && typeof ws.baseline === 'object') Object.keys(ws.baseline).forEach((k) => { if (typeof ws.baseline[k] === 'string') baseline[k] = ws.baseline[k]; });
  if (ws.exampleOf && typeof ws.exampleOf === 'object') {
    Object.keys(ws.exampleOf).forEach((k) => { if (hasOwn(v.project.files, k) && EXAMPLES.some((e) => e.id === ws.exampleOf[k])) ex[k] = ws.exampleOf[k]; });
  }
  const bps = {};
  if (ws.bps && typeof ws.bps === 'object') {
    Object.keys(ws.bps).forEach((k) => {
      if (!hasOwn(v.project.files, k) || !Array.isArray(ws.bps[k])) return;
      const ls = ws.bps[k].filter((n) => Number.isInteger(n) && n >= 1 && n <= 100000).slice(0, 50);
      if (ls.length) bps[k] = Array.from(new Set(ls)).sort((a, b) => a - b);
    });
  }
  return newWorkspace(v.project, { active: typeof ws.active === 'string' ? ws.active : null, savedKey: typeof ws.savedKey === 'string' ? ws.savedKey : null, savedAs: !!ws.savedAs, baseline, exampleOf: ex, breakpoints: bps });
}
function persistWorkspace() {   // the working copy, so a reload never loses unsaved edits
  if (!project) return;
  const ok = kv.set(KEY_WORKSPACE, { v: 1, project: serializeProject(project), active: project.active, savedKey: project.savedKey, savedAs: project.savedAs, baseline: project.baseline, exampleOf: project.exampleOf, bps: project.breakpoints });
  if (!ok && !quotaWarned) {
    quotaWarned = true;
    toast('Could not autosave the working copy: browser storage is full or blocked. Use Export project to keep your work.', true);
  }
}
function fileDirty(path) { return project.baseline[path] !== hashText(project.files[path]); }
function projectDirty() { return project.savedKey !== hashProject(project); }
function confirmDiscard() { return !project || project.pristine || !projectDirty() || confirm('This project has unsaved changes. Discard them?'); }
function syncActive() { if (project && project.active) project.files[project.active] = el.ta.value; }

function updateStatus() {
  const never = project.savedKey === null, dirty = !never && projectDirty();
  const label = never ? 'Not saved' : dirty ? 'Unsaved changes' : 'Saved';
  el.save.dataset.state = never || dirty ? 'dirty' : 'saved';
  el.save.textContent = label;
  el.name.value = project.active || '(no file open)';
  const n = Object.keys(project.files).length;
  el.pstate.textContent = label + ' \u00b7 ' + n + (n === 1 ? ' file' : ' files') + (project.main ? '' : ' \u00b7 no main file');
}
function setEditorFromProject() {
  el.ta.disabled = !project.active;
  el.empty.hidden = !!project.active;
  el.ta.value = project.active ? project.files[project.active] : '';
  el.ta.scrollTop = 0; el.ta.scrollLeft = 0;
  prevText = el.ta.value;
  renderEditor();
  renderMarks();
  updateCurLine();
}
function refreshAll() { setEditorFromProject(); renderExplorer(); updateStatus(); persistWorkspace(); }
function setProject(p) { project = p; refreshAll(); }

let draftTimer = 0;
function onEdit() {
  if (project.active) {
    const list = project.breakpoints[project.active];
    if (list && list.length) { setBps(project.active, shiftBreakpoints(list, prevText, el.ta.value)); renderMarks(); }   // breakpoints follow their code
    project.files[project.active] = el.ta.value;
    project.pristine = false;
  }
  prevText = el.ta.value;
  renderEditor();
  updateStatus();
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => { renderExplorer(); persistWorkspace(); }, 400);
}
function insertText(text) {
  const ta = el.ta;
  if (ta.disabled || ta.readOnly) return;
  ta.focus();
  ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, 'end');
  onEdit();
}

/* ---- Explorer ---- */
function tag(text, cls) { const s = document.createElement('span'); s.className = 'tag ' + (cls || ''); s.textContent = text; return s; }
function opButton(label, action, extra) {
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'btn small'; b.dataset.action = action; b.textContent = label;
  if (extra) b.disabled = true;
  return b;
}
function renderExplorer() {
  el.pname.textContent = project.name;
  el.pstate.textContent = el.pstate.textContent;   // text is set by updateStatus
  el.tree.textContent = '';
  const names = Object.keys(project.files).sort();
  if (!names.length) {
    const p = document.createElement('p'); p.className = 'ex-empty';
    p.textContent = 'This project has no files yet. Use New file to create one.';
    el.tree.appendChild(p);
    return;
  }
  if (!project.main) {
    const p = document.createElement('p'); p.className = 'ex-warn';
    p.textContent = 'No main file is set. Select a file and choose Set as main to enable Run.';
    el.tree.appendChild(p);
  }
  names.forEach((path) => {
    const row = document.createElement('div');
    row.className = 'ex-file';
    row.dataset.state = path === project.active ? 'active' : 'idle';
    const pick = document.createElement('button');
    pick.type = 'button'; pick.className = 'ex-pick'; pick.dataset.action = 'pick-file'; pick.dataset.path = path;
    if (path === project.active) pick.setAttribute('aria-current', 'true');
    const label = document.createElement('span'); label.className = 'ex-path'; label.textContent = path;
    const tags = document.createElement('span'); tags.className = 'ex-tags';
    if (path === project.main) tags.appendChild(tag('main', 'main'));
    if (fileDirty(path)) tags.appendChild(tag('unsaved', 'dirty'));
    pick.append(label, tags);
    row.appendChild(pick);
    if (path === project.active) {
      const ops = document.createElement('div'); ops.className = 'ex-ops';
      ops.append(opButton('Rename', 'rename-file'), opButton('Delete', 'delete-file'), opButton('Run file', 'run-file'));
      if (path !== project.main) ops.appendChild(opButton('Set as main', 'set-main'));
      row.appendChild(ops);
    }
    el.tree.appendChild(row);
  });
}
function narrow() { return window.matchMedia && window.matchMedia('(max-width: 899px)').matches; }
function toggleExplorer(force) {
  const open = force === undefined ? el.ws.dataset.explorer !== 'open' : force;
  el.ws.dataset.explorer = open ? 'open' : 'closed';
}

/* ---- Dialogs ---- */
function openDlg(id) { const d = $(id); if (!d.open) d.showModal(); }
let nameResolve = null, nameValidate = null;
function askName(title, value, hint, validate) {   // resolves to the entered text, or null when cancelled
  return new Promise((resolve) => {
    nameResolve = resolve; nameValidate = validate || null;
    $('nameTitle').textContent = title;
    $('nameHint').textContent = hint || '';
    $('nameError').textContent = '';
    const input = $('nameInput');
    input.value = value || '';
    openDlg('dlgName');
    setTimeout(() => { input.focus(); input.select(); }, 60);
  });
}
function finishName(ok) {
  const input = $('nameInput');
  if (ok && nameValidate) {
    const err = nameValidate(input.value);
    if (err) { $('nameError').textContent = err; return; }
  }
  const r = nameResolve;
  nameResolve = null; nameValidate = null;
  if ($('dlgName').open) $('dlgName').close();
  if (r) r(ok ? input.value : null);
}

/* ---- File actions ---- */
async function newFile() {
  const full = Object.keys(project.files).length >= LIMITS.maxProjectFiles;
  if (full) { toast('A project can hold at most ' + LIMITS.maxProjectFiles + ' files.', true); return; }
  const name = await askName('New file', uniquePath(project, 'untitled.nf'), 'Folders are allowed, for example lib/tools.nf. ".nf" is added if you leave it out.', (v) => {
    const r = cleanFileName(v);
    if (r.error) return r.error;
    return hasOwn(project.files, r.path) ? 'A file with that name already exists' : null;
  });
  if (name === null) return;
  syncActive();
  const r = projAddFile(project, cleanFileName(name).path, '');
  if (r.error) { toast(r.error, true); return; }
  project.pristine = false;
  refreshAll();
  if (narrow()) toggleExplorer(false);
}
function pickFile(path) {
  if (!hasOwn(project.files, path)) { toast("That file no longer exists.", true); renderExplorer(); return; }
  if (path !== project.active) {
    syncActive();
    project.active = path;
    refreshAll();
  }
  if (narrow()) toggleExplorer(false);
}
async function renameFile() {
  const from = project.active;
  if (!from) return;
  const name = await askName('Rename file', from, 'Imports in other files that mention the old name are not changed.', (v) => {
    const r = cleanFileName(v);
    if (r.error) return r.error;
    return r.path !== from && hasOwn(project.files, r.path) ? 'A file with that name already exists' : null;
  });
  if (name === null) return;
  syncActive();
  const r = projRenameFile(project, from, cleanFileName(name).path);
  if (r.error) { toast(r.error, true); return; }
  project.pristine = false;
  refreshAll();
  toast('Renamed. Update any imports that used the old name.');
}
function deleteFile() {
  const path = project.active;
  if (!path) return;
  const extra = path === project.main ? '\n\nThis is the main file; the project will have no main file until you pick another.' : '';
  if (!confirm('Delete "' + path + '" from the project? This cannot be undone.' + extra)) return;
  syncActive();
  projDeleteFile(project, path);
  project.pristine = false;
  refreshAll();
}
function setMain() {
  const r = projSetMain(project, project.active);
  if (r.error) { toast(r.error, true); return; }
  project.pristine = false;
  refreshAll();
  toast(project.main + ' is now the main file');
}
function resetExample() {
  const ex = EXAMPLES.find((x) => x.id === (project.active && project.exampleOf[project.active]));
  if (!ex) { toast('The open file is not an example. Choose one from Examples first.', true); return; }
  el.ta.value = ex.src;
  onEdit();
  toast('Example restored');
}
function loadExample(id) {
  const ex = EXAMPLES.find((x) => x.id === id);
  if (!ex) return;
  if (Object.keys(project.files).length >= LIMITS.maxProjectFiles) { toast('A project can hold at most ' + LIMITS.maxProjectFiles + ' files.', true); return; }
  syncActive();
  const path = uniquePath(project, ex.id + '.nf');
  projAddFile(project, path, ex.src);
  project.exampleOf[path] = ex.id;
  project.pristine = false;
  $('dlgExamples').close();
  refreshAll(); showEmpty();
  toast('Added ' + path + '. Tap Run file to run it (Run starts the main file).');
}
function downloadText(text, name, type) {
  const blob = new Blob([text], { type: type + ';charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
function downloadFile() {   // the open file as a single .nf file
  if (!project.active) { toast('No file is open.', true); return; }
  const base = project.active.split('/').pop();
  downloadText(el.ta.value, base, 'text/plain');
  toast('Downloaded ' + base);
}

/* ---- Project actions ---- */
async function saveProject() {
  syncActive();
  const err = validateProjectName(project.name);
  if (err) { toast(err, true); return; }
  const st = await storePromise;
  if (!project.savedAs && await st.exists(project.name) && !confirm('A saved project named "' + project.name + '" already exists. Overwrite it?')) return;
  await st.save(project);
  Object.assign(project, savedState(project), { pristine: false });
  updateStatus(); renderExplorer(); persistWorkspace();
  if (st.persistent) toast('Project saved');
  else toast('Saved for this session only: this browser has no persistent storage. Use Export project.', true);
}
async function openSaved(name) {
  if (!confirmDiscard()) return;
  const data = await (await storePromise).load(name);
  project = newWorkspace(data, savedState(data));
  $('dlgOpen').close();
  refreshAll(); showEmpty();
  toast('Opened ' + name);
}
async function deleteSaved(name) {
  if (!confirm('Delete the saved project "' + name + '"? The copy open in the editor is not affected.')) return;
  await (await storePromise).remove(name);
  if (project.name === name) { project.savedAs = false; project.savedKey = null; project.baseline = {}; updateStatus(); renderExplorer(); persistWorkspace(); }
  await fillOpen();
}
async function newProject() {
  const name = await askName('New project', 'Untitled Project', 'Letters, numbers, spaces and _ - .', (v) => validateProjectName(v));
  if (name === null) return;
  if (!confirmDiscard()) return;
  $('dlgProject').close();
  setProject(newWorkspace({ name, files: { 'main.nf': 'say "Hello from ' + name + '!"\n' }, main: 'main.nf' }, {}));
  showEmpty();
}
function applyProjectName() {
  const name = el.pnameInput.value;
  const err = validateProjectName(name);
  if (err) { toast(err, true); return; }
  if (name !== project.name) { project.name = name; project.savedAs = false; project.pristine = false; }
  updateStatus(); renderExplorer(); persistWorkspace();
  toast('Project renamed');
}
function exportProject() {
  syncActive();
  downloadText(exportProjectText(project), project.name.replace(/ /g, '_') + '.nfproject.json', 'application/json');
  toast('Exported ' + project.name + ' (' + Object.keys(project.files).length + ' files)');
}
function loadSample(id) {
  const s = PROJECT_SAMPLES.find((x) => x.id === id);
  if (!s || !confirmDiscard()) return;
  $('dlgExamples').close();
  setProject(newWorkspace({ name: s.name, main: s.main, files: s.files }, { active: s.main }));
  showEmpty();
  toast('Opened the sample project');
}
function importFile(file) {   // one chooser for both a project export (.json) and a single .nf file
  if (!file) return;
  if (file.size > MAX_IMPORT_BYTES) { toast('That file is larger than 2 MB.', true); return; }
  const r = new FileReader();
  r.onerror = () => toast('Could not read that file.', true);
  r.onload = () => {
    const text = String(r.result || '').replace(/^\uFEFF/, '');
    if (text.indexOf('\u0000') !== -1) { toast('That file does not look like text.', true); return; }
    const looksJson = /\.json$/i.test(file.name) || /^\s*\{/.test(text);
    if (looksJson) {
      const v = parseProjectText(text);
      if (!v.ok) { toast('Import failed: ' + v.error, true); return; }
      if (!confirmDiscard()) return;
      setProject(newWorkspace(v.project, {}));
      showEmpty();
      toast('Imported project ' + v.project.name + '. Press Save to keep it in this browser.');
      return;
    }
    // A single .nf file is added to the open project.
    const cleaned = cleanFileName(file.name.replace(/[^A-Za-z0-9_.\-]+/g, '_').replace(/^[._\-]+/, ''));
    if (cleaned.error) { toast('Import failed: ' + cleaned.error, true); return; }
    if (text.length > LIMITS.maxSourceChars) { toast('Import failed: the file is too large.', true); return; }
    if (hasOwn(project.files, cleaned.path)) {
      if (!confirm('Replace the existing file "' + cleaned.path + '" with the imported one?')) return;
      syncActive();
      project.files[cleaned.path] = text.replace(/\r\n?/g, '\n');
      project.active = cleaned.path;
    } else {
      syncActive();
      const a = projAddFile(project, cleaned.path, text.replace(/\r\n?/g, '\n'));
      if (a.error) { toast('Import failed: ' + a.error, true); return; }
    }
    project.pristine = false;
    refreshAll();
    toast('Imported ' + cleaned.path);
  };
  r.readAsText(file);
}

/* ---- Lists in dialogs ---- */
function listItem(title, sub, openAction, key, delAction) {
  const item = document.createElement('div'); item.className = 'item';
  const b = document.createElement('button'); b.type = 'button'; b.className = 'open';
  b.dataset.action = openAction; b.dataset.name = key;
  const t = document.createElement('div'); t.className = 'title'; t.textContent = title; b.appendChild(t);
  if (sub) { const s = document.createElement('div'); s.className = 'sub'; s.textContent = sub; b.appendChild(s); }
  item.appendChild(b);
  if (delAction) {
    const d = document.createElement('button'); d.type = 'button'; d.className = 'btn small';
    d.dataset.action = delAction; d.dataset.name = key; d.textContent = 'Delete';
    item.appendChild(d);
  }
  return item;
}
function fillExamples() {
  const box = $('exampleList'), samples = $('sampleList');
  box.textContent = ''; samples.textContent = '';
  EXAMPLES.forEach((ex) => box.appendChild(listItem(ex.title, ex.about, 'load-example', ex.id)));
  PROJECT_SAMPLES.forEach((s) => samples.appendChild(listItem(s.title, Object.keys(s.files).length + ' files', 'load-sample', s.id)));
}
async function fillOpen() {
  const box = $('projectList'), legacy = $('fileList'), legacyHead = $('legacyHead');
  box.textContent = '';
  const loading = document.createElement('p'); loading.className = 'empty-list'; loading.textContent = 'Loading saved projects...';
  box.appendChild(loading);
  try {
    const list = await (await storePromise).list();
    box.textContent = '';
    if (!list.length) {
      const p = document.createElement('p'); p.className = 'empty-list';
      p.textContent = 'No saved projects yet. Press Save to keep the open project in this browser.';
      box.appendChild(p);
    }
    list.forEach((p) => box.appendChild(listItem(p.name, p.files + (p.files === 1 ? ' file' : ' files') + (p.t ? ' \u00b7 ' + new Date(p.t).toLocaleString() : ''), 'project-open', p.name, 'project-delete')));
  } catch (e) {
    box.textContent = '';
    const p = document.createElement('p'); p.className = 'empty-list'; p.textContent = 'Saved projects could not be read: ' + ((e && e.message) || e);
    box.appendChild(p);
  }
  legacy.textContent = '';
  const files = kv.get(KEY_FILES, {});
  const names = files && typeof files === 'object' ? Object.keys(files).filter((n) => files[n] && typeof files[n].src === 'string') : [];
  legacyHead.hidden = !names.length;
  names.sort((a, b) => (files[b].t || 0) - (files[a].t || 0)).forEach((n) => {
    legacy.appendChild(listItem(n, 'Adds this file to the open project', 'legacy-open', n, 'legacy-delete'));
  });
}
function openLegacy(name) {
  const f = kv.get(KEY_FILES, {})[name];
  if (!f || typeof f.src !== 'string') return;
  const cleaned = cleanFileName(name);
  if (cleaned.error) { toast('That file name cannot be used in a project: ' + cleaned.error, true); return; }
  syncActive();
  const path = uniquePath(project, cleaned.path);
  const a = projAddFile(project, path, f.src);
  if (a.error) { toast(a.error, true); return; }
  project.pristine = false;
  $('dlgOpen').close();
  refreshAll();
  toast('Added ' + path + ' to the project');
}
function deleteLegacy(name) {
  if (!confirm('Delete ' + name + ' from the old single-file list?')) return;
  const files = kv.get(KEY_FILES, {});
  delete files[name];
  kv.set(KEY_FILES, files);
  fillOpen();
}
async function showProjectDialog() {
  el.pnameInput.value = project.name;
  openDlg('dlgProject');
  const st = await storePromise;
  $('storageInfo').textContent = st.backend.kind === 'indexeddb' ? 'Storage: IndexedDB in this browser.'
    : st.backend.kind === 'localstorage' ? 'Storage: browser localStorage (IndexedDB was not available).'
    : 'Storage: none available. Saves last only until this page closes. Use Export project to keep your work.';
}

/* ---- Console ---- */
function showEmpty() {
  el.con.textContent = '';
  const d = document.createElement('div'); d.className = 'empty';
  const s = document.createElement('strong'); s.textContent = 'No output yet';
  d.append(s, 'Press Run (or Ctrl+Enter) to execute the main file. Results and errors appear here.');
  el.con.appendChild(d);
  setStatus('Ready', 'idle');
}
function setStatus(text, st) { el.status.textContent = text; el.status.dataset.state = st; }
function row(cls, text) {
  const d = document.createElement('div'); d.className = 'row ' + cls; d.textContent = text; return d;
}
function renderError(err, files) {
  const box = document.createElement('div'); box.className = 'errbox';
  const head = document.createElement('div');
  const badge = document.createElement('span'); badge.className = 'badge'; badge.textContent = 'ERROR';
  const cat = document.createElement('span'); cat.className = 'cat';
  cat.textContent = err.category + (err.kind !== err.category ? ' (' + err.kind + ')' : '');
  const stage = document.createElement('span'); stage.className = 'stage'; stage.textContent = ' \u00b7 ' + err.stage + ' stage';
  head.append(badge, cat, stage); box.appendChild(head);
  const msg = document.createElement('div'); msg.className = 'msg'; msg.textContent = err.message; box.appendChild(msg);
  const where = (err.file ? err.file + ' \u00b7 ' : '') + (err.line ? 'Line ' + err.line + ', column ' + (err.col || 1) : '');
  if (err.line) {
    const g = document.createElement('button'); g.type = 'button'; g.className = 'goto';
    g.dataset.action = 'goto'; g.dataset.line = err.line; g.dataset.col = err.col || 1; g.dataset.file = err.file || '';
    g.textContent = where;
    box.appendChild(g);
    const src = err.file && hasOwn(files, err.file) ? files[err.file] : null;
    const text = src === null ? undefined : src.split('\n')[err.line - 1];
    if (text !== undefined) {
      const pad = text.slice(0, (err.col || 1) - 1).replace(/[^\t]/g, ' ');
      const pre = document.createElement('pre'); pre.className = 'src';
      pre.textContent = text + '\n' + pad + '^';
      box.appendChild(pre);
    }
  } else if (where) {
    box.appendChild(row('note', where));
  }
  if (err.trace.length) {
    const tr = document.createElement('div'); tr.className = 'trace';
    let t = err.trace.map((f) => (f.import ? 'Imported from ' + f.file + ', line ' + f.line + ', column ' + f.col
      : 'Called from ' + f.fn + '() at ' + (f.file ? f.file + ', ' : '') + 'line ' + f.line + ', column ' + f.col)).join('\n');
    if (err.traceMore) t += '\n... and ' + err.traceMore + ' more call(s)';
    tr.textContent = t; box.appendChild(tr);
  }
  return box;
}
/* ---- Run: the same interpreter as the debugger, in slices, so the page stays responsive and Stop works ---- */
let runSess = null;   // the unfinished Run, or null
let runShown = 0;     // output lines already on screen
function setRunning(on) {
  el.runStop.hidden = !on;
  el.runBtn.disabled = on; el.runFileBtn.disabled = on; el.debugBtn.disabled = on;
  el.ta.readOnly = on;   // the program being run cannot change underneath it
}
function showRunOutput(sess) {
  const out = sess.output();
  while (runShown < out.length) el.con.appendChild(row('out', out[runShown++]));
}
function run(entryOverride) {
  if (runSess) { toast('A program is already running. Tap Stop to end it.', true); return; }
  if (dbg) {   // normal Run and the debugger never run at the same time
    if (dbg.active) { toast('Stop debugging first, or use the debugger controls.', true); return; }
    closeDebug();
  }
  syncActive();
  setTab('output');
  el.con.textContent = '';
  const files = project.files, start = entryOverride || project.main;
  const stop = (msg, label) => { el.con.appendChild(row('note', msg)); setStatus(label, 'fail'); };
  if (!Object.keys(files).length) { stop('The project has no files. Use New file to create main.nf.', 'Nothing to run'); return; }
  if (!start) { stop('No main file is set. Select a file in the explorer and choose Set as main.', 'No main file'); return; }
  if (!hasOwn(files, start)) { stop('The main file "' + start + '" does not exist. Choose another with Set as main.', 'Main file missing'); return; }
  if (files[start].trim() === '') { el.con.appendChild(row('note', 'Nothing to run: ' + start + ' is empty.')); setStatus('Finished: empty program', 'ok'); return; }
  runSess = new RunSession(files, start, { maxSteps: settings.maxSteps });
  runShown = 0;
  setRunning(true);
  pumpRun(runSess);   // the first slice runs now, so a short program finishes inside this tap
}
function pumpRun(sess) {
  if (sess !== runSess) return;
  sess.advance();
  showRunOutput(sess);
  if (sess.state === 'running') {
    setStatus('Running \u00b7 ' + sess.steps + ' steps \u00b7 tap Stop to end it', 'idle');
    setTimeout(() => pumpRun(sess), 0);
    return;
  }
  finishRun(sess);
}
function finishRun(sess) {
  if (sess !== runSess) return;
  runSess = null;
  setRunning(false);
  showRunOutput(sess);
  if (sess.truncated) el.con.appendChild(row('note', 'Output truncated after ' + LIMITS.maxOutputLines + ' lines.'));
  if (sess.error) el.con.appendChild(renderError(sess.error, sess.files));
  else if (sess.state === 'stopped') el.con.appendChild(row('note', 'Execution was stopped.'));
  else if (!sess.output().length) el.con.appendChild(row('note', 'The program finished without printing anything.'));
  const info = ' \u00b7 ' + sess.entry + ' \u00b7 ' + sess.steps + ' steps \u00b7 ' + sess.busyMs.toFixed(1) + ' ms' + (sess.title ? ' \u00b7 ' + sess.title : '');
  setStatus(sess.state === 'stopped' ? 'Stopped' + info : sess.error ? 'Failed: ' + sess.error.category + info : 'Finished' + info, sess.error ? 'fail' : sess.state === 'stopped' ? 'idle' : 'ok');
  el.con.scrollTop = 0;
}
function stopRun() { if (runSess) { const sess = runSess; sess.stop(); finishRun(sess); } }
function gotoPos(line, col, file) {
  if (file && hasOwn(project.files, file) && file !== project.active) { syncActive(); project.active = file; refreshAll(); }
  if (!project.active) return;
  const lines = el.ta.value.split('\n');
  let off = 0;
  for (let i = 0; i < line - 1 && i < lines.length; i++) off += lines[i].length + 1;
  off += Math.min(col - 1, (lines[line - 1] || '').length);
  el.ta.focus();
  el.ta.setSelectionRange(off, off);
  el.ta.scrollTop = Math.max(0, (line - 3) * 22);
  syncScroll();
  if (narrow()) toggleExplorer(false);
}

/* ---- Debugger UI: gutter breakpoints, current-line highlight, controls, and the Variables/Stack/Trace/Breakpoints panels ---- */
let dbg = null;            // the DebugSession shown in the UI (any state), or null in normal mode
let dbgFrame = 0;          // which stack frame the Variables panel shows (0 = innermost)
let dbgShown = { state: null, out: 0, final: false, autoTab: true };
let curLoc = null;         // {file, line, kind} highlighted in the editor
let curTab = 'output';
let prevText = '';
function debugActive() { return !!dbg && dbg.active; }

function hint(box, text) { const p = document.createElement('p'); p.className = 'panel-hint'; p.textContent = text; box.appendChild(p); }

function renderMarks() {   // breakpoint dots in the gutter for the open file
  el.bpMarks.textContent = '';
  if (!project || !project.active) return;
  (project.breakpoints[project.active] || []).forEach((ln) => {
    const m = document.createElement('div');
    m.className = 'bpmark';
    m.style.top = (PAD + (ln - 1) * LH + 5) + 'px';
    el.bpMarks.appendChild(m);
  });
}
function updateCurLine() {   // the highlighted band: paused position (blue) or error position (red)
  const c = el.curLine;
  if (!project || !curLoc || curLoc.file !== project.active) { c.hidden = true; return; }
  c.hidden = false;
  c.className = 'curline ' + curLoc.kind;
  c.style.top = (PAD + (curLoc.line - 1) * LH - el.ta.scrollTop) + 'px';
}
function followLocation(file, line) {   // open the file (view only while debugging) and scroll the line into view
  if (hasOwn(project.files, file) && file !== project.active) { syncActive(); project.active = file; refreshAll(); }
  el.ta.scrollTop = Math.max(0, (line - 4) * LH);
  syncScroll();
}

/* ---- Breakpoints (stored per file in the project's working copy; they move with edits) ---- */
function setBps(file, lines) { if (lines.length) project.breakpoints[file] = lines; else delete project.breakpoints[file]; }
function toggleBreakpoint(file, line) {
  if (!file) { toast('Open a file first.', true); return; }
  const list = (project.breakpoints[file] || []).slice();
  if (list.indexOf(line) !== -1) { setBps(file, list.filter((l) => l !== line)); }
  else {
    // A breakpoint only fires where a statement starts: snap to the next such line instead of adding a dead one.
    const src = file === project.active ? el.ta.value : project.files[file];
    const sl = statementLines(src);
    let target = line;
    if (sl.ok) {
      const next = sl.lines.find((l) => l >= line);
      if (next === undefined) { toast('Line ' + line + ' has no statement at or after it, so a breakpoint there could never fire.', true); return; }
      if (next !== line) toast('Line ' + line + ' has no statement; breakpoint set on line ' + next + '.');
      target = next;
    } else toast('This file has a syntax error, so the breakpoint could not be checked.');
    if (list.indexOf(target) === -1) list.push(target);
    if (list.length > 50) { toast('At most 50 breakpoints per file.', true); return; }
    setBps(file, list.sort((a, b) => a - b));
  }
  renderMarks(); renderBreakpointsPanel(); persistWorkspace();
}
function renderBreakpointsPanel() {
  const box = el.bpList;
  box.textContent = '';
  let n = 0;
  Object.keys(project.breakpoints).sort().forEach((f) => project.breakpoints[f].forEach((l) => {
    n++;
    const row = document.createElement('div'); row.className = 'item';
    const t = document.createElement('div'); t.className = 'grow title'; t.textContent = f + ':' + l;
    const b = document.createElement('button'); b.type = 'button'; b.className = 'btn small';
    b.dataset.action = 'bp-remove'; b.dataset.file = f; b.dataset.line = String(l); b.textContent = 'Remove';
    row.append(t, b); box.appendChild(row);
  }));
  if (!n) hint(box, 'No breakpoints. Tap a line number in the editor, or enter a line above and press Add.');
}

/* ---- Panels ---- */
function setTab(name) {
  curTab = name;
  const panels = { output: el.con, vars: el.panelVars, stack: el.panelStack, trace: el.panelTrace, bps: el.panelBps };
  Object.keys(panels).forEach((k) => {
    panels[k].hidden = k !== name;
    const b = el.tabs[k];
    b.dataset.active = k === name ? 'true' : 'false';
    b.setAttribute('aria-selected', k === name ? 'true' : 'false');
  });
  el.clearBtn.hidden = name !== 'output';
  if (name === 'bps') renderBreakpointsPanel();
}
function fillValue(parent, name, d) {
  const n = document.createElement('span'); n.className = 'vname'; n.textContent = name;
  const t = document.createElement('span'); t.className = 'vtype'; t.textContent = d.t;
  const v = document.createElement('span'); v.className = 'vval'; v.textContent = d.s;
  parent.append(n, t, v);
}
function valueNode(name, d) {
  if (d.items && d.items.length) {
    const det = document.createElement('details'); det.className = 'vtree';
    const sm = document.createElement('summary'); fillValue(sm, name, d); det.appendChild(sm);
    d.items.forEach((it) => det.appendChild(valueNode(it.k, it.v)));
    if (d.more) { const m = document.createElement('div'); m.className = 'vmore'; m.textContent = '... more not shown'; det.appendChild(m); }
    return det;
  }
  const row = document.createElement('div'); row.className = 'vrow';
  fillValue(row, name, d);
  return row;
}
function renderVars() {
  const box = el.panelVars;
  box.textContent = '';
  if (!dbg) { hint(box, 'Start debugging with the Debug button to inspect variables while the program is paused.'); return; }
  if (dbg.state === 'running' || dbg.state === 'idle') { hint(box, 'Running. Variables are shown while the program is paused, so they are never out of date.'); return; }
  if (dbg.state !== 'paused') { hint(box, 'The program has ended. Variables can only be inspected while it is paused, including a pause on an error.'); return; }
  const stack = dbg.stack();
  if (dbgFrame >= stack.length) dbgFrame = 0;
  const f = stack[dbgFrame];
  const head = document.createElement('div'); head.className = 'vhead';
  head.textContent = 'Frame ' + dbgFrame + ': ' + f.name + ' \u00b7 ' + f.file + ', line ' + f.line;
  box.appendChild(head);
  if (dbg.pausedAt.reason === 'error') { const e = document.createElement('div'); e.className = 'verr'; e.textContent = 'Paused on error: ' + dbg.pausedAt.error.message; box.appendChild(e); }
  const scopes = dbg.inspect(dbgFrame) || [];
  [['Local', scopes.filter((x) => x.local)], ['Outer scopes', scopes.filter((x) => !x.local)]].forEach(([title, list]) => {
    if (!list.length) return;
    const h = document.createElement('div'); h.className = 'vgroup'; h.textContent = title; box.appendChild(h);
    list.forEach((sc) => {
      const st = document.createElement('div'); st.className = 'vscope'; st.textContent = sc.label; box.appendChild(st);
      if (!sc.vars.length) { const e = document.createElement('div'); e.className = 'vmore'; e.textContent = 'no variables'; box.appendChild(e); }
      sc.vars.forEach((v) => box.appendChild(valueNode(v.name, v.value)));
    });
  });
}
function renderStack() {
  const box = el.panelStack;
  box.textContent = '';
  if (!dbg) { hint(box, 'The call stack is shown while debugging.'); return; }
  if (dbg.state === 'running' || dbg.state === 'idle') { hint(box, 'Running. The call stack is shown while the program is paused.'); return; }
  const stack = dbg.stack();
  if (!stack.length) { hint(box, 'No call stack to show.'); return; }
  if (dbg.state !== 'paused') hint(box, 'Call stack at the moment the program ended with an error:');
  stack.forEach((f, i) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'stack-row';
    b.dataset.action = 'dbg-frame'; b.dataset.index = String(i); b.dataset.file = f.file; b.dataset.line = String(f.line);
    if (dbg.state === 'paused' && i === dbgFrame) b.setAttribute('aria-current', 'true');
    const n = document.createElement('span'); n.className = 'sname'; n.textContent = f.name;
    const l = document.createElement('span'); l.className = 'sloc'; l.textContent = f.file + ', line ' + f.line;
    b.append(n, l);
    if (f.callFile) { const c = document.createElement('span'); c.className = 'scall'; c.textContent = (f.kind === 'module' ? 'imported from ' : 'called from ') + f.callFile + ', line ' + f.callLine; b.appendChild(c); }
    box.appendChild(b);
  });
}
function renderTrace() {
  const list = el.traceList;
  list.textContent = '';
  if (!dbg) { el.traceInfo.textContent = ''; hint(list, 'The execution trace is recorded while debugging.'); return; }
  const ev = dbg.getTrace();
  el.traceInfo.textContent = ev.length + ' events' + (dbg.traceDropped ? ', ' + dbg.traceDropped + ' older dropped' : '') + ' (keeps the last ' + dbg.maxTrace + ')';
  ev.forEach((e) => {
    const d = document.createElement('div'); d.className = 'trow k-' + e.kind;
    d.textContent = '#' + e.seq + ' ' + e.kind + (e.file ? '  ' + e.file + (e.line ? ':' + e.line : '') : '') + (e.text ? '  ' + e.text : '');
    list.appendChild(d);
  });
  list.scrollTop = list.scrollHeight;
}

/* ---- Session control ---- */
function entryProblem(start) {
  const files = project.files;
  if (!Object.keys(files).length) return 'The project has no files.';
  if (!start) return 'No main file is set. Select a file in the explorer and choose Set as main.';
  if (!hasOwn(files, start)) return 'The main file "' + start + '" does not exist.';
  return null;
}
function beginDebug(start) {
  syncActive();
  const session = new DebugSession(project.files, start, {
    maxSteps: settings.maxSteps,
    hasBreakpoint: (f, l) => { const a = project.breakpoints[f]; return !!a && a.indexOf(l) !== -1; },   // read live: breakpoints can change while debugging
    traceStatements: el.traceStmts.checked,
    onChange: (sess) => { if (sess === dbg) renderDebug(); },
  });
  dbg = session;
  dbgFrame = 0;
  dbgShown = { state: null, out: 0, final: false, autoTab: true };
  el.con.textContent = '';
  setTab('output');
  renderDebug();
  session.start().catch(showFail);
}
function startDebug() {
  if (runSess) { toast('A program is running. Tap Stop first.', true); return; }
  if (debugActive()) { restartDebug(); return; }
  syncActive();
  const problem = entryProblem(project.main);
  if (problem) { toast(problem, true); return; }
  beginDebug(project.main);
}
function restartDebug() {
  const entry = dbg ? dbg.entry : project.main;
  if (dbg && dbg.active) dbg.stop();
  syncActive();
  const problem = entryProblem(entry);
  if (problem) { toast(problem, true); return; }
  beginDebug(entry);
}
function closeDebug() {
  if (dbg && dbg.active) dbg.stop();
  dbg = null; curLoc = null; dbgFrame = 0;
  el.debugBar.hidden = true; el.modeBadge.hidden = true;
  delete document.body.dataset.mode;
  el.ta.readOnly = false;
  renderVars(); renderStack(); renderTrace(); updateCurLine();
  setTab('output');
}
function resumeDebug(mode) { if (dbg && dbg.state === 'paused') { dbgFrame = 0; dbg.resume(mode).catch(showFail); } }

function renderDebug() {
  if (!dbg) return;
  const s = dbg.state, active = dbg.active, changed = dbgShown.state !== s;
  const ended = s === 'finished' || s === 'failed' || s === 'stopped';   // 'idle' (not started yet) is neither active nor ended
  el.debugBar.hidden = false; el.modeBadge.hidden = false;
  document.body.dataset.mode = 'debug';
  el.ta.readOnly = !ended;   // the code being debugged cannot change underneath the session
  $('dbgContinue').disabled = s !== 'paused'; $('dbgOver').disabled = s !== 'paused';
  $('dbgInto').disabled = s !== 'paused'; $('dbgOut').disabled = s !== 'paused';
  $('dbgPause').disabled = s !== 'running'; $('dbgStop').disabled = !active; $('dbgClose').disabled = !ended;
  let text;
  if (s === 'running') text = 'Running...';
  else if (s === 'paused') {
    const a = dbg.pausedAt;
    text = (a.reason === 'breakpoint' ? 'Paused at breakpoint' : a.reason === 'error' ? 'Paused on error' : a.reason === 'step' ? 'Paused after step' : 'Paused') + ' \u00b7 ' + a.file + ', line ' + a.line;
  } else if (s === 'finished') text = 'Finished \u00b7 ' + dbg.interp.steps + ' steps';
  else if (s === 'failed') text = 'Failed \u00b7 ' + dbg.error.category + (dbg.error.line ? ' \u00b7 ' + (dbg.error.file || '') + ', line ' + dbg.error.line : '');
  else if (s === 'stopped') text = 'Stopped';
  else text = 'Starting...';
  el.dbgStatus.textContent = text;
  el.dbgStatus.dataset.state = s;
  setStatus('Debug: ' + text, s === 'failed' ? 'fail' : s === 'finished' ? 'ok' : 'idle');

  const out = dbg.output();
  while (dbgShown.out < out.length) el.con.appendChild(row('out', out[dbgShown.out++]));
  if (ended && !dbgShown.final) {   // the run ended: show how
    dbgShown.final = true;
    if (dbg.interp && dbg.interp.truncated) el.con.appendChild(row('note', 'Output truncated after ' + LIMITS.maxOutputLines + ' lines.'));
    if (s === 'failed') el.con.appendChild(renderError(dbg.error, dbg.files));
    else if (s === 'stopped') el.con.appendChild(row('note', 'Execution was stopped.'));
    else if (!out.length) el.con.appendChild(row('note', 'The program finished without printing anything.'));
  }

  let loc = null;
  if (s === 'paused') loc = { file: dbg.pausedAt.file, line: dbg.pausedAt.line, kind: dbg.pausedAt.reason === 'error' ? 'err' : 'cur' };
  else if (s === 'failed' && dbg.error && dbg.error.line && dbg.error.file) loc = { file: dbg.error.file, line: dbg.error.line, kind: 'err' };
  curLoc = loc;
  if (changed && loc) followLocation(loc.file, loc.line);
  updateCurLine();
  if (changed || s === 'paused') { renderVars(); renderStack(); renderTrace(); }
  if (changed) {
    if (s === 'paused' && dbgShown.autoTab) { setTab('vars'); dbgShown.autoTab = false; }
    else if (ended) setTab('output');
  }
  dbgShown.state = s;
}

/* ---- Help: a searchable reference built from the HELP table (the same table the tests run) ---- */
let helpCat = 'All';
const helpResults = new Map();   // entry id -> the element that shows the result of running its example
function buildHelpFilters() {
  const box = $('helpFilters');
  box.textContent = '';
  ['All'].concat(HELP_CATS).forEach((c) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'chip'; b.dataset.action = 'help-cat'; b.dataset.cat = c; b.textContent = c;
    b.setAttribute('aria-pressed', c === helpCat ? 'true' : 'false');
    box.appendChild(b);
  });
}
function codeBlock(label, text) {   // a small label and a code block, as two elements
  const l = document.createElement('div'); l.className = 'hlabel'; l.textContent = label;
  const pre = document.createElement('pre'); pre.className = 'hcode'; pre.textContent = text;
  return [l, pre];
}
function helpEntry(e, open) {
  const det = document.createElement('details');
  det.className = 'hentry';
  if (open) det.open = true;
  const sm = document.createElement('summary');
  const sig = document.createElement('span'); sig.className = e.kind === 'function' ? 'hsig mono' : 'hsig'; sig.textContent = e.sig;
  const tag = document.createElement('span'); tag.className = 'tag'; tag.textContent = e.cats[0];
  sm.append(sig, tag);
  det.appendChild(sm);
  e.text.forEach((t) => { const p = document.createElement('p'); p.className = 'htext'; p.textContent = t; det.appendChild(p); });
  if (e.args.length) {
    const l = document.createElement('div'); l.className = 'hlabel'; l.textContent = 'Arguments'; det.appendChild(l);
    const ul = document.createElement('ul'); ul.className = 'hlist';
    e.args.forEach((a) => { const li = document.createElement('li'); const b = document.createElement('code'); b.textContent = a[0]; li.append(b, ' ' + a[1]); ul.appendChild(li); });
    det.appendChild(ul);
  }
  if (e.returns) { const p = document.createElement('p'); p.className = 'htext'; p.textContent = 'Returns: ' + e.returns + '.'; det.appendChild(p); }
  if (e.aliases.length) { const p = document.createElement('p'); p.className = 'htext'; p.textContent = 'Older name' + (e.aliases.length > 1 ? 's' : '') + ': ' + e.aliases.join(', ') + ' (same function).'; det.appendChild(p); }
  if (e.notes.length) {
    const l = document.createElement('div'); l.className = 'hlabel'; l.textContent = 'Details and edge cases'; det.appendChild(l);
    const ul = document.createElement('ul'); ul.className = 'hlist';
    e.notes.forEach((n) => { const li = document.createElement('li'); li.textContent = n; ul.appendChild(li); });
    det.appendChild(ul);
  }
  if (e.id === 'install') {   // concise manual steps for the browser being used (for browsers that cannot show an Install button)
    const ins = installInstructions(typeof navigator !== 'undefined' ? navigator.userAgent : '', typeof navigator !== 'undefined' ? navigator.maxTouchPoints : 0);
    const l = document.createElement('div'); l.className = 'hlabel'; l.textContent = 'For this browser: ' + ins.title; det.appendChild(l);
    const ol = document.createElement('ol'); ol.className = 'hlist';
    ins.steps.forEach((t) => { const li = document.createElement('li'); li.textContent = t; ol.appendChild(li); });
    det.appendChild(ol);
    if (ins.note) { const p = document.createElement('p'); p.className = 'htext'; p.textContent = ins.note; det.appendChild(p); }
  }
  if (e.example || e.files) {
    if (e.files) Object.keys(e.files).forEach((f) => det.append(...codeBlock('File: ' + f + (f === e.main ? ' (main)' : ''), e.files[f])));
    else det.append(...codeBlock('Example', e.example));
    if (e.out) det.append(...codeBlock('Prints', e.out.join('\n')));
    else if (e.err) { const p = document.createElement('p'); p.className = 'htext'; p.textContent = 'Stops with a ' + e.err.kind + (e.err.line ? ' at line ' + e.err.line : '') + ', as shown when you run it.'; det.appendChild(p); }
    const row = document.createElement('div'); row.className = 'btnrow';
    const run = document.createElement('button'); run.type = 'button'; run.className = 'btn small'; run.dataset.action = 'help-run'; run.dataset.id = e.id; run.textContent = 'Run this example';
    row.appendChild(run);
    if (!e.files) { const add = document.createElement('button'); add.type = 'button'; add.className = 'btn small'; add.dataset.action = 'help-add'; add.dataset.id = e.id; add.textContent = 'Add to project'; row.appendChild(add); }
    det.appendChild(row);
    const res = document.createElement('div'); res.className = 'hresult'; res.hidden = true;
    det.appendChild(res);
    helpResults.set(e.id, res);
  }
  return det;
}
function renderHelp() {
  const list = $('helpList');
  list.textContent = '';
  helpResults.clear();
  const found = helpSearch($('helpSearch').value, helpCat);
  $('helpCount').textContent = found.length + (found.length === 1 ? ' entry' : ' entries');
  if (!found.length) { hint(list, 'Nothing matches. Try a function name such as split, or a topic such as loops.'); return; }
  found.forEach((e) => list.appendChild(helpEntry(e, found.length <= 2)));
}
function openHelp() { buildHelpFilters(); renderHelp(); openDlg('dlgDocs'); }
function runHelpExample(id) {   // runs in its own isolated program: the editor and project are untouched
  const e = HELP.find((x) => x.id === id), box = helpResults.get(id);
  if (!e || !box) return;
  const r = runProject(e.files || { 'main.nf': e.example }, e.main || 'main.nf', { maxSteps: settings.maxSteps });
  box.textContent = '';
  box.hidden = false;
  r.out.forEach((line) => box.appendChild(row('out', line)));
  if (r.err) box.appendChild(row('err', 'Error: ' + diagText(r.err)));
  else if (!r.out.length) box.appendChild(row('note', 'The program finished without printing anything.'));
}
function addHelpExample(id) {
  const e = HELP.find((x) => x.id === id);
  if (!e || !e.example) return;
  if (Object.keys(project.files).length >= LIMITS.maxProjectFiles) { toast('A project can hold at most ' + LIMITS.maxProjectFiles + ' files.', true); return; }
  syncActive();
  const path = uniquePath(project, 'help-' + e.id + '.nf');
  projAddFile(project, path, e.example + '\n');
  project.pristine = false;
  $('dlgDocs').close();
  refreshAll(); showEmpty();
  toast('Added ' + path + '. Tap Run file to run it (Run starts the main file).');
}

/* ---- Installation and updates (the installable app; every piece is optional and never blocks the editor) ---- */
let installPrompt = null;   // the browser's deferred install prompt, if it offered one (it can be used only once)
let appInstalled = false;
let updateReady = false;    // a newer version has been downloaded and is waiting for the user to tap Update
let lastUpdateCheck = Date.now();
function standaloneNow() {
  const media = typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches;
  return media || (typeof navigator !== 'undefined' && navigator.standalone === true);   // navigator.standalone is the iOS way
}
function refreshInstallButton() {
  const dismissedAt = Number(kv.get(KEY_INSTALL_DISMISSED, 0)) || 0;
  el.installBtn.hidden = !installOffer({ hasPrompt: !!installPrompt, standalone: standaloneNow(), installed: appInstalled, dismissedAt, now: Date.now() });
  el.updateBtn.hidden = !updateReady;
}
async function installApp() {
  const prompt = installPrompt;
  if (!prompt) { openHelp(); return; }   // the button is only visible with a prompt; this is a safety net
  installPrompt = null;
  refreshInstallButton();
  prompt.prompt();
  const choice = await prompt.userChoice;
  if (choice && choice.outcome === 'accepted') toast('Installing NodeFlow...');
  else { kv.set(KEY_INSTALL_DISMISSED, Date.now()); toast('Not installed. You can install NodeFlow later from Help, Installing NodeFlow.'); }
  refreshInstallButton();
}
function applyUpdate() {
  if (runSess || debugActive()) { toast('Stop the running program first, then tap Update.', true); return; }
  syncActive();
  persistWorkspace();   // the working copy is saved before the page reloads into the new version
  location.reload();
}
async function removeOfflineCache() {   // ?pwa=0: unregister the service worker and delete NodeFlow's caches (and only those)
  try {
    const regs = await navigator.serviceWorker.getRegistrations();
    await Promise.all(regs.map((r) => r.unregister()));
    const names = typeof caches !== 'undefined' ? await caches.keys() : [];
    await Promise.all(names.filter(isNodeFlowCache).map((n) => caches.delete(n)));
    toast('NodeFlow offline cache removed. Reload the page.');
  } catch (e) { toast('Could not remove the offline cache: ' + ((e && e.message) || e), true); }
}
function registerServiceWorker() {
  const plan = serviceWorkerPlan({ hasSW: typeof navigator !== 'undefined' && 'serviceWorker' in navigator, secure: window.isSecureContext === true, hostname: location.hostname, search: location.search });
  if (plan === 'unregister') { removeOfflineCache(); return; }
  if (plan !== 'register') return;   // unsupported, insecure (file://) or local development: NodeFlow simply runs without an offline cache
  const hadController = !!navigator.serviceWorker.controller;   // false on the very first visit: that is an install, not an update
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || updateReady) return;
    updateReady = true;
    refreshInstallButton();
    toast('A new version of NodeFlow is ready. Tap Update when you are ready.');
  });
  navigator.serviceWorker.register('service-worker.js', { updateViaCache: 'none' }).then((reg) => {
    const check = () => { lastUpdateCheck = Date.now(); reg.update().catch(() => { /* offline: try again later */ }); };
    setInterval(check, 3600000);   // an installed app can stay open for days: look for a new version every hour
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && Date.now() - lastUpdateCheck > 600000) check(); });
  }).catch((e) => { if (typeof console !== 'undefined') console.warn('NodeFlow: the offline cache could not be set up (' + ((e && e.message) || e) + '). The editor works normally.'); });
}
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; refreshInstallButton(); });   // we show our own button instead of the browser's mini-bar
window.addEventListener('appinstalled', () => { appInstalled = true; installPrompt = null; refreshInstallButton(); toast('NodeFlow is installed.'); });
if (typeof window.matchMedia === 'function') {
  const mq = window.matchMedia('(display-mode: standalone)');
  if (mq && typeof mq.addEventListener === 'function') mq.addEventListener('change', refreshInstallButton);
}

/* Test suite dialog: runs the suite and renders results as text (never as HTML) */
async function showTests() {
  openDlg('dlgTests');
  const sum = $('testSummary'), list = $('testList');
  sum.textContent = 'Running tests...';
  const R = await runSuite({ yieldEvery: 15, onProgress: (done, total) => { sum.textContent = 'Running tests... ' + done + ' of ' + total; } });
  sum.textContent = R.total + ' tests \u00b7 ' + R.passed + ' passed \u00b7 ' + R.failed + ' failed \u00b7 ' + R.deferred + ' deferred \u00b7 ' + R.ms.toFixed(0) + ' ms';
  sum.dataset.state = R.failed ? 'fail' : 'ok';
  list.textContent = '';
  let cat = '';
  R.results.forEach((r) => {
    if (r.category !== cat) {
      cat = r.category;
      const h = document.createElement('div'); h.className = 'tcat'; h.textContent = cat; list.appendChild(h);
    }
    const d = document.createElement('details'); d.className = 'tcase'; d.dataset.state = r.status;
    if (r.status === 'fail') d.open = true;
    const sm = document.createElement('summary');
    const b = document.createElement('span'); b.className = 'tbadge';
    b.textContent = r.status === 'pass' ? 'PASS' : r.status === 'fail' ? 'FAIL' : 'DEFERRED';
    sm.append(b, r.id + '  ' + r.name); d.appendChild(sm);
    const body = document.createElement('pre'); body.className = 'tbody';
    body.textContent = r.status === 'deferred' ? r.reason : 'Expected: ' + r.expected + '\nActual:   ' + r.actual;
    d.appendChild(body); list.appendChild(d);
  });
}

/* Settings */
function applySettings() {
  const n = Math.round(Number(el.steps.value));
  if (!isFinite(n) || n < 1000 || n > 5000000) { toast('Enter a step limit from 1,000 to 5,000,000.', true); return; }
  settings.maxSteps = n;
  if (!kv.set(KEY_SETTINGS, { maxSteps: n })) toast('Applied for this session; browser storage is unavailable.', true);
  else toast('Step limit set to ' + n);
  $('dlgSettings').close();
}

/* Events: one delegated click handler (registered once), plus editor-specific listeners */
const LOCKED_WHILE_DEBUGGING = new Set(['new', 'new-file', 'rename-file', 'delete-file', 'set-main', 'import', 'new-project', 'load-example', 'load-sample', 'project-open', 'legacy-open', 'apply-project-name', 'reset', 'help-add']);
function handle(a, t) {
  if (runSess && LOCKED_WHILE_DEBUGGING.has(a)) { toast('A program is running. Tap Stop, or wait for it to finish.', true); return undefined; }
  if (debugActive() && LOCKED_WHILE_DEBUGGING.has(a)) { toast('Stop debugging first: the project cannot change during a debug session.', true); return undefined; }
  switch (a) {
    case 'debug': startDebug(); break;
    case 'dbg-continue': resumeDebug('continue'); break;
    case 'dbg-over': resumeDebug('over'); break;
    case 'dbg-into': resumeDebug('into'); break;
    case 'dbg-out': resumeDebug('out'); break;
    case 'dbg-pause': if (dbg) dbg.requestPause(); break;
    case 'dbg-stop': if (dbg) dbg.stop(); break;
    case 'dbg-restart': restartDebug(); break;
    case 'dbg-close': closeDebug(); break;
    case 'dbg-frame': {
      if (!dbg) break;
      const idx = Number(t.dataset.index), line = Number(t.dataset.line);
      if (dbg.state === 'paused') { dbgFrame = idx; renderVars(); renderStack(); }
      curLoc = { file: t.dataset.file, line, kind: idx === 0 && dbg.pausedAt && dbg.pausedAt.reason === 'error' ? 'err' : 'cur' };
      followLocation(t.dataset.file, line);
      updateCurLine();
      break;
    }
    case 'tab': setTab(t.dataset.tab); break;
    case 'trace-clear': if (dbg) { dbg.clearTrace(); renderTrace(); } break;
    case 'bp-toggle-cursor': toggleBreakpoint(project.active, caretLine(el.ta.value, el.ta.selectionStart)); break;
    case 'bp-add': {
      const n = Math.floor(Number(el.bpLine.value));
      if (!(n >= 1)) { toast('Enter a line number of 1 or more.', true); break; }
      toggleBreakpoint(project.active, n);
      break;
    }
    case 'bp-remove': {
      const f = t.dataset.file, l = Number(t.dataset.line);
      setBps(f, (project.breakpoints[f] || []).filter((x) => x !== l));
      renderMarks(); renderBreakpointsPanel(); persistWorkspace();
      break;
    }
    case 'bp-clear':
      if (!Object.keys(project.breakpoints).length) { toast('There are no breakpoints.'); break; }
      if (confirm('Remove all breakpoints?')) { project.breakpoints = {}; renderMarks(); renderBreakpointsPanel(); persistWorkspace(); }
      break;
    case 'run': run(); break;
    case 'run-file': run(project.active); break;
    case 'run-stop': stopRun(); break;
    case 'install': return installApp();
    case 'update-app': applyUpdate(); break;
    case 'toggle-explorer': toggleExplorer(); break;
    case 'new': case 'new-file': return newFile();
    case 'open': fillOpen(); openDlg('dlgOpen'); break;
    case 'save': return saveProject();
    case 'download': downloadFile(); break;
    case 'import': el.importInput.click(); break;
    case 'project': return showProjectDialog();
    case 'apply-project-name': applyProjectName(); break;
    case 'new-project': return newProject();
    case 'export-project': exportProject(); break;
    case 'examples': fillExamples(); openDlg('dlgExamples'); break;
    case 'reset': resetExample(); break;
    case 'docs': openHelp(); break;
    case 'help-cat': helpCat = t.dataset.cat; buildHelpFilters(); renderHelp(); break;
    case 'help-run': runHelpExample(t.dataset.id); break;
    case 'help-add': addHelpExample(t.dataset.id); break;
    case 'tests': return showTests();
    case 'settings': el.steps.value = settings.maxSteps; openDlg('dlgSettings'); break;
    case 'save-settings': applySettings(); break;
    case 'clear': showEmpty(); break;
    case 'close': t.closest('dialog').close(); break;
    case 'name-ok': finishName(true); break;
    case 'name-cancel': finishName(false); break;
    case 'pick-file': pickFile(t.dataset.path); break;
    case 'rename-file': return renameFile();
    case 'delete-file': deleteFile(); break;
    case 'set-main': setMain(); break;
    case 'load-example': loadExample(t.dataset.name); break;
    case 'load-sample': loadSample(t.dataset.name); break;
    case 'project-open': return openSaved(t.dataset.name);
    case 'project-delete': return deleteSaved(t.dataset.name);
    case 'legacy-open': openLegacy(t.dataset.name); break;
    case 'legacy-delete': deleteLegacy(t.dataset.name); break;
    case 'insert': insertText(t.dataset.text === 'tab' ? '    ' : t.dataset.text); break;
    case 'goto': gotoPos(Number(t.dataset.line), Number(t.dataset.col), t.dataset.file); break;
    default: break;
  }
  return undefined;
}
document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-action]');
  if (!t) { if (e.target.tagName === 'DIALOG') e.target.close(); return; }
  try {
    const r = handle(t.dataset.action, t);
    if (r && typeof r.catch === 'function') r.catch(showFail);
  } catch (err) { showFail(err); }
});
// Keep the editor focused (and the keyboard open) when tapping symbol keys.
document.querySelector('.keys').addEventListener('pointerdown', (e) => e.preventDefault());

el.ta.addEventListener('input', onEdit);
el.ta.addEventListener('scroll', syncScroll);
el.ta.addEventListener('beforeinput', (e) => {
  if (e.inputType !== 'insertLineBreak' && e.inputType !== 'insertParagraph') return;
  e.preventDefault();
  const ta = el.ta, s = ta.selectionStart, en = ta.selectionEnd;
  const ed = enterEdit(ta.value, s, en);
  ta.setRangeText(ed.insert, s, en, 'end');
  if (ed.caret !== null) ta.setSelectionRange(ed.caret, ed.caret);
  onEdit();
});
el.ta.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); run(); return; }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saveProject().catch(showFail); return; }
  if (e.key !== 'Tab') return;
  e.preventDefault();
  const ta = el.ta;
  if (!e.shiftKey) { insertText('    '); return; }
  const ed = dedentEdit(ta.value, ta.selectionStart);
  if (!ed) return;
  ta.setRangeText('', ed.from, ed.to, 'preserve');
  ta.setSelectionRange(ed.caret, ed.caret);
  onEdit();
});
$('nameInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); finishName(true); } });
$('dlgName').addEventListener('close', () => { const r = nameResolve; nameResolve = null; nameValidate = null; if (r) r(null); });
el.importInput.addEventListener('change', () => { importFile(el.importInput.files[0]); el.importInput.value = ''; });
// Tapping a line number toggles a breakpoint on that line.
el.gut.addEventListener('click', (e) => {
  if (!project.active) return;
  const line = lineFromY(e.clientY, el.gut.getBoundingClientRect().top, el.gut.scrollTop, el.ta.value.split('\n').length);
  if (line !== null) toggleBreakpoint(project.active, line);
});
el.traceStmts.addEventListener('change', () => { if (dbg) dbg.traceStatements = el.traceStmts.checked; });
$('helpSearch').addEventListener('input', renderHelp);
window.addEventListener('pagehide', () => { syncActive(); persistWorkspace(); });
// Phones often suspend or discard a background page without a pagehide event, so save whenever the page is hidden.
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') { syncActive(); persistWorkspace(); } });
// Two tabs would overwrite each other's autosave: say so instead of losing edits silently.
window.addEventListener('storage', (e) => {
  if (e.key === KEY_WORKSPACE && e.newValue !== null) toast('NodeFlow was changed in another tab. Use one tab at a time, or your edits may overwrite each other.', true);
});

/* Start-up: restore the working copy; otherwise migrate the v0.6 draft; otherwise open a starter project */
(function init() {
  fillExamples();
  storePromise = openBackend().then((b) => new ProjectStore(b)).catch(() => new ProjectStore(new MemoryBackend()));
  toggleExplorer(!narrow());
  project = restoreWorkspace() || migrateLegacy() || defaultProject();
  refreshAll();
  showEmpty();
  setTab('output');
  renderVars(); renderStack(); renderTrace();
  refreshInstallButton();
  if (document.readyState === 'complete') registerServiceWorker();
  else window.addEventListener('load', registerServiceWorker);   // never delays the editor appearing
  storePromise.then((st) => { if (!st.persistent) toast('This browser has no persistent project storage. Use Export project to keep your work.', true); });
})();
