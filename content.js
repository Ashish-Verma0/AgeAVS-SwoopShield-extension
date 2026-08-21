// AVSAge-SwoopShield Content Script
// Author: Ashish Verma (averma@arise.com)
// Purpose: Hide dashboard tables unless a valid US phone number is in the search term

(function() {
  'use strict';

  // ── Double-injection guard ────────────────────────────────────────────────
  // background.js may inject this script into session-restored tabs on top of
  // the manifest-declared injection. The guard ensures the full setup (event
  // listeners, MutationObserver, setInterval) only runs ONCE per page, while
  // still re-applying the hide CSS and performing a fresh visibility check.
  const GUARD_ID = 'swoopshield-injected';
  if (document.getElementById(GUARD_ID)) {
    // Already running — just re-hide containers and exit.
    document.querySelectorAll(
      '#dashboardTable-Drafts,#dashboardTable-Scheduled,#dashboardTable-Pending,' +
      '#dashboardTable-InProgress,#dashboardTable-Escalations,' +
      '#dashboardTable-Monitoring,#dashboardTable-Done,' +
      '#dashboardTable-Actions-Open,#dashboardTable-Tasks-Open'
    ).forEach(el => { el.style.display = 'none'; });
    return;
  }
  const guardEl = document.createElement('meta');
  guardEl.id = GUARD_ID;
  (document.head || document.documentElement).appendChild(guardEl);
  // ─────────────────────────────────────────────────────────────────────────

  // ─── DONE-TAB DEBUG ───────────────────────────────────────────────────────
  // Console mein filter karo: [DONE]
  // Tab-switch / reload ke baad Done tab pe search karo — logs copy karke share karo
  function DONE_LOG(msg) {
    const ts = new Date().toISOString().slice(11, 23);
    console.log(`[DONE][${ts}] ${msg}`);
  }

  // Stub so existing SHIELD_LOG calls don't break, but produce no output
  function SHIELD_LOG() {}
  // ─────────────────────────────────────────────────────────────────────────

  // List of div IDs to hide/show
  const targetDivIds = [
    'dashboardTable-Drafts',
    'dashboardTable-Scheduled',
    'dashboardTable-Pending',
    'dashboardTable-InProgress',
    'dashboardTable-Escalations',
    'dashboardTable-Monitoring',
    'dashboardTable-Done',
    'dashboardTable-Actions-Open',
    'dashboardTable-Tasks-Open' // legacy Tasks tab
  ];

  // Inject a CSS style block immediately so dashboard tables are hidden BEFORE
  // React renders them. This prevents the flash-of-data on first page visit.
  const SHIELD_STYLE_ID = 'swoopshield-hide-style';
  function injectHideStyle() {
    if (document.getElementById(SHIELD_STYLE_ID)) return;
    const css = targetDivIds.map(id => `#${id}`).join(',') + '{display:none!important}';
    const style = document.createElement('style');
    style.id = SHIELD_STYLE_ID;
    style.textContent = css;
    (document.head || document.documentElement).appendChild(style);
  }
  function removeHideStyle() {
    const style = document.getElementById(SHIELD_STYLE_ID);
    if (style) style.remove();
  }

  // Inject immediately — before React renders.
  injectHideStyle();

  const primarySearchSelectors = [
    'input[type="search"]',
    'input[role="searchbox"]',
    '[role="searchbox"] input',
    '[contenteditable="true"][role="searchbox"]',
    'textarea[role="searchbox"]',
    '[data-testid*="search" i] input',
    'input[aria-label*="search" i]',
    'input[placeholder*="search" i]'
  ];

  let lastInteractedSearchControl = null;
  let lastCapturedInputValue = '';

  // Criteria key cache: skip re-filtering if search hasn't changed.
  // This prevents expanded dropdowns / open date pickers / tab panels from
  // being hidden by the 500ms interval or MutationObserver re-runs.
  let lastAppliedCriteriaKey = null;   // null = "never run"
  let lastHref = location.href;         // detect SPA URL changes
  let lastFilterFoundMatches = false;   // true only when filterRowsBySearchTerm found ≥1 match

  function isInteractableSearchControl(element) {
    if (!element || !element.isConnected) return false;
    if (element.disabled || element.getAttribute('aria-disabled') === 'true') return false;
    if (typeof element.offsetParent !== 'undefined' && element.offsetParent === null) return false;
    return true;
  }

  function getPrimarySearchControlFromNode(node) {
    if (!node || node.nodeType !== Node.ELEMENT_NODE) return null;
    const element = node;

    for (const selector of primarySearchSelectors) {
      if (element.matches && element.matches(selector)) {
        return element;
      }
      if (element.closest) {
        const closestMatch = element.closest(selector);
        if (closestMatch) return closestMatch;
      }
    }

    return null;
  }

  /**
   * Strips non-numeric characters from a string
   */
  function stripNonNumeric(text) {
    if (!text) return '';
    return text.replace(/[^\d]/g, '');
  }

  function escapeRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  /**
   * Parses the user search into supported exact criteria.
   * Supported:
   * - Phone: exact 10 digits or 11 digits starting with 1
   * - Job ID: exact 8-10 numeric characters
   * - Case ID: uppercase C followed by exact 8 numeric characters
   */
  function parseSearchCriteria(text) {
    if (!text) return null;

    const raw = text.trim();
    const normalized = raw.replace(/\s+/g, ' ');

    const jobLabelMatch = normalized.match(/\bjob\s*id\b\s*[:#-]?\s*(\d{8,10})\b/i);
    if (jobLabelMatch) {
      return { type: 'job', value: jobLabelMatch[1] };
    }

    const caseLabelMatch = normalized.match(/\bcase\s*id\b\s*[:#-]?\s*(C\d{9})\b/i);
    if (caseLabelMatch) {
      return { type: 'case', value: caseLabelMatch[1].toUpperCase() };
    }

    if (/^C\d{9}$/i.test(normalized)) {
      return { type: 'case', value: normalized.toUpperCase() };
    }

    // State Farm claim number: (7 digits OR 1 letter + 6 digits) + letter + 4 digits + letter + optional 3-digit vehicle code
    // Examples: 0000000A0000A000, A000000A0000A000, 0000000A0000A (without vehicle code)
    if (/^(\d{7}|[A-Za-z]\d{6})[A-Za-z]\d{4}[A-Za-z](\d{3})?$/i.test(normalized)) {
      return { type: 'statefarm_claim', value: normalized.toUpperCase() };
    }

    // USAA claim number: 9-digit number, always starts with leading 0 (e.g. 000491232)
    // Job IDs are also 8-9 digits but always start with a non-zero digit (e.g. 107512803)
    if (/^\d{9}$/.test(normalized) && normalized.charAt(0) === '0') {
      return { type: 'usaa_claim', value: normalized };
    }

    // Plain digits-only checks come BEFORE formatted phone patterns.
    if (/^\d{8,9}$/.test(normalized)) {
      return { type: 'job', value: normalized };
    }

    if (/^\d{10}$/.test(normalized)) {
      // 10-digit plain number: ambiguous — could be job ID or phone. Match both.
      return { type: 'job_or_phone', value: normalized, digits: normalized };
    }

    if (/^1\d{10}$/.test(normalized)) {
      // 11-digit starting with 1 = US phone with country code.
      return { type: 'phone', value: normalized, digits: normalized.slice(1) };
    }

    // Formatted phone patterns (with dashes, spaces, parentheses, +1 etc.)
    const phoneDigits = stripNonNumeric(normalized);
    const formattedPhonePatterns = [
      /^\d{3}[-\s]\d{3}[-\s]\d{4}$/,
      /^1[-\s]\d{3}[-\s]\d{3}[-\s]\d{4}$/,
      /^\(\d{3}\)\s?\d{3}[-\s]?\d{4}$/,
      /^\+1[-\s]?\d{3}[-\s]?\d{3}[-\s]?\d{4}$/
    ];
    const isFormattedPhone = formattedPhonePatterns.some((pattern) => pattern.test(normalized));
    if (isFormattedPhone && (phoneDigits.length === 10 || (phoneDigits.length === 11 && phoneDigits.startsWith('1')))) {
      const canonicalDigits = phoneDigits.length === 11 ? phoneDigits.slice(1) : phoneDigits;
      return { type: 'phone', value: normalized, digits: canonicalDigits };
    }

    return null;
  }

  function normalizeText(text) {
    if (!text) return '';
    return text.replace(/\s+/g, ' ').trim();
  }

  function phoneMatchesRowText(rowText, digits) {
    if (!rowText || !digits || digits.length !== 10) return false;

    const area   = escapeRegExp(digits.slice(0, 3));
    const prefix = escapeRegExp(digits.slice(3, 6));
    const line   = escapeRegExp(digits.slice(6));
    const sep    = '[\\s.\\-]*';

    // Unmasked: 7605540134 | 760-554-0134 | (760) 554-0134 | 760.554.0134
    const unmaskedRegex = new RegExp(
      `(?:\\(${area}\\)|${area})${sep}${prefix}${sep}${line}`
    );
    if (unmaskedRegex.test(rowText)) return true;

    // Country code: +1 760-554-0134 | 1-760-554-0134
    const countryCodeRegex = new RegExp(
      `(?:\\+?1)?${sep}(?:\\(${area}\\)|${area})${sep}${prefix}${sep}${line}`
    );
    if (countryCodeRegex.test(rowText)) return true;

    // Masked: (XXX) XXX-0134 | XXX-XXX-0134 | ***-***-0134
    const last4 = escapeRegExp(digits.slice(-4));
    const maskedRegex = new RegExp(
      `[\\(\\[]?[Xx*]{3}[\\)\\]]?${sep}[Xx*]{3}${sep}${last4}`
    );
    return maskedRegex.test(rowText);
  }

  /**
   * Attempts to read the actual user-entered search term
   */
  function getSearchTermText() {
    // Top priority: the rendered search-chip div persists even when the user
    // clicks away to a calendar, dropdown, or tab — most stable source on VDI.
    const searchChip = document.querySelector('div[role="searchterm"]');
    if (searchChip) {
      const clone = searchChip.cloneNode(true);
      clone.querySelectorAll('button,[role="button"],svg,[aria-hidden="true"]').forEach(el => el.remove());
      const chipText = (clone.textContent || '').replace(/[\u00d7\u2715\u2716\u274c\u00d7]/g, '').trim();
      if (chipText) {
        SHIELD_LOG('getSearchTerm', `chip → "${chipText}"`);
        return chipText;
      }
    }

    const getElementSearchText = (element) => {
      if (!element) return '';
      if (typeof element.value === 'string') return element.value.trim();
      const ariaValueText = element.getAttribute && element.getAttribute('aria-valuetext');
      if (ariaValueText) return ariaValueText.trim();
      if (element.isContentEditable) return (element.innerText || '').trim();
      return (element.textContent || '').trim();
    };

    let activeControlValue = '';
    let fallbackControlValue = '';

    if (isInteractableSearchControl(lastInteractedSearchControl)) {
      const lastValue = getElementSearchText(lastInteractedSearchControl);
      if (lastValue && lastValue.length <= 120) {
        SHIELD_LOG('getSearchTerm', `lastInteracted → "${lastValue}"`);
        return lastValue;
      }
    }

    for (const selector of primarySearchSelectors) {
      const searchElements = document.querySelectorAll(selector);
      for (const element of searchElements) {
        if (!isInteractableSearchControl(element)) continue;

        const value = getElementSearchText(element);
        if (value && value.length <= 120) {
          if (!fallbackControlValue) fallbackControlValue = value;
          if (document.activeElement === element || (element.contains && element.contains(document.activeElement))) {
            activeControlValue = value;
          }
        }
      }
    }

    if (activeControlValue) {
      SHIELD_LOG('getSearchTerm', `activeControl → "${activeControlValue}"`);
      return activeControlValue;
    }

    if (fallbackControlValue) {
      SHIELD_LOG('getSearchTerm', `fallbackControl → "${fallbackControlValue}"`);
      return fallbackControlValue;
    }

    // VDI fallback: only return lastCapturedInputValue when it is a recognised
    // search term (caseid / jobid / phone).
    if (lastCapturedInputValue && parseSearchCriteria(lastCapturedInputValue)) {
      SHIELD_LOG('getSearchTerm', `lastCaptured → "${lastCapturedInputValue}"`);
      return lastCapturedInputValue;
    }

    SHIELD_LOG('getSearchTerm', 'no search term found → ""');
    return '';
  }

  function hideDivs() {
    injectHideStyle();
    targetDivIds.forEach(id => {
      const element = document.getElementById(id);
      if (element) element.style.display = 'none';
    });
  }

  function showDivs() {
    removeHideStyle();
    targetDivIds.forEach(id => {
      const element = document.getElementById(id);
      if (element) element.style.display = '';
    });
  }

  function hasDashboardContainers() {
    return targetDivIds.some((id) => !!document.getElementById(id));
  }

  /**
   * Returns true when a table row is an "expansion panel" or structural row
   * that must never be hidden by our filter.
   *
   * Swoop uses TWO table implementations:
   *   1. HTML table  — <tr> / <td>   (some legacy views)
   *   2. ARIA table  — div[role="row"] / div[role="cell"]  (Done, Drafts, etc.)
   *
   * The Done tab (and all dashboard tabs) use pure ARIA/div markup with NO <td>
   * elements. The previous check (tdCount <= 2) treated every ARIA row as an
   * expansion panel because tdCount is always 0 for div-based rows (0 <= 2).
   * This caused ALL rows to be skipped → containerHasMatch = false → hidden.
   *
   * Fixed logic:
   *   HTML rows  → expansion panel if  1 ≤ tdCount ≤ 2
   *   ARIA rows  → expansion panel if  1 ≤ cellCount ≤ 2
   *   Structural → expansion panel if  tdCount=0 AND cellCount=0
   *                (headers use role="columnheader", not role="cell")
   */
  function isExpansionPanelRow(row) {
    const tds = row.querySelectorAll(':scope > td');
    const tdCount = tds.length;
    const cells = row.querySelectorAll(':scope > [role="gridcell"], :scope > [role="cell"]');
    const cellCount = cells.length;

    // HTML table: expansion panel has 1-2 <td> children.
    // Guard tdCount > 0 so that ARIA rows (tdCount=0) are never caught here.
    if (tdCount > 0 && tdCount <= 2) {
      SHIELD_LOG('isExpansion', `SKIP HTML row (tds=${tdCount})`);
      return true;
    }

    // ARIA table: expansion panel has 1-2 role="cell" children.
    // Swoop data rows have 13 cells; expansion panels have 1.
    if (cellCount > 0 && cellCount <= 2) {
      SHIELD_LOG('isExpansion', `SKIP ARIA expansion row (cells=${cellCount})`);
      return true;
    }

    // Structural / header rows have NO <td> and NO role="cell" children
    // (headers use role="columnheader"). Skip them too.
    if (tdCount === 0 && cellCount === 0) {
      return true;
    }

    SHIELD_LOG('isExpansion', `DATA row — tds=${tdCount}, cells=${cellCount}`);
    return false;
  }

  /**
   * Returns the top-level section of a URL path, normalising the
   * optional /partner/ prefix so that e.g.:
   *   /partner/dispatch          → "dispatch"
   *   /partner/dispatch/job/123  → "dispatch"
   *   /partner/actions           → "actions"
   *   /partner/tasks             → "tasks" (legacy)
   *   /dispatch                  → "dispatch"
   */
  function getPathSection(href) {
    try {
      const parts = new URL(href).pathname.split('/').filter(Boolean);
      return (parts[0] === 'partner' ? parts[1] : parts[0]) || '';
    } catch { return ''; }
  }

  // Pages where the extension actively hides/filters data.
  // ALL other Swoop pages (case detail, settings, profile, etc.) are passive —
  // the extension must not hide or interfere with anything on those pages.
  const ACTIVE_SECTIONS = new Set(['dispatch', 'tasks', 'actions', 'reviews', 'dashboard']);

  function isActiveSectionUrl(href) {
    const section = getPathSection(href);
    if (ACTIVE_SECTIONS.has(section)) return true;
    // Fallback: if dashboard containers are present in the DOM, this IS an active
    // page regardless of URL. Handles hash-based routing (e.g. localhost:3000/#)
    // where the pathname is always '/' but dashboard elements are present.
    return hasDashboardContainers();
  }

  function getDataRowsFromContainer(container) {
    if (!container) return [];
    const rows = Array.from(container.querySelectorAll('tr, [role="row"]'));
    return rows.filter((row) => {
      const hasTableCells = !!row.querySelector('td');
      const hasRoleCells = !!row.querySelector('[role="cell"], [role="gridcell"]');
      return hasTableCells || hasRoleCells;
    });
  }

  function getNonDashboardDataRows() {
    const root = document.querySelector('main, [role="main"], body');
    if (!root) return [];
    const rows = Array.from(root.querySelectorAll('tr, [role="row"]'));
    return rows.filter((row) => {
      const hasTableCells = !!row.querySelector('td');
      const hasRoleCells = !!row.querySelector('[role="cell"], [role="gridcell"]');
      return hasTableCells || hasRoleCells;
    });
  }

  function resetRowFiltering() {
    targetDivIds.forEach(id => {
      const container = document.getElementById(id);
      if (!container) return;
      const hiddenRows = container.querySelectorAll('[data-swoopshield-hidden-row="1"]');
      hiddenRows.forEach(row => {
        row.style.display = '';
        row.removeAttribute('data-swoopshield-hidden-row');
      });
    });
  }

  function resetNonDashboardRows() {
    const rows = getNonDashboardDataRows();
    rows.forEach((row) => {
      if (row.getAttribute('data-swoopshield-hidden-row') === '1') {
        row.style.display = '';
        row.removeAttribute('data-swoopshield-hidden-row');
      }
    });
  }

  // cellTexts: array of individual cell values (preferred — avoids concat bugs)
  // rowText: fallback joined string (used only when no cells available)
  function rowMatchesCriteria(criteria, rowText, cellTexts) {
    if (!criteria) return false;

    if (criteria.type === 'case') {
      const target = criteria.value.toUpperCase();
      if (cellTexts && cellTexts.length > 0) {
        return cellTexts.some(c => c.toUpperCase().includes(target));
      }
      return rowText ? rowText.toUpperCase().includes(target) : false;
    }

    if (criteria.type === 'job') {
      if (cellTexts && cellTexts.length > 0) {
        return cellTexts.some(c => c.includes(criteria.value));
      }
      return rowText ? rowText.includes(criteria.value) : false;
    }

    if (criteria.type === 'phone') {
      const digits = criteria.digits || '';
      if (!digits) return false;
      if (cellTexts && cellTexts.length > 0) {
        return cellTexts.some(c => phoneMatchesRowText(c, digits));
      }
      return rowText ? phoneMatchesRowText(rowText, digits) : false;
    }

    if (criteria.type === 'job_or_phone') {
      const digits = criteria.digits || '';
      if (cellTexts && cellTexts.length > 0) {
        return cellTexts.some(c =>
          c.includes(criteria.value) || (digits && phoneMatchesRowText(c, digits))
        );
      }
      if (!rowText) return false;
      return rowText.includes(criteria.value) || (digits && phoneMatchesRowText(rowText, digits));
    }

    // Claim numbers (USAA / State Farm) are NOT present in dashboard row cells.
    // They live in popup screens. Swoop's own search API already filtered the
    // correct cases — our job is to trust those results and show all returned rows.
    if (criteria.type === 'usaa_claim' || criteria.type === 'statefarm_claim') {
      return true;
    }

    return false;
  }

  /**
   * Shows only rows that match current search criteria within dashboard containers.
   * Expansion panel rows (≤2 td cells) are always skipped — never hidden.
   */
  function filterRowsBySearchTerm(criteria) {
    if (!criteria) return;

    let anyContainerHasMatch = false;

    targetDivIds.forEach(id => {
      const container = document.getElementById(id);
      if (!container) return;

      const isDoneTab = id === 'dashboardTable-Done';
      let containerHasMatch = false;
      const rows = container.querySelectorAll('tr, [role="row"]');


      rows.forEach((row, idx) => {
        // Skip header rows (th only, no td)
        if (row.querySelector('th') && !row.querySelector('td')) return;

        const tdCount = row.querySelectorAll(':scope > td').length;
        const cellCount = row.querySelectorAll(':scope > [role="gridcell"], :scope > [role="cell"]').length;
        const colHeaderCount = row.querySelectorAll(':scope > [role="columnheader"]').length;

        // Never hide expansion panel rows — they belong to an already-matched
        // data row and contain tab content (History, Details, Tasks).
        const expansion = isExpansionPanelRow(row);

        if (expansion) return;

        // Extract each cell's value individually — avoids concat issues like
        // "CanceledC98477337" where adjacent cells have no whitespace separator.
        const cellEls = row.querySelectorAll('[role="cell"], [role="gridcell"], td');
        let cellTexts = null;
        let rowText = '';
        if (cellEls.length > 0) {
          cellTexts = Array.from(cellEls)
            .map(c => (c.innerText || c.textContent || '').trim())
            .filter(Boolean);
          rowText = cellTexts.join(' ');
        } else {
          rowText = normalizeText(row.innerText || row.textContent || '');
        }
        const isMatch = rowMatchesCriteria(criteria, rowText, cellTexts);

        if (isDoneTab && isMatch) {
          const searchVal = criteria.value || '';
          DONE_LOG(`── row[${idx}] MATCH FOUND ──`);
          if (cellTexts && cellTexts.length > 0) {
            cellTexts.forEach((val, i) => {
              const hit = val.toUpperCase().includes(searchVal.toUpperCase());
              DONE_LOG(`  cell[${i}]: "${val}".includes("${searchVal}") → ${hit}`);
            });
          } else {
            DONE_LOG(`  rowText: "${rowText.slice(0, 120)}".includes("${searchVal}") → ${rowText.toUpperCase().includes(searchVal.toUpperCase())}`);
          }
        }

        if (isMatch) {
          row.style.display = '';
          row.removeAttribute('data-swoopshield-hidden-row');
          containerHasMatch = true;
        } else {
          row.style.display = 'none';
          row.setAttribute('data-swoopshield-hidden-row', '1');
        }
      });

      container.style.display = containerHasMatch ? '' : 'none';
      if (containerHasMatch) anyContainerHasMatch = true;
    });

    lastFilterFoundMatches = anyContainerHasMatch;
  }

  function filterNonDashboardRows(criteria) {
    if (!criteria) return;
    const rows = getNonDashboardDataRows();
    rows.forEach((row) => {
      const rowText = normalizeText(row.innerText || row.textContent || '');
      const isMatch = rowMatchesCriteria(criteria, rowText);
      if (isMatch) {
        row.style.display = '';
        row.removeAttribute('data-swoopshield-hidden-row');
      } else {
        row.style.display = 'none';
        row.setAttribute('data-swoopshield-hidden-row', '1');
      }
    });
  }

  function hideNonDashboardRows() {
    const rows = getNonDashboardDataRows();
    rows.forEach((row) => {
      row.style.display = 'none';
      row.setAttribute('data-swoopshield-hidden-row', '1');
    });
  }

  /**
   * Checks the search term and updates div visibility.
   * Uses a criteria-key cache so that DOM mutations caused by user interactions
   * (expanding a dropdown row, opening a date picker, switching tabs) do NOT
   * re-trigger row filtering and hide the newly opened UI.
   */
  function checkAndUpdateVisibility() {
    const searchTermText = getSearchTermText();
    const criteria = parseSearchCriteria(searchTermText);
    const isDashboardContext = hasDashboardContainers();

    // ── NO SEARCH / INVALID SEARCH ────────────────────────────────────────
    // Behaves like old version: no cache, no passive guard.
    // hideDivs() is called every time so data is ALWAYS hidden when there
    // is no valid search — regardless of URL or React render timing.
    if (!criteria) {
      if (isDashboardContext) {
        resetRowFiltering();
        hideDivs();
      } else if (isActiveSectionUrl(location.href)) {
        // Only touch non-dashboard rows on known active sections
        // (dispatch, actions etc.) to avoid interfering with case-detail pages.
        resetNonDashboardRows();
        hideNonDashboardRows();
      } else {
        // Passive page, no containers: just keep CSS injected as a safety net.
        injectHideStyle();
      }
      // Clear key so the next valid-search run always executes fresh.
      lastAppliedCriteriaKey = null;
      return;
    }

    // ── VALID SEARCH ──────────────────────────────────────────────────────
    // Passive page guard: don't filter on case-detail / settings pages.
    if (!isActiveSectionUrl(location.href)) return;

    // Cache: skip re-filtering when nothing changed — prevents expansion
    // panels / open dropdowns from being collapsed by the 500ms interval.
    const criteriaKey = criteria.type + ':' + criteria.value + '|dash:' + isDashboardContext;
    if (criteriaKey === lastAppliedCriteriaKey) return;
    lastAppliedCriteriaKey = criteriaKey;

    if (isDashboardContext) {
      targetDivIds.forEach(id => {
        const el = document.getElementById(id);
        if (el) el.style.display = 'none';
      });
      removeHideStyle();
      filterRowsBySearchTerm(criteria);
    } else {
      resetNonDashboardRows();
      filterNonDashboardRows(criteria);
    }
  }

  /**
   * Initialize the extension
   */
  function initialize() {
    checkAndUpdateVisibility();

    const handleSearchControlInteraction = (event) => {
      const target = event.target;
      const controlFromTarget = getPrimarySearchControlFromNode(target);

      const NON_SEARCH_TYPES = new Set([
        'date','time','datetime-local','number','range','color',
        'month','week','file','checkbox','radio',
        'button','submit','reset','image','hidden','password'
      ]);
      const isTextLikeInput = target && (
        (target.tagName === 'INPUT' &&
          !NON_SEARCH_TYPES.has((target.getAttribute('type') || 'text').toLowerCase())) ||
        target.tagName === 'TEXTAREA' ||
        target.isContentEditable
      );

      let searchRelatedChange = false;

      if (isTextLikeInput) {
        const rawValue = typeof target.value === 'string'
          ? target.value.trim()
          : (target.innerText || target.textContent || '').trim();
        if (rawValue.length <= 120) {
          lastCapturedInputValue = rawValue;
          SHIELD_LOG('interaction', `text input captured: "${rawValue}"`);
        }
        searchRelatedChange = true;
      }

      if (isInteractableSearchControl(controlFromTarget)) {
        lastInteractedSearchControl = controlFromTarget;
        searchRelatedChange = true;
      }

      // Only call checkAndUpdateVisibility when a search-related element was
      // interacted with. Clicks on dropdown tabs, calendar days, edit buttons,
      // accordion toggles etc. must NOT trigger a re-filter.
      if (searchRelatedChange) {
        SHIELD_LOG('interaction', `search-related change → checkAndUpdateVisibility`);
        checkAndUpdateVisibility();
      } else {
        SHIELD_LOG('interaction', `non-search element (${target.tagName}) — SKIPPED`);
      }
    };

    document.addEventListener('focusin', handleSearchControlInteraction, true);
    document.addEventListener('input', handleSearchControlInteraction, true);
    document.addEventListener('change', handleSearchControlInteraction, true);
    document.addEventListener('keyup', handleSearchControlInteraction, true);

    // Called on every detected SPA navigation (URL change).
    function onSpaNavigation() {
      const oldSection = getPathSection(lastHref);
      const newSection = getPathSection(location.href);
      const oldHref = lastHref;
      lastHref = location.href;

      SHIELD_LOG('nav', `URL: "${oldHref}" → "${location.href}" | sections: "${oldSection}" → "${newSection}"`);

      // ── PASSIVE page (case detail, settings, profile, etc.) ───────────────
      // Undo hiding only when coming FROM an active section to a passive one.
      // Passive → Passive navigation (e.g. /login → /# on localhost) must NOT
      // remove the CSS — doing so would expose data on the next active render.
      if (!isActiveSectionUrl(location.href)) {
        const wasActive = isActiveSectionUrl(oldHref);
        if (wasActive) {
          // Active → Passive: fully restore so the passive page is unaffected.
          removeHideStyle();
          resetRowFiltering();
          resetNonDashboardRows();
        }
        // Always clear state so next active-page visit starts fresh.
        lastAppliedCriteriaKey = null;
        lastFilterFoundMatches = false;
        return;
      }

      // ── Within-section navigation on an ACTIVE page ───────────────────────
      // e.g. /partner/dispatch → /partner/dispatch/job/123/history
      // Do NOT reset — expansion panel must remain visible.
      if (oldSection && oldSection === newSection) {
        SHIELD_LOG('nav', `SAME active section "${newSection}" — no reset, expansion panel preserved`);
        return;
      }

      // ── True section change between two ACTIVE pages ──────────────────────
      // e.g. dispatch → actions, dispatch → reviews
      SHIELD_LOG('nav', `ACTIVE section change "${oldSection}" → "${newSection}" — full reset`);
      lastAppliedCriteriaKey = null;
      lastFilterFoundMatches = false;
      lastCapturedInputValue = '';
      lastInteractedSearchControl = null;
      injectHideStyle();
      clearTimeout(observerDebounceTimer);
      checkAndUpdateVisibility();
    }

    let observerDebounceTimer = null;
    const observer = new MutationObserver(() => {
      if (location.href !== lastHref) {
        onSpaNavigation();
        return;
      }

      // ── CASE A: No valid search ───────────────────────────────────────────
      const hasValidCriteria = (
        lastAppliedCriteriaKey &&
        !lastAppliedCriteriaKey.startsWith('empty') &&
        !lastAppliedCriteriaKey.startsWith('invalid:')
      );

      if (!hasValidCriteria) {
        // Only inject hide style / hide rows on ACTIVE sections.
        // On passive pages (case detail, settings, etc.), never touch the DOM.
        if (isActiveSectionUrl(location.href)) {
          injectHideStyle();
          // Immediately hide any containers that are already in the DOM.
          // This closes the 150ms debounce gap: containers hidden the instant
          // React mounts them, not 150ms later. Critical for VDI first-open.
          targetDivIds.forEach(id => {
            const el = document.getElementById(id);
            if (el && el.style.display !== 'none') el.style.display = 'none';
          });
          if (!hasDashboardContainers()) {
            hideNonDashboardRows();
          }
        }
        clearTimeout(observerDebounceTimer);
        observerDebounceTimer = setTimeout(checkAndUpdateVisibility, 150);
        return;
      }

      // ── CASE B: Valid criteria, no matches found yet ──────────────────────
      // Fix 3: Only reset key when containers have rows (data loaded but no
      // match found yet). If containers are EMPTY (still loading), wait — do NOT
      // reset the key. This prevents the Done-tab timing bug AND avoids
      // prematurely re-filtering expansion panels that briefly appear empty.
      if (!lastFilterFoundMatches) {
        const hasRowsInAnyContainer = targetDivIds.some(id => {
          const c = document.getElementById(id);
          if (!c) return false;
          // Count rows that we own (hidden or visible) plus any untagged rows > 1
          const total = c.querySelectorAll('tr, [role="row"]').length;
          return total > 1; // >1 to skip header-only state
        });

        if (hasRowsInAnyContainer) {
          SHIELD_LOG('observer', 'CASE B — rows exist but no match yet → reset key to re-filter');
          lastAppliedCriteriaKey = null;
        } else {
          SHIELD_LOG('observer', 'CASE B — containers empty (loading) → waiting, no reset');
        }
      } else {
        SHIELD_LOG('observer', 'CASE C — matches showing → criteria key cache will SKIP re-filter');
      }

      clearTimeout(observerDebounceTimer);
      observerDebounceTimer = setTimeout(checkAndUpdateVisibility, 150);
    });

    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
      characterDataOldValue: false
    });

    // Fix 4: setInterval guard.
    // Don't re-filter while data is actively showing (lastFilterFoundMatches=true
    // AND key is set). This prevents the 500ms timer from re-running filterRowsBySearchTerm
    // when a dropdown is open, which would collapse the expansion panel.
    setInterval(() => {
      if (location.href !== lastHref) {
        onSpaNavigation();
      } else if (lastAppliedCriteriaKey === null || !lastFilterFoundMatches) {
        // Only call when no criteria applied yet OR no matches shown yet.
        // When data is actively displayed (matches=true, key set), skip.
        SHIELD_LOG('interval', `checkAndUpdateVisibility (key=${lastAppliedCriteriaKey}, matches=${lastFilterFoundMatches})`);
        checkAndUpdateVisibility();
      } else {
        SHIELD_LOG('interval', `SKIP — data showing, key="${lastAppliedCriteriaKey}"`);
      }
    }, 500);

    window.addEventListener('popstate', onSpaNavigation);
    window.addEventListener('hashchange', onSpaNavigation);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initialize);
  } else {
    initialize();
  }

  console.log('AVSAge-SwoopShield v1.14.0 loaded — Actions tab support (dashboardTable-Actions-Open)');
})();
