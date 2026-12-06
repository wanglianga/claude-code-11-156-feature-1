/**
 * 彩色网表达式 DSL（手写递归下降，绝不使用 eval / new Function / 脚本）。
 *
 * 两类表达式：
 * 1. 输出整数算术 ArithExpr：整数常量、$变量、+ / -（左结合）、括号、可选一元负号。
 *    求值全部在安全整数内进行，结果超出 Number.MAX_SAFE_INTEGER 即报错。
 * 2. 守卫 GuardExpr：已绑定整数操作数（整数常量 / $整数变量）的比较
 *    （== != < <= > >=），用 && || ! 与括号做布尔组合。
 *
 * 另外文本输出字段支持 TextExpr：引号常量 或 单个 $文本变量。
 *
 * 解析结果带结构化 AST 与中文错误信息，供模式编辑器实时校验与测试断言。
 */

import type { FieldValue } from './types';

/* ------------------------------------------------------------------ */
/* 通用词法                                                            */
/* ------------------------------------------------------------------ */

type TokType = 'num' | 'var' | 'str' | 'op' | 'lp' | 'rp';
interface Tok {
  type: TokType;
  value: string;
  num?: number;
  str?: string;
}

const VAR_RE = /^\$[A-Za-z_][A-Za-z0-9_]*/;
const NUM_RE = /^[0-9]+/;

function tokenize(src: string): Tok[] {
  const toks: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === '(') {
      toks.push({ type: 'lp', value: ch });
      i += 1;
      continue;
    }
    if (ch === ')') {
      toks.push({ type: 'rp', value: ch });
      i += 1;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const quote = ch;
      let j = i + 1;
      let out = '';
      let closed = false;
      while (j < src.length) {
        const c = src[j];
        if (c === '\\' && j + 1 < src.length) {
          const nxt = src[j + 1];
          out += nxt === 'n' ? '\n' : nxt === 't' ? '\t' : nxt;
          j += 2;
          continue;
        }
        if (c === quote) {
          closed = true;
          j += 1;
          break;
        }
        out += c;
        j += 1;
      }
      if (!closed) throw new ExprParseError('字符串缺少闭合引号');
      toks.push({ type: 'str', value: out, str: out });
      i = j;
      continue;
    }
    if (ch === '$') {
      const m = VAR_RE.exec(src.slice(i));
      if (!m) throw new ExprParseError('变量名格式应为 $字母/下划线 开头');
      toks.push({ type: 'var', value: m[0].slice(1) });
      i += m[0].length;
      continue;
    }
    if (/[0-9]/.test(ch)) {
      const m = NUM_RE.exec(src.slice(i))!;
      const n = Number(m[0]);
      if (!Number.isSafeInteger(n)) throw new ExprParseError(`整数常量 ${m[0]} 超出安全整数范围`);
      toks.push({ type: 'num', value: m[0], num: n });
      i += m[0].length;
      continue;
    }
    // 多字符运算符优先
    const two = src.slice(i, i + 2);
    if (two === '&&' || two === '||' || two === '==' || two === '!=' || two === '<=' || two === '>=') {
      toks.push({ type: 'op', value: two });
      i += 2;
      continue;
    }
    if ('+-<>!'.includes(ch)) {
      toks.push({ type: 'op', value: ch });
      i += 1;
      continue;
    }
    throw new ExprParseError(`无法识别的字符 “${ch}”`);
  }
  return toks;
}

export class ExprParseError extends Error {}

export type ParseResult<T> = { ok: true; ast: T } | { ok: false; error: string };

class Cursor {
  private pos = 0;
  constructor(readonly toks: Tok[]) {}
  peek(): Tok | undefined {
    return this.toks[this.pos];
  }
  next(): Tok | undefined {
    return this.toks[this.pos++];
  }
  eof(): boolean {
    return this.pos >= this.toks.length;
  }
  reset(p: number): void {
    this.pos = p;
  }
  get index(): number {
    return this.pos;
  }
}

/* ------------------------------------------------------------------ */
/* 整数加减表达式                                                      */
/* ------------------------------------------------------------------ */

export type ArithExpr =
  | { kind: 'int'; value: number }
  | { kind: 'var'; name: string }
  | { kind: 'add'; left: ArithExpr; right: ArithExpr }
  | { kind: 'sub'; left: ArithExpr; right: ArithExpr };

function parseArithTokens(cur: Cursor): ArithExpr {
  let left = parseArithUnary(cur);
  for (;;) {
    const t = cur.peek();
    if (t && t.type === 'op' && (t.value === '+' || t.value === '-')) {
      cur.next();
      const right = parseArithUnary(cur);
      left = t.value === '+' ? { kind: 'add', left, right } : { kind: 'sub', left, right };
    } else {
      return left;
    }
  }
}

function parseArithUnary(cur: Cursor): ArithExpr {
  const t = cur.peek();
  if (t && t.type === 'op' && (t.value === '-' || t.value === '+')) {
    cur.next();
    const inner = parseArithUnary(cur);
    return t.value === '-' ? { kind: 'sub', left: { kind: 'int', value: 0 }, right: inner } : inner;
  }
  return parseArithAtom(cur);
}

function parseArithAtom(cur: Cursor): ArithExpr {
  const t = cur.next();
  if (!t) throw new ExprParseError('表达式不完整');
  if (t.type === 'num') return { kind: 'int', value: t.num! };
  if (t.type === 'var') return { kind: 'var', name: t.value };
  if (t.type === 'lp') {
    const e = parseArithTokens(cur);
    const rp = cur.next();
    if (!rp || rp.type !== 'rp') throw new ExprParseError('缺少右括号 “)”');
    return e;
  }
  throw new ExprParseError(`意外的记号 “${t.value}”`);
}

/** 解析输出整数表达式；空串视为错误（整数字段必须给表达式） */
export function parseArith(src: string): ParseResult<ArithExpr> {
  const text = src.trim();
  if (text === '') return { ok: false, error: '表达式为空' };
  try {
    const cur = new Cursor(tokenize(text));
    const ast = parseArithTokens(cur);
    if (!cur.eof()) throw new ExprParseError(`表达式末尾有多余记号 “${cur.peek()?.value}”`);
    return { ok: true, ast };
  } catch (e) {
    return { ok: false, error: e instanceof ExprParseError ? e.message : String(e) };
  }
}

export interface ArithEvalOk {
  ok: true;
  value: number;
}
export interface ArithEvalErr {
  ok: false;
  error: string;
}

/** 求值整数表达式；env 只含已绑定整数变量（键为变量名） */
export function evalArith(ast: ArithExpr, env: Record<string, number>): ArithEvalOk | ArithEvalErr {
  const walk = (e: ArithExpr): number => {
    switch (e.kind) {
      case 'int':
        return e.value;
      case 'var': {
        const v = env[e.name];
        if (typeof v !== 'number' || !Number.isSafeInteger(v)) {
          throw new ExprEvalError(`变量 $${e.name} 未绑定为整数`);
        }
        return v;
      }
      case 'add':
      case 'sub': {
        const a = walk(e.left);
        const b = walk(e.right);
        const r = e.kind === 'add' ? a + b : a - b;
        if (!Number.isSafeInteger(r)) throw new ExprEvalError('整数运算结果超出安全整数范围');
        return r;
      }
    }
  };
  try {
    return { ok: true, value: walk(ast) };
  } catch (e) {
    return { ok: false, error: e instanceof ExprEvalError ? e.message : String(e) };
  }
}

class ExprEvalError extends Error {}

export function collectArithVars(ast: ArithExpr): string[] {
  const out: string[] = [];
  const walk = (e: ArithExpr): void => {
    if (e.kind === 'var') out.push(e.name);
    else if (e.kind === 'add' || e.kind === 'sub') {
      walk(e.left);
      walk(e.right);
    }
  };
  walk(ast);
  return out;
}

/* ------------------------------------------------------------------ */
/* 守卫：整数比较 + 布尔组合                                            */
/* ------------------------------------------------------------------ */

export type GuardCmpOp = '==' | '!=' | '<' | '<=' | '>' | '>=';
export type GuardOperand = { kind: 'int'; value: number } | { kind: 'var'; name: string };
export type GuardExpr =
  | { kind: 'cmp'; op: GuardCmpOp; left: GuardOperand; right: GuardOperand }
  | { kind: 'and'; left: GuardExpr; right: GuardExpr }
  | { kind: 'or'; left: GuardExpr; right: GuardExpr }
  | { kind: 'not'; expr: GuardExpr };

const CMP_OPS: GuardCmpOp[] = ['==', '!=', '<', '<=', '>', '>='];

function parseGuardOr(cur: Cursor): GuardExpr {
  let left = parseGuardAnd(cur);
  for (;;) {
    const t = cur.peek();
    if (t && t.type === 'op' && t.value === '||') {
      cur.next();
      const right = parseGuardAnd(cur);
      left = { kind: 'or', left, right };
    } else return left;
  }
}

function parseGuardAnd(cur: Cursor): GuardExpr {
  let left = parseGuardNot(cur);
  for (;;) {
    const t = cur.peek();
    if (t && t.type === 'op' && t.value === '&&') {
      cur.next();
      const right = parseGuardNot(cur);
      left = { kind: 'and', left, right };
    } else return left;
  }
}

function parseGuardNot(cur: Cursor): GuardExpr {
  const t = cur.peek();
  if (t && t.type === 'op' && t.value === '!') {
    cur.next();
    return { kind: 'not', expr: parseGuardNot(cur) };
  }
  return parseGuardPrimary(cur);
}

/** 比较的操作数只允许整数常量或 $整数变量 */
function parseOperand(cur: Cursor): GuardOperand {
  const t = cur.next();
  if (!t) throw new ExprParseError('比较表达式不完整');
  if (t.type === 'num') return { kind: 'int', value: t.num! };
  if (t.type === 'var') return { kind: 'var', name: t.value };
  throw new ExprParseError('守卫比较的操作数只能是整数常量或 $变量');
}

function parseGuardPrimary(cur: Cursor): GuardExpr {
  const t = cur.peek();
  if (t && t.type === 'lp') {
    cur.next();
    const inner = parseGuardOr(cur);
    const rp = cur.next();
    if (!rp || rp.type !== 'rp') throw new ExprParseError('守卫括号缺少右括号 “)”');
    return inner;
  }
  const left = parseOperand(cur);
  const opTok = cur.next();
  if (!opTok || opTok.type !== 'op' || !CMP_OPS.includes(opTok.value as GuardCmpOp)) {
    throw new ExprParseError('守卫只允许整数比较（== != < <= > >=）与布尔组合');
  }
  const right = parseOperand(cur);
  return { kind: 'cmp', op: opTok.value as GuardCmpOp, left, right };
}

/** 解析守卫；空白源返回 ast=null（表示无守卫） */
export function parseGuard(src: string): ParseResult<GuardExpr | null> {
  const text = src.trim();
  if (text === '') return { ok: true, ast: null };
  try {
    const cur = new Cursor(tokenize(text));
    const ast = parseGuardOr(cur);
    if (!cur.eof()) throw new ExprParseError(`守卫末尾有多余记号 “${cur.peek()?.value}”`);
    return { ok: true, ast };
  } catch (e) {
    return { ok: false, error: e instanceof ExprParseError ? e.message : String(e) };
  }
}

export interface GuardEvalResult {
  ok: boolean;
  /** 守卫真假（ok=false 时无意义） */
  value: boolean;
  error?: string;
  /** 本次求值实际执行的比较次数 */
  comparisons: number;
}

/** 求值守卫；env 为已绑定整数变量 */
export function evalGuard(ast: GuardExpr, env: Record<string, number>): GuardEvalResult {
  let comparisons = 0;
  const resolve = (op: GuardOperand): number => {
    if (op.kind === 'int') return op.value;
    const v = env[op.name];
    if (typeof v !== 'number' || !Number.isSafeInteger(v)) throw new ExprEvalError(`守卫变量 $${op.name} 未绑定为整数`);
    return v;
  };
  const walk = (e: GuardExpr): boolean => {
    switch (e.kind) {
      case 'not':
        return !walk(e.expr);
      case 'and':
        return walk(e.left) && walk(e.right); // 短路，比较计数随之真实
      case 'or':
        return walk(e.left) || walk(e.right);
      case 'cmp': {
        comparisons += 1;
        const a = resolve(e.left);
        const b = resolve(e.right);
        switch (e.op) {
          case '==': return a === b;
          case '!=': return a !== b;
          case '<': return a < b;
          case '<=': return a <= b;
          case '>': return a > b;
          case '>=': return a >= b;
        }
      }
    }
  };
  try {
    return { ok: true, value: walk(ast), comparisons };
  } catch (e) {
    return { ok: false, value: false, comparisons, error: e instanceof ExprEvalError ? e.message : String(e) };
  }
}

export function collectGuardVars(ast: GuardExpr): string[] {
  const out: string[] = [];
  const walkOperand = (o: GuardOperand): void => {
    if (o.kind === 'var') out.push(o.name);
  };
  const walk = (e: GuardExpr): void => {
    switch (e.kind) {
      case 'cmp':
        walkOperand(e.left);
        walkOperand(e.right);
        break;
      case 'not':
        walk(e.expr);
        break;
      case 'and':
      case 'or':
        walk(e.left);
        walk(e.right);
        break;
    }
  };
  walk(ast);
  return out;
}

/* ------------------------------------------------------------------ */
/* 文本输出字段表达式：引号常量 或 单个 $文本变量                        */
/* ------------------------------------------------------------------ */

export type TextExpr = { kind: 'str'; value: string } | { kind: 'var'; name: string };

export function parseTextExpr(src: string): ParseResult<TextExpr> {
  const text = src.trim();
  if (text === '') return { ok: false, error: '文本表达式为空' };
  try {
    const toks = tokenize(text);
    if (toks.length === 1 && toks[0].type === 'str') return { ok: true, ast: { kind: 'str', value: toks[0].str! } };
    if (toks.length === 1 && toks[0].type === 'var') return { ok: true, ast: { kind: 'var', name: toks[0].value } };
    throw new ExprParseError('文本字段只支持引号常量（如 "PAIR"）或单个 $文本变量');
  } catch (e) {
    return { ok: false, error: e instanceof ExprParseError ? e.message : String(e) };
  }
}

export function evalTextExpr(ast: TextExpr, env: Record<string, FieldValue>): ParseResult<string> {
  if (ast.kind === 'str') return { ok: true, ast: ast.value };
  const v = env[ast.name];
  if (typeof v !== 'string') return { ok: false, error: `文本变量 $${ast.name} 未绑定为文本` };
  return { ok: true, ast: v };
}

/* ------------------------------------------------------------------ */
/* 小工具                                                              */
/* ------------------------------------------------------------------ */

/** 类型敏感的字段值相等（整数与文本不混比；整数均为安全整数） */
export function fieldValueEqual(a: FieldValue, b: FieldValue): boolean {
  return typeof a === typeof b && a === b;
}

export function fieldValueType(v: FieldValue): 'int' | 'text' {
  return typeof v === 'number' ? 'int' : 'text';
}

/** 生成彩色令牌身份（可复现测试可注入工厂） */
let colorIdSeq = 0;
export function makeColorIdFactory(prefix = 'ct'): () => string {
  return () => {
    colorIdSeq += 1;
    return `${prefix}_${Date.now().toString(36)}_${colorIdSeq}`;
  };
}
