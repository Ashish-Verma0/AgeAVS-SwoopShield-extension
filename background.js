// AVSAge-SwoopShield Background Service Worker

const MATCH_PREFIXES = [
  'https://app.joinswoop.com/',
  'http://localhost:3000/'
];

const TARGET_IDS = [
  'dashboardTable-Drafts', 'dashboardTable-Scheduled', 'dashboardTable-Pending',
  'dashboardTable-InProgress', 'dashboardTable-Escalations',
  'dashboardTable-Monitoring', 'dashboardTable-Done',
  'dashboardTable-Actions-Open', 'dashboardTable-Tasks-Open'
];

function isMatchingUrl(url) {
  if (!url) return false;
  if (url.startsWith('chrome://') || url.startsWith('chrome-extension://')) return false;
  return MATCH_PREFIXES.some(prefix => url.startsWith(prefix));
}

// Tiny pre-hide function injected at navigation START (before React renders).
// Creates the same CSS style element that content.js uses — so removeHideStyle()
// in content.js can cleanly remove it by ID when a valid search is entered.
function preHideFunc() {
  const ID = 'swoopshield-hide-style';
  if (document.getElementById(ID)) return;
  const ids = [
    'dashboardTable-Drafts', 'dashboardTable-Scheduled', 'dashboardTable-Pending',
    'dashboardTable-InProgress', 'dashboardTable-Escalations',
    'dashboardTable-Monitoring', 'dashboardTable-Done',
    'dashboardTable-Actions-Open', 'dashboardTable-Tasks-Open'
  ];
  const css = ids.map(id => '#' + id).join(',') + '{display:none!important}';
  const style = document.createElement('style');
  style.id = ID;
  style.textContent = css;
  (document.head || document.documentElement).appendChild(style);
}

async function injectPreHide(tabId) {
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      func: preHideFunc,
      injectImmediately: true   // inject as early as possible — before React renders
    });
  } catch (_) {}
}

async function injectFullScript(tabId) {
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['content.js']
    });
  } catch (_) {}
}

async function injectIntoAllMatchingTabs() {
  try {
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      if (tab.id && isMatchingUrl(tab.url)) {
        await injectFullScript(tab.id);
      }
    }
  } catch (_) {}
}

// ── Tab navigation listener ────────────────────────────────────────────────
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (!isMatchingUrl(tab.url)) return;

  if (changeInfo.status === 'loading') {
    // STEP 1: Inject hide CSS immediately at navigation start.
    // This fires before the page's JavaScript (including React) runs —
    // guaranteeing zero flash-of-data on new tab / URL navigation.
    await injectPreHide(tabId);
  }

  if (changeInfo.status === 'complete') {
    // STEP 2: Inject full content.js after page load.
    // Guard in content.js prevents double-execution if manifest
    // document_start injection already ran.
    await injectFullScript(tabId);
  }
});

// ── Chrome startup: session-restored tabs ─────────────────────────────────
chrome.runtime.onStartup.addListener(injectIntoAllMatchingTabs);

// ── Extension installed / updated ─────────────────────────────────────────
chrome.runtime.onInstalled.addListener(injectIntoAllMatchingTabs);
