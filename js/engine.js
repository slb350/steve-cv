/**
 * SQL parser, executor, and formatter for the interactive resume.
 * Handles a useful subset of PostgreSQL: SELECT, WHERE, JOIN, ORDER BY,
 * GROUP BY, LIMIT, DISTINCT, COUNT/MIN/MAX, plus psql meta-commands.
 */
window.PSQL = window.PSQL || {};

// ---------------------------------------------------------------------------
// Keywords
// ---------------------------------------------------------------------------
const SQL_KEYWORDS = new Set([
  'SELECT','FROM','WHERE','JOIN','LEFT','RIGHT','INNER','OUTER','FULL',
  'CROSS','ON','AND','OR','NOT','IN','LIKE','ILIKE','IS','NULL','AS',
  'ORDER','BY','ASC','DESC','LIMIT','OFFSET','DISTINCT','GROUP','HAVING',
  'COUNT','SUM','AVG','MIN','MAX','BETWEEN','TRUE','FALSE','CASE','WHEN',
  'THEN','ELSE','END','INSERT','UPDATE','DELETE','DROP','CREATE','ALTER',
  'GRANT','REVOKE','TRUNCATE','SET','INTO','VALUES','TABLE','INDEX','VIEW',
  'ALL','EXISTS','UNION','WITH','RECURSIVE','RETURNING','NATURAL','USING',
  'UPPER','LOWER','LENGTH','SUBSTRING','CONCAT','COALESCE','NULLIF'
]);

const WRITE_KEYWORDS = new Set([
  'INSERT','UPDATE','DELETE','DROP','CREATE','ALTER','GRANT','REVOKE','TRUNCATE'
]);

// ---------------------------------------------------------------------------
// Tokenizer
// ---------------------------------------------------------------------------
function tokenize(sql) {
  const tokens = [];
  let i = 0;
  const len = sql.length;

  while (i < len) {
    // whitespace
    if (/\s/.test(sql[i])) { i++; continue; }

    // single-line comment --
    if (sql[i] === '-' && sql[i + 1] === '-') {
      while (i < len && sql[i] !== '\n') i++;
      continue;
    }

    // string literal
    if (sql[i] === "'") {
      let j = i + 1;
      let val = '';
      while (j < len) {
        if (sql[j] === "'" && sql[j + 1] === "'") {
          val += "'";
          j += 2;
        } else if (sql[j] === "'") {
          break;
        } else {
          val += sql[j];
          j++;
        }
      }
      tokens.push({ type: 'string', value: val });
      i = j + 1;
      continue;
    }

    // number
    if (/\d/.test(sql[i]) || (sql[i] === '.' && /\d/.test(sql[i + 1]))) {
      let j = i;
      while (j < len && /[\d.]/.test(sql[j])) j++;
      tokens.push({ type: 'number', value: parseFloat(sql.substring(i, j)) });
      i = j;
      continue;
    }

    // two-char operators
    const two = sql.substring(i, i + 2);
    if (two === '<>' || two === '!=' || two === '<=' || two === '>=' || two === '||') {
      tokens.push({ type: 'op', value: two });
      i += 2;
      continue;
    }

    // star (must come before operators since * could match both)
    if (sql[i] === '*') {
      tokens.push({ type: 'star', value: '*' });
      i++;
      continue;
    }

    // single-char operators
    if ('=<>+-/'.includes(sql[i])) {
      tokens.push({ type: 'op', value: sql[i] });
      i++;
      continue;
    }

    // punctuation
    if (sql[i] === '(') { tokens.push({ type: 'lparen', value: '(' }); i++; continue; }
    if (sql[i] === ')') { tokens.push({ type: 'rparen', value: ')' }); i++; continue; }
    if (sql[i] === ',') { tokens.push({ type: 'comma', value: ',' }); i++; continue; }
    if (sql[i] === ';') { tokens.push({ type: 'semicolon', value: ';' }); i++; continue; }
    if (sql[i] === '.') { tokens.push({ type: 'dot', value: '.' }); i++; continue; }

    // identifiers and keywords
    if (/[a-zA-Z_]/.test(sql[i])) {
      let j = i;
      while (j < len && /[a-zA-Z0-9_]/.test(sql[j])) j++;
      const word = sql.substring(i, j);
      const upper = word.toUpperCase();
      if (SQL_KEYWORDS.has(upper)) {
        tokens.push({ type: 'keyword', value: upper, raw: word });
      } else {
        tokens.push({ type: 'ident', value: word.toLowerCase(), raw: word });
      }
      i = j;
      continue;
    }

    // skip unknown
    i++;
  }

  return tokens;
}

// ---------------------------------------------------------------------------
// Parser — recursive descent
// ---------------------------------------------------------------------------
class Parser {
  constructor(tokens) {
    this.tokens = tokens;
    this.pos = 0;
  }

  peek(offset) {
    return this.tokens[this.pos + (offset || 0)] || null;
  }

  advance() {
    return this.tokens[this.pos++];
  }

  match(type, value) {
    const tok = this.peek();
    if (tok && tok.type === type && (!value || tok.value === value)) {
      return this.advance();
    }
    return null;
  }

  expect(type, value) {
    const tok = this.match(type, value);
    if (!tok) {
      const got = this.peek();
      const gotStr = got ? `${got.type} '${got.value}'` : 'end of input';
      throw new Error(`Expected ${type}${value ? ` '${value}'` : ''}, got ${gotStr}`);
    }
    return tok;
  }

  isAtEnd() {
    return this.pos >= this.tokens.length || (this.peek() && this.peek().type === 'semicolon');
  }

  // Check if next token matches without consuming
  check(type, value) {
    const tok = this.peek();
    return tok && tok.type === type && (!value || tok.value === value);
  }

  // ---- Top-level ----
  parseQuery() {
    const tok = this.peek();
    if (!tok) throw new Error('Empty query');

    if (tok.type === 'keyword' && WRITE_KEYWORDS.has(tok.value)) {
      return this.parseWriteAttempt();
    }

    if (tok.type === 'keyword' && tok.value === 'SELECT') {
      return this.parseSelect();
    }

    throw new Error(`Unsupported statement: ${tok.value || tok.type}. Try SELECT queries.`);
  }

  parseWriteAttempt() {
    const keyword = this.advance().value;
    // Consume all remaining tokens
    while (!this.isAtEnd()) this.advance();
    return { type: 'WRITE_ATTEMPT', keyword };
  }

  // ---- SELECT ----
  parseSelect() {
    this.expect('keyword', 'SELECT');

    const distinct = !!this.match('keyword', 'DISTINCT');
    const columns = this.parseSelectColumns();

    this.expect('keyword', 'FROM');
    const from = this.parseTableRef();

    const joins = [];
    while (this.check('keyword', 'JOIN') || this.check('keyword', 'LEFT') ||
           this.check('keyword', 'INNER') || this.check('keyword', 'RIGHT') ||
           this.check('keyword', 'FULL') || this.check('keyword', 'CROSS') ||
           this.check('keyword', 'NATURAL')) {
      joins.push(this.parseJoin());
    }

    let where = null;
    if (this.match('keyword', 'WHERE')) {
      where = this.parseOrExpr();
    }

    let groupBy = null;
    if (this.match('keyword', 'GROUP')) {
      this.expect('keyword', 'BY');
      groupBy = this.parseIdentList();
    }

    let having = null;
    if (this.match('keyword', 'HAVING')) {
      having = this.parseOrExpr();
    }

    let orderBy = null;
    if (this.match('keyword', 'ORDER')) {
      this.expect('keyword', 'BY');
      orderBy = this.parseOrderByList();
    }

    let limit = null;
    if (this.match('keyword', 'LIMIT')) {
      const tok = this.advance();
      limit = tok.value;
    }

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

  // ---- SELECT columns ----
  parseSelectColumns() {
    const cols = [];
    cols.push(this.parseSelectColumn());
    while (this.match('comma')) {
      cols.push(this.parseSelectColumn());
    }
    return cols;
  }

  parseSelectColumn() {
    // COUNT(*), COUNT(col), MIN(col), MAX(col), etc.
    if (this.check('keyword') && ['COUNT', 'SUM', 'AVG', 'MIN', 'MAX', 'UPPER', 'LOWER', 'LENGTH', 'COALESCE'].includes(this.peek().value)) {
      const func = this.advance().value;
      this.expect('lparen');

      let arg;
      let argDistinct = false;
      if (func === 'COUNT' && this.match('star')) {
        arg = '*';
      } else {
        if (func === 'COUNT' && this.match('keyword', 'DISTINCT')) {
          argDistinct = true;
        }
        arg = this.parseColumnRef();
      }
      this.expect('rparen');

      let alias = null;
      if (this.match('keyword', 'AS')) {
        const tok = this.advance();
        alias = tok.raw || tok.value;
      } else if (this.check('ident') && !this.check('keyword', 'FROM')) {
        alias = this.advance().value;
      }

      return { type: 'aggregate', func, arg, argDistinct, alias };
    }

    // *
    if (this.match('star')) {
      return { type: 'star' };
    }

    // column reference (possibly table.column)
    const col = this.parseColumnRef();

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

  parseColumnRef() {
    const first = this.advance();
    if (this.match('dot')) {
      const second = this.advance();
      return { table: first.value, column: second.value };
    }
    return { table: null, column: first.value };
  }

  // ---- FROM table ----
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

  // ---- JOIN ----
  parseJoin() {
    let joinType = 'INNER';
    if (this.match('keyword', 'LEFT')) {
      joinType = 'LEFT';
      this.match('keyword', 'OUTER');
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

    let on = null;
    if (joinType !== 'CROSS' && joinType !== 'NATURAL') {
      this.expect('keyword', 'ON');
      on = this.parseOrExpr();
    }

    return { joinType, table, on };
  }

  // ---- WHERE / condition expressions ----
  parseOrExpr() {
    let left = this.parseAndExpr();
    while (this.match('keyword', 'OR')) {
      const right = this.parseAndExpr();
      left = { type: 'or', left, right };
    }
    return left;
  }

  parseAndExpr() {
    let left = this.parseComparison();
    while (this.match('keyword', 'AND')) {
      const right = this.parseComparison();
      left = { type: 'and', left, right };
    }
    return left;
  }

  parseComparison() {
    // NOT
    if (this.match('keyword', 'NOT')) {
      return { type: 'not', expr: this.parseComparison() };
    }

    // Parenthesized expression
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

    // [NOT] IN (...)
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

    // [NOT] LIKE / ILIKE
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

    // BETWEEN
    if (this.match('keyword', 'BETWEEN')) {
      const low = this.parseValue();
      this.expect('keyword', 'AND');
      const high = this.parseValue();
      return { type: 'between', expr: left, low, high };
    }

    // comparison operators
    if (this.check('op')) {
      const op = this.advance().value;
      const right = this.parseValue();
      return { type: 'compare', op, left, right };
    }

    return left;
  }

  parseValue() {
    // Aggregate function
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

    if (this.check('string')) return { type: 'literal', value: this.advance().value };
    if (this.check('number')) return { type: 'literal', value: this.advance().value };
    if (this.match('keyword', 'TRUE')) return { type: 'literal', value: true };
    if (this.match('keyword', 'FALSE')) return { type: 'literal', value: false };
    if (this.match('keyword', 'NULL')) return { type: 'literal', value: null };

    // column ref
    if (this.check('ident') || this.check('keyword')) {
      return { type: 'ref', ref: this.parseColumnRef() };
    }

    const tok = this.peek();
    throw new Error(`Unexpected token: ${tok ? tok.value : 'end of input'}`);
  }

  parseValueList() {
    const values = [];
    values.push(this.parseValue());
    while (this.match('comma')) {
      values.push(this.parseValue());
    }
    return values;
  }

  // ---- Identifier list (for GROUP BY) ----
  parseIdentList() {
    const list = [];
    list.push(this.parseColumnRef());
    while (this.match('comma')) {
      list.push(this.parseColumnRef());
    }
    return list;
  }

  // ---- ORDER BY ----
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

// ---------------------------------------------------------------------------
// Executor
// ---------------------------------------------------------------------------
class ColumnError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ColumnError';
  }
}

class Executor {
  constructor(schema) {
    this.schema = schema;
  }

  execute(ast) {
    if (ast.type === 'WRITE_ATTEMPT') {
      return this.handleWriteAttempt(ast.keyword);
    }
    if (ast.type === 'SELECT') {
      return this.executeSelect(ast);
    }
    throw new Error('Unsupported query type');
  }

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
    return { type: 'error', message: messages[keyword] || 'ERROR:  permission denied for read-only database' };
  }

  executeSelect(ast) {
    try {
      return this._executeSelect(ast);
    } catch (e) {
      if (e instanceof ColumnError) {
        return { type: 'error', message: e.message };
      }
      throw e;
    }
  }

  _executeSelect(ast) {
    const aliasMap = {};  // alias -> table name
    const tableColumns = {};  // table name -> column defs

    // Resolve FROM table
    const fromTable = this.resolveTable(ast.from.name);
    if (!fromTable) {
      return { type: 'error', message: `ERROR:  relation "${ast.from.name}" does not exist\nHINT:  Try \\dt to see available tables.` };
    }
    const fromAlias = ast.from.alias || ast.from.name;
    aliasMap[fromAlias] = ast.from.name;
    tableColumns[ast.from.name] = fromTable.columns;

    // Build initial rows as objects with alias-prefixed keys
    let rows = fromTable.rows.map(row => {
      const obj = {};
      fromTable.columns.forEach((col, i) => {
        obj[`${fromAlias}.${col.name}`] = row[i];
        // Also store without alias for simple queries
        if (!ast.joins.length) {
          obj[col.name] = row[i];
        }
      });
      return obj;
    });

    // Apply JOINs
    for (const join of ast.joins) {
      const joinTable = this.resolveTable(join.table.name);
      if (!joinTable) {
        return { type: 'error', message: `ERROR:  relation "${join.table.name}" does not exist` };
      }
      const joinAlias = join.table.alias || join.table.name;
      aliasMap[joinAlias] = join.table.name;
      tableColumns[join.table.name] = joinTable.columns;

      const joinRows = joinTable.rows.map(row => {
        const obj = {};
        joinTable.columns.forEach((col, i) => {
          obj[`${joinAlias}.${col.name}`] = row[i];
        });
        return obj;
      });

      rows = this.applyJoin(rows, joinRows, join, fromAlias, joinAlias);
    }

    // Apply WHERE
    if (ast.where) {
      rows = rows.filter(row => this.evaluateExpr(row, ast.where, aliasMap));
    }

    // Determine output columns
    let outputColumns;
    let hasAggregates = ast.columns.some(c => c.type === 'aggregate');

    if (ast.groupBy || hasAggregates) {
      return this.executeGroupBy(rows, ast, aliasMap, tableColumns);
    }

    // Apply SELECT projection
    if (ast.columns.length === 1 && ast.columns[0].type === 'star') {
      // SELECT * — use all columns
      if (ast.joins.length > 0) {
        outputColumns = [];
        // Add from table columns
        const ft = this.schema[aliasMap[fromAlias]];
        for (const col of ft.columns) {
          outputColumns.push({ name: `${fromAlias}.${col.name}`, key: `${fromAlias}.${col.name}` });
        }
        // Add join table columns
        for (const join of ast.joins) {
          const ja = join.table.alias || join.table.name;
          const jt = this.schema[aliasMap[ja]];
          for (const col of jt.columns) {
            outputColumns.push({ name: `${ja}.${col.name}`, key: `${ja}.${col.name}` });
          }
        }
      } else {
        outputColumns = fromTable.columns.map(c => ({ name: c.name, key: c.name }));
      }
    } else {
      outputColumns = ast.columns.map(col => {
        if (col.type === 'star') {
          return null; // handled above
        }
        const ref = col.ref;
        const key = this.resolveColumnKey(ref, aliasMap, rows[0], ast.joins.length > 0);
        const displayName = col.alias || (ref.table ? `${ref.table}.${ref.column}` : ref.column);
        return { name: displayName, key };
      }).filter(Boolean);
    }

    // Project rows to output columns
    let resultRows = rows.map(row => {
      return outputColumns.map(col => {
        const val = row[col.key];
        return val === undefined ? null : val;
      });
    });

    // Apply DISTINCT
    if (ast.distinct) {
      const seen = new Set();
      resultRows = resultRows.filter(row => {
        const key = JSON.stringify(row);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    }

    // Apply ORDER BY
    if (ast.orderBy) {
      const colNames = outputColumns.map(c => c.name);
      resultRows.sort((a, b) => {
        for (const ord of ast.orderBy) {
          const colName = ord.ref.table ? `${ord.ref.table}.${ord.ref.column}` : ord.ref.column;
          let idx = colNames.indexOf(colName);
          if (idx === -1) {
            // Try without alias prefix
            idx = colNames.findIndex(n => n === ord.ref.column || n.endsWith('.' + ord.ref.column));
          }
          if (idx === -1) continue;
          let valA = a[idx], valB = b[idx];
          // Try numeric comparison
          const numA = Number(valA), numB = Number(valB);
          if (!isNaN(numA) && !isNaN(numB)) {
            valA = numA; valB = numB;
          }
          if (valA == null && valB == null) continue;
          if (valA == null) return ord.dir === 'ASC' ? 1 : -1;
          if (valB == null) return ord.dir === 'ASC' ? -1 : 1;
          if (valA < valB) return ord.dir === 'ASC' ? -1 : 1;
          if (valA > valB) return ord.dir === 'ASC' ? 1 : -1;
        }
        return 0;
      });
    }

    // Apply LIMIT and OFFSET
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

  executeGroupBy(rows, ast, aliasMap, tableColumns) {
    const groups = new Map();

    if (ast.groupBy) {
      for (const row of rows) {
        const groupKey = ast.groupBy.map(ref => {
          const key = this.resolveColumnKey(ref, aliasMap, row, ast.joins.length > 0);
          return String(row[key]);
        }).join('|||');
        if (!groups.has(groupKey)) groups.set(groupKey, []);
        groups.get(groupKey).push(row);
      }
    } else {
      // No GROUP BY but has aggregates — whole result is one group
      groups.set('__all__', rows);
    }

    const outputColumns = [];
    const resultRows = [];

    // Determine output columns from SELECT list
    for (const col of ast.columns) {
      if (col.type === 'aggregate') {
        outputColumns.push({ name: col.alias || `${col.func.toLowerCase()}`, type: 'agg', col });
      } else if (col.type === 'column') {
        const name = col.alias || (col.ref.table ? `${col.ref.table}.${col.ref.column}` : col.ref.column);
        outputColumns.push({ name, type: 'ref', col });
      }
    }

    for (const [, groupRows] of groups) {
      const resultRow = [];
      const sampleRow = groupRows[0];

      for (const outCol of outputColumns) {
        if (outCol.type === 'agg') {
          const agg = outCol.col;
          if (agg.func === 'COUNT') {
            if (agg.arg === '*') {
              resultRow.push(groupRows.length);
            } else {
              const key = this.resolveColumnKey(agg.arg, aliasMap, sampleRow, ast.joins.length > 0);
              if (agg.argDistinct) {
                const vals = new Set(groupRows.map(r => r[key]).filter(v => v != null));
                resultRow.push(vals.size);
              } else {
                resultRow.push(groupRows.filter(r => r[key] != null).length);
              }
            }
          } else if (agg.func === 'MIN' || agg.func === 'MAX') {
            const key = this.resolveColumnKey(agg.arg, aliasMap, sampleRow, ast.joins.length > 0);
            const vals = groupRows.map(r => r[key]).filter(v => v != null);
            if (vals.length === 0) {
              resultRow.push(null);
            } else {
              resultRow.push(agg.func === 'MIN' ? Math.min(...vals.map(Number).filter(n => !isNaN(n))) || vals.sort()[0] : Math.max(...vals.map(Number).filter(n => !isNaN(n))) || vals.sort().pop());
            }
          } else if (agg.func === 'SUM' || agg.func === 'AVG') {
            const key = this.resolveColumnKey(agg.arg, aliasMap, sampleRow, ast.joins.length > 0);
            const vals = groupRows.map(r => Number(r[key])).filter(n => !isNaN(n));
            if (agg.func === 'SUM') {
              resultRow.push(vals.reduce((a, b) => a + b, 0));
            } else {
              resultRow.push(vals.length ? (vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(1) : null);
            }
          }
        } else {
          const ref = outCol.col.ref;
          const key = this.resolveColumnKey(ref, aliasMap, sampleRow, ast.joins.length > 0);
          resultRow.push(sampleRow[key]);
        }
      }

      resultRows.push(resultRow);
    }

    // Apply ORDER BY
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

  resolveTable(name) {
    return this.schema[name] || null;
  }

  resolveColumnKey(ref, aliasMap, sampleRow, hasJoins) {
    if (!sampleRow) return ref.column;

    if (ref.table) {
      // Explicit table ref: try alias.column
      const key = `${ref.table}.${ref.column}`;
      if (key in sampleRow) return key;
      // Maybe alias maps to a different table name — try resolved_table.column
      if (aliasMap[ref.table]) {
        const key2 = `${aliasMap[ref.table]}.${ref.column}`;
        if (key2 in sampleRow) return key2;
      }
      throw new ColumnError(`ERROR:  column "${ref.table}.${ref.column}" does not exist`);
    }

    // No table prefix — try bare column first
    if (ref.column in sampleRow) return ref.column;

    // Search prefixed keys (alias.column)
    const matches = Object.keys(sampleRow).filter(k => k.endsWith('.' + ref.column));
    if (matches.length === 1) return matches[0];
    if (matches.length > 1) {
      throw new ColumnError(`ERROR:  column reference "${ref.column}" is ambiguous`);
    }

    throw new ColumnError(`ERROR:  column "${ref.column}" does not exist`);
  }

  applyJoin(leftRows, rightRows, join, leftAlias, rightAlias) {
    const result = [];

    if (join.joinType === 'CROSS') {
      for (const lr of leftRows) {
        for (const rr of rightRows) {
          result.push({ ...lr, ...rr });
        }
      }
      return result;
    }

    for (const lr of leftRows) {
      let matched = false;
      for (const rr of rightRows) {
        const merged = { ...lr, ...rr };
        if (this.evaluateExpr(merged, join.on, { [leftAlias]: leftAlias, [rightAlias]: rightAlias })) {
          result.push(merged);
          matched = true;
        }
      }
      if (!matched && (join.joinType === 'LEFT' || join.joinType === 'FULL')) {
        const merged = { ...lr };
        // Add null values for right-side columns
        for (const key of Object.keys(rightRows[0] || {})) {
          merged[key] = null;
        }
        result.push(merged);
      }
    }

    return result;
  }

  evaluateExpr(row, expr, aliasMap) {
    if (!expr) return true;

    switch (expr.type) {
      case 'and':
        return this.evaluateExpr(row, expr.left, aliasMap) && this.evaluateExpr(row, expr.right, aliasMap);
      case 'or':
        return this.evaluateExpr(row, expr.left, aliasMap) || this.evaluateExpr(row, expr.right, aliasMap);
      case 'not':
        return !this.evaluateExpr(row, expr.expr, aliasMap);

      case 'compare': {
        const left = this.resolveValue(row, expr.left, aliasMap);
        const right = this.resolveValue(row, expr.right, aliasMap);
        return this.compare(left, right, expr.op);
      }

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

      case 'is_null':
        return this.resolveValue(row, expr.expr, aliasMap) == null;
      case 'is_not_null':
        return this.resolveValue(row, expr.expr, aliasMap) != null;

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

  resolveValue(row, expr, aliasMap) {
    if (!expr) return null;
    if (expr.type === 'literal') return expr.value;
    if (expr.type === 'ref') {
      const key = this.resolveColumnKey(expr.ref, aliasMap, row, true);
      return row[key];
    }
    return null;
  }

  compare(a, b, op) {
    // Coerce for numeric comparison
    if (a != null && b != null) {
      const numA = Number(a), numB = Number(b);
      if (!isNaN(numA) && !isNaN(numB)) {
        a = numA; b = numB;
      } else {
        a = String(a).toLowerCase();
        b = String(b).toLowerCase();
      }
    }

    switch (op) {
      case '=':  return a == b;
      case '!=': case '<>': return a != b;
      case '<':  return a < b;
      case '>':  return a > b;
      case '<=': return a <= b;
      case '>=': return a >= b;
      default: return false;
    }
  }

  matchLike(str, pattern, caseInsensitive) {
    if (caseInsensitive) {
      str = str.toLowerCase();
      pattern = pattern.toLowerCase();
    }
    // Convert SQL LIKE pattern to regex
    const regex = pattern
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')  // escape regex chars
      .replace(/\\%/g, '.*')   // % -> .*
      .replace(/%/g, '.*')     // unescaped %
      .replace(/_/g, '.');     // _ -> .
    return new RegExp('^' + regex + '$').test(str);
  }
}

// ---------------------------------------------------------------------------
// Formatter — psql-style ASCII table output
// ---------------------------------------------------------------------------
PSQL.format = {
  expanded: 'auto',   // false | true | 'auto'
  timing: false,

  // Count how many leading columns match between two formatted rows
  countMatchingPrefix(fmtRowA, fmtRowB, maxCols) {
    let count = 0;
    for (let i = 0; i < maxCols; i++) {
      if (fmtRowA[i] !== fmtRowB[i]) break;
      count++;
    }
    return count;
  },

  // Terminal column count — uses cached char width from terminal.js if available
  getTerminalCols() {
    const body = document.querySelector('.terminal-body');
    if (!body) return 120;
    const charWidth = (typeof PSQL._getCharWidth === 'function' ? PSQL._getCharWidth() : null) || 8;
    const style = getComputedStyle(body);
    const padding = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
    return Math.floor((body.clientWidth - padding) / charWidth) - 1;  // -1 for subpixel safety
  },

  table(result) {
    if (result.type === 'error') return { text: result.message, isExpanded: false };
    if (!result.rows || result.rows.length === 0) {
      return { text: '(0 rows)', isExpanded: false };
    }

    if (this.expanded === true) return { text: this.expandedFormat(result), isExpanded: true };

    const cols = result.columns;
    const rows = result.rows;

    // Pre-compute formatted values once
    const fmtRows = rows.map(row => row.map(v => this.formatValue(v)));

    // Calculate column widths
    const widths = cols.map((col, i) => {
      let max = col.length;
      for (const fmtRow of fmtRows) {
        if (fmtRow[i].length > max) max = fmtRow[i].length;
      }
      return max;
    });

    // Auto-expand: if the table is wider than the terminal, use expanded format
    if (this.expanded === 'auto') {
      const totalWidth = widths.reduce((sum, w) => sum + w + 3, 0) - 1;
      if (totalWidth > this.getTerminalCols()) {
        return { text: this.expandedFormat(result), isExpanded: true };
      }
    }

    // Build separator
    const sep = widths.map(w => '-'.repeat(w + 2)).join('+');

    // Build header
    const header = cols.map((col, i) => {
      return ' ' + col.padEnd(widths[i]) + ' ';
    }).join('|');

    // Build rows — suppress repeated leading column values for readability
    let hasGrouping = false;
    const rowLines = fmtRows.map((fmtRow, rowIdx) => {
      // Find how many leading columns match the previous row
      const matchCount = rowIdx > 0
        ? this.countMatchingPrefix(fmtRow, fmtRows[rowIdx - 1], cols.length)
        : 0;
      if (matchCount > 0) hasGrouping = true;

      return cols.map((_, i) => {
        if (i < matchCount) {
          return ' ' + ' '.repeat(widths[i]) + ' ';
        }
        const isNum = typeof rows[rowIdx][i] === 'number';
        return ' ' + (isNum ? fmtRow[i].padStart(widths[i]) : fmtRow[i].padEnd(widths[i])) + ' ';
      }).join('|');
    });

    const parts = [header, sep, ...rowLines, `(${result.rowCount} ${result.rowCount === 1 ? 'row' : 'rows'})`];
    if (hasGrouping) parts.push('-- Repeated values suppressed for readability');
    return { text: parts.join('\n'), isExpanded: false };
  },

  expandedFormat(result) {
    const cols = result.columns;
    const rows = result.rows;
    const maxColWidth = Math.max(...cols.map(c => c.length));
    const sepWidth = Math.max(maxColWidth + 4, 20);
    const sepDashes = '-'.repeat(sepWidth) + '+' + '-'.repeat(40);
    const blankCol = ' '.repeat(maxColWidth);
    const termCols = this.getTerminalCols();
    const valueWidth = termCols - maxColWidth - 3;  // space for "colname | "
    const lines = [];

    // Pre-compute formatted values once
    const fmtRows = rows.map(row => row.map(v => this.formatValue(v)));

    // Group consecutive rows that share the same leading column values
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

      // Determine shared prefix with the next row (for starting a new group)
      const sharedCount = r + 1 < fmtRows.length
        ? this.countMatchingPrefix(fmtRow, fmtRows[r + 1], cols.length - 1)
        : 0;

      groups.push({ rows: [fmtRow], sharedCount, startIdx: r });
    }

    let hasGrouping = false;

    for (const group of groups) {
      if (group.rows.length > 1 && group.sharedCount > 0) {
        // Grouped display
        hasGrouping = true;
        const startNum = group.startIdx + 1;
        const endNum = group.startIdx + group.rows.length;
        lines.push(`-[ RECORDS ${startNum}-${endNum} ]` + sepDashes);

        // Show shared columns once
        for (let i = 0; i < group.sharedCount; i++) {
          this.pushWrapped(lines, cols[i], maxColWidth, blankCol, group.rows[0][i], valueWidth);
        }

        // Show varying columns for each row — always show column name per entry
        for (let ri = 0; ri < group.rows.length; ri++) {
          const fmtRow = group.rows[ri];
          for (let i = group.sharedCount; i < cols.length; i++) {
            this.pushWrapped(lines, cols[i], maxColWidth, blankCol, fmtRow[i], valueWidth);
          }
        }
      } else {
        // Normal display — one record per row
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

  // Word-wrap a value so every line starts with "colname | " or "        | "
  pushWrapped(lines, colName, maxColWidth, blankCol, value, maxWidth) {
    if (maxWidth < 20) maxWidth = 20;  // floor for very narrow terminals
    const prefix = colName.padEnd(maxColWidth) + ' | ';
    const contPrefix = blankCol + ' | ';

    if (value.length <= maxWidth) {
      lines.push(prefix + value);
      return;
    }

    // Word-wrap: break on spaces
    let remaining = value;
    let first = true;
    while (remaining.length > 0) {
      let chunk;
      if (remaining.length <= maxWidth) {
        chunk = remaining;
        remaining = '';
      } else {
        // Find last space within maxWidth
        let breakAt = remaining.lastIndexOf(' ', maxWidth);
        if (breakAt <= 0) breakAt = maxWidth;  // no space found, hard break
        chunk = remaining.substring(0, breakAt);
        remaining = remaining.substring(breakAt).trimStart();
      }
      lines.push((first ? prefix : contPrefix) + chunk);
      first = false;
    }
  },

  formatValue(val) {
    if (val === null || val === undefined) return '';
    return String(val);
  }
};

// ---------------------------------------------------------------------------
// Meta-command handler
// ---------------------------------------------------------------------------
PSQL.handleMeta = function(cmd) {
  const parts = cmd.trim().split(/\s+/);
  const command = parts[0];

  switch (command) {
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

    case '\\d': {
      const tableName = parts[1];
      if (!tableName) {
        return PSQL.handleMeta('\\dt');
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

    case '\\timing':
      PSQL.format.timing = !PSQL.format.timing;
      return `Timing is ${PSQL.format.timing ? 'on' : 'off'}.`;

    case '\\x': {
      // Cycle: auto -> on -> off -> auto
      const cur = PSQL.format.expanded;
      if (cur === 'auto')       PSQL.format.expanded = true;
      else if (cur === true)    PSQL.format.expanded = false;
      else                      PSQL.format.expanded = 'auto';
      const label = PSQL.format.expanded === 'auto' ? 'auto' : (PSQL.format.expanded ? 'on' : 'off');
      return `Expanded display is ${label}.`;
    }

    case '\\conninfo':
      return 'You are connected to database "stephen_brandon" as user "visitor" via SSL on host "resume.stephenbrandon.dev" (address "10.0.0.42") at port "5432".';

    case '\\q':
    case '\\quit':
      return 'Leaving so soon? Connect with me: linkedin.com/in/stephen-brandon-a4225b7\n(You can\'t actually quit a website, but I appreciate the commitment to realism.)';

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

// ---------------------------------------------------------------------------
// Help text
// ---------------------------------------------------------------------------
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

// ---------------------------------------------------------------------------
// Main execute entry point
// ---------------------------------------------------------------------------
PSQL.execute = function(sql) {
  const trimmed = sql.trim().replace(/;+$/, '').trim();

  if (!trimmed) return null;

  // Meta-commands
  if (trimmed.startsWith('\\')) {
    return { output: PSQL.handleMeta(trimmed) };
  }

  // Help
  if (trimmed.toLowerCase() === 'help') {
    return { output: PSQL.helpText() };
  }

  // Quit / exit
  if (trimmed.toLowerCase() === 'quit' || trimmed.toLowerCase() === 'exit') {
    return { output: PSQL.handleMeta('\\q') };
  }

  // SQL execution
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
    if (PSQL.format.timing) {
      output += `\nTime: ${elapsed.toFixed(3)} ms`;
    }

    return { output, isExpanded };
  } catch (e) {
    return { output: `ERROR:  ${e.message}\nHINT:  Type "help" for query examples.` };
  }
};
