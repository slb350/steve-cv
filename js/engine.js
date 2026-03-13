/**
 * engine.js — SQL parser, executor, and formatter for the interactive resume.
 *
 * This file implements a complete (subset) SQL engine in the browser:
 *
 *   1. TOKENIZER  — Converts raw SQL text into a stream of typed tokens
 *   2. PARSER     — Recursive descent parser that builds an AST from tokens
 *   3. EXECUTOR   — Walks the AST and evaluates it against the in-memory schema
 *   4. FORMATTER  — Renders query results as psql-style ASCII tables
 *   5. META-CMDS  — Handles psql backslash commands (\dt, \d, \x, etc.)
 *   6. HELP       — Interactive help text with clickable query examples
 *   7. ENTRY      — Main PSQL.execute() dispatcher
 *
 * Supported SQL:
 *   SELECT [DISTINCT] <columns|*> FROM <table>
 *   [JOIN <table> ON <condition>]
 *   [WHERE <conditions>]
 *   [GROUP BY <columns>] [HAVING <condition>]
 *   [ORDER BY <column> [ASC|DESC]]
 *   [LIMIT n] [OFFSET n]
 *
 * WHERE supports: =, !=, <>, <, >, <=, >=, LIKE, ILIKE, IN, BETWEEN,
 *                 IS [NOT] NULL, AND, OR, NOT, parenthesized expressions
 *
 * Aggregates: COUNT, SUM, AVG, MIN, MAX (with optional DISTINCT)
 * Functions:  UPPER, LOWER, LENGTH, COALESCE (parsed but not all executed)
 * JOINs:     INNER, LEFT, RIGHT, FULL, CROSS, NATURAL
 *
 * Write operations (INSERT, UPDATE, DELETE, DROP, etc.) are intercepted
 * and return playful error messages — this is a read-only resume!
 */
window.PSQL = window.PSQL || {};


// ===========================================================================
//  SECTION 1: KEYWORD SETS
// ===========================================================================

/** All recognized SQL keywords — used by the tokenizer to distinguish keywords from identifiers. */
const SQL_KEYWORDS = new Set([
  'SELECT', 'FROM', 'WHERE', 'JOIN', 'LEFT', 'RIGHT', 'INNER', 'OUTER', 'FULL',
  'CROSS', 'ON', 'AND', 'OR', 'NOT', 'IN', 'LIKE', 'ILIKE', 'IS', 'NULL', 'AS',
  'ORDER', 'BY', 'ASC', 'DESC', 'LIMIT', 'OFFSET', 'DISTINCT', 'GROUP', 'HAVING',
  'COUNT', 'SUM', 'AVG', 'MIN', 'MAX', 'BETWEEN', 'TRUE', 'FALSE', 'CASE', 'WHEN',
  'THEN', 'ELSE', 'END', 'INSERT', 'UPDATE', 'DELETE', 'DROP', 'CREATE', 'ALTER',
  'GRANT', 'REVOKE', 'TRUNCATE', 'SET', 'INTO', 'VALUES', 'TABLE', 'INDEX', 'VIEW',
  'ALL', 'EXISTS', 'UNION', 'WITH', 'RECURSIVE', 'RETURNING', 'NATURAL', 'USING',
  'UPPER', 'LOWER', 'LENGTH', 'SUBSTRING', 'CONCAT', 'COALESCE', 'NULLIF'
]);

/** Keywords that represent write operations — intercepted to return fun read-only messages. */
const WRITE_KEYWORDS = new Set([
  'INSERT', 'UPDATE', 'DELETE', 'DROP', 'CREATE', 'ALTER', 'GRANT', 'REVOKE', 'TRUNCATE'
]);


// ===========================================================================
//  SECTION 2: TOKENIZER
// ===========================================================================

/**
 * Tokenizes a SQL string into an array of typed token objects.
 *
 * Token types produced:
 *   - keyword  — SQL reserved word (value is uppercased, raw preserves original case)
 *   - ident    — Identifier like table/column name (value is lowercased)
 *   - string   — Single-quoted string literal (quotes stripped, '' escapes handled)
 *   - number   — Numeric literal (parsed to float)
 *   - op       — Operator: =, !=, <>, <, >, <=, >=, ||, +, -, /
 *   - star     — The * character (distinguished from multiply operator)
 *   - lparen   — (
 *   - rparen   — )
 *   - comma    — ,
 *   - semicolon — ;
 *   - dot      — .
 *
 * @param {string} sql — Raw SQL input string
 * @returns {Array<{type: string, value: *, raw?: string}>} Token array
 */
function tokenize(sql) {
  const tokens = [];
  let i = 0;
  const len = sql.length;

  while (i < len) {
    // Skip whitespace
    if (/\s/.test(sql[i])) { i++; continue; }

    // Skip single-line comments (-- to end of line)
    if (sql[i] === '-' && sql[i + 1] === '-') {
      while (i < len && sql[i] !== '\n') i++;
      continue;
    }

    // String literal — single-quoted, with '' as escape for literal quote
    if (sql[i] === "'") {
      let j = i + 1;
      let val = '';
      while (j < len) {
        if (sql[j] === "'" && sql[j + 1] === "'") {
          // Escaped quote ('') → single quote in output
          val += "'";
          j += 2;
        } else if (sql[j] === "'") {
          // End of string
          break;
        } else {
          val += sql[j];
          j++;
        }
      }
      tokens.push({ type: 'string', value: val });
      i = j + 1; // Skip past closing quote
      continue;
    }

    // Numeric literal — integers and decimals (e.g., 42, 3.14, .5)
    if (/\d/.test(sql[i]) || (sql[i] === '.' && /\d/.test(sql[i + 1]))) {
      let j = i;
      while (j < len && /[\d.]/.test(sql[j])) j++;
      tokens.push({ type: 'number', value: parseFloat(sql.substring(i, j)) });
      i = j;
      continue;
    }

    // Two-character operators (must be checked before single-char operators)
    const two = sql.substring(i, i + 2);
    if (two === '<>' || two === '!=' || two === '<=' || two === '>=' || two === '||') {
      tokens.push({ type: 'op', value: two });
      i += 2;
      continue;
    }

    // Star — kept as its own token type so the parser can distinguish
    // SELECT * from multiplication (which isn't supported anyway)
    if (sql[i] === '*') {
      tokens.push({ type: 'star', value: '*' });
      i++;
      continue;
    }

    // Single-character operators
    if ('=<>+-/'.includes(sql[i])) {
      tokens.push({ type: 'op', value: sql[i] });
      i++;
      continue;
    }

    // Punctuation
    if (sql[i] === '(') { tokens.push({ type: 'lparen', value: '(' }); i++; continue; }
    if (sql[i] === ')') { tokens.push({ type: 'rparen', value: ')' }); i++; continue; }
    if (sql[i] === ',') { tokens.push({ type: 'comma',  value: ',' }); i++; continue; }
    if (sql[i] === ';') { tokens.push({ type: 'semicolon', value: ';' }); i++; continue; }
    if (sql[i] === '.') { tokens.push({ type: 'dot',    value: '.' }); i++; continue; }

    // Identifiers and keywords — start with letter or underscore
    if (/[a-zA-Z_]/.test(sql[i])) {
      let j = i;
      while (j < len && /[a-zA-Z0-9_]/.test(sql[j])) j++;
      const word = sql.substring(i, j);
      const upper = word.toUpperCase();

      if (SQL_KEYWORDS.has(upper)) {
        // Keywords are stored uppercased; raw preserves original casing for display
        tokens.push({ type: 'keyword', value: upper, raw: word });
      } else {
        // Identifiers are stored lowercased for case-insensitive matching
        tokens.push({ type: 'ident', value: word.toLowerCase(), raw: word });
      }
      i = j;
      continue;
    }

    // Unknown character — skip it silently
    i++;
  }

  return tokens;
}


// ===========================================================================
//  SECTION 3: PARSER — Recursive Descent
// ===========================================================================

/**
 * Recursive descent parser that converts a token stream into an AST.
 *
 * Grammar (simplified):
 *
 *   query       → select_stmt | write_attempt
 *   select_stmt → SELECT [DISTINCT] select_cols FROM table_ref
 *                 [join_clause*] [WHERE or_expr]
 *                 [GROUP BY ident_list] [HAVING or_expr]
 *                 [ORDER BY order_list] [LIMIT num] [OFFSET num]
 *   select_cols → select_col (',' select_col)*
 *   select_col  → aggregate | '*' | column_ref [AS alias]
 *   aggregate   → func '(' ['*' | [DISTINCT] column_ref] ')' [AS alias]
 *   table_ref   → ident [AS alias]
 *   join_clause → [LEFT|RIGHT|INNER|FULL|CROSS|NATURAL] JOIN table_ref [ON or_expr]
 *   or_expr     → and_expr (OR and_expr)*
 *   and_expr    → comparison (AND comparison)*
 *   comparison  → value (op value | IS [NOT] NULL | [NOT] IN (...) |
 *                        [NOT] LIKE/ILIKE value | BETWEEN value AND value)
 *   value       → literal | column_ref | aggregate
 *   column_ref  → ident ['.' ident]
 */
class Parser {
  /**
   * @param {Array<{type: string, value: *}>} tokens — Token array from tokenize()
   */
  constructor(tokens) {
    this.tokens = tokens;
    this.pos = 0;
  }

  /**
   * Look at a token without consuming it.
   * @param {number} [offset=0] — How far ahead to peek
   * @returns {object|null} The token, or null if past end
   */
  peek(offset) {
    return this.tokens[this.pos + (offset || 0)] || null;
  }

  /**
   * Consume and return the current token, advancing the position.
   * @returns {object} The consumed token
   */
  advance() {
    return this.tokens[this.pos++];
  }

  /**
   * Consume the current token if it matches the given type and optional value.
   * @param {string} type — Expected token type
   * @param {*} [value] — Expected token value (optional)
   * @returns {object|null} The matched token, or null if no match
   */
  match(type, value) {
    const tok = this.peek();
    if (tok && tok.type === type && (!value || tok.value === value)) {
      return this.advance();
    }
    return null;
  }

  /**
   * Like match(), but throws an error if the token doesn't match.
   * Used for required grammar elements.
   * @param {string} type — Expected token type
   * @param {*} [value] — Expected token value
   * @returns {object} The matched token
   * @throws {Error} If the expected token is not found
   */
  expect(type, value) {
    const tok = this.match(type, value);
    if (!tok) {
      const got = this.peek();
      const gotStr = got ? `${got.type} '${got.value}'` : 'end of input';
      throw new Error(`Expected ${type}${value ? ` '${value}'` : ''}, got ${gotStr}`);
    }
    return tok;
  }

  /**
   * Check if we've reached the end of meaningful tokens.
   * Treats semicolons as end-of-input since they're statement terminators.
   * @returns {boolean}
   */
  isAtEnd() {
    return this.pos >= this.tokens.length ||
           (this.peek() && this.peek().type === 'semicolon');
  }

  /**
   * Check if the next token matches without consuming it.
   * @param {string} type — Token type to check
   * @param {*} [value] — Token value to check
   * @returns {boolean}
   */
  check(type, value) {
    const tok = this.peek();
    return tok && tok.type === type && (!value || tok.value === value);
  }

  // ---- Top-level query dispatch ----

  /**
   * Parse the top-level query — either a SELECT or a write attempt.
   * @returns {object} AST node
   * @throws {Error} For unsupported statement types
   */
  parseQuery() {
    const tok = this.peek();
    if (!tok) throw new Error('Empty query');

    // Write operations get intercepted with playful error messages
    if (tok.type === 'keyword' && WRITE_KEYWORDS.has(tok.value)) {
      return this.parseWriteAttempt();
    }

    if (tok.type === 'keyword' && tok.value === 'SELECT') {
      return this.parseSelect();
    }

    throw new Error(`Unsupported statement: ${tok.value || tok.type}. Try SELECT queries.`);
  }

  /**
   * Consume all tokens for a write operation and return a WRITE_ATTEMPT node.
   * The executor will map the keyword to a fun error message.
   * @returns {{type: 'WRITE_ATTEMPT', keyword: string}}
   */
  parseWriteAttempt() {
    const keyword = this.advance().value;
    while (!this.isAtEnd()) this.advance(); // Consume remaining tokens
    return { type: 'WRITE_ATTEMPT', keyword };
  }

  // ---- SELECT statement ----

  /**
   * Parse a full SELECT statement including all optional clauses.
   * @returns {object} SELECT AST node with columns, from, joins, where, etc.
   */
  parseSelect() {
    this.expect('keyword', 'SELECT');

    const distinct = !!this.match('keyword', 'DISTINCT');
    const columns = this.parseSelectColumns();

    this.expect('keyword', 'FROM');
    const from = this.parseTableRef();

    // Parse zero or more JOIN clauses
    const joins = [];
    while (this.check('keyword', 'JOIN') || this.check('keyword', 'LEFT') ||
           this.check('keyword', 'INNER') || this.check('keyword', 'RIGHT') ||
           this.check('keyword', 'FULL') || this.check('keyword', 'CROSS') ||
           this.check('keyword', 'NATURAL')) {
      joins.push(this.parseJoin());
    }

    // Optional WHERE clause
    let where = null;
    if (this.match('keyword', 'WHERE')) {
      where = this.parseOrExpr();
    }

    // Optional GROUP BY clause
    let groupBy = null;
    if (this.match('keyword', 'GROUP')) {
      this.expect('keyword', 'BY');
      groupBy = this.parseIdentList();
    }

    // Optional HAVING clause (only meaningful with GROUP BY)
    let having = null;
    if (this.match('keyword', 'HAVING')) {
      having = this.parseOrExpr();
    }

    // Optional ORDER BY clause
    let orderBy = null;
    if (this.match('keyword', 'ORDER')) {
      this.expect('keyword', 'BY');
      orderBy = this.parseOrderByList();
    }

    // Optional LIMIT
    let limit = null;
    if (this.match('keyword', 'LIMIT')) {
      const tok = this.advance();
      limit = tok.value;
    }

    // Optional OFFSET
    let offset = null;
    if (this.match('keyword', 'OFFSET')) {
      const tok = this.advance();
      offset = tok.value;
    }

    return {
      type: 'SELECT', distinct, columns, from, joins,
      where, groupBy, having, orderBy, limit, offset
    };
  }

  // ---- SELECT column list ----

  /**
   * Parse comma-separated list of select columns.
   * @returns {Array<object>} Array of column AST nodes
   */
  parseSelectColumns() {
    const cols = [];
    cols.push(this.parseSelectColumn());
    while (this.match('comma')) {
      cols.push(this.parseSelectColumn());
    }
    return cols;
  }

  /**
   * Parse a single SELECT column — could be *, a column ref, or an aggregate.
   *
   * Examples:
   *   *                    → { type: 'star' }
   *   name                 → { type: 'column', ref: {table: null, column: 'name'} }
   *   e.company AS co      → { type: 'column', ref: {table: 'e', column: 'company'}, alias: 'co' }
   *   COUNT(*) AS total    → { type: 'aggregate', func: 'COUNT', arg: '*', alias: 'total' }
   *
   * @returns {object} Column AST node
   */
  parseSelectColumn() {
    // Aggregate functions: COUNT(*), COUNT(col), MIN(col), MAX(col), etc.
    if (this.check('keyword') &&
        ['COUNT', 'SUM', 'AVG', 'MIN', 'MAX', 'UPPER', 'LOWER', 'LENGTH', 'COALESCE'].includes(this.peek().value)) {
      const func = this.advance().value;
      this.expect('lparen');

      let arg;
      let argDistinct = false;

      if (func === 'COUNT' && this.match('star')) {
        // COUNT(*) — count all rows
        arg = '*';
      } else {
        // COUNT(DISTINCT col) — count unique non-null values
        if (func === 'COUNT' && this.match('keyword', 'DISTINCT')) {
          argDistinct = true;
        }
        arg = this.parseColumnRef();
      }
      this.expect('rparen');

      // Optional alias: COUNT(*) AS total
      let alias = null;
      if (this.match('keyword', 'AS')) {
        const tok = this.advance();
        alias = tok.raw || tok.value;
      } else if (this.check('ident') && !this.check('keyword', 'FROM')) {
        alias = this.advance().value;
      }

      return { type: 'aggregate', func, arg, argDistinct, alias };
    }

    // SELECT * — all columns
    if (this.match('star')) {
      return { type: 'star' };
    }

    // Column reference, possibly with table prefix (e.g., e.company)
    const col = this.parseColumnRef();

    // Optional alias: company AS co, or just: company co
    let alias = null;
    if (this.match('keyword', 'AS')) {
      const tok = this.advance();
      alias = tok.raw || tok.value;
    } else if (this.check('ident') && !this.check('keyword', 'FROM') && !this.check('keyword', 'WHERE')) {
      const next = this.peek();
      if (next && next.type === 'ident') {
        alias = this.advance().value;
      }
    }

    return { type: 'column', ref: col, alias };
  }

  /**
   * Parse a column reference — either bare (column) or qualified (table.column).
   * @returns {{table: string|null, column: string}} Column reference
   */
  parseColumnRef() {
    const first = this.advance();
    if (this.match('dot')) {
      const second = this.advance();
      return { table: first.value, column: second.value };
    }
    return { table: null, column: first.value };
  }

  // ---- FROM table reference ----

  /**
   * Parse a table reference with optional alias.
   * Examples: experience, experience e, experience AS e
   * @returns {{name: string, alias: string|null}}
   */
  parseTableRef() {
    const name = this.advance().value;
    let alias = null;
    if (this.match('keyword', 'AS')) {
      alias = this.advance().value;
    } else if (this.check('ident') && !this.check('keyword')) {
      alias = this.advance().value;
    }
    return { name, alias };
  }

  // ---- JOIN clause ----

  /**
   * Parse a JOIN clause including type, table, and ON condition.
   * Supports: INNER, LEFT [OUTER], RIGHT [OUTER], FULL [OUTER], CROSS, NATURAL
   * @returns {{joinType: string, table: object, on: object|null}}
   */
  parseJoin() {
    let joinType = 'INNER';

    if (this.match('keyword', 'LEFT')) {
      joinType = 'LEFT';
      this.match('keyword', 'OUTER'); // Optional OUTER keyword
    } else if (this.match('keyword', 'RIGHT')) {
      joinType = 'RIGHT';
      this.match('keyword', 'OUTER');
    } else if (this.match('keyword', 'FULL')) {
      joinType = 'FULL';
      this.match('keyword', 'OUTER');
    } else if (this.match('keyword', 'CROSS')) {
      joinType = 'CROSS';
    } else if (this.match('keyword', 'INNER')) {
      joinType = 'INNER';
    } else if (this.match('keyword', 'NATURAL')) {
      joinType = 'NATURAL';
    }

    this.expect('keyword', 'JOIN');
    const table = this.parseTableRef();

    // CROSS and NATURAL JOINs don't have an ON clause
    let on = null;
    if (joinType !== 'CROSS' && joinType !== 'NATURAL') {
      this.expect('keyword', 'ON');
      on = this.parseOrExpr();
    }

    return { joinType, table, on };
  }

  // ---- WHERE / condition expressions (precedence climbing) ----

  /**
   * Parse an OR expression (lowest precedence in WHERE clauses).
   * Grammar: or_expr → and_expr (OR and_expr)*
   * @returns {object} Expression AST node
   */
  parseOrExpr() {
    let left = this.parseAndExpr();
    while (this.match('keyword', 'OR')) {
      const right = this.parseAndExpr();
      left = { type: 'or', left, right };
    }
    return left;
  }

  /**
   * Parse an AND expression (higher precedence than OR).
   * Grammar: and_expr → comparison (AND comparison)*
   * @returns {object} Expression AST node
   */
  parseAndExpr() {
    let left = this.parseComparison();
    while (this.match('keyword', 'AND')) {
      const right = this.parseComparison();
      left = { type: 'and', left, right };
    }
    return left;
  }

  /**
   * Parse a comparison expression — the core of WHERE clause evaluation.
   * Handles: =, !=, <, >, LIKE, ILIKE, IN, BETWEEN, IS NULL, NOT, parentheses.
   * @returns {object} Expression AST node
   */
  parseComparison() {
    // NOT prefix
    if (this.match('keyword', 'NOT')) {
      return { type: 'not', expr: this.parseComparison() };
    }

    // Parenthesized sub-expression
    if (this.match('lparen')) {
      const expr = this.parseOrExpr();
      this.expect('rparen');
      return expr;
    }

    const left = this.parseValue();

    // IS [NOT] NULL
    if (this.check('keyword', 'IS')) {
      this.advance();
      const negated = !!this.match('keyword', 'NOT');
      this.expect('keyword', 'NULL');
      return { type: negated ? 'is_not_null' : 'is_null', expr: left };
    }

    // [NOT] IN (value, value, ...)
    if (this.check('keyword', 'NOT') && this.peek(1) && this.peek(1).value === 'IN') {
      this.advance(); // NOT
      this.advance(); // IN
      this.expect('lparen');
      const values = this.parseValueList();
      this.expect('rparen');
      return { type: 'not_in', expr: left, values };
    }
    if (this.match('keyword', 'IN')) {
      this.expect('lparen');
      const values = this.parseValueList();
      this.expect('rparen');
      return { type: 'in', expr: left, values };
    }

    // [NOT] LIKE / ILIKE — pattern matching
    if (this.check('keyword', 'NOT') && this.peek(1) &&
        (this.peek(1).value === 'LIKE' || this.peek(1).value === 'ILIKE')) {
      this.advance(); // NOT
      const op = this.advance().value; // LIKE or ILIKE
      const right = this.parseValue();
      return { type: op === 'ILIKE' ? 'not_ilike' : 'not_like', left, right };
    }
    if (this.check('keyword', 'LIKE') || this.check('keyword', 'ILIKE')) {
      const op = this.advance().value;
      const right = this.parseValue();
      return { type: op === 'ILIKE' ? 'ilike' : 'like', left, right };
    }

    // BETWEEN low AND high
    if (this.match('keyword', 'BETWEEN')) {
      const low = this.parseValue();
      this.expect('keyword', 'AND');
      const high = this.parseValue();
      return { type: 'between', expr: left, low, high };
    }

    // Standard comparison operators: =, !=, <>, <, >, <=, >=
    if (this.check('op')) {
      const op = this.advance().value;
      const right = this.parseValue();
      return { type: 'compare', op, left, right };
    }

    // No operator found — return the value itself (used in aggregate HAVING)
    return left;
  }

  /**
   * Parse a single value — literal, column reference, or aggregate function.
   * This is the leaf node of expression parsing.
   * @returns {object} Value AST node
   */
  parseValue() {
    // Aggregate function in a value position (e.g., HAVING COUNT(*) > 5)
    if (this.check('keyword') && ['COUNT', 'SUM', 'AVG', 'MIN', 'MAX'].includes(this.peek().value)) {
      const func = this.advance().value;
      this.expect('lparen');
      let arg;
      if (func === 'COUNT' && this.match('star')) {
        arg = '*';
      } else {
        arg = this.parseColumnRef();
      }
      this.expect('rparen');
      return { type: 'aggregate', func, arg };
    }

    // Literals
    if (this.check('string')) return { type: 'literal', value: this.advance().value };
    if (this.check('number')) return { type: 'literal', value: this.advance().value };
    if (this.match('keyword', 'TRUE'))  return { type: 'literal', value: true };
    if (this.match('keyword', 'FALSE')) return { type: 'literal', value: false };
    if (this.match('keyword', 'NULL'))  return { type: 'literal', value: null };

    // Column reference (ident or keyword used as identifier, e.g., "name" or "type")
    if (this.check('ident') || this.check('keyword')) {
      return { type: 'ref', ref: this.parseColumnRef() };
    }

    const tok = this.peek();
    throw new Error(`Unexpected token: ${tok ? tok.value : 'end of input'}`);
  }

  /**
   * Parse a comma-separated list of values (used in IN clauses).
   * @returns {Array<object>} Array of value AST nodes
   */
  parseValueList() {
    const values = [];
    values.push(this.parseValue());
    while (this.match('comma')) {
      values.push(this.parseValue());
    }
    return values;
  }

  /**
   * Parse a comma-separated list of column references (used in GROUP BY).
   * @returns {Array<{table: string|null, column: string}>}
   */
  parseIdentList() {
    const list = [];
    list.push(this.parseColumnRef());
    while (this.match('comma')) {
      list.push(this.parseColumnRef());
    }
    return list;
  }

  /**
   * Parse ORDER BY column list with optional ASC/DESC direction.
   * @returns {Array<{ref: object, dir: 'ASC'|'DESC'}>}
   */
  parseOrderByList() {
    const list = [];
    const ref = this.parseColumnRef();
    let dir = 'ASC';
    if (this.match('keyword', 'DESC')) dir = 'DESC';
    else this.match('keyword', 'ASC');
    list.push({ ref, dir });

    while (this.match('comma')) {
      const ref2 = this.parseColumnRef();
      let dir2 = 'ASC';
      if (this.match('keyword', 'DESC')) dir2 = 'DESC';
      else this.match('keyword', 'ASC');
      list.push({ ref: ref2, dir: dir2 });
    }
    return list;
  }
}


// ===========================================================================
//  SECTION 4: EXECUTOR
// ===========================================================================

/**
 * Custom error class for column validation failures.
 * Caught by executeSelect() to return user-friendly error messages
 * instead of crashing the engine.
 */
class ColumnError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ColumnError';
  }
}

/**
 * Evaluates a parsed AST against the in-memory schema.
 *
 * Rows are represented as plain objects with keys like:
 *   - Simple queries: { column_name: value }
 *   - JOIN queries:   { "alias.column_name": value }
 *
 * This dual-key approach allows both simple (FROM skills) and qualified
 * (e.company, a.description) column references to work correctly.
 */
class Executor {
  /**
   * @param {object} schema — The PSQL.schema object from data.js
   */
  constructor(schema) {
    this.schema = schema;
  }

  /**
   * Execute an AST node and return a result object.
   * @param {object} ast — Parsed AST from the Parser
   * @returns {object} Result with type, columns, rows, rowCount, or error message
   */
  execute(ast) {
    if (ast.type === 'WRITE_ATTEMPT') {
      return this.handleWriteAttempt(ast.keyword);
    }
    if (ast.type === 'SELECT') {
      return this.executeSelect(ast);
    }
    throw new Error('Unsupported query type');
  }

  /**
   * Return a playful error message for write operations.
   * Each keyword gets its own personality.
   * @param {string} keyword — The SQL write keyword (DROP, INSERT, etc.)
   * @returns {{type: 'error', message: string}}
   */
  handleWriteAttempt(keyword) {
    const messages = {
      'DROP':     'ERROR:  permission denied. Nice try though!',
      'DELETE':   'ERROR:  This is a read-only database. My skills aren\'t going anywhere.',
      'INSERT':   'ERROR:  Want to add to my experience? Connect on linkedin.com/in/stephen-brandon-a4225b7',
      'UPDATE':   'ERROR:  Read-only access. But I\'m always updating myself IRL.',
      'TRUNCATE': 'ERROR:  permission denied for relation. You can\'t erase 20+ years that easily.',
      'ALTER':    'ERROR:  permission denied. The schema is perfect as-is. Mostly.',
      'CREATE':   'ERROR:  permission denied. But I create things all the time — check out my projects table.',
      'GRANT':    'ERROR:  Only stephen can grant permissions here.',
      'REVOKE':   'ERROR:  You can\'t revoke what you never had.'
    };
    return {
      type: 'error',
      message: messages[keyword] || 'ERROR:  permission denied for read-only database'
    };
  }

  /**
   * Execute a SELECT query with ColumnError protection.
   * ColumnErrors (bad column names, ambiguous refs) are caught and returned
   * as error results instead of throwing.
   * @param {object} ast — SELECT AST node
   * @returns {object} Query result or error
   */
  executeSelect(ast) {
    try {
      return this._executeSelect(ast);
    } catch (e) {
      if (e instanceof ColumnError) {
        return { type: 'error', message: e.message };
      }
      throw e; // Re-throw unexpected errors
    }
  }

  /**
   * Core SELECT execution logic.
   *
   * Execution order follows SQL semantics:
   *   1. FROM — Load base table rows
   *   2. JOIN — Merge with joined tables
   *   3. WHERE — Filter rows
   *   4. GROUP BY / aggregates — Group and aggregate
   *   5. SELECT — Project to output columns
   *   6. DISTINCT — Remove duplicates
   *   7. ORDER BY — Sort results
   *   8. LIMIT/OFFSET — Paginate
   *
   * @param {object} ast — SELECT AST node
   * @returns {object} Result with columns, rows, and rowCount
   */
  _executeSelect(ast) {
    // Track table aliases and their column definitions for resolution
    const aliasMap = {};      // alias → table name
    const tableColumns = {};  // table name → column definitions

    // Step 1: Resolve FROM table
    const fromTable = this.resolveTable(ast.from.name);
    if (!fromTable) {
      return {
        type: 'error',
        message: `ERROR:  relation "${ast.from.name}" does not exist\nHINT:  Try \\dt to see available tables.`
      };
    }
    const fromAlias = ast.from.alias || ast.from.name;
    aliasMap[fromAlias] = ast.from.name;
    tableColumns[ast.from.name] = fromTable.columns;

    // Build initial row objects from the base table.
    // Each row is a plain object with both aliased and bare column keys.
    // For simple (non-JOIN) queries, bare keys (e.g., "name") are added
    // so users don't need to qualify column names.
    let rows = fromTable.rows.map(row => {
      const obj = {};
      fromTable.columns.forEach((col, i) => {
        obj[`${fromAlias}.${col.name}`] = row[i];
        // Bare keys only for non-JOIN queries to avoid ambiguity
        if (!ast.joins.length) {
          obj[col.name] = row[i];
        }
      });
      return obj;
    });

    // Step 2: Apply JOIN clauses sequentially
    for (const join of ast.joins) {
      const joinTable = this.resolveTable(join.table.name);
      if (!joinTable) {
        return { type: 'error', message: `ERROR:  relation "${join.table.name}" does not exist` };
      }
      const joinAlias = join.table.alias || join.table.name;
      aliasMap[joinAlias] = join.table.name;
      tableColumns[join.table.name] = joinTable.columns;

      // Build row objects for the right side of the join
      const joinRows = joinTable.rows.map(row => {
        const obj = {};
        joinTable.columns.forEach((col, i) => {
          obj[`${joinAlias}.${col.name}`] = row[i];
        });
        return obj;
      });

      rows = this.applyJoin(rows, joinRows, join, fromAlias, joinAlias);
    }

    // Step 3: Apply WHERE filter
    if (ast.where) {
      rows = rows.filter(row => this.evaluateExpr(row, ast.where, aliasMap));
    }

    // Step 4: Check for GROUP BY or aggregates
    const hasAggregates = ast.columns.some(c => c.type === 'aggregate');
    if (ast.groupBy || hasAggregates) {
      return this.executeGroupBy(rows, ast, aliasMap, tableColumns);
    }

    // Step 5: Determine and project output columns
    let outputColumns;

    if (ast.columns.length === 1 && ast.columns[0].type === 'star') {
      // SELECT * — include all columns from all tables
      if (ast.joins.length > 0) {
        outputColumns = [];
        // Add columns from the FROM table
        const ft = this.schema[aliasMap[fromAlias]];
        for (const col of ft.columns) {
          outputColumns.push({ name: `${fromAlias}.${col.name}`, key: `${fromAlias}.${col.name}` });
        }
        // Add columns from each JOINed table
        for (const join of ast.joins) {
          const ja = join.table.alias || join.table.name;
          const jt = this.schema[aliasMap[ja]];
          for (const col of jt.columns) {
            outputColumns.push({ name: `${ja}.${col.name}`, key: `${ja}.${col.name}` });
          }
        }
      } else {
        // Simple query — use bare column names
        outputColumns = fromTable.columns.map(c => ({ name: c.name, key: c.name }));
      }
    } else {
      // Explicit column list — resolve each reference
      outputColumns = ast.columns.map(col => {
        if (col.type === 'star') return null; // Already handled above
        const ref = col.ref;
        const key = this.resolveColumnKey(ref, aliasMap, rows[0], ast.joins.length > 0);
        const displayName = col.alias || (ref.table ? `${ref.table}.${ref.column}` : ref.column);
        return { name: displayName, key };
      }).filter(Boolean);
    }

    // Project rows to only the selected output columns
    let resultRows = rows.map(row => {
      return outputColumns.map(col => {
        const val = row[col.key];
        return val === undefined ? null : val;
      });
    });

    // Step 6: Apply DISTINCT — remove duplicate rows
    if (ast.distinct) {
      const seen = new Set();
      resultRows = resultRows.filter(row => {
        const key = JSON.stringify(row);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    }

    // Step 7: Apply ORDER BY
    if (ast.orderBy) {
      const colNames = outputColumns.map(c => c.name);
      resultRows.sort((a, b) => {
        for (const ord of ast.orderBy) {
          const colName = ord.ref.table ? `${ord.ref.table}.${ord.ref.column}` : ord.ref.column;
          let idx = colNames.indexOf(colName);
          if (idx === -1) {
            // Try matching without alias prefix (e.g., ORDER BY name when column is e.name)
            idx = colNames.findIndex(n => n === ord.ref.column || n.endsWith('.' + ord.ref.column));
          }
          if (idx === -1) continue;

          let valA = a[idx], valB = b[idx];

          // Attempt numeric comparison for columns that hold numbers
          const numA = Number(valA), numB = Number(valB);
          if (!isNaN(numA) && !isNaN(numB)) {
            valA = numA;
            valB = numB;
          }

          // NULL handling: NULLs sort last in ASC, first in DESC (PostgreSQL default)
          if (valA == null && valB == null) continue;
          if (valA == null) return ord.dir === 'ASC' ? 1 : -1;
          if (valB == null) return ord.dir === 'ASC' ? -1 : 1;

          if (valA < valB) return ord.dir === 'ASC' ? -1 : 1;
          if (valA > valB) return ord.dir === 'ASC' ? 1 : -1;
        }
        return 0; // All sort keys equal
      });
    }

    // Step 8: Apply OFFSET then LIMIT
    if (ast.offset) {
      resultRows = resultRows.slice(ast.offset);
    }
    if (ast.limit != null) {
      resultRows = resultRows.slice(0, ast.limit);
    }

    return {
      type: 'result',
      columns: outputColumns.map(c => c.name),
      rows: resultRows,
      rowCount: resultRows.length
    };
  }

  /**
   * Execute a GROUP BY query with aggregate functions.
   *
   * If GROUP BY is present, rows are grouped by the specified columns.
   * If no GROUP BY but aggregates exist, all rows form a single group.
   *
   * @param {Array<object>} rows — Filtered rows from WHERE processing
   * @param {object} ast — SELECT AST node
   * @param {object} aliasMap — Alias → table name mapping
   * @param {object} tableColumns — Table name → column definitions
   * @returns {object} Result with grouped/aggregated data
   */
  executeGroupBy(rows, ast, aliasMap, tableColumns) {
    const groups = new Map();

    if (ast.groupBy) {
      // Group rows by the concatenation of their GROUP BY column values
      for (const row of rows) {
        const groupKey = ast.groupBy.map(ref => {
          const key = this.resolveColumnKey(ref, aliasMap, row, ast.joins.length > 0);
          return String(row[key]);
        }).join('|||'); // Separator unlikely to appear in data
        if (!groups.has(groupKey)) groups.set(groupKey, []);
        groups.get(groupKey).push(row);
      }
    } else {
      // No GROUP BY — treat all rows as one group (for standalone aggregates)
      groups.set('__all__', rows);
    }

    // Build output columns from the SELECT list
    const outputColumns = [];
    for (const col of ast.columns) {
      if (col.type === 'aggregate') {
        outputColumns.push({
          name: col.alias || `${col.func.toLowerCase()}`,
          type: 'agg',
          col
        });
      } else if (col.type === 'column') {
        const name = col.alias || (col.ref.table ? `${col.ref.table}.${col.ref.column}` : col.ref.column);
        outputColumns.push({ name, type: 'ref', col });
      }
    }

    // Process each group to produce one output row
    const resultRows = [];
    for (const [, groupRows] of groups) {
      const resultRow = [];
      const sampleRow = groupRows[0];

      for (const outCol of outputColumns) {
        if (outCol.type === 'agg') {
          const agg = outCol.col;

          if (agg.func === 'COUNT') {
            if (agg.arg === '*') {
              // COUNT(*) — count all rows in the group
              resultRow.push(groupRows.length);
            } else {
              const key = this.resolveColumnKey(agg.arg, aliasMap, sampleRow, ast.joins.length > 0);
              if (agg.argDistinct) {
                // COUNT(DISTINCT col) — count unique non-null values
                const vals = new Set(groupRows.map(r => r[key]).filter(v => v != null));
                resultRow.push(vals.size);
              } else {
                // COUNT(col) — count non-null values
                resultRow.push(groupRows.filter(r => r[key] != null).length);
              }
            }
          } else if (agg.func === 'MIN' || agg.func === 'MAX') {
            const key = this.resolveColumnKey(agg.arg, aliasMap, sampleRow, ast.joins.length > 0);
            const vals = groupRows.map(r => r[key]).filter(v => v != null);
            if (vals.length === 0) {
              resultRow.push(null);
            } else {
              // Try numeric comparison first, fall back to string sort
              const numericVals = vals.map(Number).filter(n => !isNaN(n));
              if (numericVals.length === vals.length) {
                resultRow.push(agg.func === 'MIN' ? Math.min(...numericVals) : Math.max(...numericVals));
              } else {
                const sorted = vals.sort();
                resultRow.push(agg.func === 'MIN' ? sorted[0] : sorted[sorted.length - 1]);
              }
            }
          } else if (agg.func === 'SUM' || agg.func === 'AVG') {
            const key = this.resolveColumnKey(agg.arg, aliasMap, sampleRow, ast.joins.length > 0);
            const vals = groupRows.map(r => Number(r[key])).filter(n => !isNaN(n));
            if (agg.func === 'SUM') {
              resultRow.push(vals.reduce((a, b) => a + b, 0));
            } else {
              // AVG — return one decimal place, or null if no numeric values
              resultRow.push(vals.length
                ? (vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(1)
                : null
              );
            }
          }
        } else {
          // Non-aggregate column in GROUP BY — use the first row's value
          const ref = outCol.col.ref;
          const key = this.resolveColumnKey(ref, aliasMap, sampleRow, ast.joins.length > 0);
          resultRow.push(sampleRow[key]);
        }
      }

      resultRows.push(resultRow);
    }

    // Apply ORDER BY to grouped results
    if (ast.orderBy) {
      const colNames = outputColumns.map(c => c.name);
      resultRows.sort((a, b) => {
        for (const ord of ast.orderBy) {
          const colName = ord.ref.column;
          let idx = colNames.indexOf(colName);
          if (idx === -1) continue;
          let valA = a[idx], valB = b[idx];
          const numA = Number(valA), numB = Number(valB);
          if (!isNaN(numA) && !isNaN(numB)) { valA = numA; valB = numB; }
          if (valA < valB) return ord.dir === 'ASC' ? -1 : 1;
          if (valA > valB) return ord.dir === 'ASC' ? 1 : -1;
        }
        return 0;
      });
    }

    // Apply LIMIT
    let finalRows = resultRows;
    if (ast.limit != null) finalRows = finalRows.slice(0, ast.limit);

    return {
      type: 'result',
      columns: outputColumns.map(c => c.name),
      rows: finalRows,
      rowCount: finalRows.length
    };
  }

  /**
   * Look up a table in the schema by name.
   * @param {string} name — Table name (lowercased)
   * @returns {object|null} Table definition or null if not found
   */
  resolveTable(name) {
    return this.schema[name] || null;
  }

  /**
   * Resolve a column reference to its row object key.
   *
   * Handles three cases:
   *   1. Qualified ref (table.column) — look up directly
   *   2. Bare ref (column) with no ambiguity — find the one matching key
   *   3. Bare ref with multiple matches — throw ColumnError (ambiguous)
   *
   * @param {{table: string|null, column: string}} ref — Column reference
   * @param {object} aliasMap — Alias → table name mapping
   * @param {object} sampleRow — A sample row to check available keys
   * @param {boolean} hasJoins — Whether this query involves JOINs
   * @returns {string} The key to use when accessing row values
   * @throws {ColumnError} If column doesn't exist or is ambiguous
   */
  resolveColumnKey(ref, aliasMap, sampleRow, hasJoins) {
    if (!sampleRow) return ref.column;

    if (ref.table) {
      // Explicit table/alias prefix — try alias.column first
      const key = `${ref.table}.${ref.column}`;
      if (key in sampleRow) return key;

      // Maybe the alias maps to a different name — try resolved table.column
      if (aliasMap[ref.table]) {
        const key2 = `${aliasMap[ref.table]}.${ref.column}`;
        if (key2 in sampleRow) return key2;
      }
      throw new ColumnError(`ERROR:  column "${ref.table}.${ref.column}" does not exist`);
    }

    // No table prefix — try bare column name first
    if (ref.column in sampleRow) return ref.column;

    // Search for aliased keys that end with .column
    const matches = Object.keys(sampleRow).filter(k => k.endsWith('.' + ref.column));
    if (matches.length === 1) return matches[0];
    if (matches.length > 1) {
      throw new ColumnError(`ERROR:  column reference "${ref.column}" is ambiguous`);
    }

    throw new ColumnError(`ERROR:  column "${ref.column}" does not exist`);
  }

  /**
   * Perform a JOIN between left and right row sets.
   *
   * For CROSS JOIN: produces the Cartesian product.
   * For other joins: evaluates the ON condition for each pair.
   * LEFT/FULL JOINs add NULL-padded rows when no match is found.
   *
   * @param {Array<object>} leftRows — Rows from the left side
   * @param {Array<object>} rightRows — Rows from the right side
   * @param {object} join — JOIN AST node with joinType and on condition
   * @param {string} leftAlias — Alias for the left table
   * @param {string} rightAlias — Alias for the right table
   * @returns {Array<object>} Merged rows
   */
  applyJoin(leftRows, rightRows, join, leftAlias, rightAlias) {
    const result = [];

    // CROSS JOIN — every left row paired with every right row
    if (join.joinType === 'CROSS') {
      for (const lr of leftRows) {
        for (const rr of rightRows) {
          result.push({ ...lr, ...rr });
        }
      }
      return result;
    }

    // INNER, LEFT, RIGHT, FULL JOINs — match on condition
    for (const lr of leftRows) {
      let matched = false;
      for (const rr of rightRows) {
        const merged = { ...lr, ...rr };
        if (this.evaluateExpr(merged, join.on, { [leftAlias]: leftAlias, [rightAlias]: rightAlias })) {
          result.push(merged);
          matched = true;
        }
      }
      // LEFT/FULL JOIN: include unmatched left rows with NULLs for right columns
      if (!matched && (join.joinType === 'LEFT' || join.joinType === 'FULL')) {
        const merged = { ...lr };
        for (const key of Object.keys(rightRows[0] || {})) {
          merged[key] = null;
        }
        result.push(merged);
      }
    }

    return result;
  }

  /**
   * Recursively evaluate a WHERE/ON expression against a row.
   *
   * @param {object} row — The row object to evaluate against
   * @param {object} expr — Expression AST node
   * @param {object} aliasMap — Alias → table name mapping
   * @returns {boolean} Whether the expression evaluates to true
   */
  evaluateExpr(row, expr, aliasMap) {
    if (!expr) return true;

    switch (expr.type) {
      // Logical operators
      case 'and':
        return this.evaluateExpr(row, expr.left, aliasMap) &&
               this.evaluateExpr(row, expr.right, aliasMap);
      case 'or':
        return this.evaluateExpr(row, expr.left, aliasMap) ||
               this.evaluateExpr(row, expr.right, aliasMap);
      case 'not':
        return !this.evaluateExpr(row, expr.expr, aliasMap);

      // Comparison operators (=, !=, <, >, <=, >=)
      case 'compare': {
        const left = this.resolveValue(row, expr.left, aliasMap);
        const right = this.resolveValue(row, expr.right, aliasMap);
        return this.compare(left, right, expr.op);
      }

      // LIKE / ILIKE pattern matching
      case 'like':
      case 'ilike': {
        const left = String(this.resolveValue(row, expr.left, aliasMap) || '');
        const pattern = String(this.resolveValue(row, expr.right, aliasMap) || '');
        return this.matchLike(left, pattern, expr.type === 'ilike');
      }
      case 'not_like':
      case 'not_ilike': {
        const left = String(this.resolveValue(row, expr.left, aliasMap) || '');
        const pattern = String(this.resolveValue(row, expr.right, aliasMap) || '');
        return !this.matchLike(left, pattern, expr.type === 'not_ilike');
      }

      // NULL checks
      case 'is_null':
        return this.resolveValue(row, expr.expr, aliasMap) == null;
      case 'is_not_null':
        return this.resolveValue(row, expr.expr, aliasMap) != null;

      // IN / NOT IN — check membership in a value list
      case 'in': {
        const val = this.resolveValue(row, expr.expr, aliasMap);
        const vals = expr.values.map(v => this.resolveValue(row, v, aliasMap));
        return vals.some(v => this.compare(val, v, '='));
      }
      case 'not_in': {
        const val = this.resolveValue(row, expr.expr, aliasMap);
        const vals = expr.values.map(v => this.resolveValue(row, v, aliasMap));
        return !vals.some(v => this.compare(val, v, '='));
      }

      // BETWEEN low AND high (inclusive on both ends)
      case 'between': {
        const val = this.resolveValue(row, expr.expr, aliasMap);
        const low = this.resolveValue(row, expr.low, aliasMap);
        const high = this.resolveValue(row, expr.high, aliasMap);
        return this.compare(val, low, '>=') && this.compare(val, high, '<=');
      }

      default:
        return true;
    }
  }

  /**
   * Resolve a value expression to its concrete value for a given row.
   * @param {object} row — Row object
   * @param {object} expr — Value AST node (literal or column ref)
   * @param {object} aliasMap — Alias → table name mapping
   * @returns {*} The resolved value
   */
  resolveValue(row, expr, aliasMap) {
    if (!expr) return null;
    if (expr.type === 'literal') return expr.value;
    if (expr.type === 'ref') {
      const key = this.resolveColumnKey(expr.ref, aliasMap, row, true);
      return row[key];
    }
    return null;
  }

  /**
   * Compare two values using a SQL comparison operator.
   * Automatically coerces to numbers when both values are numeric.
   * Falls back to case-insensitive string comparison.
   *
   * @param {*} a — Left value
   * @param {*} b — Right value
   * @param {string} op — Operator: =, !=, <>, <, >, <=, >=
   * @returns {boolean}
   */
  compare(a, b, op) {
    // Numeric coercion — compare as numbers if both sides parse
    if (a != null && b != null) {
      const numA = Number(a), numB = Number(b);
      if (!isNaN(numA) && !isNaN(numB)) {
        a = numA;
        b = numB;
      } else {
        // Case-insensitive string comparison (PostgreSQL default for text)
        a = String(a).toLowerCase();
        b = String(b).toLowerCase();
      }
    }

    switch (op) {
      case '=':           return a == b;
      case '!=': case '<>': return a != b;
      case '<':           return a < b;
      case '>':           return a > b;
      case '<=':          return a <= b;
      case '>=':          return a >= b;
      default:            return false;
    }
  }

  /**
   * Evaluate a SQL LIKE/ILIKE pattern against a string.
   *
   * SQL LIKE wildcards:
   *   % — matches zero or more characters (→ regex .*)
   *   _ — matches exactly one character (→ regex .)
   *
   * @param {string} str — The string to test
   * @param {string} pattern — SQL LIKE pattern (e.g., '%database%')
   * @param {boolean} caseInsensitive — True for ILIKE
   * @returns {boolean} Whether the string matches the pattern
   */
  matchLike(str, pattern, caseInsensitive) {
    if (caseInsensitive) {
      str = str.toLowerCase();
      pattern = pattern.toLowerCase();
    }

    // Convert SQL LIKE pattern to a JavaScript regex:
    // 1. Escape all regex special characters (except % and _ which are SQL wildcards)
    // 2. Replace SQL % with regex .* (match anything)
    // 3. Replace SQL _ with regex . (match one character)
    const regex = pattern
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')  // Escape regex metacharacters
      .replace(/%/g, '.*')                       // SQL % → regex .*
      .replace(/_/g, '.');                       // SQL _ → regex .
    return new RegExp('^' + regex + '$').test(str);
  }
}


// ===========================================================================
//  SECTION 5: FORMATTER — psql-style ASCII table output
// ===========================================================================

/**
 * Renders query results in psql's tabular and expanded display formats.
 *
 * Display modes (controlled by \x):
 *   - auto (default): Uses tabular format when it fits the terminal width,
 *     switches to expanded (vertical) format when it would overflow.
 *   - on: Always use expanded format.
 *   - off: Always use tabular format (may require horizontal scrolling).
 *
 * Features:
 *   - Row grouping: Consecutive rows with identical leading columns are grouped
 *     to suppress visual noise (e.g., in JOIN results).
 *   - Word wrapping: Long values in expanded format wrap at word boundaries,
 *     with continuation lines aligned to the pipe separator.
 */
PSQL.format = {
  expanded: 'auto',  // 'auto' | true | false
  timing: false,     // Whether to show query execution time

  /**
   * Count how many leading columns match between two formatted row arrays.
   * Used for row grouping — if the first N columns are identical between
   * adjacent rows, those values can be displayed once.
   *
   * @param {string[]} fmtRowA — Formatted values of row A
   * @param {string[]} fmtRowB — Formatted values of row B
   * @param {number} maxCols — Maximum columns to compare
   * @returns {number} Number of matching leading columns
   */
  countMatchingPrefix(fmtRowA, fmtRowB, maxCols) {
    let count = 0;
    for (let i = 0; i < maxCols; i++) {
      if (fmtRowA[i] !== fmtRowB[i]) break;
      count++;
    }
    return count;
  },

  /**
   * Calculate the terminal width in monospace characters.
   * Uses the cached character width from terminal.js if available,
   * otherwise falls back to 8px as a reasonable default.
   *
   * @returns {number} Number of characters that fit on one line
   */
  getTerminalCols() {
    const body = document.querySelector('.terminal-body');
    if (!body) return 120;
    const charWidth = (typeof PSQL._getCharWidth === 'function' ? PSQL._getCharWidth() : null) || 8;
    const style = getComputedStyle(body);
    const padding = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
    return Math.floor((body.clientWidth - padding) / charWidth) - 1; // -1 for subpixel safety
  },

  /**
   * Format a query result as a psql-style ASCII table.
   * Decides between tabular and expanded format based on the \x setting
   * and terminal width.
   *
   * @param {object} result — Query result { type, columns, rows, rowCount } or { type: 'error', message }
   * @returns {{text: string, isExpanded: boolean}} Formatted output
   */
  table(result) {
    // Error results are passed through as-is
    if (result.type === 'error') return { text: result.message, isExpanded: false };

    // Empty result set
    if (!result.rows || result.rows.length === 0) {
      return { text: '(0 rows)', isExpanded: false };
    }

    // Force expanded format if \x is on
    if (this.expanded === true) return { text: this.expandedFormat(result), isExpanded: true };

    const cols = result.columns;
    const rows = result.rows;

    // Pre-compute string representations of all cell values
    const fmtRows = rows.map(row => row.map(v => this.formatValue(v)));

    // Calculate the minimum width for each column (max of header and all values)
    const widths = cols.map((col, i) => {
      let max = col.length;
      for (const fmtRow of fmtRows) {
        if (fmtRow[i].length > max) max = fmtRow[i].length;
      }
      return max;
    });

    // Auto-expand: switch to expanded format if table is wider than terminal
    if (this.expanded === 'auto') {
      const totalWidth = widths.reduce((sum, w) => sum + w + 3, 0) - 1; // +3 for " | " separators
      if (totalWidth > this.getTerminalCols()) {
        return { text: this.expandedFormat(result), isExpanded: true };
      }
    }

    // Build the separator line (e.g., "--------+----------+---------")
    const sep = widths.map(w => '-'.repeat(w + 2)).join('+');

    // Build the header row
    const header = cols.map((col, i) => {
      return ' ' + col.padEnd(widths[i]) + ' ';
    }).join('|');

    // Build data rows with visual grouping of repeated leading values
    let hasGrouping = false;
    const rowLines = fmtRows.map((fmtRow, rowIdx) => {
      // Count how many leading columns are identical to the previous row
      const matchCount = rowIdx > 0
        ? this.countMatchingPrefix(fmtRow, fmtRows[rowIdx - 1], cols.length)
        : 0;
      if (matchCount > 0) hasGrouping = true;

      return cols.map((_, i) => {
        if (i < matchCount) {
          // Suppress repeated leading values — show blank space instead
          return ' ' + ' '.repeat(widths[i]) + ' ';
        }
        // Right-align numbers, left-align everything else
        const isNum = typeof rows[rowIdx][i] === 'number';
        return ' ' + (isNum ? fmtRow[i].padStart(widths[i]) : fmtRow[i].padEnd(widths[i])) + ' ';
      }).join('|');
    });

    // Assemble the final table
    const parts = [header, sep, ...rowLines, `(${result.rowCount} ${result.rowCount === 1 ? 'row' : 'rows'})`];
    if (hasGrouping) parts.push('-- Repeated values suppressed for readability');
    return { text: parts.join('\n'), isExpanded: false };
  },

  /**
   * Format results in psql's expanded (vertical) display format.
   * Each row is displayed as a labeled record with one column per line.
   *
   * Includes row grouping: consecutive rows sharing the same leading column
   * values are grouped under a single "RECORDS X-Y" header. Shared values
   * appear once, varying values repeat for each row.
   *
   * @param {object} result — Query result { columns, rows }
   * @returns {string} Formatted expanded output
   */
  expandedFormat(result) {
    const cols = result.columns;
    const rows = result.rows;
    const maxColWidth = Math.max(...cols.map(c => c.length));
    const sepWidth = Math.max(maxColWidth + 4, 20);
    const sepDashes = '-'.repeat(sepWidth) + '+' + '-'.repeat(40);
    const blankCol = ' '.repeat(maxColWidth);
    const termCols = this.getTerminalCols();
    const valueWidth = termCols - maxColWidth - 3; // Space for "colname | "
    const lines = [];

    // Pre-compute formatted values
    const fmtRows = rows.map(row => row.map(v => this.formatValue(v)));

    // Group consecutive rows that share the same leading column values.
    // This makes JOIN output much more readable — shared columns (like company
    // name) appear once, while varying columns (like achievements) repeat.
    const groups = [];
    for (let r = 0; r < fmtRows.length; r++) {
      const fmtRow = fmtRows[r];
      const lastGroup = groups[groups.length - 1];

      // Try to extend the current group
      if (lastGroup && lastGroup.sharedCount > 0) {
        const matchCount = this.countMatchingPrefix(fmtRow, fmtRows[lastGroup.startIdx], lastGroup.sharedCount);
        if (matchCount === lastGroup.sharedCount) {
          lastGroup.rows.push(fmtRow);
          continue;
        }
      }

      // Determine how many leading columns this row shares with the next
      const sharedCount = r + 1 < fmtRows.length
        ? this.countMatchingPrefix(fmtRow, fmtRows[r + 1], cols.length - 1)
        : 0;

      groups.push({ rows: [fmtRow], sharedCount, startIdx: r });
    }

    let hasGrouping = false;

    for (const group of groups) {
      if (group.rows.length > 1 && group.sharedCount > 0) {
        // Grouped display — multiple rows sharing leading columns
        hasGrouping = true;
        const startNum = group.startIdx + 1;
        const endNum = group.startIdx + group.rows.length;
        lines.push(`-[ RECORDS ${startNum}-${endNum} ]` + sepDashes);

        // Show shared columns once
        for (let i = 0; i < group.sharedCount; i++) {
          this.pushWrapped(lines, cols[i], maxColWidth, blankCol, group.rows[0][i], valueWidth);
        }

        // Show varying columns for each row in the group
        for (let ri = 0; ri < group.rows.length; ri++) {
          const fmtRow = group.rows[ri];
          for (let i = group.sharedCount; i < cols.length; i++) {
            this.pushWrapped(lines, cols[i], maxColWidth, blankCol, fmtRow[i], valueWidth);
          }
        }
      } else {
        // Normal display — one record header per row
        for (let ri = 0; ri < group.rows.length; ri++) {
          const recordNum = group.startIdx + ri + 1;
          lines.push(`-[ RECORD ${recordNum} ]` + sepDashes);
          cols.forEach((col, i) => {
            this.pushWrapped(lines, col, maxColWidth, blankCol, group.rows[ri][i], valueWidth);
          });
        }
      }
    }

    if (lines.length === 0) return '(0 rows)';
    if (hasGrouping) lines.push('-- Repeated values grouped for readability');
    return lines.join('\n');
  },

  /**
   * Word-wrap a value in expanded format, maintaining pipe-aligned continuation lines.
   *
   * Output format:
   *   colname | first line of value
   *           | continuation line
   *           | more continuation
   *
   * @param {string[]} lines — Array to push formatted lines into
   * @param {string} colName — Column name (left-padded to maxColWidth)
   * @param {number} maxColWidth — Width to pad column names to
   * @param {string} blankCol — Pre-computed blank string of maxColWidth spaces
   * @param {string} value — The cell value to display
   * @param {number} maxWidth — Maximum characters per value line
   */
  pushWrapped(lines, colName, maxColWidth, blankCol, value, maxWidth) {
    if (maxWidth < 20) maxWidth = 20; // Floor for very narrow terminals

    const prefix = colName.padEnd(maxColWidth) + ' | ';
    const contPrefix = blankCol + ' | ';

    // Short values fit on one line
    if (value.length <= maxWidth) {
      lines.push(prefix + value);
      return;
    }

    // Word-wrap long values — break at spaces when possible
    let remaining = value;
    let first = true;
    while (remaining.length > 0) {
      let chunk;
      if (remaining.length <= maxWidth) {
        chunk = remaining;
        remaining = '';
      } else {
        // Find the last space within the allowed width
        let breakAt = remaining.lastIndexOf(' ', maxWidth);
        if (breakAt <= 0) breakAt = maxWidth; // No space found — hard break
        chunk = remaining.substring(0, breakAt);
        remaining = remaining.substring(breakAt).trimStart();
      }
      lines.push((first ? prefix : contPrefix) + chunk);
      first = false;
    }
  },

  /**
   * Format a cell value for display.
   * @param {*} val — The value to format
   * @returns {string} String representation (null/undefined → empty string)
   */
  formatValue(val) {
    if (val === null || val === undefined) return '';
    return String(val);
  }
};


// ===========================================================================
//  SECTION 6: META-COMMAND HANDLER
// ===========================================================================

/**
 * Handle psql backslash meta-commands.
 *
 * Supported commands:
 *   \dt           — List all tables in the schema
 *   \d [table]    — Describe a table's columns (or list tables if no argument)
 *   \x            — Cycle expanded display: auto → on → off → auto
 *   \timing       — Toggle query execution timing
 *   \conninfo     — Show (fake) connection information
 *   \q            — "Quit" (with a gentle joke)
 *   \?            — Show meta-command help
 *
 * @param {string} cmd — The full meta-command string (e.g., "\\d experience")
 * @returns {string} Formatted output text
 */
PSQL.handleMeta = function(cmd) {
  const parts = cmd.trim().split(/\s+/);
  const command = parts[0];

  switch (command) {
    // \dt — List of relations (psql-style table listing)
    case '\\dt': {
      const tables = Object.keys(PSQL.schema);
      const maxName = Math.max(...tables.map(t => t.length), 4);
      const header = ' ' + 'Schema'.padEnd(8) + '| ' + 'Name'.padEnd(maxName + 1) + '| ' + 'Type'.padEnd(7) + '| ' + 'Owner';
      const sep = '-'.repeat(9) + '+' + '-'.repeat(maxName + 2) + '+' + '-'.repeat(7) + '+' + '-'.repeat(10);
      const rows = tables.map(t => {
        return ' ' + 'public'.padEnd(8) + '| ' + t.padEnd(maxName + 1) + '| ' + 'table'.padEnd(7) + '| ' + 'stephen';
      });
      return '             List of relations\n' + header + '\n' + sep + '\n' + rows.join('\n') + `\n(${tables.length} rows)`;
    }

    // \d [table] — Describe table columns or list tables
    case '\\d': {
      const tableName = parts[1];
      if (!tableName) {
        return PSQL.handleMeta('\\dt'); // No argument → same as \dt
      }
      const table = PSQL.schema[tableName];
      if (!table) {
        return `Did not find any relation named "${tableName}".`;
      }
      const cols = table.columns;
      const maxName = Math.max(...cols.map(c => c.name.length), 6);
      const maxType = Math.max(...cols.map(c => c.type.length), 4);

      const header = '  ' + 'Column'.padEnd(maxName + 1) + '| ' + 'Type'.padEnd(maxType + 1) + '| ' + 'Nullable'.padEnd(10) + '| ' + 'Description';
      const sep = '-'.repeat(maxName + 3) + '+' + '-'.repeat(maxType + 2) + '+' + '-'.repeat(10) + '+' + '-'.repeat(40);
      const rows = cols.map(c => {
        const nullable = c.nullable ? 'yes' : 'not null';
        return '  ' + c.name.padEnd(maxName + 1) + '| ' + c.type.padEnd(maxType + 1) + '| ' + nullable.padEnd(10) + '| ' + (c.desc || '');
      });

      return `              Table "public.${tableName}"\n` + header + '\n' + sep + '\n' + rows.join('\n');
    }

    // \timing — Toggle query timing display
    case '\\timing':
      PSQL.format.timing = !PSQL.format.timing;
      return `Timing is ${PSQL.format.timing ? 'on' : 'off'}.`;

    // \x — Cycle expanded display mode: auto → on → off → auto
    case '\\x': {
      const cur = PSQL.format.expanded;
      if (cur === 'auto')    PSQL.format.expanded = true;
      else if (cur === true) PSQL.format.expanded = false;
      else                   PSQL.format.expanded = 'auto';
      const label = PSQL.format.expanded === 'auto' ? 'auto' : (PSQL.format.expanded ? 'on' : 'off');
      return `Expanded display is ${label}.`;
    }

    // \conninfo — Fake connection info (for the full psql experience)
    case '\\conninfo':
      return 'You are connected to database "stephen_brandon" as user "visitor" via SSL on host "resume.stephenbrandon.dev" (address "10.0.0.42") at port "5432".';

    // \q — "Quit" with a friendly message
    case '\\q':
    case '\\quit':
      return 'Leaving so soon? Connect with me: linkedin.com/in/stephen-brandon-a4225b7\n(You can\'t actually quit a website, but I appreciate the commitment to realism.)';

    // \? — Meta-command help
    case '\\?': {
      return [
        'Informational',
        '  \\d [TABLE]      describe table, or list tables if no argument',
        '  \\dt             list tables',
        '  \\conninfo       display connection info',
        '',
        'Formatting',
        '  \\x              toggle expanded output (on/off/auto)',
        '  \\timing         toggle timing of commands',
        '',
        'General',
        '  \\?              show this help',
        '  \\q              quit (sort of)',
        '  help             show query guide'
      ].join('\n');
    }

    default:
      return `Invalid command \\${command.substring(1)}. Try \\? for help.`;
  }
};


// ===========================================================================
//  SECTION 7: HELP TEXT
// ===========================================================================

/**
 * Generate the interactive help text shown when users type "help".
 * Query examples are wrapped in ANSI cyan escape codes (\x1b[36m...\x1b[0m)
 * which the terminal renderer converts to clickable query links.
 *
 * @returns {string} Help text with ANSI color codes
 */
PSQL.helpText = function() {
  return [
    '\x1b[1m=== Welcome to Stephen Brandon\'s Interactive Resume ===\x1b[0m',
    '',
    'Try these queries to explore:',
    '',
    '  \x1b[36mSELECT * FROM about;\x1b[0m                         -- Who am I?',
    '  \x1b[36mSELECT * FROM experience;\x1b[0m                    -- Work history',
    '  \x1b[36mSELECT * FROM skills;\x1b[0m                        -- Technical skills',
    '  \x1b[36mSELECT * FROM certifications;\x1b[0m                -- Certs',
    '  \x1b[36mSELECT * FROM education;\x1b[0m                     -- Education',
    '  \x1b[36mSELECT * FROM publications;\x1b[0m                  -- Published works',
    '  \x1b[36mSELECT * FROM projects;\x1b[0m                      -- Side projects',
    '',
    'Advanced queries:',
    '',
    '  \x1b[36mSELECT * FROM experience WHERE company = \'Brex\';\x1b[0m',
    '  \x1b[36mSELECT * FROM skills WHERE category = \'databases\';\x1b[0m',
    '  \x1b[36mSELECT e.company, a.description',
    '    FROM experience e',
    '    JOIN achievements a ON e.id = a.experience_id',
    '    WHERE e.company = \'Brex\';\x1b[0m',
    '  \x1b[36mSELECT category, COUNT(*) AS count',
    '    FROM skills GROUP BY category;\x1b[0m',
    '',
    'PostgreSQL meta-commands:',
    '',
    '  \\dt          List all tables',
    '  \\d <table>   Describe a table\'s columns',
    '  \\x           Toggle expanded display',
    '  \\timing      Toggle query timing',
    '  \\conninfo    Show connection info',
    '  \\?           List all meta-commands',
    '',
    'Press \x1b[1mTab\x1b[0m for autocomplete. Use \x1b[1mUp/Down\x1b[0m for command history.'
  ].join('\n');
};


// ===========================================================================
//  SECTION 8: MAIN ENTRY POINT
// ===========================================================================

/**
 * Main SQL execution dispatcher — the single entry point called by terminal.js.
 *
 * Routes input to the appropriate handler:
 *   - Meta-commands (\dt, \d, \x, etc.) → PSQL.handleMeta()
 *   - "help" → PSQL.helpText()
 *   - "quit"/"exit" → friendly quit message
 *   - SQL queries → tokenize → parse → execute → format
 *
 * @param {string} sql — Raw user input (may include semicolons)
 * @returns {{output: string, isExpanded?: boolean}|null} Formatted output, or null for empty input
 */
PSQL.execute = function(sql) {
  const trimmed = sql.trim().replace(/;+$/, '').trim();

  if (!trimmed) return null;

  // Meta-commands start with backslash
  if (trimmed.startsWith('\\')) {
    return { output: PSQL.handleMeta(trimmed) };
  }

  // Help command
  if (trimmed.toLowerCase() === 'help') {
    return { output: PSQL.helpText() };
  }

  // Quit / exit aliases
  if (trimmed.toLowerCase() === 'quit' || trimmed.toLowerCase() === 'exit') {
    return { output: PSQL.handleMeta('\\q') };
  }

  // SQL execution pipeline: tokenize → parse → execute → format
  const startTime = performance.now();

  try {
    const tokens = tokenize(trimmed);
    const parser = new Parser(tokens);
    const ast = parser.parseQuery();
    const executor = new Executor(PSQL.schema);
    const result = executor.execute(ast);
    const elapsed = performance.now() - startTime;

    const formatted = PSQL.format.table(result);
    let output = formatted.text;
    const isExpanded = formatted.isExpanded;

    // Append timing info if \timing is on
    if (PSQL.format.timing) {
      output += `\nTime: ${elapsed.toFixed(3)} ms`;
    }

    return { output, isExpanded };
  } catch (e) {
    return { output: `ERROR:  ${e.message}\nHINT:  Type "help" for query examples.` };
  }
};
