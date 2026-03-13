/**
 * terminal.js — Terminal UI for the interactive resume.
 *
 * Handles everything the user sees and interacts with:
 *
 *   - Input handling:   Keyboard events, Enter to execute, multi-line support
 *   - Command history:  Up/Down arrow navigation through previous queries
 *   - Autocomplete:     Tab-triggered dropdown with context-aware suggestions
 *   - Output rendering: ANSI code processing, SQL syntax highlighting, URL linkification
 *   - Boot sequence:    Simulated psql connection with auto-run of SELECT * FROM about
 *   - Keyboard shortcuts: Ctrl+C (cancel), Ctrl+L (clear)
 *
 * All state is managed within an IIFE to avoid polluting the global scope.
 * The only public API is PSQL.initTerminal() and PSQL._getCharWidth().
 */
window.PSQL = window.PSQL || {};

(function() {
  'use strict';

  // -------------------------------------------------------------------------
  // Constants
  // -------------------------------------------------------------------------

  /** Database name — used in prompts, title bar, and boot sequence. */
  const DB_NAME = 'stephen_brandon';

  /** Normal prompt shown when ready for input. */
  const PROMPT_NORMAL = `${DB_NAME}=> `;

  /** Continuation prompt shown during multi-line queries (no semicolon yet). */
  const PROMPT_CONTINUE = `${DB_NAME}-> `;

  // -------------------------------------------------------------------------
  // State
  // -------------------------------------------------------------------------

  /** Command history — array of previously executed queries. */
  let history = [];

  /** Current position in history navigation (-1 = not navigating). */
  let historyIndex = -1;

  /** Accumulated lines for multi-line queries (waiting for semicolon). */
  let pendingLines = [];

  /** Current autocomplete suggestion items. */
  let autocompleteItems = [];

  /** Currently highlighted item in the autocomplete dropdown. */
  let autocompleteIndex = -1;

  /** Whether the autocomplete dropdown is currently visible. */
  let autocompleteVisible = false;

  // -------------------------------------------------------------------------
  // DOM references (populated in init)
  // -------------------------------------------------------------------------

  let terminalBody, output, inputLine, promptSpan, commandInput, autocompleteEl, statusRight;

  // =========================================================================
  //  INITIALIZATION
  // =========================================================================

  /**
   * Initialize the terminal UI.
   * Binds event listeners and kicks off the boot sequence.
   * Called from DOMContentLoaded at the bottom of this file.
   */
  PSQL.initTerminal = function() {
    // Cache DOM references
    terminalBody  = document.getElementById('terminal');
    output        = document.getElementById('output');
    promptSpan    = document.getElementById('prompt');
    commandInput  = document.getElementById('command-input');
    autocompleteEl = document.getElementById('autocomplete');
    statusRight   = document.getElementById('status-right');
    inputLine     = document.getElementById('input-line');

    // Click anywhere in the terminal body → focus the input
    // (but not if the user is selecting text)
    terminalBody.addEventListener('click', (e) => {
      if (!window.getSelection().toString()) {
        commandInput.focus();
      }
    });

    // Keyboard input handling
    commandInput.addEventListener('keydown', handleKeyDown);

    // Live-update autocomplete as the user types
    commandInput.addEventListener('input', () => {
      if (autocompleteVisible) updateAutocomplete();
    });

    // Clickable query examples — queries in help output have data-query attributes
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

  // =========================================================================
  //  BOOT SEQUENCE
  // =========================================================================

  /**
   * Simulate a psql connection sequence on page load.
   *
   * Shows version info, SSL details, and a help hint, then auto-runs
   * SELECT * FROM about so visitors immediately see content without
   * needing to know any SQL.
   *
   * Lines are revealed with staggered timeouts for a typing effect.
   */
  function bootSequence() {
    // Disable input during boot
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
        // Boot complete — enable input and auto-run the intro query
        inputLine.style.display = '';
        commandInput.disabled = false;
        commandInput.focus();
        autoExecute('SELECT * FROM about;');
        return;
      }

      const line = bootLines[i];
      const el = document.createElement('div');
      el.className = 'output-line ' + (line.cls || '');
      el.textContent = line.text || '\u00A0'; // Non-breaking space for blank lines
      output.appendChild(el);
      scrollToBottom();
      i++;

      // First line gets a longer delay (simulating connection), rest are fast
      setTimeout(showNext, i <= 1 ? 400 : 80);
    }

    setTimeout(showNext, 300);
  }

  // =========================================================================
  //  KEYBOARD HANDLING
  // =========================================================================

  /**
   * Main keydown handler — routes keyboard events to the appropriate action.
   *
   * Key bindings:
   *   Tab       → Show/apply autocomplete
   *   Escape    → Dismiss autocomplete
   *   Enter     → Execute query or continue multi-line input
   *   Up/Down   → Navigate command history (or autocomplete items)
   *   Ctrl+C    → Cancel current input
   *   Ctrl+L    → Clear screen
   *
   * @param {KeyboardEvent} e
   */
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

    // Escape — dismiss autocomplete dropdown
    if (e.key === 'Escape') {
      hideAutocomplete();
      return;
    }

    // Arrow keys within autocomplete dropdown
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

    // Any other key dismisses autocomplete (except modifier keys)
    if (autocompleteVisible && e.key !== 'Shift' && e.key !== 'Control' && e.key !== 'Meta' && e.key !== 'Alt') {
      hideAutocomplete();
    }

    // Enter — execute or accumulate multi-line
    if (e.key === 'Enter' && !autocompleteVisible) {
      e.preventDefault();
      handleEnter();
      return;
    }

    // Up arrow — previous command in history
    if (e.key === 'ArrowUp' && !autocompleteVisible) {
      e.preventDefault();
      navigateHistory(-1);
      return;
    }

    // Down arrow — next command in history
    if (e.key === 'ArrowDown' && !autocompleteVisible) {
      e.preventDefault();
      navigateHistory(1);
      return;
    }

    // Ctrl+C — cancel current input (like real psql)
    if (e.key === 'c' && e.ctrlKey) {
      e.preventDefault();
      cancelInput();
      return;
    }

    // Ctrl+L — clear screen (like real psql)
    if (e.key === 'l' && e.ctrlKey) {
      e.preventDefault();
      clearScreen();
      return;
    }
  }

  // =========================================================================
  //  COMMAND EXECUTION
  // =========================================================================

  /**
   * Handle Enter key press.
   *
   * SQL queries require a semicolon to execute. Without one, the input is
   * accumulated as a multi-line query and the prompt switches to the
   * continuation prompt (=>  becomes ->).
   *
   * Meta-commands (\dt, \x, etc.), "help", "quit", and "exit" execute
   * immediately without requiring a semicolon.
   */
  function handleEnter() {
    const val = commandInput.value;

    // Echo the current input line to the output area
    echoInputLine(val);

    // Empty input with no pending lines — just show a new prompt
    if (!val.trim() && pendingLines.length === 0) {
      resetInput(true);
      return;
    }

    // Combine pending multi-line input with current line
    const fullInput = pendingLines.length > 0
      ? pendingLines.join(' ') + ' ' + val
      : val;

    const trimmed = fullInput.trim();

    // Meta-commands and special words execute immediately (no semicolon needed)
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

    // SQL queries: execute when the line ends with a semicolon
    if (val.trim().endsWith(';')) {
      const query = pendingLines.length > 0
        ? pendingLines.join(' ') + ' ' + val
        : val;
      executeQuery(query.trim());
      pendingLines = [];
      resetInput(true);
    } else {
      // No semicolon — accumulate for multi-line query
      pendingLines.push(val);
      resetInput(false);
      promptSpan.textContent = PROMPT_CONTINUE;
    }
  }

  /**
   * Execute a query string — add to history, run through the engine, display output.
   * @param {string} sql — Complete SQL query or meta-command
   */
  function executeQuery(sql) {
    if (sql.trim()) {
      history.push(sql);
      historyIndex = history.length;
    }

    const result = PSQL.execute(sql);
    if (result && result.output) {
      appendOutput(result.output, result.isExpanded);
    }
  }

  /**
   * Auto-execute a query — used by boot sequence and clickable query links.
   * Echoes the query as if the user typed it, then displays the result.
   * @param {string} sql — Query to execute
   */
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

  /**
   * Cancel the current input (Ctrl+C behavior).
   * Echoes the input with ^C appended, clears pending multi-line state.
   */
  function cancelInput() {
    const val = commandInput.value;
    echoInputLine(val + '^C');
    pendingLines = [];
    resetInput(true);
  }

  /**
   * Clear the terminal output (Ctrl+L behavior).
   */
  function clearScreen() {
    output.innerHTML = '';
    scrollToBottom();
  }

  // =========================================================================
  //  OUTPUT RENDERING
  // =========================================================================

  /**
   * Echo the user's input line to the output area with syntax highlighting.
   * Shows the appropriate prompt (normal or continuation) before the text.
   * @param {string} text — The raw input text to echo
   */
  function echoInputLine(text) {
    const el = document.createElement('div');
    el.className = 'output-line echo-line';
    const prompt = pendingLines.length > 0 ? PROMPT_CONTINUE : PROMPT_NORMAL;
    el.innerHTML = `<span class="prompt-echo">${escapeHtml(prompt)}</span>${highlightSQL(escapeHtml(text))}`;
    output.appendChild(el);
  }

  /**
   * Append query result output to the terminal.
   * @param {string} text — Formatted output text (may contain ANSI codes)
   * @param {boolean} isExpanded — Whether this is expanded format (affects CSS class)
   */
  function appendOutput(text, isExpanded) {
    const el = document.createElement('div');
    el.className = isExpanded ? 'output-block output-block-expanded' : 'output-block';
    el.innerHTML = renderAnsiToHtml(text);
    output.appendChild(el);
    scrollToBottom();
  }

  /**
   * Reset the input field and optionally restore the normal prompt.
   * @param {boolean} resetPrompt — Whether to switch back to the normal prompt
   */
  function resetInput(resetPrompt) {
    commandInput.value = '';
    if (resetPrompt) {
      promptSpan.textContent = PROMPT_NORMAL;
    }
    historyIndex = history.length;
    scrollToBottom();
  }

  /**
   * Scroll the terminal body to the bottom.
   * Uses requestAnimationFrame to ensure the DOM has updated first.
   */
  function scrollToBottom() {
    requestAnimationFrame(() => {
      terminalBody.scrollTop = terminalBody.scrollHeight;
    });
  }

  // =========================================================================
  //  COMMAND HISTORY
  // =========================================================================

  /**
   * Navigate through command history with Up/Down arrow keys.
   * @param {number} direction — -1 for older (Up), +1 for newer (Down)
   */
  function navigateHistory(direction) {
    if (history.length === 0) return;

    historyIndex += direction;

    // Clamp to valid range
    if (historyIndex < 0) historyIndex = 0;
    if (historyIndex >= history.length) {
      // Past the end — clear input (like real terminals)
      historyIndex = history.length;
      commandInput.value = '';
      return;
    }

    commandInput.value = history[historyIndex];

    // Move cursor to end of input (setTimeout needed for browser quirk)
    setTimeout(() => {
      commandInput.selectionStart = commandInput.selectionEnd = commandInput.value.length;
    }, 0);
  }

  // =========================================================================
  //  AUTOCOMPLETE
  // =========================================================================

  /**
   * Show the autocomplete dropdown with context-aware suggestions.
   *
   * Context detection:
   *   - After \d         → suggest table names
   *   - After FROM/JOIN  → suggest table names
   *   - After SELECT     → suggest column names and *
   *   - After WHERE/ON/ORDER BY/GROUP BY → suggest column names
   *   - After =          → suggest known values for that column
   *   - Default          → suggest keywords, table names, and meta-commands
   *
   * If only one match exists, it's applied immediately.
   * Multiple matches show a dropdown menu.
   */
  function showAutocomplete() {
    const input = commandInput.value;
    const cursorPos = commandInput.selectionStart;
    const textBefore = input.substring(0, cursorPos);

    // Extract the partial word at the cursor position
    const wordMatch = textBefore.match(/([a-zA-Z_][\w.]*)$/);
    const partial = wordMatch ? wordMatch[1].toLowerCase() : '';

    // Determine what kind of suggestions to offer based on context
    const upperBefore = textBefore.toUpperCase().trim();
    let suggestions = [];

    if (upperBefore.match(/\\D\s*$/i)) {
      // After \d — suggest table names for describe
      suggestions = PSQL.getTableNames();

    } else if (upperBefore.match(/\bFROM\s+\w*$/i) || upperBefore.match(/\bJOIN\s+\w*$/i)) {
      // After FROM or JOIN — suggest table names
      suggestions = PSQL.getTableNames();

    } else if (upperBefore.match(/\bSELECT\s+(DISTINCT\s+)?(\w+\s*,\s*)*\w*$/i)) {
      // In SELECT column list — suggest columns from the target table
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
      // After WHERE, ON, ORDER BY, or GROUP BY — suggest columns
      const fromMatch = input.toUpperCase().match(/\bFROM\s+(\w+)/i);
      if (fromMatch) {
        suggestions = PSQL.getColumnNames(fromMatch[1].toLowerCase());
      } else {
        suggestions = PSQL.getAllColumnNames();
      }

    } else if (upperBefore.match(/=\s*'?[\w]*$/i)) {
      // After = operator — suggest known values from the relevant column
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
      // Default — suggest common keywords, table names, and meta-commands
      suggestions = [
        'SELECT', 'FROM', 'WHERE', 'JOIN', 'LEFT JOIN', 'ORDER BY',
        'GROUP BY', 'LIMIT', 'DISTINCT', 'COUNT', 'AND', 'OR',
        'LIKE', 'ILIKE', 'IS NULL', 'IS NOT NULL', 'IN', 'BETWEEN', 'AS',
        ...PSQL.getTableNames(),
        '\\dt', '\\d', '\\x', '\\timing', '\\conninfo', '\\?',
        'help'
      ];
    }

    // Filter suggestions by the partial word the user has typed
    if (partial) {
      suggestions = suggestions.filter(s => s.toLowerCase().startsWith(partial));
    }

    // Deduplicate
    suggestions = [...new Set(suggestions)];

    if (suggestions.length === 0) {
      hideAutocomplete();
      return;
    }

    // Single match — apply immediately without showing dropdown
    if (suggestions.length === 1) {
      applyCompletion(suggestions[0], partial);
      return;
    }

    // Multiple matches — show dropdown (capped at 12 items)
    autocompleteItems = suggestions.slice(0, 12);
    autocompleteIndex = 0;
    autocompleteVisible = true;
    renderAutocomplete();
  }

  /**
   * Update autocomplete filtering as the user types.
   * Called on every input event when the dropdown is visible.
   */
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

  /**
   * Render the autocomplete dropdown to the DOM.
   * Positions it above the input line, aligned to the cursor position.
   */
  function renderAutocomplete() {
    autocompleteEl.innerHTML = '';
    autocompleteEl.style.display = 'block';

    // Position the dropdown relative to the cursor
    const termRect = terminalBody.getBoundingClientRect();
    const textBefore = commandInput.value.substring(0, commandInput.selectionStart);
    const charWidth = getCharWidth();
    const promptWidth = promptSpan.getBoundingClientRect().width;
    const leftOffset = promptWidth + (textBefore.length * charWidth);

    // Clamp to prevent overflow off the right edge
    autocompleteEl.style.left = Math.min(leftOffset, termRect.width - 220) + 'px';

    // Render each suggestion item
    autocompleteItems.forEach((item, i) => {
      const div = document.createElement('div');
      div.className = 'ac-item' + (i === autocompleteIndex ? ' ac-active' : '');
      div.textContent = item;
      div.addEventListener('mousedown', (e) => {
        e.preventDefault(); // Prevent input blur
        autocompleteIndex = i;
        applyAutocomplete();
      });
      autocompleteEl.appendChild(div);
    });
  }

  /**
   * Apply the currently highlighted autocomplete suggestion.
   */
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

  /**
   * Apply a completion by replacing the partial word with the full suggestion.
   * Adds a trailing space for convenience.
   *
   * @param {string} completion — The full suggestion to insert
   * @param {string} partial — The partial word being replaced
   */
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

  /**
   * Hide the autocomplete dropdown and reset its state.
   */
  function hideAutocomplete() {
    autocompleteVisible = false;
    autocompleteIndex = -1;
    autocompleteItems = [];
    if (autocompleteEl) autocompleteEl.style.display = 'none';
  }

  /**
   * Measure the width of a single monospace character.
   * Cached after first measurement since the font doesn't change.
   * Also exposed as PSQL._getCharWidth for use by the formatter's
   * terminal width calculation.
   *
   * @returns {number} Width in pixels of one character
   */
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

  // =========================================================================
  //  SYNTAX HIGHLIGHTING
  // =========================================================================

  /**
   * Apply syntax highlighting to echoed SQL input.
   * Wraps keywords, strings, numbers, and meta-commands in colored spans.
   *
   * Note: The input text is already HTML-escaped before this function runs,
   * so we need to handle HTML entities (like &#039; for single quotes).
   *
   * @param {string} htmlText — HTML-escaped SQL text
   * @returns {string} HTML with syntax highlighting spans
   */
  function highlightSQL(htmlText) {
    const keywords = /\b(SELECT|FROM|WHERE|JOIN|LEFT|RIGHT|INNER|OUTER|FULL|CROSS|ON|AND|OR|NOT|IN|LIKE|ILIKE|IS|NULL|AS|ORDER|BY|ASC|DESC|LIMIT|OFFSET|DISTINCT|GROUP|HAVING|COUNT|SUM|AVG|MIN|MAX|BETWEEN|TRUE|FALSE|INSERT|UPDATE|DELETE|DROP|CREATE|ALTER|GRANT|REVOKE|TRUNCATE|SET|INTO|VALUES|TABLE|INDEX|VIEW|ALL|EXISTS|UNION|WITH)\b/gi;

    return htmlText
      // String literals — match both real quotes and HTML-escaped quotes (&#039;)
      .replace(/(?:&#039;|')(.*?)(?:&#039;|')/g, '<span class="hl-string">\'$1\'</span>')
      // Numeric literals
      .replace(/\b(\d+(?:\.\d+)?)\b/g, '<span class="hl-number">$1</span>')
      // SQL keywords (case-insensitive)
      .replace(keywords, '<span class="hl-keyword">$&</span>')
      // Meta-commands (\dt, \d, \x, etc.)
      .replace(/\\[a-z?]+/g, '<span class="hl-meta">$&</span>');
  }

  // =========================================================================
  //  ANSI CODE RENDERING
  // =========================================================================

  /**
   * Convert ANSI escape codes in text to HTML spans with CSS classes.
   *
   * Supported codes:
   *   \x1b[1m  → bold (ansi-bold)
   *   \x1b[36m → cyan (ansi-cyan) — also makes text a clickable query link
   *
   * Cyan text is special: it's used for query examples in help output.
   * The rendered span gets a data-query attribute so clicking it
   * executes the query (handled by the click listener in init).
   *
   * Non-ANSI text is HTML-escaped and URLs are linkified.
   *
   * @param {string} text — Raw text with ANSI escape codes
   * @returns {string} HTML string
   */
  function renderAnsiToHtml(text) {
    const ansiPattern = /\x1b\[(\d+)m([\s\S]*?)\x1b\[0m/g;
    const codeMap = { '1': 'ansi-bold', '36': 'ansi-cyan' };
    let result = '';
    let lastIndex = 0;

    let match;
    while ((match = ansiPattern.exec(text)) !== null) {
      // Process text between ANSI sequences — escape HTML and linkify URLs
      result += linkifyUrls(escapeHtml(text.substring(lastIndex, match.index)));

      const cls = codeMap[match[1]] || '';
      const content = match[2];

      if (match[1] === '36') {
        // Cyan text = clickable query example
        const query = content.replace(/\s+/g, ' ').trim();
        result += `<span class="${cls} query-link" data-query="${escapeHtml(query)}">${escapeHtml(content)}</span>`;
      } else {
        result += `<span class="${cls}">${linkifyUrls(escapeHtml(content))}</span>`;
      }
      lastIndex = match.index + match[0].length;
    }

    // Process remaining text after the last ANSI sequence
    result += linkifyUrls(escapeHtml(text.substring(lastIndex)));
    return result;
  }

  // =========================================================================
  //  UTILITY FUNCTIONS
  // =========================================================================

  /**
   * Escape HTML special characters to prevent XSS and rendering issues.
   * @param {string} str — Raw string
   * @returns {string} HTML-safe string
   */
  function escapeHtml(str) {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  /**
   * Convert URLs in HTML-escaped text to clickable anchor tags.
   *
   * Matches URLs with explicit http(s):// schemes, or common domain
   * patterns with recognized TLDs (.com, .org, .dev, .io, etc.).
   * Requires a scheme or a path/TLD to avoid false positives on
   * column references like "experience.id" or "table.name".
   *
   * @param {string} escapedHtml — HTML-escaped text
   * @returns {string} Text with URLs wrapped in <a> tags
   */
  function linkifyUrls(escapedHtml) {
    // Match URLs with explicit scheme (most reliable)
    // OR domain.tld patterns with recognized TLDs (to catch linkedin.com/... etc.)
    return escapedHtml.replace(
      /https?:\/\/[^\s<)]+|(?:[\w-]+\.)+(?:com|org|net|dev|io|co|edu|gov|info)(?:\/[^\s<)]*)?/gi,
      function(url) {
        var href = url.startsWith('http') ? url : 'https://' + url;
        return '<a href="' + href + '" target="_blank" rel="noopener" class="terminal-link">' + url + '</a>';
      }
    );
  }

})();


// ===========================================================================
//  DOM READY — Boot the terminal
// ===========================================================================

document.addEventListener('DOMContentLoaded', () => {
  PSQL.initTerminal();

  // Easter egg for developers who open the browser console
  console.log(
    '%c  stephen_brandon=# SELECT greeting FROM console_visitors;',
    'color: #a6e3a1; font-family: monospace; font-size: 14px; font-weight: bold;'
  );
  console.log(
    '%c  Found the console? Nice. You\'d fit right in.\n  linkedin.com/in/stephen-brandon-a4225b7\n\n  P.S. Try DROP TABLE experience; in the terminal.',
    'color: #cdd6f4; font-family: monospace; font-size: 12px;'
  );
});
