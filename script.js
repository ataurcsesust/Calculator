/**
 * Casio fx-991EX Scientific Calculator
 * script.js — Complete logic with custom expression parser
 * ============================================================
 * Architecture:
 *   - Tokenizer     : converts string expression → tokens
 *   - Parser        : Pratt/recursive descent → AST
 *   - Evaluator     : walks AST → numeric result
 *   - CalculatorUI  : manages state, display, buttons
 */

'use strict';

/* ============================================================
   1. TOKENIZER
   ============================================================ */
const TokenType = {
  NUMBER: 'NUMBER',
  IDENT: 'IDENT',
  PLUS: '+', MINUS: '-', MUL: '*', DIV: '/',
  POW: '^', LPAREN: '(', RPAREN: ')',
  COMMA: ',', PERCENT: '%', EOF: 'EOF',
  FACTORIAL: '!',
};

class Token {
  constructor(type, value) { this.type = type; this.value = value; }
}

function tokenize(src) {
  const tokens = [];
  let i = 0;
  const s = src.trim();

  while (i < s.length) {
    let c = s[i];

    // Skip spaces
    if (c === ' ') { i++; continue; }

    // Numbers (including scientific notation: 1.5e10 or 1.5E-3)
    if (/\d/.test(c) || (c === '.' && /\d/.test(s[i+1] || ''))) {
      let num = '';
      while (i < s.length && /[\d.]/.test(s[i])) { num += s[i++]; }
      // Optional exponent
      if (i < s.length && /[eE]/.test(s[i])) {
        num += s[i++];
        if (i < s.length && /[+\-]/.test(s[i])) num += s[i++];
        while (i < s.length && /\d/.test(s[i])) num += s[i++];
      }
      tokens.push(new Token(TokenType.NUMBER, parseFloat(num)));
      continue;
    }

    // Identifiers (function names, constants)
    if (/[a-zA-Zπ]/.test(c)) {
      let id = '';
      while (i < s.length && /[a-zA-Zπ_]/.test(s[i])) id += s[i++];
      tokens.push(new Token(TokenType.IDENT, id));
      continue;
    }

    // Operators
    const ops = { '+': TokenType.PLUS, '-': TokenType.MINUS,
                  '*': TokenType.MUL,  '/': TokenType.DIV,
                  '^': TokenType.POW,  '(': TokenType.LPAREN,
                  ')': TokenType.RPAREN, ',': TokenType.COMMA,
                  '%': TokenType.PERCENT, '!': TokenType.FACTORIAL };
    if (ops[c]) { tokens.push(new Token(ops[c], c)); i++; continue; }

    // ÷ × − (Unicode from display)
    if (c === '÷') { tokens.push(new Token(TokenType.DIV, '/')); i++; continue; }
    if (c === '×') { tokens.push(new Token(TokenType.MUL, '*')); i++; continue; }
    if (c === '−') { tokens.push(new Token(TokenType.MINUS, '-')); i++; continue; }

    throw new Error(`Unexpected character: '${c}'`);
  }

  tokens.push(new Token(TokenType.EOF, null));
  return tokens;
}

/* ============================================================
   2. PARSER  (Pratt-style precedence climbing)
   ============================================================ */

class Parser {
  constructor(tokens) {
    this.tokens = tokens;
    this.pos = 0;
  }

  peek() { return this.tokens[this.pos]; }
  consume(type) {
    const tok = this.tokens[this.pos];
    if (type && tok.type !== type) throw new Error(`Expected ${type}, got ${tok.type}`);
    this.pos++;
    return tok;
  }
  match(...types) {
    if (types.includes(this.peek().type)) { return this.consume(); }
    return null;
  }

  /* Entry point */
  parse() {
    const expr = this.expression(0);
    if (this.peek().type !== TokenType.EOF) throw new Error('Unexpected token');
    return expr;
  }

  /* Precedence levels:
     0: additive  (+, -)
     1: multiplicative  (*, /, implicit)
     2: power  (^)   right-associative
     3: unary prefix  (-, +)
     4: postfix  (!, %)
  */
  expression(minPrec) {
    let left = this.unary();

    while (true) {
      const tok = this.peek();

      // Implicit multiplication: number/ident directly followed by ( or ident/func
      if (this._isImplicitMul(left, tok)) {
        const right = this.expression(2);
        left = { type: 'BinOp', op: '*', left, right };
        continue;
      }

      const prec = this._infixPrec(tok.type);
      if (prec === null || prec < minPrec) break;

      const op = this.consume();

      // Right-associative for ^
      const nextPrec = op.type === TokenType.POW ? prec : prec + 1;
      const right = this.expression(nextPrec);
      left = { type: 'BinOp', op: op.value, left, right };
    }

    // Postfix: !, %
    while (this.peek().type === TokenType.FACTORIAL || this.peek().type === TokenType.PERCENT) {
      const op = this.consume();
      left = { type: 'Postfix', op: op.type, expr: left };
    }

    return left;
  }

  _infixPrec(type) {
    const map = {
      [TokenType.PLUS]: 0, [TokenType.MINUS]: 0,
      [TokenType.MUL]: 1,  [TokenType.DIV]: 1,
      [TokenType.POW]: 2,
    };
    return map[type] !== undefined ? map[type] : null;
  }

  _isImplicitMul(left, tok) {
    // Only allow implicit mul if left is a number/ident/group and tok is ( or ident
    const leftOk = left && (left.type === 'Number' || left.type === 'Ident' ||
                            left.type === 'Call' || left.type === 'Group' || left.type === 'BinOp' || left.type === 'Postfix');
    const tokOk = tok.type === TokenType.LPAREN || tok.type === TokenType.IDENT;
    return leftOk && tokOk;
  }

  unary() {
    if (this.peek().type === TokenType.MINUS) {
      this.consume();
      return { type: 'Unary', op: '-', expr: this.unary() };
    }
    if (this.peek().type === TokenType.PLUS) {
      this.consume();
      return this.unary();
    }
    return this.primary();
  }

  primary() {
    const tok = this.peek();

    // Number literal
    if (tok.type === TokenType.NUMBER) {
      this.consume();
      return { type: 'Number', value: tok.value };
    }

    // Identifier — could be function call or constant
    if (tok.type === TokenType.IDENT) {
      this.consume();
      const name = tok.value;

      // Function call
      if (this.peek().type === TokenType.LPAREN) {
        this.consume(TokenType.LPAREN);
        const args = [];
        if (this.peek().type !== TokenType.RPAREN) {
          args.push(this.expression(0));
          while (this.peek().type === TokenType.COMMA) {
            this.consume(TokenType.COMMA);
            args.push(this.expression(0));
          }
        }
        this.consume(TokenType.RPAREN);
        return { type: 'Call', name, args };
      }

      return { type: 'Ident', name };
    }

    // Parenthesized expression
    if (tok.type === TokenType.LPAREN) {
      this.consume(TokenType.LPAREN);
      const expr = this.expression(0);
      this.consume(TokenType.RPAREN);
      return { type: 'Group', expr };
    }

    throw new Error(`Unexpected token: ${tok.type} (${tok.value})`);
  }
}

/* ============================================================
   3. EVALUATOR
   ============================================================ */

class Evaluator {
  constructor(options = {}) {
    this.angleMode = options.angleMode || 'DEG'; // 'DEG' or 'RAD'
    this.memory = options.memory || 0;
    this.ans = options.ans !== undefined ? options.ans : 0;
  }

  /* Convert input angle to radians based on mode */
  toRad(val) {
    return this.angleMode === 'DEG' ? val * Math.PI / 180 : val;
  }

  /* Convert radians to output angle */
  fromRad(val) {
    return this.angleMode === 'DEG' ? val * 180 / Math.PI : val;
  }

  factorial(n) {
    if (n < 0 || !Number.isInteger(n)) throw new Error('Factorial requires non-negative integer');
    if (n > 170) throw new Error('Overflow');
    if (n === 0 || n === 1) return 1;
    let result = 1;
    for (let i = 2; i <= n; i++) result *= i;
    return result;
  }

  gcd(a, b) {
    a = Math.abs(Math.round(a)); b = Math.abs(Math.round(b));
    while (b) { [a, b] = [b, a % b]; }
    return a;
  }

  lcm(a, b) {
    return Math.abs(a * b) / this.gcd(a, b);
  }

  evaluate(node) {
    switch (node.type) {

      case 'Number': return node.value;

      case 'Ident': {
        const constants = {
          pi: Math.PI, π: Math.PI, e: Math.E,
          Ans: this.ans, ans: this.ans,
          M: this.memory, inf: Infinity,
        };
        if (node.name in constants) return constants[node.name];
        throw new Error(`Unknown identifier: ${node.name}`);
      }

      case 'Group': return this.evaluate(node.expr);

      case 'Unary': {
        const v = this.evaluate(node.expr);
        return node.op === '-' ? -v : v;
      }

      case 'Postfix': {
        const v = this.evaluate(node.expr);
        if (node.op === TokenType.FACTORIAL) return this.factorial(v);
        if (node.op === TokenType.PERCENT)  return v / 100;
        break;
      }

      case 'BinOp': {
        const l = this.evaluate(node.left);
        const r = this.evaluate(node.right);
        switch (node.op) {
          case '+': return l + r;
          case '-': return l - r;
          case '*': return l * r;
          case '/':
            if (r === 0) throw new Error('Division by zero');
            return l / r;
          case '^': return Math.pow(l, r);
        }
        break;
      }

      case 'Call': {
        const a = node.args.map(arg => this.evaluate(arg));
        return this.callFunction(node.name, a);
      }
    }
    throw new Error('Unknown node: ' + node.type);
  }

  callFunction(name, args) {
    const x = args[0];
    switch (name.toLowerCase()) {
      /* Trigonometric */
      case 'sin':   return Math.sin(this.toRad(x));
      case 'cos':   return Math.cos(this.toRad(x));
      case 'tan': {
        const r = this.toRad(x);
        // Detect undefined (cos ≈ 0)
        if (Math.abs(Math.cos(r)) < 1e-15) throw new Error('tan undefined');
        return Math.tan(r);
      }
      case 'asin': case 'arcsin': {
        if (x < -1 || x > 1) throw new Error('Domain error: asin');
        return this.fromRad(Math.asin(x));
      }
      case 'acos': case 'arccos': {
        if (x < -1 || x > 1) throw new Error('Domain error: acos');
        return this.fromRad(Math.acos(x));
      }
      case 'atan': case 'arctan': return this.fromRad(Math.atan(x));
      case 'atan2': return this.fromRad(Math.atan2(x, args[1]));

      /* Hyperbolic */
      case 'sinh': return Math.sinh(x);
      case 'cosh': return Math.cosh(x);
      case 'tanh': return Math.tanh(x);
      case 'asinh': return Math.asinh(x);
      case 'acosh': return Math.acosh(x);
      case 'atanh': return Math.atanh(x);

      /* Logarithmic / Exponential */
      case 'log': case 'log10':
        if (x <= 0) throw new Error('Domain error: log');
        return args.length === 2 ? Math.log(args[1]) / Math.log(x) : Math.log10(x);
      case 'ln': case 'log_e':
        if (x <= 0) throw new Error('Domain error: ln');
        return Math.log(x);
      case 'exp': return Math.exp(x);
      case 'pow': return Math.pow(x, args[1]);

      /* Roots */
      case 'sqrt': case '√':
        if (x < 0) throw new Error('Domain error: sqrt');
        return Math.sqrt(x);
      case 'cbrt': return Math.cbrt(x);
      case 'nroot': case 'nthroot': {
        if (args[1] === 0) throw new Error('Domain error: 0th root');
        return Math.pow(x, 1 / args[1]);
      }

      /* Rounding */
      case 'abs':   return Math.abs(x);
      case 'ceil':  return Math.ceil(x);
      case 'floor': return Math.floor(x);
      case 'round': return Math.round(x);
      case 'trunc': return Math.trunc(x);
      case 'sign':  return Math.sign(x);

      /* Number theory */
      case 'fact': case 'factorial': return this.factorial(x);
      case 'gcd':  return this.gcd(x, args[1]);
      case 'lcm':  return this.lcm(x, args[1]);
      case 'mod':  return x % args[1];

      /* Stats helpers */
      case 'max':  return Math.max(...args);
      case 'min':  return Math.min(...args);
      case 'sum':  return args.reduce((a, b) => a + b, 0);
      case 'avg':  return args.reduce((a, b) => a + b, 0) / args.length;

      /* Misc */
      case 'pi': return Math.PI;
      case 'e_':  return Math.E;

      default:
        throw new Error(`Unknown function: ${name}`);
    }
  }
}

/* ============================================================
   4. EXPRESSION UTILITIES
   ============================================================ */

/**
 * Safe expression evaluation pipeline
 * @param {string} expr  raw expression string (uses Unicode operators)
 * @param {object} ctx   { angleMode, memory, ans }
 * @returns {number}
 */
function evalExpression(expr, ctx = {}) {
  // Normalize display symbols to ASCII math
  let s = expr
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/−/g, '-')
    .replace(/π/g, 'pi')
    .replace(/√\(/g, 'sqrt(')
    .replace(/∛\(/g, 'cbrt(')
    .replace(/\^/g, '^');

  // Auto-close unclosed parentheses
  let openCount = (s.match(/\(/g) || []).length - (s.match(/\)/g) || []).length;
  while (openCount > 0) { s += ')'; openCount--; }

  const tokens = tokenize(s);
  const parser = new Parser(tokens);
  const ast = parser.parse();
  const ev = new Evaluator(ctx);
  return ev.evaluate(ast);
}

/**
 * Format a numeric result for display
 */
function formatResult(n) {
  if (!isFinite(n)) return n > 0 ? '∞' : (n < 0 ? '-∞' : 'Error');
  if (isNaN(n)) return 'Error';

  // Avoid floating point noise: 0.1+0.2 = 0.30000...04 -> round to 12 sig figs
  const rounded = parseFloat(n.toPrecision(12));

  // Very large / very small: scientific notation
  if (Math.abs(rounded) >= 1e12 || (Math.abs(rounded) < 1e-9 && rounded !== 0)) {
    return rounded.toExponential(6).replace(/\.?0+e/, 'e');
  }

  // Remove trailing zeros from decimal
  return parseFloat(rounded.toFixed(10)).toString();
}

/* ============================================================
   5. STATISTICS UTILITIES
   ============================================================ */
function calcStatistics(data) {
  const n = data.length;
  if (n === 0) throw new Error('No data');
  const mean = data.reduce((a, b) => a + b, 0) / n;
  const sorted = [...data].sort((a, b) => a - b);
  const variance = data.reduce((acc, x) => acc + (x - mean) ** 2, 0) / n;
  const sVariance = n > 1 ? data.reduce((acc, x) => acc + (x - mean) ** 2, 0) / (n - 1) : 0;
  const median = n % 2 === 0 ? (sorted[n/2 - 1] + sorted[n/2]) / 2 : sorted[Math.floor(n/2)];
  return {
    n, mean, median,
    min: sorted[0], max: sorted[n-1],
    range: sorted[n-1] - sorted[0],
    stddev: Math.sqrt(variance),
    sStddev: Math.sqrt(sVariance),
    sum: data.reduce((a, b) => a + b, 0),
    variance: parseFloat(variance.toPrecision(8)),
  };
}

/* ============================================================
   6. MATRIX UTILITIES
   ============================================================ */
function matMul(A, B) {
  const n = A.length, m = B[0].length, k = B.length;
  const C = Array.from({length: n}, () => Array(m).fill(0));
  for (let i = 0; i < n; i++)
    for (let j = 0; j < m; j++)
      for (let l = 0; l < k; l++)
        C[i][j] += A[i][l] * B[l][j];
  return C;
}

function matAdd(A, B) {
  return A.map((row, i) => row.map((v, j) => v + B[i][j]));
}

function matDet(M) {
  const n = M.length;
  if (n === 1) return M[0][0];
  if (n === 2) return M[0][0]*M[1][1] - M[0][1]*M[1][0];
  let det = 0;
  for (let c = 0; c < n; c++) {
    const sub = M.slice(1).map(row => row.filter((_, j) => j !== c));
    det += (c % 2 === 0 ? 1 : -1) * M[0][c] * matDet(sub);
  }
  return det;
}

function matInv(M) {
  const n = M.length;
  const det = matDet(M);
  if (Math.abs(det) < 1e-12) throw new Error('Matrix is singular');

  if (n === 2) {
    return [
      [ M[1][1]/det, -M[0][1]/det],
      [-M[1][0]/det,  M[0][0]/det],
    ];
  }

  // 3x3 via cofactors
  const cofactors = M.map((row, r) =>
    row.map((_, c) => {
      const sub = M.filter((_, i) => i !== r).map(row => row.filter((_, j) => j !== c));
      return ((r + c) % 2 === 0 ? 1 : -1) * matDet(sub);
    })
  );
  const adj = cofactors[0].map((_, c) => cofactors.map(row => row[c]));
  return adj.map(row => row.map(v => v / det));
}

/* ============================================================
   7. EQUATION SOLVERS
   ============================================================ */
function solveQuadratic(a, b, c) {
  if (a === 0) {
    if (b === 0) throw new Error('Degenerate equation');
    return [{ label: 'x', value: formatResult(-c / b) }];
  }
  const disc = b*b - 4*a*c;
  if (disc < 0) {
    const re = -b / (2*a);
    const im = Math.sqrt(-disc) / (2*a);
    return [
      { label: 'x₁', value: `${formatResult(re)} + ${formatResult(im)}i` },
      { label: 'x₂', value: `${formatResult(re)} − ${formatResult(im)}i` },
    ];
  }
  const x1 = (-b + Math.sqrt(disc)) / (2*a);
  const x2 = (-b - Math.sqrt(disc)) / (2*a);
  return [
    { label: 'x₁', value: formatResult(x1) },
    { label: 'x₂', value: formatResult(x2) },
  ];
}

function solveCubic(a, b, c, d) {
  // Cardano's method (numerical fallback for robustness)
  if (a === 0) return solveQuadratic(b, c, d);

  // Depress: t^3 + pt + q = 0 where x = t - b/(3a)
  const A = b / a, B = c / a, C = d / a;
  const p = B - A*A/3;
  const q = 2*A*A*A/27 - A*B/3 + C;
  const disc = q*q/4 + p*p*p/27;
  const shift = -A/3;

  const results = [];
  if (disc > 1e-12) {
    const sqrtDisc = Math.sqrt(disc);
    const u = Math.cbrt(-q/2 + sqrtDisc);
    const v = Math.cbrt(-q/2 - sqrtDisc);
    const x1 = u + v + shift;
    results.push({ label: 'x₁', value: formatResult(x1) });
    // Two complex roots
    const re = -(u+v)/2 + shift;
    const im = Math.sqrt(3)/2 * Math.abs(u-v);
    results.push({ label: 'x₂', value: `${formatResult(re)} + ${formatResult(im)}i` });
    results.push({ label: 'x₃', value: `${formatResult(re)} − ${formatResult(im)}i` });
  } else if (disc < -1e-12) {
    // Three real roots (trigonometric method)
    const m = 2 * Math.sqrt(-p/3);
    const theta = Math.acos(3*q / (p*m)) / 3;
    const x1 = m * Math.cos(theta) + shift;
    const x2 = m * Math.cos(theta - 2*Math.PI/3) + shift;
    const x3 = m * Math.cos(theta - 4*Math.PI/3) + shift;
    results.push({ label: 'x₁', value: formatResult(x1) });
    results.push({ label: 'x₂', value: formatResult(x2) });
    results.push({ label: 'x₃', value: formatResult(x3) });
  } else {
    // Double root
    const u = Math.cbrt(-q/2);
    const x1 = 2*u + shift;
    const x2 = -u + shift;
    results.push({ label: 'x₁', value: formatResult(x1) });
    results.push({ label: 'x₂ = x₃', value: formatResult(x2) });
  }
  return results;
}

/* ============================================================
   8. CALCULATOR UI CONTROLLER
   ============================================================ */
class CalculatorUI {
  constructor() {
    /* State */
    this.expression  = '';      // current expression string
    this.result      = null;    // last evaluated result
    this.ans         = 0;       // ANS register
    this.memory      = 0;       // M register
    this.angleMode   = 'DEG';   // 'DEG' | 'RAD'
    this.mode        = 'COMP';  // COMP | STAT | TABLE | EQN | MATRIX
    this.shiftActive = false;
    this.alphaActive = false;
    this.justEvaled  = false;   // did we just press =?
    this.history     = [];      // [{expr, result, time}]

    /* DOM refs */
    this.$expr    = document.getElementById('expr-display');
    this.$result  = document.getElementById('result-display');
    this.$mode    = document.getElementById('mode-display');
    this.$angle   = document.getElementById('angle-display');
    this.$mem     = document.getElementById('mem-indicator');
    this.$shift   = document.getElementById('shift-indicator');
    this.$alpha   = document.getElementById('alpha-indicator');
    this.$angleBtn = document.getElementById('angle-btn');

    this._bindKeyboard();
    this._updateDisplay();
  }

  /* ----------------------------------------------------------
     BUTTON HANDLER  (dispatches based on data-action)
  ---------------------------------------------------------- */
  handleBtn(el) {
    // Resolve shift or primary action
    const action = this.shiftActive && el.dataset.shiftAction
                   ? el.dataset.shiftAction
                   : el.dataset.action;

    if (!action) return;

    // After equals, a number starts fresh; operator continues
    if (this.justEvaled) {
      const numericStart = ['digit', 'pi', 'euler', 'ans', 'openParen'].includes(action);
      if (numericStart) { this.expression = ''; }
      else if (['add','subtract','multiply','divide','power','nthRoot'].includes(action)) {
        // Continue from answer
        this.expression = this.result !== null ? formatResult(this.ans) : '0';
      }
      this.justEvaled = false;
    }

    this._dispatch(action, el);

    // Deactivate shift after one action (not for SHIFT itself)
    if (action !== 'shift') this.shiftActive = false;
    this._updateStatusBar();
    this._updateDisplay();
  }

  _dispatch(action, el) {
    switch (action) {
      // ---- Digits & Decimal ----
      case 'digit':    this._append(el.dataset.digit); break;
      case 'decimal':  this._appendDecimal(); break;
      case 'negate':   this._negate(); break;

      // ---- Operators ----
      case 'add':      this._appendOp('+'); break;
      case 'subtract': this._appendOp('−'); break;
      case 'multiply': this._appendOp('×'); break;
      case 'divide':   this._appendOp('÷'); break;

      // ---- Parentheses ----
      case 'openParen':  this._append('('); break;
      case 'closeParen': this._append(')'); break;

      // ---- Scientific functions ----
      case 'sin':    this._appendFunc('sin'); break;
      case 'cos':    this._appendFunc('cos'); break;
      case 'tan':    this._appendFunc('tan'); break;
      case 'asin':   this._appendFunc('asin'); break;
      case 'acos':   this._appendFunc('acos'); break;
      case 'atan':   this._appendFunc('atan'); break;
      case 'log':    this._appendFunc('log'); break;
      case 'ln':     this._appendFunc('ln'); break;
      case 'pow10':  this._append('10^('); break;
      case 'exp':    this._append('e^('); break;
      case 'sqrt':   this._appendFunc('sqrt'); break;
      case 'cbrt':   this._appendFunc('cbrt'); break;
      case 'power':  this._appendOp('^'); break;
      case 'nthRoot':this._appendFunc('nroot', 2); break;  // nroot(n, x)
      case 'square': this._appendPostfix('^2'); break;
      case 'cube':   this._appendPostfix('^3'); break;
      case 'inverse':this._appendPostfix('^(-1)'); break;
      case 'factorial': this._appendPostfix('!'); break;
      case 'percent':this._appendPostfix('%'); break;
      case 'abs':    this._appendFunc('abs'); break;
      case 'floor':  this._appendFunc('floor'); break;
      case 'gcd':    this._appendFunc('gcd', 2); break;
      case 'lcm':    this._appendFunc('lcm', 2); break;
      case 'sci_notation': this._appendOp('×10^'); break;
      case 'comma':  this._append(','); break;

      // ---- Constants ----
      case 'pi':     this._append('π'); break;
      case 'euler':  this._append('e'); break;
      case 'ans':    this._append('Ans'); break;

      // ---- Memory ----
      case 'mplus':  this.memory += this.ans; this._toast('M+  ' + formatResult(this.memory)); break;
      case 'mminus': this.memory -= this.ans; this._toast('M−  ' + formatResult(this.memory)); break;
      case 'mc':     this.memory = 0; this._toast('Memory Cleared'); break;
      case 'mr':     this._append(formatResult(this.memory)); break;
      case 'rcl':    this._append(formatResult(this.memory)); break;
      case 'sto':    this.memory = this.ans; this._toast('Stored: ' + formatResult(this.memory)); break;

      // ---- Evaluate ----
      case 'equals': this._evaluate(); break;
    }
  }

  /* ----------------------------------------------------------
     EXPRESSION MUTATION HELPERS
  ---------------------------------------------------------- */
  _append(str) {
    this.expression += str;
    this._livePreview();
  }

  _appendOp(op) {
    // Replace trailing operator
    const ops = ['+', '−', '×', '÷', '^'];
    if (ops.some(o => this.expression.endsWith(o))) {
      this.expression = this.expression.slice(0, -1);
    }
    this.expression += op;
    this._clearResult();
  }

  _appendFunc(name, argCount = 1) {
    this.expression += name + '(';
    this._livePreview();
  }

  _appendPostfix(suffix) {
    this.expression += suffix;
    this._livePreview();
  }

  _appendDecimal() {
    // Find last number segment and check if it already has a dot
    const parts = this.expression.split(/[\+\-\×\÷\(\)]/);
    const last = parts[parts.length - 1];
    if (!last.includes('.')) {
      this._append(this.expression === '' ? '0.' : '.');
    }
  }

  _negate() {
    if (this.expression === '' || this.expression === '0') {
      this.expression = '-';
      return;
    }
    // Wrap current expression in negation
    if (this.expression.startsWith('-(') && this.expression.endsWith(')')) {
      this.expression = this.expression.slice(2, -1);
    } else {
      this.expression = '-(' + this.expression + ')';
    }
    this._livePreview();
  }

  _clearResult() {
    this.$result.textContent = '';
    this.$result.className = 'result-value';
  }

  /* Live preview: quietly evaluate and show below */
  _livePreview() {
    if (!this.expression) { this._clearResult(); return; }
    try {
      const val = evalExpression(this.expression, {
        angleMode: this.angleMode, memory: this.memory, ans: this.ans
      });
      if (isFinite(val)) {
        this.$result.textContent = '= ' + formatResult(val);
        this.$result.className = 'result-value';
      } else {
        this._clearResult();
      }
    } catch {
      this._clearResult();
    }
  }

  /* ----------------------------------------------------------
     EVALUATE
  ---------------------------------------------------------- */
  _evaluate() {
    if (!this.expression) return;

    try {
      const val = evalExpression(this.expression, {
        angleMode: this.angleMode, memory: this.memory, ans: this.ans
      });

      if (isNaN(val)) throw new Error('Not a number');

      const resultStr = formatResult(val);

      // Save history
      this.history.unshift({
        expr: this.expression,
        result: resultStr,
        time: new Date().toLocaleTimeString(),
      });
      if (this.history.length > 50) this.history.pop();
      this._renderHistory();

      // Update state
      this.ans    = val;
      this.result = val;
      this.justEvaled = true;

      // Update display
      this.$result.textContent = resultStr;
      this.$result.className   = 'result-value';
      this.$expr.classList.add('display-flash');
      setTimeout(() => this.$expr.classList.remove('display-flash'), 500);

    } catch (err) {
      this.$result.textContent = 'Error: ' + err.message;
      this.$result.className   = 'result-value error';
      this.justEvaled = true;
    }
  }

  /* ----------------------------------------------------------
     DEL / AC
  ---------------------------------------------------------- */
  deleteLast() {
    if (this.justEvaled) { this.expression = ''; this.justEvaled = false; }
    else if (this.expression.length > 0) {
      // Remove multi-char tokens (function names)
      const funcMatch = this.expression.match(/(sin|cos|tan|asin|acos|atan|log|ln|sqrt|cbrt|abs|floor|nroot|gcd|lcm|Ans)\($/) ;
      if (funcMatch) {
        this.expression = this.expression.slice(0, -funcMatch[0].length);
      } else {
        this.expression = this.expression.slice(0, -1);
      }
    }
    this._clearResult();
    this._livePreview();
    this._updateDisplay();
  }

  allClear() {
    this.expression = '';
    this.result = null;
    this.justEvaled = false;
    this.$result.textContent = '';
    this.$result.className = 'result-value';
    this._updateDisplay();
  }

  /* ----------------------------------------------------------
     COPY
  ---------------------------------------------------------- */
  copyResult() {
    const text = this.$result.textContent.replace(/^=\s*/, '');
    if (!text || text.startsWith('Error')) { this._toast('Nothing to copy'); return; }
    navigator.clipboard.writeText(text).then(() => this._toast('Copied!'));
  }

  /* ----------------------------------------------------------
     MODE
  ---------------------------------------------------------- */
  setMode(mode) {
    this.mode = mode;

    // Update button states
    document.querySelectorAll('.mode-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.mode === mode);
    });

    // Hide all overlays
    ['stat','table','eqn','matrix'].forEach(m => {
      const el = document.getElementById(m + '-panel');
      if (el) el.style.display = 'none';
    });

    if (mode !== 'COMP') {
      const panel = document.getElementById(mode.toLowerCase() + '-panel');
      if (panel) panel.style.display = 'block';

      // Init matrix inputs on open
      if (mode === 'MATRIX') this.buildMatrixInputs();
      // Listen for eqn-type change
      if (mode === 'EQN') this._bindEqnType();
    }

    this.$mode.textContent = mode;
  }

  /* ----------------------------------------------------------
     ANGLE TOGGLE
  ---------------------------------------------------------- */
  toggleAngle() {
    this.angleMode = this.angleMode === 'DEG' ? 'RAD' : 'DEG';
    this.$angle.textContent   = this.angleMode === 'DEG' ? 'D' : 'R';
    this.$angleBtn.textContent = this.angleMode;
    this._toast('Mode: ' + this.angleMode);
    this._livePreview();
  }

  /* ----------------------------------------------------------
     SHIFT / ALPHA
  ---------------------------------------------------------- */
  toggleShift() {
    this.shiftActive = !this.shiftActive;
    document.getElementById('btn-shift').classList.toggle('active', this.shiftActive);
    this._updateStatusBar();
  }

  toggleAlpha() {
    this.alphaActive = !this.alphaActive;
    document.getElementById('btn-alpha').classList.toggle('active', this.alphaActive);
    this._updateStatusBar();
  }

  /* ----------------------------------------------------------
     DISPLAY UPDATE
  ---------------------------------------------------------- */
  _updateDisplay() {
    const expr = this.expression || '0';
    this.$expr.textContent = expr;

    // Auto-scroll to end (since direction is RTL visually)
    // nothing needed since text-overflow: ellipsis handles it
  }

  _updateStatusBar() {
    this.$shift.style.display = this.shiftActive ? 'inline' : 'none';
    this.$alpha.style.display = this.alphaActive ? 'inline' : 'none';
    this.$mem.style.display   = this.memory !== 0 ? 'inline' : 'none';
  }

  /* ----------------------------------------------------------
     HISTORY
  ---------------------------------------------------------- */
  _renderHistory() {
    const list = document.getElementById('history-list');
    if (!list) return;
    if (this.history.length === 0) {
      list.innerHTML = '<div class="history-empty">No calculations yet</div>';
      return;
    }
    list.innerHTML = this.history.map((item, i) => `
      <div class="history-item" onclick="calculator.recallHistory(${i})">
        <div class="history-expr">${this._escapeHtml(item.expr)}</div>
        <div class="history-res">= ${this._escapeHtml(item.result)}</div>
        <div class="history-time">${item.time}</div>
      </div>
    `).join('');
  }

  recallHistory(index) {
    const item = this.history[index];
    if (!item) return;
    this.expression = item.expr;
    this.justEvaled = false;
    this._updateDisplay();
    this._livePreview();
  }

  clearHistory() {
    this.history = [];
    this._renderHistory();
    this._toast('History cleared');
  }

  _escapeHtml(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  /* ----------------------------------------------------------
     STATISTICS MODE
  ---------------------------------------------------------- */
  calcStats() {
    const raw = document.getElementById('stat-data').value.trim();
    const resultEl = document.getElementById('stat-result');
    try {
      const data = raw.split(/[\s,;]+/).filter(Boolean).map(x => {
        const n = parseFloat(x);
        if (isNaN(n)) throw new Error('Invalid number: ' + x);
        return n;
      });
      const s = calcStatistics(data);
      resultEl.className = 'overlay-result';
      resultEl.innerHTML = `
        <div class="stat-grid">
          <div class="stat-item"><span class="stat-label">n</span><span class="stat-value">${s.n}</span></div>
          <div class="stat-item"><span class="stat-label">Sum</span><span class="stat-value">${formatResult(s.sum)}</span></div>
          <div class="stat-item"><span class="stat-label">Mean</span><span class="stat-value">${formatResult(s.mean)}</span></div>
          <div class="stat-item"><span class="stat-label">Median</span><span class="stat-value">${formatResult(s.median)}</span></div>
          <div class="stat-item"><span class="stat-label">Min</span><span class="stat-value">${formatResult(s.min)}</span></div>
          <div class="stat-item"><span class="stat-label">Max</span><span class="stat-value">${formatResult(s.max)}</span></div>
          <div class="stat-item"><span class="stat-label">Range</span><span class="stat-value">${formatResult(s.range)}</span></div>
          <div class="stat-item"><span class="stat-label">σ (pop)</span><span class="stat-value">${formatResult(s.stddev)}</span></div>
          <div class="stat-item"><span class="stat-label">s (samp)</span><span class="stat-value">${formatResult(s.sStddev)}</span></div>
          <div class="stat-item"><span class="stat-label">Var</span><span class="stat-value">${formatResult(s.variance)}</span></div>
        </div>
      `;
    } catch (e) {
      resultEl.className = 'overlay-result error-text';
      resultEl.textContent = 'Error: ' + e.message;
    }
  }

  /* ----------------------------------------------------------
     TABLE MODE
  ---------------------------------------------------------- */
  generateTable() {
    const funcExpr = document.getElementById('table-func').value.trim();
    const start = parseFloat(document.getElementById('table-start').value);
    const end   = parseFloat(document.getElementById('table-end').value);
    const step  = parseFloat(document.getElementById('table-step').value);
    const resultEl = document.getElementById('table-result');

    if (!funcExpr) { resultEl.textContent = 'Enter a function'; return; }
    if (isNaN(start) || isNaN(end) || isNaN(step) || step === 0) {
      resultEl.textContent = 'Invalid range/step'; return;
    }

    try {
      const rows = [];
      const maxRows = 200;
      let count = 0;

      for (let x = start; x <= end + 1e-12 && count < maxRows; x += step, count++) {
        const xVal = parseFloat(x.toPrecision(12));
        const exprWithX = funcExpr.replace(/\bx\b/g, `(${xVal})`);
        let fx;
        try {
          fx = formatResult(evalExpression(exprWithX, { angleMode: this.angleMode, ans: this.ans }));
        } catch {
          fx = 'Error';
        }
        rows.push([formatResult(xVal), fx]);
      }

      resultEl.className = 'overlay-result';
      resultEl.innerHTML = `
        <div style="overflow:auto; max-height:200px;">
          <table class="table-result-table">
            <thead><tr><th>x</th><th>f(x)</th></tr></thead>
            <tbody>${rows.map(([x, fx]) => `<tr><td>${x}</td><td>${fx}</td></tr>`).join('')}</tbody>
          </table>
        </div>
        <div style="font-size:9px;color:#4a5a7a;margin-top:6px">${rows.length} rows</div>
      `;
    } catch (e) {
      resultEl.className = 'overlay-result error-text';
      resultEl.textContent = 'Error: ' + e.message;
    }
  }

  /* ----------------------------------------------------------
     EQN MODE
  ---------------------------------------------------------- */
  _bindEqnType() {
    const radios = document.querySelectorAll('input[name="eqn-type"]');
    radios.forEach(r => {
      r.onchange = () => {
        const is3 = r.value === '3';
        document.getElementById('eqn-d-wrap').style.display = is3 ? 'flex' : 'none';
      };
    });
  }

  solveEquation() {
    const type = document.querySelector('input[name="eqn-type"]:checked')?.value || '2';
    const a = parseFloat(document.getElementById('eqn-a').value);
    const b = parseFloat(document.getElementById('eqn-b').value);
    const c = parseFloat(document.getElementById('eqn-c').value);
    const d = parseFloat(document.getElementById('eqn-d')?.value || '0');
    const resultEl = document.getElementById('eqn-result');

    try {
      const solutions = type === '3' ? solveCubic(a, b, c, d) : solveQuadratic(a, b, c);
      resultEl.className = 'overlay-result';
      resultEl.innerHTML = solutions.map(s =>
        `<div><span style="color:#c84b11">${s.label}</span> = <span style="color:#7ec8e3">${s.value}</span></div>`
      ).join('');
    } catch (e) {
      resultEl.className = 'overlay-result error-text';
      resultEl.textContent = 'Error: ' + e.message;
    }
  }

  /* ----------------------------------------------------------
     MATRIX MODE
  ---------------------------------------------------------- */
  buildMatrixInputs() {
    const sizeStr = document.getElementById('matrix-size').value;
    const n = parseInt(sizeStr[0]);
    const container = document.getElementById('matrix-inputs');
    container.innerHTML = '';

    const makeGrid = (label) => {
      const wrapper = document.createElement('div');
      wrapper.style.marginBottom = '12px';
      const lbl = document.createElement('div');
      lbl.className = 'matrix-label';
      lbl.textContent = 'Matrix ' + label;
      wrapper.appendChild(lbl);
      const grid = document.createElement('div');
      grid.className = 'matrix-grid';
      grid.style.gridTemplateColumns = `repeat(${n}, 1fr)`;
      for (let r = 0; r < n; r++) {
        for (let c = 0; c < n; c++) {
          const inp = document.createElement('input');
          inp.className = 'matrix-cell';
          inp.type = 'text';
          inp.value = (r === c) ? '1' : '0'; // identity default
          inp.dataset.mat = label;
          inp.dataset.row = r;
          inp.dataset.col = c;
          grid.appendChild(inp);
        }
      }
      wrapper.appendChild(grid);
      return wrapper;
    };

    container.appendChild(makeGrid('A'));

    // Show B for two-matrix operations
    const op = document.getElementById('matrix-op').value;
    if (op === 'add' || op === 'mul') {
      container.appendChild(makeGrid('B'));
    }

    document.getElementById('matrix-op').onchange = () => this.buildMatrixInputs();
  }

  _readMatrix(label) {
    const inputs = document.querySelectorAll(`[data-mat="${label}"]`);
    if (inputs.length === 0) return null;
    const n = Math.sqrt(inputs.length);
    const M = Array.from({length: n}, () => Array(n).fill(0));
    inputs.forEach(inp => {
      const r = parseInt(inp.dataset.row);
      const c = parseInt(inp.dataset.col);
      M[r][c] = parseFloat(inp.value) || 0;
    });
    return M;
  }

  doMatrixOp() {
    const op = document.getElementById('matrix-op').value;
    const resultEl = document.getElementById('matrix-result');

    try {
      const A = this._readMatrix('A');
      const B = this._readMatrix('B');

      let result;
      let resultLabel = '';

      switch (op) {
        case 'det':
          result = matDet(A);
          resultLabel = 'det(A)';
          resultEl.innerHTML = `<span style="color:#c84b11">det(A)</span> = <span style="color:#7ec8e3">${formatResult(result)}</span>`;
          return;
        case 'inv':
          result = matInv(A);
          resultLabel = 'A⁻¹';
          break;
        case 'add':
          result = matAdd(A, B);
          resultLabel = 'A + B';
          break;
        case 'mul':
          result = matMul(A, B);
          resultLabel = 'A × B';
          break;
      }

      // Render matrix result
      const n = result.length;
      const cells = result.map(row =>
        row.map(v => `<div class="matrix-result-cell">${formatResult(parseFloat(v.toFixed(8)))}</div>`).join('')
      ).join('');
      resultEl.className = 'overlay-result';
      resultEl.innerHTML = `
        <div style="margin-bottom:4px;color:#c84b11;font-size:10px">${resultLabel} =</div>
        <div class="matrix-result-grid" style="grid-template-columns:repeat(${n},1fr)">${cells}</div>
      `;
    } catch (e) {
      resultEl.className = 'overlay-result error-text';
      resultEl.textContent = 'Error: ' + e.message;
    }
  }

  /* ----------------------------------------------------------
     TOAST
  ---------------------------------------------------------- */
  _toast(msg) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => t.classList.remove('show'), 2000);
  }

  /* ----------------------------------------------------------
     KEYBOARD INPUT
  ---------------------------------------------------------- */
  _bindKeyboard() {
    document.addEventListener('keydown', e => {
      // Don't capture when typing in overlay inputs
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;

      const key = e.key;

      if (/^\d$/.test(key)) { this._append(key); this._updateDisplay(); return; }

      const keyMap = {
        '+': () => this._appendOp('+'),
        '-': () => this._appendOp('−'),
        '*': () => this._appendOp('×'),
        '/': (e) => { e.preventDefault(); this._appendOp('÷'); },
        '%': () => this._appendPostfix('%'),
        '^': () => this._appendOp('^'),
        '(': () => this._append('('),
        ')': () => this._append(')'),
        '.': () => this._appendDecimal(),
        ',': () => this._append(','),
        'Enter': () => { e.preventDefault(); this._evaluate(); this._updateDisplay(); },
        '=': () => { this._evaluate(); this._updateDisplay(); },
        'Backspace': () => { this.deleteLast(); },
        'Escape': () => { this.allClear(); },
        'Delete': () => { this.allClear(); },
        's': () => this._appendFunc('sin'),
        'c': () => this._appendFunc('cos'),
        't': () => this._appendFunc('tan'),
        'l': () => this._appendFunc('log'),
        'n': () => this._appendFunc('ln'),
        'r': () => this._appendFunc('sqrt'),
        'p': () => this._append('π'),
        'e': () => this._append('e'),
      };

      if (keyMap[key]) {
        keyMap[key](e);
        this._updateDisplay();
        this._updateStatusBar();
      }
    });
  }
}

/* ============================================================
   9. HISTORY PANEL TOGGLE
   ============================================================ */
function toggleHistory() {
  const panel = document.getElementById('history-panel');
  panel.classList.toggle('open');
}

/* ============================================================
   10. INIT
   ============================================================ */
const calculator = new CalculatorUI();

// Initialize matrix inputs on load
document.addEventListener('DOMContentLoaded', () => {
  calculator.buildMatrixInputs();
});
