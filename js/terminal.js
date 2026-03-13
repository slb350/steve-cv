/**
 * Terminal UI — handles input, output rendering, autocomplete, command
 * history, multi-line queries, and the startup sequence.
 */
window.PSQL = window.PSQL || {};

(function() {
  'use strict';

  const DB_NAME = 'stephen_brandon';
  const PROMPT_NORMAL = `${DB_NAME}=> `;
  const PROMPT_CONTINUE = `${DB_NAME}-> `;

  // State
  let history = [];
  let historyIndex = -1;
  let pendingLines = [];
  let autocompleteItems = [];
  let autocompleteIndex = -1;
  let autocompleteVisible = false;

  // DOM refs (set in init)
  let terminalBody, output, inputLine, promptSpan, commandInput, autocompleteEl, statusRight;

  // -----------------------------------------------------------------------
  // Initialization
  // -----------------------------------------------------------------------
  PSQL.initTerminal = function() {
    terminalBody = document.getElementById('terminal');
    output = document.getElementById('output');
    promptSpan = document.getElementById('prompt');
    commandInput = document.getElementById('command-input');
    autocompleteEl = document.getElementById('autocomplete');
    statusRight = document.getElementById('status-right');
    inputLine = document.getElementById('input-line');

    // Focus input on any click in terminal
    terminalBody.addEventListener('click', (e) => {
      if (!window.getSelection().toString()) {
        commandInput.focus();
      }
    });

    // Key handling
    commandInput.addEventListener('keydown', handleKeyDown);
    commandInput.addEventListener('input', () => {
      if (autocompleteVisible) updateAutocomplete();
    });

    // Clickable query examples in help output
    output.addEventListener('click', (e) => {
      const queryLink = e.target.closest('.query-link');
      if (queryLink && queryLink.dataset.query) {
        const query = queryLink.dataset.query;
        commandInput.value = '';
        pendingLines = [];
        promptSpan.textContent = PROMPT_NORMAL;
        autoExecute(query);
        commandInput.focus();
      }
    });

    // Start the boot sequence
    bootSequence();
  };

  // -----------------------------------------------------------------------
  // Boot sequence — simulates psql connection
  // -----------------------------------------------------------------------
  function bootSequence() {
    commandInput.disabled = true;
    inputLine.style.display = 'none';

    const bootLines = [
      { text: `Connecting to ${DB_NAME} on resume.stephenbrandon.dev:5432...`, cls: 'boot-dim' },
      { text: '', cls: '' },
      { text: 'psql (16.2, server 16.2)', cls: 'boot-info' },
      { text: 'SSL connection (protocol: TLSv1.3, cipher: TLS_AES_256_GCM_SHA384)', cls: 'boot-info' },
      { text: 'Type "help" for help.', cls: 'boot-info' },
      { text: '', cls: '' }
    ];

    let i = 0;
    function showNext() {
      if (i >= bootLines.length) {
        inputLine.style.display = '';
        commandInput.disabled = false;
        commandInput.focus();
        // Auto-run intro query so visitors immediately see content
        autoExecute('SELECT * FROM about;');
        return;
      }
      const line = bootLines[i];
      const el = document.createElement('div');
      el.className = 'output-line ' + (line.cls || '');
      el.textContent = line.text || '\u00A0';
      output.appendChild(el);
      scrollToBottom();
      i++;
      setTimeout(showNext, i <= 1 ? 400 : 80);
    }

    setTimeout(showNext, 300);
  }

  // -----------------------------------------------------------------------
  // Key handling
  // -----------------------------------------------------------------------
  function handleKeyDown(e) {
    // Tab — autocomplete
    if (e.key === 'Tab') {
      e.preventDefault();
      if (autocompleteVisible && autocompleteItems.length > 0) {
        applyAutocomplete();
      } else {
        showAutocomplete();
      }
      return;
    }

    // Escape — dismiss autocomplete
    if (e.key === 'Escape') {
      hideAutocomplete();
      return;
    }

    // Arrow navigation in autocomplete
    if (autocompleteVisible) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        autocompleteIndex = Math.min(autocompleteIndex + 1, autocompleteItems.length - 1);
        renderAutocomplete();
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        autocompleteIndex = Math.max(autocompleteIndex - 1, 0);
        renderAutocomplete();
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        applyAutocomplete();
        return;
      }
    }

    // Hide autocomplete on other keys
    if (autocompleteVisible && e.key !== 'Shift' && e.key !== 'Control' && e.key !== 'Meta' && e.key !== 'Alt') {
      hideAutocomplete();
    }

    // Enter — execute or continue
    if (e.key === 'Enter' && !autocompleteVisible) {
      e.preventDefault();
      handleEnter();
      return;
    }

    // Up arrow — history navigation
    if (e.key === 'ArrowUp' && !autocompleteVisible) {
      e.preventDefault();
      navigateHistory(-1);
      return;
    }

    // Down arrow — history navigation
    if (e.key === 'ArrowDown' && !autocompleteVisible) {
      e.preventDefault();
      navigateHistory(1);
      return;
    }

    // Ctrl+C — cancel current input
    if (e.key === 'c' && e.ctrlKey) {
      e.preventDefault();
      cancelInput();
      return;
    }

    // Ctrl+L — clear screen
    if (e.key === 'l' && e.ctrlKey) {
      e.preventDefault();
      clearScreen();
      return;
    }
  }

  // -----------------------------------------------------------------------
  // Command execution
  // -----------------------------------------------------------------------
  function handleEnter() {
    const val = commandInput.value;

    // Echo the current input line to output
    echoInputLine(val);

    if (!val.trim() && pendingLines.length === 0) {
      resetInput(true);
      return;
    }

    // Check if this is a meta-command or help/quit (execute immediately)
    const fullInput = pendingLines.length > 0
      ? pendingLines.join(' ') + ' ' + val
      : val;

    const trimmed = fullInput.trim();
    const isMetaOrSpecial = trimmed.startsWith('\\') ||
      trimmed.toLowerCase() === 'help' ||
      trimmed.toLowerCase() === 'quit' ||
      trimmed.toLowerCase() === 'exit';

    if (isMetaOrSpecial) {
      executeQuery(trimmed);
      pendingLines = [];
      resetInput(true);
      return;
    }

    // Check if query ends with semicolon
    if (val.trim().endsWith(';')) {
      const query = pendingLines.length > 0
        ? pendingLines.join(' ') + ' ' + val
        : val;
      executeQuery(query.trim());
      pendingLines = [];
      resetInput(true);
    } else {
      // Multi-line: accumulate
      pendingLines.push(val);
      resetInput(false);
      promptSpan.textContent = PROMPT_CONTINUE;
    }
  }

  function executeQuery(sql) {
    // Add to history
    if (sql.trim()) {
      history.push(sql);
      historyIndex = history.length;
    }

    const result = PSQL.execute(sql);
    if (result && result.output) {
      appendOutput(result.output, result.isExpanded);
    }
  }

  function autoExecute(sql) {
    echoInputLine(sql);
    const result = PSQL.execute(sql);
    if (result && result.output) {
      appendOutput(result.output, result.isExpanded);
    }
    history.push(sql);
    historyIndex = history.length;
    scrollToBottom();
  }

  function cancelInput() {
    const val = commandInput.value;
    echoInputLine(val + '^C');
    pendingLines = [];
    resetInput(true);
  }

  function clearScreen() {
    output.innerHTML = '';
    scrollToBottom();
  }

  // -----------------------------------------------------------------------
  // Output rendering
  // -----------------------------------------------------------------------
  function echoInputLine(text) {
    const el = document.createElement('div');
    el.className = 'output-line echo-line';
    const prompt = pendingLines.length > 0 ? PROMPT_CONTINUE : PROMPT_NORMAL;
    el.innerHTML = `<span class="prompt-echo">${escapeHtml(prompt)}</span>${highlightSQL(escapeHtml(text))}`;
    output.appendChild(el);
  }

  function appendOutput(text, isExpanded) {
    const el = document.createElement('div');
    el.className = isExpanded ? 'output-block output-block-expanded' : 'output-block';
    el.innerHTML = renderAnsiToHtml(text);
    output.appendChild(el);
    scrollToBottom();
  }

  function resetInput(resetPrompt) {
    commandInput.value = '';
    if (resetPrompt) {
      promptSpan.textContent = PROMPT_NORMAL;
    }
    historyIndex = history.length;
    scrollToBottom();
  }

  function scrollToBottom() {
    requestAnimationFrame(() => {
      terminalBody.scrollTop = terminalBody.scrollHeight;
    });
  }

  // -----------------------------------------------------------------------
  // History navigation
  // -----------------------------------------------------------------------
  function navigateHistory(direction) {
    if (history.length === 0) return;

    historyIndex += direction;
    if (historyIndex < 0) historyIndex = 0;
    if (historyIndex >= history.length) {
      historyIndex = history.length;
      commandInput.value = '';
      return;
    }

    commandInput.value = history[historyIndex];
    // Move cursor to end
    setTimeout(() => {
      commandInput.selectionStart = commandInput.selectionEnd = commandInput.value.length;
    }, 0);
  }

  // -----------------------------------------------------------------------
  // Autocomplete
  // -----------------------------------------------------------------------
  function showAutocomplete() {
    const input = commandInput.value;
    const cursorPos = commandInput.selectionStart;
    const textBefore = input.substring(0, cursorPos);

    // Find the partial word at cursor
    const wordMatch = textBefore.match(/([a-zA-Z_][\w.]*)$/);
    const partial = wordMatch ? wordMatch[1].toLowerCase() : '';

    // Determine context
    const upperBefore = textBefore.toUpperCase().trim();
    let suggestions = [];

    if (upperBefore.match(/\\D\s*$/i)) {
      // After \d — suggest table names
      suggestions = PSQL.getTableNames();
    } else if (upperBefore.match(/\bFROM\s+\w*$/i) || upperBefore.match(/\bJOIN\s+\w*$/i)) {
      // After FROM or JOIN — suggest table names
      suggestions = PSQL.getTableNames();
    } else if (upperBefore.match(/\bSELECT\s+(DISTINCT\s+)?(\w+\s*,\s*)*\w*$/i)) {
      // After SELECT — suggest columns and *
      const fromMatch = input.toUpperCase().match(/\bFROM\s+(\w+)/i);
      if (fromMatch) {
        suggestions = PSQL.getColumnNames(fromMatch[1].toLowerCase());
      } else {
        suggestions = ['*', ...PSQL.getAllColumnNames()];
      }
    } else if (upperBefore.match(/\bWHERE\s+(\w+\s+(AND|OR)\s+)*\w*$/i) ||
               upperBefore.match(/\bON\s+\w*$/i) ||
               upperBefore.match(/\bORDER\s+BY\s+\w*$/i) ||
               upperBefore.match(/\bGROUP\s+BY\s+\w*$/i)) {
      // After WHERE, ON, ORDER BY, GROUP BY — suggest columns from the table
      const fromMatch = input.toUpperCase().match(/\bFROM\s+(\w+)/i);
      if (fromMatch) {
        suggestions = PSQL.getColumnNames(fromMatch[1].toLowerCase());
      } else {
        suggestions = PSQL.getAllColumnNames();
      }
    } else if (upperBefore.match(/=\s*'?[\w]*$/i)) {
      // After = — suggest values from the column if we can determine which one
      const colMatch = textBefore.match(/(\w+)\s*=\s*'?[\w]*$/i);
      const fromMatch = input.toUpperCase().match(/\bFROM\s+(\w+)/i);
      if (colMatch && fromMatch) {
        const table = PSQL.schema[fromMatch[1].toLowerCase()];
        const colName = colMatch[1].toLowerCase();
        if (table) {
          const colIdx = table.columns.findIndex(c => c.name === colName);
          if (colIdx >= 0) {
            const vals = new Set(table.rows.map(r => String(r[colIdx])));
            suggestions = Array.from(vals).sort();
          }
        }
      }
    } else {
      // Default: suggest keywords, table names, meta-commands
      suggestions = [
        'SELECT', 'FROM', 'WHERE', 'JOIN', 'LEFT JOIN', 'ORDER BY',
        'GROUP BY', 'LIMIT', 'DISTINCT', 'COUNT', 'AND', 'OR',
        'LIKE', 'ILIKE', 'IS NULL', 'IS NOT NULL', 'IN', 'BETWEEN', 'AS',
        ...PSQL.getTableNames(),
        '\\dt', '\\d', '\\x', '\\timing', '\\conninfo', '\\?',
        'help'
      ];
    }

    // Filter by partial
    if (partial) {
      suggestions = suggestions.filter(s => s.toLowerCase().startsWith(partial));
    }

    // Deduplicate
    suggestions = [...new Set(suggestions)];

    if (suggestions.length === 0) {
      hideAutocomplete();
      return;
    }

    if (suggestions.length === 1) {
      // Single match — apply immediately
      applyCompletion(suggestions[0], partial);
      return;
    }

    // Show dropdown
    autocompleteItems = suggestions.slice(0, 12);
    autocompleteIndex = 0;
    autocompleteVisible = true;
    renderAutocomplete();
  }

  function updateAutocomplete() {
    if (!autocompleteVisible) return;
    const input = commandInput.value;
    const cursorPos = commandInput.selectionStart;
    const textBefore = input.substring(0, cursorPos);
    const wordMatch = textBefore.match(/([a-zA-Z_][\w.]*)$/);
    const partial = wordMatch ? wordMatch[1].toLowerCase() : '';

    if (partial) {
      const filtered = autocompleteItems.filter(s => s.toLowerCase().startsWith(partial));
      if (filtered.length === 0) {
        hideAutocomplete();
      }
    }
  }

  function renderAutocomplete() {
    autocompleteEl.innerHTML = '';
    autocompleteEl.style.display = 'block';

    // Position the autocomplete dropdown
    const inputRect = commandInput.getBoundingClientRect();
    const termRect = terminalBody.getBoundingClientRect();

    // Calculate position based on cursor (approximate)
    const textBefore = commandInput.value.substring(0, commandInput.selectionStart);
    const charWidth = getCharWidth();
    const promptWidth = promptSpan.getBoundingClientRect().width;
    const leftOffset = promptWidth + (textBefore.length * charWidth);

    autocompleteEl.style.left = Math.min(leftOffset, termRect.width - 220) + 'px';

    autocompleteItems.forEach((item, i) => {
      const div = document.createElement('div');
      div.className = 'ac-item' + (i === autocompleteIndex ? ' ac-active' : '');
      div.textContent = item;
      div.addEventListener('mousedown', (e) => {
        e.preventDefault();
        autocompleteIndex = i;
        applyAutocomplete();
      });
      autocompleteEl.appendChild(div);
    });
  }

  function applyAutocomplete() {
    if (autocompleteIndex >= 0 && autocompleteIndex < autocompleteItems.length) {
      const input = commandInput.value;
      const cursorPos = commandInput.selectionStart;
      const textBefore = input.substring(0, cursorPos);
      const wordMatch = textBefore.match(/([a-zA-Z_][\w.]*)$/);
      const partial = wordMatch ? wordMatch[1] : '';

      applyCompletion(autocompleteItems[autocompleteIndex], partial);
    }
    hideAutocomplete();
  }

  function applyCompletion(completion, partial) {
    const input = commandInput.value;
    const cursorPos = commandInput.selectionStart;
    const before = input.substring(0, cursorPos - partial.length);
    const after = input.substring(cursorPos);

    commandInput.value = before + completion + ' ' + after;
    const newPos = before.length + completion.length + 1;
    commandInput.selectionStart = commandInput.selectionEnd = newPos;
    commandInput.focus();
    hideAutocomplete();
  }

  function hideAutocomplete() {
    autocompleteVisible = false;
    autocompleteIndex = -1;
    autocompleteItems = [];
    if (autocompleteEl) autocompleteEl.style.display = 'none';
  }

  let _charWidth = null;
  function getCharWidth() {
    if (_charWidth) return _charWidth;
    const span = document.createElement('span');
    span.style.cssText = 'font-family:inherit;font-size:inherit;position:absolute;visibility:hidden;white-space:pre;';
    span.textContent = 'M';
    terminalBody.appendChild(span);
    _charWidth = span.getBoundingClientRect().width;
    terminalBody.removeChild(span);
    return _charWidth;
  }
  PSQL._getCharWidth = getCharWidth;

  // -----------------------------------------------------------------------
  // Syntax highlighting for echoed SQL
  // -----------------------------------------------------------------------
  function highlightSQL(htmlText) {
    // htmlText is already HTML-escaped. Match on escaped entities too.
    const keywords = /\b(SELECT|FROM|WHERE|JOIN|LEFT|RIGHT|INNER|OUTER|FULL|CROSS|ON|AND|OR|NOT|IN|LIKE|ILIKE|IS|NULL|AS|ORDER|BY|ASC|DESC|LIMIT|OFFSET|DISTINCT|GROUP|HAVING|COUNT|SUM|AVG|MIN|MAX|BETWEEN|TRUE|FALSE|INSERT|UPDATE|DELETE|DROP|CREATE|ALTER|GRANT|REVOKE|TRUNCATE|SET|INTO|VALUES|TABLE|INDEX|VIEW|ALL|EXISTS|UNION|WITH)\b/gi;

    return htmlText
      // Match strings with both real quotes and &#039; HTML entities
      .replace(/(?:&#039;|')(.*?)(?:&#039;|')/g, '<span class="hl-string">\'$1\'</span>')
      .replace(/\b(\d+(?:\.\d+)?)\b/g, '<span class="hl-number">$1</span>')
      .replace(keywords, '<span class="hl-keyword">$&</span>')
      .replace(/\\[a-z?]+/g, '<span class="hl-meta">$&</span>');
  }

  // -----------------------------------------------------------------------
  // ANSI code rendering — processes escape codes BEFORE HTML escaping
  // so control characters aren't stripped by the DOM.
  // -----------------------------------------------------------------------
  function renderAnsiToHtml(text) {
    // Split on ANSI escape sequences, escape the text parts, re-join with spans
    const ansiPattern = /\x1b\[(\d+)m([\s\S]*?)\x1b\[0m/g;
    const codeMap = { '1': 'ansi-bold', '36': 'ansi-cyan' };
    let result = '';
    let lastIndex = 0;

    let match;
    while ((match = ansiPattern.exec(text)) !== null) {
      // Escape text before this match and linkify URLs
      result += linkifyUrls(escapeHtml(text.substring(lastIndex, match.index)));
      const cls = codeMap[match[1]] || '';
      const content = match[2];

      if (match[1] === '36') {
        // Cyan text = query example — make it clickable
        const query = content.replace(/\s+/g, ' ').trim();
        result += `<span class="${cls} query-link" data-query="${escapeHtml(query)}">${escapeHtml(content)}</span>`;
      } else {
        result += `<span class="${cls}">${linkifyUrls(escapeHtml(content))}</span>`;
      }
      lastIndex = match.index + match[0].length;
    }
    // Remaining text after last match
    result += linkifyUrls(escapeHtml(text.substring(lastIndex)));
    return result;
  }

  // -----------------------------------------------------------------------
  // Utility
  // -----------------------------------------------------------------------
  function escapeHtml(str) {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function linkifyUrls(escapedHtml) {
    return escapedHtml.replace(
      /(?:https?:\/\/)?(?:[\w-]+\.)+[a-z]{2,}(?:\/[^\s<)]*)?/gi,
      function(url) {
        var href = url.startsWith('http') ? url : 'https://' + url;
        return '<a href="' + href + '" target="_blank" rel="noopener" class="terminal-link">' + url + '</a>';
      }
    );
  }

})();

// Boot when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
  PSQL.initTerminal();

  // Easter egg for devs who open the console
  console.log(
    '%c  stephen_brandon=# SELECT greeting FROM console_visitors;',
    'color: #a6e3a1; font-family: monospace; font-size: 14px; font-weight: bold;'
  );
  console.log(
    '%c  Found the console? Nice. You\'d fit right in.\n  linkedin.com/in/stephen-brandon-a4225b7\n\n  P.S. Try DROP TABLE experience; in the terminal.',
    'color: #cdd6f4; font-family: monospace; font-size: 12px;'
  );
});
