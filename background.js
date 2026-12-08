/**
 * Background Service Worker for SEO Inspector Pro
 * Handles extension events, storage, context menus and message passing
 * between the popup / side panel and the content script.
 */

/* ---------------------------------------------------------------------------
 * Lifecycle
 * ------------------------------------------------------------------------ */

chrome.runtime.onInstalled.addListener((details) => {
  // Drop analyses produced by the previous version so a stale cached report
  // can never be mistaken for a fresh one after an update.
  if (details && (details.reason === "install" || details.reason === "update")) {
    chrome.storage.local.remove([
      "analysisData",
      "headingData",
      "hiddenData",
      "schemaData",
      "linkData",
      "imageData",
      "technicalData",
      "contentData",
      "socialData",
      "hreflangData",
      "technologyData",
      "schemaGraphData",
    ]);
  }

  // Opening the toolbar popup and the side panel stay independent: the popup
  // is the default action surface, the side panel can be opened on demand.
  if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
    chrome.sidePanel
      .setPanelBehavior({ openPanelOnActionClick: false })
      .catch(() => {});
  }

  createContextMenus();
  seedDefaultSettings();
});

if (chrome.runtime.onStartup) {
  chrome.runtime.onStartup.addListener(seedDefaultSettings);
}

function createContextMenus() {
  const items = [
    { id: "copy-serp", title: "Copy SERP as CSV" },
    { id: "export-json", title: "Export SERP as JSON" },
    { id: "export-tsv", title: "Export SERP as TSV" },
  ];

  // create() throws if an id already exists, which happens on reload.
  chrome.contextMenus.removeAll(() => {
    items.forEach((item) => {
      chrome.contextMenus.create(
        { id: item.id, title: item.title, contexts: ["action"] },
        () => void chrome.runtime.lastError
      );
    });
  });
}

function seedDefaultSettings() {
  chrome.storage.local.get(
    [
      "serpEnabled",
      "highlightDomain",
      "competitorDomains",
      "headingFilters",
      "hiddenFilters",
    ],
    (settings) => {
      const defaults = {};

      if (settings.serpEnabled === undefined) defaults.serpEnabled = true;
      if (settings.highlightDomain === undefined) defaults.highlightDomain = "";
      if (!Array.isArray(settings.competitorDomains)) {
        defaults.competitorDomains = [];
      }
      if (!settings.headingFilters) defaults.headingFilters = {};
      if (!settings.hiddenFilters) defaults.hiddenFilters = {};

      if (Object.keys(defaults).length > 0) {
        chrome.storage.local.set(defaults);
      }
    }
  );
}

/* ---------------------------------------------------------------------------
 * Context menu exports
 * ------------------------------------------------------------------------ */

chrome.contextMenus.onClicked.addListener((info) => {
  chrome.storage.local.get(["serpData"], (result) => {
    const data = result.serpData;
    if (!data || !Array.isArray(data.results) || data.results.length === 0) {
      return;
    }

    if (info.menuItemId === "copy-serp") {
      downloadText(formatCsv(data), "serp-data.csv", "text/csv");
    }
    if (info.menuItemId === "export-json") {
      downloadText(
        JSON.stringify(data, null, 2),
        "serp-data.json",
        "application/json"
      );
    }
    if (info.menuItemId === "export-tsv") {
      downloadText(formatTsv(data), "serp-data.tsv", "text/tab-separated-values");
    }
  });
});

function downloadText(content, filename, mimeType) {
  const blob = new Blob([content], { type: `${mimeType};charset=utf-8;` });
  const url = URL.createObjectURL(blob);

  chrome.downloads.download({ url, filename, saveAs: false }, () => {
    // Give Chrome a moment to start the download before releasing the blob.
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    void chrome.runtime.lastError;
  });
}

/* ---------------------------------------------------------------------------
 * Network proxy
 * ------------------------------------------------------------------------ */

const FETCH_TEXT_MAX = 500 * 1024;
const FETCH_TEXT_TIMEOUT = 15000;

function fetchForInspector(rawUrl) {
  return new Promise((resolve) => {
    let target;
    try {
      target = new URL(String(rawUrl || ""));
    } catch {
      resolve({ ok: false, status: 0, error: "That URL is not valid." });
      return;
    }

    if (target.protocol !== "http:" && target.protocol !== "https:") {
      resolve({
        ok: false,
        status: 0,
        error: "Only http and https URLs can be fetched.",
      });
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TEXT_TIMEOUT);

    fetch(target.href, {
      cache: "no-store",
      credentials: "include",
      redirect: "follow",
      signal: controller.signal,
    })
      .then(async (response) => {
        const text = await response.text();
        const headers = {};
        response.headers.forEach((value, key) => {
          headers[key] = value;
        });

        resolve({
          ok: response.ok,
          status: response.status,
          finalUrl: response.url || target.href,
          redirected: response.redirected,
          headers,
          text:
            text.length > FETCH_TEXT_MAX
              ? text.slice(0, FETCH_TEXT_MAX)
              : text,
          truncated: text.length > FETCH_TEXT_MAX,
        });
      })
      .catch((error) => {
        resolve({
          ok: false,
          status: 0,
          error:
            error && error.name === "AbortError"
              ? "Request timed out."
              : "Request failed.",
        });
      })
      .finally(() => clearTimeout(timer));
  });
}

/* ---------------------------------------------------------------------------
 * Messages
 * ------------------------------------------------------------------------ */

const STORAGE_KEYS_BY_TYPE = {
  "serp-data": "serpData",
  "heading-data": "headingData",
  "hidden-data": "hiddenData",
  "schema-data": "schemaData",
  "link-data": "linkData",
  "image-data": "imageData",
  "technical-data": "technicalData",
  "content-data": "contentData",
  "competitor-data": "competitorData",
  "analysis-complete": "analysisData",
};

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.type) return;

  // The popup's own fetch() is unreliable for cross-origin files such as
  // robots.txt and sitemap.xml. The service worker owns the host permissions,
  // so it does the request and hands back the text.
  if (message.type === "fetch-text") {
    fetchForInspector(message.url).then(sendResponse);
    return true;
  }

  const storageKey = STORAGE_KEYS_BY_TYPE[message.type];
  if (storageKey) {
    const payload = { [storageKey]: message.data };

    if (message.type === "serp-data") {
      payload.serpLastUpdated = new Date().toISOString();
      updateBadge(message.data && message.data.total);
    }

    chrome.storage.local.set(payload, () => {
      void chrome.runtime.lastError;
      sendResponse({ status: "stored" });
    });
    return true;
  }

  if (message.type === "toggle-serp") {
    chrome.storage.local.set({ serpEnabled: message.enabled !== false });
    updateBadge(message.enabled === false ? 0 : undefined);
    sendResponse({ status: "updated" });
    return true;
  }

  if (message.type === "open-side-panel") {
    const windowId = sender.tab
      ? sender.tab.windowId
      : message.windowId;

    if (chrome.sidePanel && chrome.sidePanel.open) {
      chrome.sidePanel
        .open(windowId ? { windowId } : {})
        .then(() => sendResponse({ status: "opened" }))
        .catch((error) => sendResponse({ status: "error", error: error.message }));
      return true;
    }

    sendResponse({ status: "unsupported" });
    return true;
  }

  if (message.type === "download-file") {
    downloadText(
      message.content || "",
      message.filename || "export.txt",
      message.mimeType || "text/plain"
    );
    sendResponse({ status: "started" });
    return true;
  }

  return false;
});

// Show the number of organic results on the toolbar icon
function updateBadge(total) {
  if (!chrome.action || !chrome.action.setBadgeText) return;

  if (total === undefined) {
    chrome.storage.local.get(["serpData"], (result) => {
      const count =
        result.serpData && Array.isArray(result.serpData.results)
          ? result.serpData.results.length
          : 0;
      paintBadge(count);
    });
    return;
  }

  paintBadge(Number(total) || 0);
}

function paintBadge(count) {
  chrome.action.setBadgeText({ text: count > 0 ? String(count) : "" });
  if (chrome.action.setBadgeBackgroundColor) {
    chrome.action.setBadgeBackgroundColor({ color: "#4285F4" });
  }
}

/* ---------------------------------------------------------------------------
 * Export helpers
 * ------------------------------------------------------------------------ */

function formatCsv(data) {
  if (!data || !Array.isArray(data.results)) return "No data available";

  const header = "Rank,Title,URL,Description,Domain,Featured Snippet";
  const rows = data.results.map((result, index) =>
    [
      index + 1,
      csvValue(result.title),
      csvValue(result.url),
      csvValue(result.description),
      csvValue(result.domain),
      result.featuredSnippet === undefined
        ? "N/A"
        : result.featuredSnippet
        ? "Yes"
        : "No",
    ].join(",")
  );

  return [header, ...rows].join("\n");
}

function formatTsv(data) {
  if (!data || !Array.isArray(data.results)) return "No data available";

  const header = "Rank\tTitle\tURL\tDescription\tDomain\tFeatured Snippet";
  const rows = data.results.map((result, index) =>
    [
      index + 1,
      tsvValue(result.title),
      tsvValue(result.url),
      tsvValue(result.description),
      tsvValue(result.domain),
      result.featuredSnippet === undefined
        ? "N/A"
        : result.featuredSnippet
        ? "Yes"
        : "No",
    ].join("\t")
  );

  return [header, ...rows].join("\n");
}

// Always quote: never double-wrap an already quoted value.
function csvValue(value) {
  const text = value === undefined || value === null ? "" : String(value);
  return '"' + text.replace(/"/g, '""') + '"';
}

function tsvValue(value) {
  const text = value === undefined || value === null ? "" : String(value);
  if (text.includes("\t") || text.includes("\n") || text.includes('"')) {
    return '"' + text.replace(/"/g, '""') + '"';
  }
  return text;
}
