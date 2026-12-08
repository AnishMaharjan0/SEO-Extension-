/**
 * Popup Script for SEO Inspector Pro
 * Requests the page analysis from the content script, renders every tab and
 * handles settings / exports.
 */

document.addEventListener("DOMContentLoaded", init);

// Must match CONTENT_SCRIPT_VERSION in content.js.
const EXPECTED_CONTENT_VERSION = "1.4.2";

const state = {
  tabId: null,
  pageUrl: "",
  analysis: null,
  analysisError: null,
  staleScript: false,
  settings: {
    competitorDomains: [],
    darkMode: false,
    autoRefresh: false,
  },
  competitors: [],
  brokenLinks: null,
  schemaView: "visual",
  headingView: "outline",
  linkView: "all",
  imageView: "all",
  pageData: null,
  robots: null,
  sitemap: null,
  discoveryLoaded: false,
  contentOptions: {
    excludeNav: false,
    excludeFooter: false,
    excludeSidebar: false,
    excludeAds: false,
    keyword: "",
  },
};

/* ---------------------------------------------------------------------------
 * Boot
 * ------------------------------------------------------------------------ */

async function init() {
  bindTabs();
  bindHeaderActions();
  bindHeadingViews();
  bindSchemaActions();
  bindLinkControls();
  bindImageView();
  bindContentControls();
  bindCompetitorControls();
  bindPerformanceControls();
  bindSettings();
  bindAdvancedControls();

  await loadSettings();
  await loadAnalysis();

  renderEverything();
  void loadDiscoveryFiles(false);
  renderFooterVersion();
}

function renderFooterVersion() {
  const node = document.getElementById("footer-version");
  if (!node) return;

  try {
    node.textContent = `v${chrome.runtime.getManifest().version}`;
  } catch {
    node.textContent = "";
  }
}

function bindTabs() {
  const buttons = Array.from(document.querySelectorAll(".tab-btn"));
  const contents = Array.from(document.querySelectorAll(".tab-content"));
  const nav = document.querySelector(".tabs-nav");

  if (nav) nav.setAttribute("role", "tablist");

  buttons.forEach((button) => {
    const tabId = button.dataset.tab;
    button.id = `tab-btn-${tabId}`;
    button.setAttribute("role", "tab");
    button.setAttribute(
      "aria-selected",
      button.classList.contains("active") ? "true" : "false"
    );

    button.addEventListener("click", () => showTab(tabId));

    button.addEventListener("keydown", (event) => {
      const index = buttons.indexOf(button);
      let next = null;

      if (event.key === "ArrowRight") next = (index + 1) % buttons.length;
      if (event.key === "ArrowLeft")
        next = (index - 1 + buttons.length) % buttons.length;
      if (event.key === "Home") next = 0;
      if (event.key === "End") next = buttons.length - 1;
      if (next === null) return;

      event.preventDefault();
      buttons[next].focus();
      showTab(buttons[next].dataset.tab);
    });
  });

  contents.forEach((content) => {
    content.setAttribute("role", "tabpanel");
    content.setAttribute(
      "aria-labelledby",
      `tab-btn-${content.id.replace(/^tab-/, "")}`
    );
  });

  function showTab(tabId) {
    contents.forEach((content) => content.classList.remove("active"));
    buttons.forEach((button) => {
      const active = button.dataset.tab === tabId;
      button.classList.toggle("active", active);
      button.setAttribute("aria-selected", active ? "true" : "false");
      button.tabIndex = active ? 0 : -1;
    });

    const target = document.getElementById(`tab-${tabId}`);
    if (target) target.classList.add("active");
  }

  window.seoInspectorShowTab = showTab;
  showTab("overview");
}

function bindHeaderActions() {
  const sidePanelButton = document.getElementById("btn-open-sidepanel");
  if (sidePanelButton) {
    sidePanelButton.addEventListener("click", () => {
      chrome.windows.getCurrent((currentWindow) => {
        chrome.sidePanel
          .open({ windowId: currentWindow.id })
          .catch((error) => console.warn(error));
      });
    });
  }

  const rescanButton = document.getElementById("btn-rescan");
  if (rescanButton) {
    rescanButton.addEventListener("click", async () => {
      if (rescanButton.disabled) return;

      rescanButton.disabled = true;
      rescanButton.textContent = "Scanning…";

      await loadAnalysis();
      renderEverything();

      state.discoveryLoaded = false;
      await loadDiscoveryFiles(true);

      rescanButton.textContent = "Updated";
      window.setTimeout(() => {
        rescanButton.textContent = "Rescan";
        rescanButton.disabled = false;
      }, 1000);
    });
  }
}

/* ---------------------------------------------------------------------------
 * Data access
 * ------------------------------------------------------------------------ */

function getActiveTab() {
  return new Promise((resolve) => {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      resolve(tabs && tabs[0] ? tabs[0] : null);
    });
  });
}

function sendToTab(tabId, message) {
  return new Promise((resolve) => {
    chrome.tabs.sendMessage(tabId, message, (response) => {
      if (chrome.runtime.lastError) {
        resolve(null);
        return;
      }
      resolve(response);
    });
  });
}

async function loadAnalysis() {
  const tab = await getActiveTab();
  if (!tab || !tab.id) {
    state.analysisError = "No active tab.";
    return;
  }

  state.tabId = tab.id;
  state.pageUrl = tab.url || "";
  state.analysisError = null;
  state.staleScript = false;

  let response = await requestAnalysis(tab.id);
  let data = response && response.status === "ok" ? response.data : null;
  if (response && response.status === "error") {
    state.analysisError = response.error || "The page analysis failed.";
  }

  // A content script from an older install is still running in this tab
  // (extension updated, page not reloaded). Re-inject the current script and
  // ask again instead of showing stale/missing data such as an empty schema.
  if (!isCompleteAnalysis(response)) {
    const injected = await injectContentScript(tab.id);
    if (injected) {
      response = await requestAnalysis(tab.id);
      if (response && response.status === "ok" && response.data) data = response.data;
      if (response && response.status === "error") {
        state.analysisError = response.error || state.analysisError;
      }
    }
    state.staleScript = !isCompleteAnalysis(response);
  }

  // Very old content script that does not understand the new message type.
  if (!data) {
    const legacy = await sendToTab(tab.id, {
      type: "initiate-analysis",
      options: { content: state.contentOptions },
    });
    if (legacy && legacy.status === "ok" && legacy.data) {
      data = legacy.data;
      state.staleScript =
        legacy.scriptVersion !== EXPECTED_CONTENT_VERSION || !data.schemaGraph;
    } else if (legacy && legacy.status === "error") {
      state.analysisError = legacy.error || state.analysisError;
    }
  }

  if (data) {
    state.analysis = normalizeAnalysis(data);
    if (!data.schemaGraph) state.staleScript = true;
    return;
  }

  // Last resort: a cached analysis for this exact URL.
  const stored = await storageGet(["analysisData"]);
  const storedAnalysis = stored.analysisData;

  if (storedAnalysis && storedAnalysis.pageUrl === state.pageUrl) {
    state.analysis = normalizeAnalysis(storedAnalysis);
    state.staleScript = true;
  } else {
    state.analysis = null;
    state.contentUnavailable = true;
  }
}

function requestAnalysis(tabId) {
  return sendToTab(tabId, {
    type: "analyze-v2",
    options: { content: state.contentOptions },
  });
}

function isCompleteAnalysis(response) {
  return Boolean(
    response &&
      response.status === "ok" &&
      response.data &&
      response.scriptVersion === EXPECTED_CONTENT_VERSION &&
      response.data.scriptVersion === EXPECTED_CONTENT_VERSION &&
      response.data.schemaGraph &&
      Array.isArray(response.data.schemaGraph.roots)
  );
}

function injectContentScript(tabId) {
  return new Promise((resolve) => {
    if (!chrome.scripting || !chrome.scripting.executeScript) {
      resolve(false);
      return;
    }
    try {
      chrome.scripting.executeScript(
        { target: { tabId }, files: ["content.js"] },
        () => resolve(!chrome.runtime.lastError)
      );
    } catch (error) {
      resolve(false);
    }
  });
}

function normalizeAnalysis(raw) {
  const analysis = raw || {};

  analysis.headings = Array.isArray(analysis.headings) ? analysis.headings : [];
  analysis.links = Array.isArray(analysis.links) ? analysis.links : [];
  analysis.images = Array.isArray(analysis.images) ? analysis.images : [];
  analysis.hiddenElements = Array.isArray(analysis.hiddenElements)
    ? analysis.hiddenElements
    : [];

  analysis.h1Count =
    typeof analysis.h1Count === "number"
      ? analysis.h1Count
      : analysis.headings.filter((heading) => heading && heading.level === 1).length;
  analysis.h2Count =
    typeof analysis.h2Count === "number"
      ? analysis.h2Count
      : analysis.headings.filter((heading) => heading && heading.level === 2).length;
  analysis.h3Count =
    typeof analysis.h3Count === "number"
      ? analysis.h3Count
      : analysis.headings.filter((heading) => heading && heading.level === 3).length;

  analysis.linkSummary = {
    total: analysis.links.length,
    internal: 0,
    external: 0,
    nofollow: 0,
    sponsored: 0,
    ugc: 0,
    emptyHref: 0,
    hidden: 0,
    newTab: 0,
    byLocation: {},
    ...(analysis.linkSummary || {}),
  };
  analysis.linkSummary.total = analysis.links.length;

  analysis.imageSummary = {
    total: analysis.images.length,
    missingAlt: 0,
    emptyAlt: 0,
    lazy: 0,
    hidden: 0,
    oversized: 0,
    byFormat: {},
    ...(analysis.imageSummary || {}),
  };
  analysis.imageSummary.total = analysis.images.length;

  const technicalDefaults = {
    canonical: { status: "Not set", ok: false },
    robots: { status: "Not set", ok: false },
    "x-robots-tag": {
      status: "Not accessible from the page",
      ok: false,
      unavailable: true,
    },
    https: { status: "Not verified", ok: false },
    redirects: { status: "None", ok: true },
    hreflang: { status: "Not configured", ok: false },
    viewport: { status: "Not set", ok: false },
    rendered: { status: "Not verified", ok: false },
  };
  analysis.technical = { ...technicalDefaults, ...(analysis.technical || {}) };

  if (analysis.social) {
    const social = analysis.social;
    social.og = social.og || {};
    social.twitter = social.twitter || {};
    social.checks = Array.isArray(social.checks) ? social.checks : [];
    social.summary = {
      total: social.checks.length,
      passed: 0,
      warnings: 0,
      errors: 0,
      ...(social.summary || {}),
    };
    social.effective = {
      title: analysis.metaTitle || "",
      description: analysis.metaDescription || "",
      url: analysis.pageUrl || "",
      image: "",
      ...(social.effective || {}),
    };
  }

  const hreflangDetails = analysis.hreflangDetails || {};
  const hreflangEntries = Array.isArray(hreflangDetails.entries)
    ? hreflangDetails.entries
    : [];
  analysis.hreflangDetails = {
    entries: hreflangEntries,
    issues: Array.isArray(hreflangDetails.issues) ? hreflangDetails.issues : [],
    summary: {
      total: hreflangEntries.length,
      languages: 0,
      hasXDefault: false,
      selfReferencing: false,
      duplicates: 0,
      invalid: 0,
      relative: 0,
      ...(hreflangDetails.summary || {}),
    },
  };

  const technologies = analysis.technologies || {};
  analysis.technologies = {
    items: Array.isArray(technologies.items) ? technologies.items : [],
    groups: Array.isArray(technologies.groups) ? technologies.groups : [],
  };

  if (analysis.content) {
    const content = analysis.content;
    content.topKeywords = Array.isArray(content.topKeywords)
      ? content.topKeywords
      : [];
    content.bigrams = Array.isArray(content.bigrams) ? content.bigrams : [];
    content.trigrams = Array.isArray(content.trigrams) ? content.trigrams : [];
    content.semanticSuggestions = Array.isArray(content.semanticSuggestions)
      ? content.semanticSuggestions
      : [];
    content.paragraphStats = {
      count: 0,
      averageWords: 0,
      longestWords: 0,
      longCount: 0,
      shortCount: 0,
      longest: [],
      ...(content.paragraphStats || {}),
    };
    content.sentenceStats = {
      count: 0,
      average: 0,
      longest: 0,
      longCount: 0,
      shortCount: 0,
      ...(content.sentenceStats || {}),
    };
    content.headingRelevance = {
      score: 0,
      total: 0,
      weak: [],
      ...(content.headingRelevance || {}),
    };
    content.thinContent = {
      isThin: false,
      score: 100,
      errorCount: 0,
      warningCount: 0,
      infoCount: 0,
      reasons: [],
      ...(content.thinContent || {}),
    };
  }

  if (analysis.performance) {
    const performanceData = analysis.performance;
    performanceData.largeImages = Array.isArray(performanceData.largeImages)
      ? performanceData.largeImages
      : [];
    performanceData.renderBlocking = Array.isArray(
      performanceData.renderBlocking
    )
      ? performanceData.renderBlocking
      : [];
  }

  if (
    !analysis.schemaGraph ||
    !Array.isArray(analysis.schemaGraph.roots) ||
    (analysis.schemaGraph.roots.length === 0 &&
      Array.isArray(analysis.structuredData) &&
      analysis.structuredData.length > 0)
  ) {
    analysis.schemaGraph = buildFallbackSchemaGraph(analysis.structuredData);
  }

  return analysis;
}

// Rebuild a schema graph from the raw structured data. Used when the content
// script is older than the popup and never sent schemaGraph.
function buildFallbackSchemaGraph(structuredData) {
  const roots = [];
  let invalid = 0;

  const pushEntity = (implementation, block, rawTypeOverride) => {
    if (!block || typeof block !== "object" || Array.isArray(block)) return;
    const rawType = rawTypeOverride || block["@type"] || block.vocabulary || block.type;
    const types = Array.isArray(rawType)
      ? rawType.map((value) => schemaShortType(value))
      : rawType
      ? [schemaShortType(rawType)]
      : ["Thing"];
    const source = block.properties || block;
    const props = Object.keys(source)
      .filter((key) => !["@context", "@type", "type", "properties"].includes(key))
      .map((key) => ({
        key: key.replace(/^@/, ""),
        value: schemaValueToText(source[key]),
      }));
    roots.push({ implementation, types, props, findings: [] });
  };

  (Array.isArray(structuredData) ? structuredData : []).forEach((entry) => {
    if (entry.type === "json-ld") {
      if (entry.parseError || !entry.data) {
        invalid += 1;
        roots.push({
          implementation: "JSON-LD",
          invalid: true,
          types: ["Invalid JSON-LD"],
          props: [],
          findings: [
            {
              level: "error",
              message: "Malformed JSON-LD — Google cannot read this block.",
            },
          ],
        });
        return;
      }

      const blocks = Array.isArray(entry.data)
        ? entry.data
        : entry.data && Array.isArray(entry.data["@graph"])
        ? entry.data["@graph"]
        : [entry.data];

      blocks.forEach((block) => pushEntity("JSON-LD", block));
      return;
    }

    (entry.implementations || []).forEach((implementation) => {
      pushEntity(
        entry.type === "microdata" ? "Microdata" : "RDFa",
        implementation,
        implementation.vocabulary || implementation.type
      );
    });
  });

  const typeMap = new Map();
  roots.forEach((root) => {
    (root.types || []).forEach((type) => {
      if (!type || type === "Invalid JSON-LD") return;
      typeMap.set(type, (typeMap.get(type) || 0) + 1);
    });
  });

  return {
    roots,
    typeCounts: Array.from(typeMap.entries())
      .map(([type, count]) => ({ type, count }))
      .sort((a, b) => b.count - a.count || a.type.localeCompare(b.type)),
    entityCount: roots.length,
    invalidCount: invalid,
    findings: { errors: 0, warnings: 0, total: 0 },
    hasSchema: roots.length > 0,
  };
}

function schemaShortType(value) {
  const raw = String(value || "").trim();
  if (!raw) return "Thing";
  return (raw.split(/[\/#]/).pop() || raw).replace(/^schema:/i, "");
}

function schemaValueToText(value) {
  if (value === null || value === undefined) return { kind: "empty", text: "" };
  if (Array.isArray(value)) {
    return {
      kind: "array",
      items: value.slice(0, 40).map(schemaValueToText),
      truncated: value.length > 40,
    };
  }
  if (typeof value === "object") {
    const keys = Object.keys(value);
    if (keys.length === 1 && keys[0] === "@id") {
      return { kind: "ref", text: String(value["@id"]) };
    }
    return schemaValueToText(
      Object.keys(value)
        .filter((key) => !["@context", "@type"].includes(key))
        .map((key) => `${key}: ${String(value[key])}`)
        .join(" · ")
    );
  }
  return { kind: "text", text: String(value) };
}

function storageGet(keys) {
  return new Promise((resolve) => {
    chrome.storage.local.get(keys, (result) => resolve(result || {}));
  });
}

function storageSet(values) {
  return new Promise((resolve) => {
    chrome.storage.local.set(values, () => resolve());
  });
}

/* ---------------------------------------------------------------------------
 * Settings
 * ------------------------------------------------------------------------ */

async function loadSettings() {
  const stored = await storageGet([
    "competitorDomains",
    "darkMode",
    "autoRefresh",
  ]);

  state.settings.competitorDomains = Array.isArray(stored.competitorDomains)
    ? stored.competitorDomains
    : [];
  state.settings.darkMode = Boolean(stored.darkMode);
  state.settings.autoRefresh = Boolean(stored.autoRefresh);

  applySettingsToUi();
}

function applySettingsToUi() {
  const darkMode = document.getElementById("dark-mode");
  if (darkMode) darkMode.checked = state.settings.darkMode;

  const autoRefresh = document.getElementById("auto-refresh");
  if (autoRefresh) autoRefresh.checked = state.settings.autoRefresh;

  document.body.classList.toggle("dark-mode", state.settings.darkMode);
}

function bindSettings() {
  const darkMode = document.getElementById("dark-mode");
  if (darkMode) {
    darkMode.addEventListener("change", async () => {
      state.settings.darkMode = darkMode.checked;
      document.body.classList.toggle("dark-mode", darkMode.checked);
      await storageSet({ darkMode: darkMode.checked });
    });
  }

  const autoRefresh = document.getElementById("auto-refresh");
  if (autoRefresh) {
    autoRefresh.addEventListener("change", async () => {
      state.settings.autoRefresh = autoRefresh.checked;
      await storageSet({ autoRefresh: autoRefresh.checked });
      setupAutoRefresh();
    });
    setupAutoRefresh();
  }
}

function setupAutoRefresh() {
  if (setupAutoRefresh.bound) return;
  setupAutoRefresh.bound = true;

  chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
    if (!state.settings.autoRefresh) return;
    if (tabId !== state.tabId || changeInfo.status !== "complete") return;
    loadAnalysis().then(renderEverything);
  });
}

async function addCompetitorDomain(input) {
  const domain = input
    .trim()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/\/.*$/, "");

  if (!domain) return;
  if (!state.settings.competitorDomains.includes(domain)) {
    state.settings.competitorDomains.push(domain);
    await storageSet({
      competitorDomains: state.settings.competitorDomains,
    });
  }

  renderCompetitorList();
}

async function removeCompetitorDomain(domain) {
  state.settings.competitorDomains = state.settings.competitorDomains.filter(
    (item) => item !== domain
  );
  await storageSet({ competitorDomains: state.settings.competitorDomains });
  renderCompetitorList();
}

/* ---------------------------------------------------------------------------
 * Overview
 * ------------------------------------------------------------------------ */

function renderOverview() {
  const container = document.getElementById("overview-results");
  if (!container) return;
  container.replaceChildren();

  const loading = document.querySelector("#tab-overview .loading-state");
  if (loading) loading.style.display = "none";

  const analysis = state.analysis;
  const headerDomain = document.getElementById("header-domain");
  if (headerDomain) {
    headerDomain.textContent = analysis
      ? analysis.domain || "Current page"
      : "Page not available";
    headerDomain.title = analysis ? analysis.pageUrl : "";
  }

  if (!analysis) {
    container.appendChild(
      note(
        "This page cannot be analysed (Chrome blocks extensions on internal pages, the Web Store and the PDF viewer). Open a normal website and try again."
      )
    );
    return;
  }

  const schemaCount =
    analysis.schemaGraph && typeof analysis.schemaGraph.entityCount === "number"
      ? analysis.schemaGraph.entityCount
      : countSchemaEntities(analysis.structuredData);

  const statusMessage = state.analysisError
    ? `Analysis error: ${state.analysisError}`
    : state.staleScript
    ? "This tab may still be running an older copy of the extension. Click Rescan, or reload the page (F5), then reopen the popup for accurate data."
    : "";

  if (statusMessage) {
    const banner = document.createElement("div");
    banner.className = "analysis-status";
    banner.textContent = statusMessage;
    container.appendChild(banner);
  }

  const cards = [
    ["Page URL", analysis.pageUrl, "info"],
    ["Domain", analysis.domain, "info"],
    [
      "Meta title",
      analysis.metaTitle,
      scoreTitle(analysis.metaTitleChars),
      `${analysis.metaTitleChars} chars`,
    ],
    [
      "Meta description",
      analysis.metaDescription,
      scoreDescription(analysis.metaDescChars),
      `${analysis.metaDescChars} chars`,
    ],
    [
      "H1",
      analysis.h1Count === 1 ? "Exactly one" : `${analysis.h1Count} found`,
      analysis.h1Count === 1 ? "passed" : "warning",
    ],
    [
      "Word count",
      String(analysis.content ? analysis.content.wordCount : 0),
      analysis.content && analysis.content.wordCount >= 300 ? "passed" : "warning",
    ],
    [
      "Canonical",
      (analysis.technical.canonical && analysis.technical.canonical.status) ||
        "Not set",
      analysis.technical.canonical && analysis.technical.canonical.ok
        ? "passed"
        : "error",
    ],
    [
      "Indexability",
      analysis.technical.robots && analysis.technical.robots.noindex
        ? "noindex"
        : "indexable",
      analysis.technical.robots && analysis.technical.robots.noindex
        ? "error"
        : "passed",
    ],
    [
      "Links",
      `${analysis.linkSummary.internal} internal / ${analysis.linkSummary.external} external`,
      analysis.linkSummary.internal > 0 ? "passed" : "warning",
    ],
    [
      "Images",
      `${analysis.imageSummary.total} total, ${analysis.imageSummary.missingAlt} missing ALT`,
      analysis.imageSummary.missingAlt === 0 ? "passed" : "warning",
    ],
    [
      "Schema",
      `${schemaCount} entit${schemaCount === 1 ? "y" : "ies"}`,
      schemaCount > 0 ? "passed" : "warning",
    ],
    [
      "Language",
      analysis.htmlLanguage || "Not set",
      analysis.htmlLanguage ? "passed" : "warning",
    ],
  ];

  const issues = collectIssues(analysis);

  container.appendChild(renderHealth(cards, issues));

  const grid = document.createElement("div");
  grid.className = "overview-grid";

  cards.forEach(([label, value, status, extra]) => {
    const card = document.createElement("div");
    card.className = "overview-card";

    const head = document.createElement("div");
    head.className = "overview-head";

    const labelNode = document.createElement("div");
    labelNode.className = "overview-label";
    labelNode.textContent = label;
    head.appendChild(labelNode);

    if (status === "passed" || status === "warning" || status === "error") {
      const badge = document.createElement("span");
      badge.className = `badge ${status}`;
      badge.textContent = status === "passed" ? "OK" : status;
      head.appendChild(badge);
    }

    card.appendChild(head);

    const valueNode = document.createElement("div");
    valueNode.className = "overview-value";
    valueNode.textContent = value || "Not detected";
    valueNode.title = String(value || "");

    card.appendChild(valueNode);

    if (extra) {
      const extraNode = document.createElement("div");
      extraNode.className = "overview-extra";
      extraNode.textContent = extra;
      card.appendChild(extraNode);
    }

    grid.appendChild(card);
  });

  container.appendChild(grid);
  container.appendChild(renderOverviewIssues(issues));
}

function renderHealth(cards, issues) {
  const statuses = cards
    .map((card) => card[2])
    .filter(
      (status) =>
        status === "passed" || status === "warning" || status === "error"
    );

  const passed = statuses.filter((status) => status === "passed").length;
  const warnings = statuses.filter((status) => status === "warning").length;
  const errors = statuses.filter((status) => status === "error").length;
  const total = statuses.length || 1;
  const score = Math.round(((passed + warnings * 0.5) / total) * 100);
  const label =
    score >= 90 ? "Excellent" : score >= 75 ? "Good" : score >= 55 ? "Needs work" : "Poor";
  const tone = score >= 80 ? "ok" : score >= 55 ? "warn" : "err";

  const card = document.createElement("div");
  card.className = "health-card";

  const ring = document.createElement("div");
  ring.className = "health-ring";
  ring.style.setProperty("--score", String(score));
  ring.style.setProperty("--ring", `var(--${tone === "ok" ? "ok" : tone}-fg)`);

  const scoreValue = document.createElement("span");
  scoreValue.className = "health-score";
  scoreValue.textContent = String(score);

  const scoreMax = document.createElement("small");
  scoreMax.textContent = "/100";

  ring.append(scoreValue, scoreMax);

  const body = document.createElement("div");
  body.className = "health-body";

  const title = document.createElement("div");
  title.className = "health-title";

  const titleText = document.createElement("span");
  titleText.textContent = "Page health";

  const state = document.createElement("span");
  state.className = `health-state ${tone}`;
  state.textContent = label;

  title.append(titleText, state);

  const chips = document.createElement("div");
  chips.className = "health-chips";

  [
    ["passed", passed, "ok"],
    ["warning", warnings, "warn"],
    ["error", errors, "err"],
  ].forEach(([name, count, chipTone]) => {
    const chip = document.createElement("span");
    chip.className = `health-chip ${chipTone}${count === 0 ? " zero" : ""}`;

    const countNode = document.createElement("b");
    countNode.textContent = String(count);

    chip.append(countNode, document.createTextNode(` ${name}${count === 1 ? "" : "s"}`));
    chips.appendChild(chip);
  });

  const summary = document.createElement("p");
  summary.className = "health-summary";
  summary.textContent =
    issues.length === 0
      ? "No issues detected on this page."
      : `${issues.length} issue${issues.length === 1 ? "" : "s"} to review below.`;
  summary.title = issues.map((issue) => issue.text).join("\n");

  body.append(title, chips, summary);

  const actions = document.createElement("div");
  actions.className = "health-actions";

  const copyButton = document.createElement("button");
  copyButton.className = "health-btn";
  copyButton.textContent = "Copy report";
  copyButton.addEventListener("click", async () => {
    await copyText(buildReportText());
    flash(copyButton, "Copied");
  });

  const exportButton = document.createElement("button");
  exportButton.className = "health-btn primary";
  exportButton.textContent = "Export JSON";
  exportButton.addEventListener("click", async () => {
    await download(buildReportJson(), "seo-inspector-report.json", "application/json");
    flash(exportButton, "Saved");
  });

  actions.append(copyButton, exportButton);
  card.append(ring, body, actions);

  return card;
}

function buildReportText() {
  const analysis = state.analysis;
  if (!analysis) return "";

  const issues = collectIssues(analysis);
  const social = analysis.social;
  const schemaGraph = analysis.schemaGraph;
  const stack = analysis.technologies;

  return [
    "SEO Inspector Pro — page report",
    `URL: ${analysis.pageUrl}`,
    `Domain: ${analysis.domain}`,
    `Title (${analysis.metaTitleChars} chars): ${analysis.metaTitle}`,
    `Description (${analysis.metaDescChars} chars): ${analysis.metaDescription}`,
    `H1 count: ${analysis.h1Count} | Word count: ${
      analysis.content ? analysis.content.wordCount : 0
    }`,
    `Links: ${analysis.linkSummary.internal} internal / ${analysis.linkSummary.external} external`,
    `Images: ${analysis.imageSummary.total} total, ${analysis.imageSummary.missingAlt} missing ALT`,
    `Schema entities: ${schemaGraph ? schemaGraph.entityCount : countSchemaEntities(analysis.structuredData)}`,
    `Schema findings: ${
      schemaGraph ? `${schemaGraph.findings.errors} errors, ${schemaGraph.findings.warnings} warnings` : "n/a"
    }`,
    `Social tags: ${
      social ? `${social.summary.passed} ok, ${social.summary.warnings} warnings, ${social.summary.errors} missing` : "n/a"
    }`,
    `Hreflang: ${
      analysis.hreflangDetails ? `${analysis.hreflangDetails.summary.total} tags` : "n/a"
    }`,
    `Technology stack: ${stack ? stack.items.map((item) => item.name).join(", ") || "Not detected" : "n/a"}`,
    "",
    `Issues (${issues.length}):`,
    ...(issues.length
      ? issues.map((issue) => `- [${issue.level}] ${issue.text}`)
      : ["- None detected"]),
  ].join("\n");
}

function buildReportJson() {
  return JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      url: state.analysis ? state.analysis.pageUrl : "",
      issues: state.analysis ? collectIssues(state.analysis) : [],
      analysis: state.analysis,
    },
    null,
    2
  );
}

function renderOverviewIssues(issues) {
  const wrapper = document.createElement("div");
  wrapper.className = "issues";

  const heading = document.createElement("h3");
  heading.textContent = "Detected issues";
  wrapper.appendChild(heading);

  if (issues.length === 0) {
    wrapper.appendChild(note("No issues detected on this page."));
    return wrapper;
  }

  const list = document.createElement("ul");
  issues.forEach((issue) => {
    const item = document.createElement("li");
    item.className = `issue issue-${issue.level}`;
    item.textContent = issue.text;
    list.appendChild(item);
  });

  wrapper.appendChild(list);
  return wrapper;
}

function collectIssues(analysis) {
  const issues = [];
  const push = (text, level = "warning") => issues.push({ text, level });

  if (!analysis.metaTitle || analysis.metaTitle === "Not detected") {
    push("Meta title is missing.", "error");
  } else if (analysis.metaTitleChars < 30) {
    push(`Meta title is short (${analysis.metaTitleChars} chars).`, "warning");
  } else if (analysis.metaTitleChars > 60) {
    push(
      `Meta title may be truncated in search results (${analysis.metaTitleChars} chars).`,
      "warning"
    );
  }

  if (!analysis.metaDescription || analysis.metaDescription === "Not detected") {
    push("Meta description is missing.", "error");
  } else if (analysis.metaDescChars < 70) {
    push(
      `Meta description is short (${analysis.metaDescChars} chars).`,
      "warning"
    );
  } else if (analysis.metaDescChars > 160) {
    push(
      `Meta description may be truncated (${analysis.metaDescChars} chars).`,
      "warning"
    );
  }

  if (analysis.h1Count === 0) push("No H1 on the page.", "error");
  if (analysis.h1Count > 1) push(`${analysis.h1Count} H1 elements found.`, "warning");

  const emptyHeadings = analysis.headings.filter(
    (heading) => !heading.text || heading.chars === 0
  );
  if (emptyHeadings.length > 0) {
    push(`${emptyHeadings.length} empty heading element(s).`, "warning");
  }

  const duplicates = analysis.headings.filter((heading) => heading.duplicate);
  if (duplicates.length > 0) {
    push(`${duplicates.length} duplicate heading(s).`, "warning");
  }

  analysis.headings.forEach((heading, index) => {
    if (index === 0) return;
    const previous = analysis.headings[index - 1];
    if (heading.level - previous.level > 1) {
      push(
        `Heading level skipped: H${previous.level} is followed by H${heading.level} ("${truncate(
          heading.text,
          40
        )}").`,
        "warning"
      );
    }
  });

  if (analysis.hiddenElements.length > 0) {
    push(
      `${analysis.hiddenElements.length} hidden element(s) with text content.`,
      "warning"
    );
  }

  if (analysis.imageSummary.missingAlt > 0) {
    push(
      `${analysis.imageSummary.missingAlt} image(s) missing the ALT attribute.`,
      "warning"
    );
  }

  if (analysis.linkSummary.emptyHref > 0) {
    push(`${analysis.linkSummary.emptyHref} link(s) with an empty href.`, "warning");
  }

  if (analysis.technical.robots && analysis.technical.robots.noindex) {
    push("Page is set to noindex.", "error");
  }

  if (!analysis.technical.canonical || !analysis.technical.canonical.ok) {
    push("No canonical tag found.", "warning");
  } else if (analysis.technical.canonical.selfReferencing === false) {
    push("Canonical points to a different URL.", "warning");
  }

  if (analysis.technical.https && !analysis.technical.https.ok) {
    push("Page is not served over HTTPS.", "error");
  }

  if (analysis.technical.viewport && !analysis.technical.viewport.ok) {
    push("No viewport meta tag (mobile rendering).", "warning");
  }

  if (!analysis.htmlLanguage) push("HTML lang attribute is missing.", "warning");

  if (analysis.social && Array.isArray(analysis.social.checks)) {
    analysis.social.checks
      .filter((item) => item.status === "error")
      .slice(0, 3)
      .forEach((item) => push(`Social: ${item.label} is missing.`, "warning"));
  }

  if (analysis.hreflangDetails && analysis.hreflangDetails.entries.length > 0) {
    analysis.hreflangDetails.issues
      .filter((item) => item.level === "error")
      .slice(0, 2)
      .forEach((item) => push(`Hreflang: ${item.text}`, "warning"));
  }

  if (analysis.schemaGraph) {
    if (analysis.schemaGraph.findings.errors > 0) {
      push(
        `${analysis.schemaGraph.findings.errors} schema validation error(s).`,
        "warning"
      );
    }
    if (analysis.schemaGraph.invalidCount > 0) {
      push(`${analysis.schemaGraph.invalidCount} malformed JSON-LD block(s).`, "error");
    }
  }

  return issues;
}

function scoreTitle(chars) {
  if (!chars) return "error";
  if (chars < 30 || chars > 60) return "warning";
  return "passed";
}

function scoreDescription(chars) {
  if (!chars) return "error";
  if (chars < 70 || chars > 160) return "warning";
  return "passed";
}

/* ---------------------------------------------------------------------------
 * Headings
 * ------------------------------------------------------------------------ */

function bindHeadingViews() {
  document.querySelectorAll("[data-heading-view]").forEach((button) => {
    button.addEventListener("click", () => {
      state.headingView = button.dataset.headingView;

      document.querySelectorAll("[data-heading-view]").forEach((node) => {
        node.classList.toggle("active", node === button);
      });

      const panes = {
        outline: "headings-pane",
        hidden: "hidden-pane",
      };

      Object.entries(panes).forEach(([view, id]) => {
        const pane = document.getElementById(id);
        if (pane) pane.classList.toggle("active", view === state.headingView);
      });

      if (state.headingView === "hidden") renderHidden();
    });
  });

  const copyButton = document.getElementById("btn-copy-outline");
  if (copyButton) {
    copyButton.addEventListener("click", async () => {
      const outline = buildHeadingOutline();
      if (!outline) {
        flash(copyButton, "No headings");
        return;
      }
      await copyText(outline);
      flash(copyButton, "Copied");
    });
  }
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildHeadingOutline() {
  const headings = (state.analysis && state.analysis.headings) || [];
  if (headings.length === 0) return "";

  return headings
    .map((heading) => {
      const level = Math.min(6, Math.max(1, heading.level || 1));
      const indent = "  ".repeat(level - 1);
      const text = String(heading.text || "").trim();
      return `${indent}<h${level}>${escapeHtml(text)}</h${level}>`;
    })
    .join("\n");
}

function renderHeadingCounts() {
  const box = document.getElementById("heading-counts");
  if (!box) return;

  box.replaceChildren();

  const headings = (state.analysis && state.analysis.headings) || [];
  const counts = [1, 2, 3, 4, 5, 6].map((level) => ({
    level,
    count: headings.filter((heading) => heading.level === level).length,
  }));

  counts.forEach(({ level, count }) => {
    let tone = "muted";
    if (level === 1) tone = count === 0 ? "err" : count > 1 ? "warn" : "ok";
    else if (count > 0) tone = "ok";

    const card = document.createElement("div");
    card.className = `heading-count ${tone}`;

    const value = document.createElement("b");
    value.textContent = String(count);

    const label = document.createElement("span");
    label.textContent = `H${level}`;

    card.append(value, label);
    box.appendChild(card);
  });
}

function renderHeadings() {
  renderHeadingCounts();

  const list = document.getElementById("headings-list");
  const issuesBox = document.getElementById("headings-issues");
  if (!list) return;

  list.replaceChildren();
  if (issuesBox) issuesBox.replaceChildren();

  if (!state.analysis) {
    list.appendChild(note("No page analysis available."));
    return;
  }

  const headings = state.analysis.headings;

  if (headings.length === 0) {
    list.appendChild(note("No headings found on this page."));
    return;
  }

  headings.forEach((heading) => {
    const row = document.createElement("div");
    row.className = "heading-item";
    row.classList.add(`level-${heading.level}`);
    row.style.setProperty("--depth", String(Math.max(0, heading.level - 1)));
    row.title = "Click to locate this heading on the page";
    if (heading.duplicate) row.classList.add("heading-duplicate");

    const label = document.createElement("span");
    label.className = "heading-level";
    label.textContent = `H${heading.level}`;

    const text = document.createElement("span");
    text.className = "heading-text";
    text.textContent = heading.text || "(empty heading)";
    text.title = heading.text || "";

    const chars = document.createElement("span");
    chars.className = "heading-chars";
    chars.textContent = `${heading.chars}`;

    row.append(label, text, chars);

    if (heading.visibility !== "visible") {
      const hidden = document.createElement("span");
      hidden.className = "visibility-hidden";
      hidden.textContent = "hidden";
      row.appendChild(hidden);
    }

    if (heading.duplicate) {
      const duplicate = document.createElement("span");
      duplicate.className = "visibility-invisible";
      duplicate.textContent = "duplicate";
      row.appendChild(duplicate);
    }

    row.addEventListener("click", () => {
      if (state.tabId) {
        sendToTab(state.tabId, {
          type: "highlight-element",
          selector: heading.selector,
        });
      }
    });

    list.appendChild(row);
  });

  if (issuesBox) {
    const outlineIssues = collectHeadingIssues(state.analysis.headings);
    if (outlineIssues.length > 0) {
      const title = document.createElement("h3");
      title.textContent = "Heading issues";
      issuesBox.appendChild(title);

      const ul = document.createElement("ul");
      outlineIssues.forEach((text) => {
        const li = document.createElement("li");
        li.className = "issue issue-warning";
        li.textContent = text;
        ul.appendChild(li);
      });
      issuesBox.appendChild(ul);
    }
  }
}

function collectHeadingIssues(headings) {
  const issues = [];

  if (headings.filter((h) => h.level === 1).length === 0) {
    issues.push("No H1 found.");
  }

  headings.forEach((heading, index) => {
    if (index === 0) return;
    const previous = headings[index - 1];
    if (heading.level - previous.level > 1) {
      issues.push(
        `Skipped level: H${previous.level} → H${heading.level} (${truncate(
          heading.text,
          40
        )}).`
      );
    }
  });

  const duplicates = new Set();
  headings.forEach((heading) => {
    if (heading.duplicate) {
      duplicates.add(`H${heading.level}: ${truncate(heading.text, 40)}`);
    }
  });
  duplicates.forEach((text) => issues.push(`Duplicate heading — ${text}.`));

  return issues;
}

/* ---------------------------------------------------------------------------
 * Hidden elements
 * ------------------------------------------------------------------------ */

function renderHidden() {
  const list = document.getElementById("hidden-elements-list");
  if (!list) return;
  list.replaceChildren();

  if (!state.analysis) {
    list.appendChild(note("No page analysis available."));
    return;
  }

  const elements = state.analysis.hiddenElements;

  if (elements.length === 0) {
    list.appendChild(note("No hidden elements detected."));
    return;
  }

  elements.slice(0, 300).forEach((element) => {
    const row = document.createElement("div");
    row.className = "hidden-item";

    const tag = document.createElement("span");
    tag.className = "hidden-tag";
    tag.textContent = element.tagName;

    const text = document.createElement("span");
    text.className = "hidden-text";
    text.textContent = truncate(element.text, 90);
    text.title = element.text;

    const reason = document.createElement("span");
    reason.className = "badge warning";
    reason.textContent = element.reason;

    row.append(tag, text, reason);
    list.appendChild(row);
  });
}

/* ---------------------------------------------------------------------------
 * Schema
 * ------------------------------------------------------------------------ */

function bindSchemaActions() {
  ["schema-json-ld", "schema-microdata", "schema-rdfa"].forEach((id) => {
    const node = document.getElementById(id);
    if (node) node.addEventListener("change", renderSchema);
  });
}

function getSchemaEntities() {
  if (!state.analysis) return [];
  const blocks = [];

  (state.analysis.structuredData || []).forEach((entry) => {
    const enabled =
      (entry.type === "json-ld" && checked("schema-json-ld")) ||
      (entry.type === "microdata" && checked("schema-microdata")) ||
      (entry.type === "rdfa" && checked("schema-rdfa"));

    if (!enabled) return;

    if (entry.type === "json-ld") {
      blocks.push({
        implementation: "JSON-LD",
        data: entry.data,
        parseError: Boolean(entry.parseError),
      });
      return;
    }

    (entry.implementations || []).forEach((implementation) => {
      blocks.push({
        implementation: entry.type,
        data: implementation,
      });
    });
  });

  return blocks;
}

function countSchemaEntities(structuredData) {
  if (!Array.isArray(structuredData)) return 0;
  return structuredData.reduce((total, entry) => {
    if (entry.type === "json-ld") return total + 1;
    return total + (entry.implementations ? entry.implementations.length : 0);
  }, 0);
}

function renderSchema() {
  const views = ["visual", "raw", "hreflang"];
  views.forEach((view) => {
    const pane = document.getElementById(`schema-${view}-pane`);
    if (pane) pane.classList.toggle("active", view === state.schemaView);
  });

  if (state.schemaView === "hreflang") {
    renderHreflangPanel();
    return;
  }

  const summaryBox = document.getElementById("schema-summary");
  const container = document.getElementById(
    state.schemaView === "raw" ? "schema-raw" : "schema-entities"
  );
  if (!container) return;

  container.replaceChildren();
  if (summaryBox) summaryBox.replaceChildren();

  const graph = getFilteredSchemaGraph();

  if (graph.roots.length === 0) {
    if (summaryBox && state.schemaView === "visual") {
      summaryBox.appendChild(
        note("No schema markup detected for the selected formats.")
      );
    }
    container.appendChild(
      note(
        state.schemaView === "raw"
          ? "No raw schema blocks detected for the selected formats."
          : "Add JSON-LD (recommended), Microdata or RDFa to describe the page to search engines."
      )
    );
    return;
  }

  if (summaryBox) summaryBox.appendChild(renderSchemaSummary(graph));

  if (state.schemaView === "raw") {
    renderSchemaRaw(container);
    return;
  }

  graph.roots.forEach((root, index) => {
    container.appendChild(renderSchemaEntityCard(root, index));
  });
}

function getFilteredSchemaGraph() {
  let graph = state.analysis && state.analysis.schemaGraph;
  if (!graph || !Array.isArray(graph.roots)) {
    graph = state.analysis
      ? buildFallbackSchemaGraph(state.analysis.structuredData)
      : null;
  }
  const empty = {
    roots: [],
    typeCounts: [],
    entityCount: 0,
    invalidCount: 0,
    findings: { errors: 0, warnings: 0, total: 0 },
  };

  if (!graph || !Array.isArray(graph.roots)) return empty;

  const roots = graph.roots.filter((root) => {
    if (root.implementation === "JSON-LD") return checked("schema-json-ld");
    if (root.implementation === "Microdata") return checked("schema-microdata");
    if (root.implementation === "RDFa") return checked("schema-rdfa");
    return true;
  });

  const typeMap = new Map();
  roots.forEach((root) => {
    (root.types || []).forEach((type) => {
      if (!type || type === "Invalid JSON-LD") return;
      typeMap.set(type, (typeMap.get(type) || 0) + 1);
    });
  });

  const findings = roots.flatMap((root) => root.findings || []);
  const errors = findings.filter((finding) => finding.level === "error").length;
  const warnings = findings.filter((finding) => finding.level === "warning").length;

  return {
    roots,
    typeCounts: Array.from(typeMap.entries())
      .map(([type, count]) => ({ type, count }))
      .sort((a, b) => b.count - a.count || a.type.localeCompare(b.type)),
    entityCount: roots.length,
    invalidCount: roots.filter((root) => root.invalid).length,
    findings: { errors, warnings, total: findings.length },
  };
}

function renderSchemaSummary(graph) {
  const wrapper = document.createElement("div");
  wrapper.className = "schema-summary-inner";

  const stats = document.createElement("div");
  stats.className = "schema-stats";

  const stat = (value, label, tone) => {
    const chip = document.createElement("span");
    chip.className = `schema-stat tone-${tone}`;

    const strong = document.createElement("b");
    strong.textContent = String(value);

    chip.append(strong, document.createTextNode(` ${label}`));
    return chip;
  };

  stats.append(stat(graph.entityCount, graph.entityCount === 1 ? "entity" : "entities", "blue"));

  if (graph.findings.errors > 0) {
    stats.appendChild(stat(graph.findings.errors, "required missing", "rose"));
  }
  if (graph.findings.warnings > 0) {
    stats.appendChild(stat(graph.findings.warnings, "recommended missing", "amber"));
  }
  if (graph.findings.errors === 0 && graph.findings.warnings === 0) {
    stats.appendChild(stat(0, "issues", "emerald"));
  }

  const types = document.createElement("div");
  types.className = "schema-type-chips";

  graph.typeCounts.slice(0, 14).forEach(({ type, count }) => {
    const chip = document.createElement("span");
    chip.className = `schema-type-chip ${schemaToneClass(type)}`;
    chip.textContent = count > 1 ? `${type} ×${count}` : type;
    types.appendChild(chip);
  });

  wrapper.append(stats, types);
  return wrapper;
}

function renderSchemaEntityCard(root, index) {
  const card = document.createElement("article");
  card.className = "schema-entity";
  if (root.invalid) card.classList.add("schema-entity-invalid");

  const header = document.createElement("div");
  header.className = "schema-entity-head";

  const typeWrap = document.createElement("div");
  typeWrap.className = "schema-type-row";
  typeWrap.setAttribute("role", "heading");
  typeWrap.setAttribute("aria-level", "3");

  (root.types || ["Thing"]).forEach((type) => {
    const chip = document.createElement("span");
    chip.className = `schema-type-chip ${schemaToneClass(type)}`;
    chip.textContent = type;
    typeWrap.appendChild(chip);
  });

  const impl = document.createElement("span");
  impl.className = "schema-impl";
  impl.textContent = root.implementation || "JSON-LD";

  const collapse = document.createElement("button");
  collapse.type = "button";
  collapse.className = "schema-collapse";
  collapse.textContent = "Hide";
  collapse.setAttribute("aria-expanded", "true");
  collapse.setAttribute("aria-label", `Collapse schema entity ${index + 1}`);

  header.append(typeWrap, impl, collapse);
  card.appendChild(header);

  const body = document.createElement("div");
  body.className = "schema-body";

  if (root.invalid) {
    const error = document.createElement("div");
    error.className = "schema-finding error";
    error.textContent = "Malformed JSON-LD — this block cannot be parsed.";
    body.appendChild(error);
  } else if ((root.props || []).length === 0) {
    body.appendChild(note("No properties on this entity."));
  } else {
    root.props.forEach((prop) => {
      body.appendChild(renderSchemaProperty(prop, 0));
    });
  }

  card.appendChild(body);

  if (root.findings && root.findings.length > 0) {
    const findings = document.createElement("div");
    findings.className = "schema-findings";

    root.findings.slice(0, 8).forEach((finding) => {
      const row = document.createElement("div");
      row.className = `schema-finding ${finding.level}`;
      row.textContent = finding.message;
      findings.appendChild(row);
    });

    if (root.findings.length > 8) {
      const more = document.createElement("div");
      more.className = "schema-finding more";
      more.textContent = `+${root.findings.length - 8} more`;
      findings.appendChild(more);
    }

    card.appendChild(findings);
  }

  const copy = document.createElement("button");
  copy.type = "button";
  copy.className = "schema-node-copy";
  copy.textContent = "Copy JSON";
  copy.title = "Copy this entity as JSON";
  copy.addEventListener("click", async () => {
    await copyText(JSON.stringify(root, null, 2));
    flash(copy, "Copied");
  });
  header.appendChild(copy);

  collapse.addEventListener("click", () => {
    const hidden = body.classList.toggle("is-collapsed");
    if (findingsBox(card)) findingsBox(card).classList.toggle("is-collapsed", hidden);
    collapse.textContent = hidden ? "Show" : "Hide";
    collapse.setAttribute("aria-expanded", hidden ? "false" : "true");
  });

  return card;
}

function findingsBox(card) {
  return card.querySelector(".schema-findings");
}

function renderSchemaProperty(prop, depth) {
  const row = document.createElement("div");
  row.className = "schema-prop";
  if (depth > 0) row.classList.add("schema-prop-nested");

  const key = document.createElement("div");
  key.className = "schema-prop-key";
  key.textContent = prop.key;

  const value = document.createElement("div");
  value.className = "schema-prop-value";
  appendSchemaValue(value, prop.value, depth);

  row.append(key, value);
  return row;
}

function appendSchemaValue(target, value, depth) {
  if (!value) return;

  if (value.kind === "array") {
    if (!value.items || value.items.length === 0) {
      target.appendChild(inlineCode("[]"));
      return;
    }

    const entityItems = value.items.filter((item) => item.kind === "entity");
    if (entityItems.length > 0) {
      value.items.forEach((item) => {
        if (item.kind === "entity") {
          target.appendChild(renderNestedEntity(item.node, depth + 1));
        } else {
          target.appendChild(scalarNode(item));
          target.appendChild(document.createTextNode(" "));
        }
      });
      if (value.truncated) target.appendChild(inlineCode("…"));
      return;
    }

    value.items.forEach((item, index) => {
      if (index > 0) target.appendChild(document.createTextNode(", "));
      target.appendChild(scalarNode(item));
    });
    if (value.truncated) target.appendChild(inlineCode(" …"));
    return;
  }

  if (value.kind === "entity") {
    target.appendChild(renderNestedEntity(value.node, depth + 1));
    return;
  }

  target.appendChild(scalarNode(value));
}

function scalarNode(value) {
  if (value.kind === "url") {
    const link = document.createElement("a");
    link.className = "schema-url";
    link.href = value.text;
    link.title = value.text;
    link.textContent = prettifyUrl(value.text);
    link.addEventListener("click", (event) => {
      event.preventDefault();
      chrome.tabs.create({ url: value.text });
    });
    return link;
  }

  if (value.kind === "ref") return inlineCode(value.text);
  if (value.kind === "empty") return inlineCode("—");
  if (value.kind === "bool") return inlineCode(value.text);
  if (value.kind === "number") return inlineCode(value.text);

  const span = document.createElement("span");
  span.className = "schema-scalar";
  span.textContent = value.text;
  span.title = value.text;
  return span;
}

function renderNestedEntity(node, depth) {
  const box = document.createElement("div");
  box.className = "schema-nested";

  const head = document.createElement("div");
  head.className = "schema-nested-head";

  (node.types || ["Thing"]).forEach((type) => {
    const chip = document.createElement("span");
    chip.className = `schema-type-chip small ${schemaToneClass(type)}`;
    chip.textContent = type;
    head.appendChild(chip);
  });

  box.appendChild(head);

  const props = document.createElement("div");
  props.className = "schema-nested-props";

  (node.props || []).forEach((prop) => {
    props.appendChild(renderSchemaProperty(prop, depth));
  });

  box.appendChild(props);
  return box;
}

function renderSchemaRaw(container) {
  const entities = getSchemaEntities();

  entities.forEach((entity, index) => {
    const block = document.createElement("div");
    block.className = "schema-raw-block";

    const head = document.createElement("div");
    head.className = "schema-raw-head";

    const label = document.createElement("span");
    label.className = "schema-impl";
    label.textContent = `${String(entity.implementation).toUpperCase()} #${index + 1}`;

    const copy = document.createElement("button");
    copy.type = "button";
    copy.className = "small-btn";
    copy.textContent = "Copy";
    copy.addEventListener("click", async () => {
      await copyText(JSON.stringify(entity.data, null, 2));
      flash(copy, "Copied");
    });

    head.append(label, copy);

    const pre = document.createElement("pre");
    pre.className = "schema-json";
    pre.textContent = entity.parseError
      ? "Malformed JSON-LD — this block cannot be parsed."
      : JSON.stringify(entity.data, null, 2).substring(0, 12000);

    block.append(head, pre);
    container.appendChild(block);
  });
}

function extractSchemaTypes(data) {
  if (!data) return [];
  if (Array.isArray(data)) return data.flatMap(extractSchemaTypes);
  if (Array.isArray(data["@graph"])) return extractSchemaTypes(data["@graph"]);
  const type = data["@type"];
  if (Array.isArray(type)) return type;
  return type ? [type] : [];
}

/* ---------------------------------------------------------------------------
 * Links
 * ------------------------------------------------------------------------ */

function bindLinkControls() {
  document.querySelectorAll("[data-link-view]").forEach((button) => {
    button.addEventListener("click", () => {
      state.linkView = button.dataset.linkView;
      document.querySelectorAll("[data-link-view]").forEach((node) => {
        node.classList.toggle("active", node === button);
      });
      renderLinks();
    });
  });
}

function renderLinkCounts(links) {
  const internal = links.filter((link) => link.isInternal).length;
  const external = links.filter(
    (link) => (link.protocol || "web") === "web" && !link.isInternal && !link.isEmptyHref
  ).length;

  const counts = {
    all: links.length,
    internal,
    external,
  };

  Object.entries(counts).forEach(([key, value]) => {
    const node = document.getElementById(`link-count-${key}`);
    if (node) node.textContent = String(value);
  });
}

function renderLinks() {
  const list = document.getElementById("links-list");
  if (!list) return;
  list.replaceChildren();

  if (!state.analysis) {
    list.appendChild(note("No page analysis available."));
    return;
  }

  const allLinks = state.analysis.links;
  renderLinkCounts(allLinks);

  let links = allLinks;

  if (state.linkView === "internal") {
    links = links.filter((link) => link.isInternal);
  } else if (state.linkView === "external") {
    links = links.filter(
      (link) => (link.protocol || "web") === "web" && !link.isInternal
    );
  }

  if (links.length === 0) {
    list.appendChild(note("No links in this view."));
    return;
  }

  links.slice(0, 400).forEach((link) => {
    list.appendChild(buildLinkCard(link));
  });
}

function linkTypeLabel(link) {
  const protocol = link.protocol || (link.isInternal ? "web" : "external");

  if (protocol === "mailto") return "mail";
  if (protocol === "tel") return "tel";
  if (protocol === "sms") return "sms";
  if (protocol === "javascript") return "js";
  if (protocol === "fragment") return "anchor";
  if (protocol === "empty") return "empty";
  if (protocol !== "web") return protocol;
  return link.isInternal ? "internal" : "external";
}

function buildLinkCard(link) {
  const card = document.createElement("div");
  card.className = "link-card";

  const head = document.createElement("div");
  head.className = "link-card-head";

  const title = document.createElement("div");
  title.className = "link-title";
  title.textContent = link.anchorText || "(no anchor text)";
  title.title = link.anchorText || "";

  const type = document.createElement("span");
  const protocol = link.protocol || (link.isInternal ? "web" : "external");
  const label = linkTypeLabel(link);
  type.className = `link-type ${
    link.isInternal ? "internal" : protocol === "web" ? "external" : "special"
  }`;
  type.textContent = label;

  head.append(title, type);
  card.appendChild(head);

  const url = document.createElement("div");
  url.className = "link-url";
  url.textContent = link.destinationUrl || "(empty)";
  url.title = link.absoluteUrl || link.destinationUrl || "";
  card.appendChild(url);

  // Badges
  const badges = document.createElement("div");
  badges.className = "link-badges";

  const rels = (link.relAttributes || []).filter(Boolean);
  if (rels.length === 0) {
    const follow = document.createElement("span");
    follow.className = "badge passed";
    follow.textContent = "dofollow";
    badges.appendChild(follow);
  }

  rels.forEach((rel) => {
    const badge = document.createElement("span");
    badge.className = "badge warning";
    badge.textContent = rel;
    badges.appendChild(badge);
  });

  if (link.isHidden) {
    const badge = document.createElement("span");
    badge.className = "badge error";
    badge.textContent = "hidden";
    badges.appendChild(badge);
  }

  if (link.isEmptyHref) {
    const badge = document.createElement("span");
    badge.className = "badge error";
    badge.textContent = "empty href";
    badges.appendChild(badge);
  }

  if (badges.childElementCount > 0) card.appendChild(badges);

  // Actions
  const actions = document.createElement("div");
  actions.className = "link-actions";

  const openUrl = link.absoluteUrl || link.destinationUrl || "";
  if (/^https?:\/\//i.test(openUrl)) {
    const open = document.createElement("button");
    open.type = "button";
    open.className = "mini-btn accent";
    open.textContent = "Open";
    open.addEventListener("click", () => chrome.tabs.create({ url: openUrl }));
    actions.appendChild(open);
  }

  const selector = link.cssSelector || link.selector;
  if (selector && state.tabId) {
    const locate = document.createElement("button");
    locate.type = "button";
    locate.className = "mini-btn";
    locate.textContent = "Locate";
    locate.title = "Scroll to and highlight this link on the page";
    locate.addEventListener("click", () => {
      sendToTab(state.tabId, {
        type: "highlight-element",
        selector,
        reveal: Boolean(link.isHidden),
      });
    });
    actions.appendChild(locate);
  }

  if (actions.childElementCount > 0) card.appendChild(actions);

  return card;
}

/* ---------------------------------------------------------------------------
 * Images
 * ------------------------------------------------------------------------ */

function bindImageView() {
  document.querySelectorAll("[data-image-view]").forEach((button) => {
    button.addEventListener("click", () => {
      state.imageView = button.dataset.imageView;
      document.querySelectorAll("[data-image-view]").forEach((node) => {
        node.classList.toggle("active", node === button);
      });
      renderImages();
    });
  });
}

function renderImageStats(images) {
  const box = document.getElementById("image-stats");
  if (!box) return;

  box.replaceChildren();

  const missingAttr = images.filter((image) => image.altMissing).length;
  const emptyAlt = images.filter(
    (image) => !image.altMissing && image.altEmpty
  ).length;
  const lazy = images.filter((image) => image.lazyLoading).length;

  [
    [images.length, "total", ""],
    [missingAttr, "missing alt", missingAttr > 0 ? "warn" : "ok"],
    [emptyAlt, "empty alt", ""],
    [lazy, "lazy-loaded", ""],
  ].forEach(([count, label, tone]) => {
    const chip = document.createElement("div");
    chip.className = `stat-box ${tone}`.trim();

    const value = document.createElement("b");
    value.textContent = String(count);

    const text = document.createElement("span");
    text.textContent = label;

    chip.append(value, text);
    box.appendChild(chip);
  });
}

function renderImages() {
  const list = document.getElementById("images-list");
  if (!list) return;
  list.replaceChildren();

  if (!state.analysis) {
    list.appendChild(note("No page analysis available."));
    return;
  }

  const allImages = state.analysis.images;
  renderImageStats(allImages);

  let images = allImages;
  if (state.imageView === "missing") {
    images = images.filter((image) => image.altMissing);
  } else if (state.imageView === "lazy") {
    images = images.filter((image) => image.lazyLoading);
  }

  if (images.length === 0) {
    list.appendChild(note("No images in this view."));
    return;
  }

  images.slice(0, 200).forEach((image) => {
    const row = document.createElement("div");
    row.className = "image-item";

    const thumb = document.createElement("img");
    thumb.className = "image-thumb";
    thumb.alt = "";
    thumb.loading = "lazy";
    thumb.referrerPolicy = "no-referrer";

    const source = image.renderedSource || image.sourceUrl || "";
    if (source) {
      thumb.src = source;
    } else {
      thumb.classList.add("is-broken");
    }

    thumb.addEventListener("error", () => {
      thumb.classList.add("is-broken");
    });

    const body = document.createElement("div");
    body.className = "image-body";

    const alt = document.createElement("span");
    alt.className = "image-alt";
    alt.textContent = image.altAttribute
      ? truncate(image.altAttribute, 70)
      : image.altMissing
      ? "(missing ALT)"
      : "(empty ALT)";
    alt.title = image.altAttribute || "";

    const dimensions = document.createElement("span");
    dimensions.className = "image-meta";
    dimensions.textContent = `${image.naturalWidth}×${image.naturalHeight} ${
      image.imageFormat || ""
    }`.trim();

    body.append(alt, dimensions);

    const tags = document.createElement("div");
    tags.className = "image-tags";

    if (image.altMissing) {
      const badge = document.createElement("span");
      badge.className = "badge error";
      badge.textContent = "no alt";
      tags.appendChild(badge);
    } else if (image.altEmpty) {
      const badge = document.createElement("span");
      badge.className = "badge warning";
      badge.textContent = "empty alt";
      tags.appendChild(badge);
    }

    if (image.lazyLoading) {
      const badge = document.createElement("span");
      badge.className = "badge";
      badge.textContent = "lazy";
      tags.appendChild(badge);
    }

    row.append(thumb, body, tags);
    list.appendChild(row);
  });
}

/* ---------------------------------------------------------------------------
 * Technical
 * ------------------------------------------------------------------------ */

function renderTechnical() {
  const technical = state.analysis ? state.analysis.technical : null;

  const map = [
    ["canonical", "canonical-status"],
    ["robots", "robots-status"],
    ["x-robots-tag", "xrobots-status"],
    ["https", "https-status"],
    ["redirects", "redirects-status"],
    ["hreflang", "hreflang-status"],
    ["viewport", "viewport-status"],
    ["rendered", "rendered-status"],
  ];

  map.forEach(([key, id]) => {
    const node = document.getElementById(id);
    if (!node) return;

    if (!technical || !technical[key]) {
      node.textContent = "Not available";
      node.className = "check-status unavailable";
      node.title = "";
      return;
    }

    const check = technical[key];
    node.textContent = check.status || "Not set";
    node.className = `check-status ${
      check.unavailable
        ? "unavailable"
        : check.ok
        ? "passed"
        : check.warning
        ? "warning"
        : "error"
    }`;
    node.title = check.status || "";
  });
}

/* ---------------------------------------------------------------------------
 * Content
 * ------------------------------------------------------------------------ */

function bindContentControls() {
  const keywordInput = document.getElementById("keyword-input");
  if (!keywordInput) return;

  const run = async () => {
    const keyword = keywordInput.value.trim();
    if (keyword === state.contentOptions.keyword) return;
    state.contentOptions.keyword = keyword;
    await reloadAnalysis();
  };

  keywordInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") run();
  });
  keywordInput.addEventListener("change", run);
}

async function reloadAnalysis() {
  if (!state.tabId) return;
  let response = await requestAnalysis(state.tabId);

  if (!isCompleteAnalysis(response)) {
    const injected = await injectContentScript(state.tabId);
    if (injected) response = await requestAnalysis(state.tabId);
  }

  if (response && response.status === "ok" && response.data) {
    state.analysis = normalizeAnalysis(response.data);
    state.analysisError = null;
    renderContent();
    renderPerformance();
    renderSchema();
    return;
  }

  if (response && response.status === "error") {
    state.analysisError = response.error || "The page analysis failed.";
  }
}

function renderContent() {
  const container = document.getElementById("content-analysis");
  if (!container) return;
  container.replaceChildren();

  if (!state.analysis || !state.analysis.content) {
    container.appendChild(note("No content analysis available."));
    return;
  }

  const content = state.analysis.content;
  const readability = content.readability || {};
  const thin = content.thinContent || {
    score: 0,
    isThin: false,
    reasons: [],
  };
  const headingRelevance = content.headingRelevance || {
    score: 0,
    total: 0,
    weak: [],
  };
  const paragraphStats = content.paragraphStats || {
    count: 0,
    averageWords: 0,
    longestWords: 0,
    longCount: 0,
    shortCount: 0,
    longest: [],
  };
  const sentenceStats = content.sentenceStats || {
    count: 0,
    average: 0,
    longest: 0,
    longCount: 0,
    shortCount: 0,
  };

  const metrics = document.createElement("div");
  metrics.className = "metric-grid";

  [
    ["Words", String(content.wordCount || 0), ""],
    ["Reading time", `${content.readingTimeMinutes || 0} min`, ""],
    [
      "Content / HTML",
      `${content.contentToHtmlRatio || 0}%`,
      toneForRatio(content.contentToHtmlRatio),
    ],
    [
      "Readability",
      readability.fleschReadingEase != null
        ? String(readability.fleschReadingEase)
        : "—",
      toneForReadability(readability.fleschReadingEase),
    ],
    [
      "Grade level",
      readability.fleschKincaidGrade != null
        ? String(readability.fleschKincaidGrade)
        : "—",
      "",
    ],
    [
      "Avg. sentence",
      `${content.averageSentenceLength || 0} words`,
      "",
    ],
    [
      "Heading relevance",
      headingRelevance.total
        ? `${headingRelevance.score || 0}%`
        : "—",
      headingRelevance.total
        ? toneForScore(headingRelevance.score, 70, 40)
        : "",
    ],
    [
      "Thin-content score",
      `${thin.score != null ? thin.score : 0}/100`,
      toneForScore(thin.score, 80, 50),
    ],
  ].forEach(([label, value, tone]) => {
    metrics.appendChild(metricCard(label, value, tone));
  });

  container.appendChild(metrics);

  // Thin content
  const thinBlock = document.createElement("div");
  thinBlock.className = "content-block";

  const thinHeading = document.createElement("h3");
  thinHeading.textContent = "Thin content indicators";
  thinBlock.appendChild(thinHeading);

  const thinStatus = document.createElement("p");
  thinStatus.className = `status-line ${
    thin.isThin ? "tone-poor" : "tone-good"
  }`;
  thinStatus.textContent = thin.isThin
    ? `Thin-content risk — score ${thin.score}/100.`
    : `Content depth looks healthy — score ${thin.score}/100.`;
  thinBlock.appendChild(thinStatus);

  if (Array.isArray(thin.reasons) && thin.reasons.length > 0) {
    thinBlock.appendChild(reasonList(thin.reasons));
  } else {
    thinBlock.appendChild(note("No thin-content issues detected."));
  }

  container.appendChild(thinBlock);

  // Focus keyword
  if (content.keywordAnalysis) {
    const keyword = content.keywordAnalysis;

    container.appendChild(
      renderTable(`Focus keyword: ${keyword.keyword}`, ["Check", "Value"], [
        ["Occurrences", String(keyword.occurrences)],
        ["Density", `${keyword.density}%`],
        ["In title", yesNo(keyword.inTitle)],
        ["In meta description", yesNo(keyword.inMetaDescription)],
        ["In H1", yesNo(keyword.inH1)],
        ["In H2", yesNo(keyword.inH2)],
        ["In first paragraph", yesNo(keyword.inFirstParagraph)],
        ["In URL", yesNo(keyword.inUrl)],
      ])
    );
  }

  container.appendChild(
    renderTable(
      "Keyword frequency",
      ["Keyword", "Count", "Density"],
      (content.topKeywords || []).slice(0, 20).map((item) => [
        item.word,
        String(item.count),
        `${item.density}%`,
      ])
    )
  );

  container.appendChild(
    renderTable(
      "Semantic keyword suggestions",
      ["Suggestion", "Count", "Score", "Near keyword"],
      (content.semanticSuggestions || []).length > 0
        ? (content.semanticSuggestions || []).map((item) => [
            item.term,
            String(item.count),
            String(item.score),
            yesNo(item.nearKeyword),
          ])
        : []
    )
  );
  container.lastChild.appendChild(
    note(
      "Computed locally from term frequency, co-occurrence around the focus keyword and heading terms. No external AI service is used."
    )
  );

  const readabilityBlock = renderTable("Readability", ["Metric", "Value"], [
    [
      "Flesch Reading Ease",
      readability.fleschReadingEase != null
        ? `${readability.fleschReadingEase} (${readability.label || "—"})`
        : "—",
    ],
    [
      "Flesch–Kincaid grade",
      readability.fleschKincaidGrade != null
        ? String(readability.fleschKincaidGrade)
        : "—",
    ],
    [
      "Words per sentence",
      readability.wordsPerSentence != null
        ? String(readability.wordsPerSentence)
        : "—",
    ],
    [
      "Syllables per word",
      readability.syllablesPerWord != null
        ? String(readability.syllablesPerWord)
        : "—",
    ],
  ]);
  readabilityBlock.appendChild(
    note("Flesch scores are tuned for English text.")
  );
  container.appendChild(readabilityBlock);

  container.appendChild(
    renderTable("Paragraph length", ["Metric", "Value"], [
      ["Paragraphs measured", String(paragraphStats.count || 0)],
      ["Average length", `${paragraphStats.averageWords || 0} words`],
      ["Longest paragraph", `${paragraphStats.longestWords || 0} words`],
      ["Over 150 words", String(paragraphStats.longCount || 0)],
      ["Under 10 words", String(paragraphStats.shortCount || 0)],
    ])
  );

  if (Array.isArray(paragraphStats.longest) && paragraphStats.longest.length > 0) {
    container.appendChild(
      renderTable(
        "Longest paragraphs",
        ["Words", "Text"],
        paragraphStats.longest.map((item) => [
          String(item.words),
          item.text,
        ])
      )
    );
  }

  container.appendChild(
    renderTable("Sentence length", ["Metric", "Value"], [
      ["Sentences measured", String(sentenceStats.count || 0)],
      ["Average length", `${sentenceStats.average || 0} words`],
      ["Longest sentence", `${sentenceStats.longest || 0} words`],
      ["Over 25 words", String(sentenceStats.longCount || 0)],
      ["Under 8 words", String(sentenceStats.shortCount || 0)],
    ])
  );

  container.appendChild(
    renderTable(
      `Text-to-heading relevance — ${headingRelevance.score || 0}%`,
      ["Heading", "Body coverage"],
      (headingRelevance.weak || []).map((item) => [
        `H${item.level} · ${item.text}`,
        `${item.coverage}%`,
      ])
    )
  );

  if (!headingRelevance.weak || headingRelevance.weak.length === 0) {
    container.lastChild.appendChild(
      note(
        headingRelevance.total === 0
          ? "No headings found to evaluate."
          : "Every heading is supported by body text."
      )
    );
  }

  container.appendChild(
    renderTable(
      "Top phrases (2 words)",
      ["Phrase", "Count"],
      (content.bigrams || []).map(([phrase, count]) => [
        phrase,
        String(count),
      ])
    )
  );

  container.appendChild(
    renderTable(
      "Top phrases (3 words)",
      ["Phrase", "Count"],
      (content.trigrams || []).map(([phrase, count]) => [
        phrase,
        String(count),
      ])
    )
  );
}

function metricCard(label, value, tone) {
  const card = document.createElement("div");
  card.className = "metric-card";

  const labelNode = document.createElement("div");
  labelNode.className = "metric-label";
  labelNode.textContent = label;

  const valueNode = document.createElement("div");
  valueNode.className = `metric-value ${tone || ""}`.trim();
  valueNode.textContent = value;

  card.append(labelNode, valueNode);
  return card;
}

function reasonList(reasons) {
  const list = document.createElement("ul");
  list.className = "reason-list";

  reasons.forEach((reason) => {
    const item = document.createElement("li");
    item.className = `reason-item tone-${reason.level || "info"}`;
    item.textContent = reason.text;
    list.appendChild(item);
  });

  return list;
}

function toneForRatio(ratio) {
  if (typeof ratio !== "number") return "";
  if (ratio >= 10) return "tone-good";
  if (ratio >= 5) return "tone-warn";
  return "tone-poor";
}

function toneForReadability(ease) {
  if (typeof ease !== "number") return "";
  if (ease >= 60) return "tone-good";
  if (ease >= 30) return "tone-warn";
  return "tone-poor";
}

function toneForScore(score, good, warn) {
  if (typeof score !== "number") return "";
  if (score >= good) return "tone-good";
  if (score >= warn) return "tone-warn";
  return "tone-poor";
}

function renderTable(title, headers, rows) {
  const wrapper = document.createElement("div");
  wrapper.className = "content-block";

  const heading = document.createElement("h3");
  heading.textContent = title;
  wrapper.appendChild(heading);

  if (!rows || rows.length === 0) {
    wrapper.appendChild(note("Nothing to show."));
    return wrapper;
  }

  const table = document.createElement("table");
  table.className = "data-table";

  const head = document.createElement("thead");
  const headRow = document.createElement("tr");
  headers.forEach((header) => {
    const cell = document.createElement("th");
    cell.textContent = header;
    headRow.appendChild(cell);
  });
  head.appendChild(headRow);
  table.appendChild(head);

  const body = document.createElement("tbody");
  rows.forEach((row) => {
    const tableRow = document.createElement("tr");
    row.forEach((value) => {
      const cell = document.createElement("td");
      cell.textContent = value;
      tableRow.appendChild(cell);
    });
    body.appendChild(tableRow);
  });
  table.appendChild(body);

  wrapper.appendChild(table);
  return wrapper;
}

/* ---------------------------------------------------------------------------
 * Performance
 * ------------------------------------------------------------------------ */

function renderPerformance() {
  const container = document.getElementById("performance-results");
  if (!container) return;
  container.replaceChildren();

  const perf = state.analysis ? state.analysis.performance : null;
  if (!perf) {
    container.appendChild(
      note(
        "No performance data available. Reload the page, then rescan the analysis."
      )
    );
    return;
  }

  const lcp = perfRating("lcp", perf.lcp);
  const cls = perfRating("cls", perf.cls);
  const inp = perfRating("inp", perf.inp);
  const fcp = perfRating("fcp", perf.fcp);

  const metrics = document.createElement("div");
  metrics.className = "metric-grid";

  [
    ["LCP", perf.lcp != null ? formatMs(perf.lcp) : "—", lcp.tone],
    ["CLS", perf.cls != null ? String(perf.cls) : "—", cls.tone],
    ["INP", perf.inp != null ? formatMs(perf.inp) : "n/a", inp.tone],
    ["FCP", perf.fcp != null ? formatMs(perf.fcp) : "—", fcp.tone],
    ["Total size", formatBytes(perf.totalSize), ""],
    ["Requests", String(perf.resourceCount || 0), ""],
    ["Large images", String((perf.largeImages || []).length), ""],
    [
      "Render-blocking",
      String(perf.renderBlockingCount || 0),
      (perf.renderBlockingCount || 0) > 0 ? "tone-warn" : "tone-good",
    ],
  ].forEach(([label, value, tone]) => {
    metrics.appendChild(metricCard(label, value, tone));
  });

  container.appendChild(metrics);

  container.appendChild(
    renderTable(
      "Core Web Vitals",
      ["Metric", "Value", "Rating"],
      [
        [
          "Largest Contentful Paint (LCP)",
          perf.lcp != null ? formatMs(perf.lcp) : "Not measured",
          lcp.label,
        ],
        [
          "Cumulative Layout Shift (CLS)",
          perf.cls != null ? String(perf.cls) : "Not measured",
          cls.label,
        ],
        [
          "Interaction to Next Paint (INP)",
          perf.inp != null ? formatMs(perf.inp) : "Needs interaction",
          inp.label,
        ],
        [
          "First Contentful Paint (FCP)",
          perf.fcp != null ? formatMs(perf.fcp) : "Not measured",
          fcp.label,
        ],
        [
          "Time to First Byte (TTFB)",
          perf.ttfb != null ? formatMs(perf.ttfb) : "—",
          "Reference",
        ],
      ]
    )
  );

  if (perf.lcpElement) {
    container.appendChild(
      renderTable("LCP element", ["Tag", "Element"], [
        [perf.lcpElement.tag, perf.lcpElement.label || "—"],
      ])
    );
  }

  container.appendChild(
    renderTable(
      "Page weight & requests",
      ["Metric", "Value"],
      [
        ["Transferred", formatBytes(perf.transferSize)],
        ["Decoded", formatBytes(perf.decodedSize)],
        ["Total page size", formatBytes(perf.totalSize)],
        ["Number of requests", String(perf.resourceCount || 0)],
        [
          "DOMContentLoaded",
          perf.domContentLoaded != null
            ? formatMs(perf.domContentLoaded)
            : "—",
        ],
        [
          "Load event",
          perf.loadEvent != null ? formatMs(perf.loadEvent) : "—",
        ],
        ["Navigation type", perf.navigationType || "navigate"],
      ]
    )
  );

  container.appendChild(
    renderTable(
      "Large images",
      ["Image", "Size", "Dimensions"],
      (perf.largeImages || []).map((image) => [
        truncate(image.url, 70),
        image.bytes ? formatBytes(image.bytes) : "Unknown",
        image.width ? `${image.width}×${image.height}` : "—",
      ])
    )
  );

  container.appendChild(
    renderTable(
      "Render-blocking resources",
      ["Type", "URL"],
      (perf.renderBlocking || []).map((resource) => [
        resource.type,
        truncate(resource.url, 90),
      ])
    )
  );

  container.appendChild(
    note(
      "LCP, CLS and FCP come from this page load. INP is approximated from the slowest interaction observed — click around the page, then press Refresh."
    )
  );
}

function perfRating(metric, value) {
  const rules = {
    lcp: { good: 2500, warn: 4000 },
    cls: { good: 0.1, warn: 0.25 },
    inp: { good: 200, warn: 500 },
    fcp: { good: 1800, warn: 3000 },
  };
  const rule = rules[metric];

  if (!rule || value == null) return { tone: "", label: "Not measured" };
  if (value <= rule.good) return { tone: "tone-good", label: "Good" };
  if (value <= rule.warn) {
    return { tone: "tone-warn", label: "Needs improvement" };
  }
  return { tone: "tone-poor", label: "Poor" };
}

function formatMs(value) {
  if (value == null) return "—";
  if (value >= 1000) return `${(value / 1000).toFixed(2)} s`;
  return `${Math.round(value)} ms`;
}

function formatBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value <= 0) return "0 B";

  const units = ["B", "KB", "MB", "GB"];
  let size = value;
  let index = 0;

  while (size >= 1024 && index < units.length - 1) {
    size /= 1024;
    index += 1;
  }

  return `${size >= 10 || index === 0 ? Math.round(size) : size.toFixed(1)} ${
    units[index]
  }`;
}

function bindPerformanceControls() {
  const button = document.getElementById("btn-refresh-performance");
  if (!button) return;

  button.addEventListener("click", async () => {
    if (button.disabled) return;

    button.disabled = true;
    button.textContent = "Refreshing…";
    await reloadAnalysis();
    button.textContent = "Refreshed";

    window.setTimeout(() => {
      button.textContent = "Refresh";
      button.disabled = false;
    }, 900);
  });
}

/* ---------------------------------------------------------------------------
 * Competitors
 * ------------------------------------------------------------------------ */

function bindCompetitorControls() {
  const addButton = document.getElementById("btn-add-competitor");
  if (!addButton) return;

  addButton.addEventListener("click", async () => {
    const domain = window.prompt(
      "Competitor domain or URL (e.g. competitor.com/page)",
      ""
    );
    if (!domain) return;
    await addCompetitorDomain(domain);
    renderCompetitorList();
  });
}

function renderCompetitorList() {
  const list = document.getElementById("competitor-list");
  const counter = document.getElementById("competitor-count");
  const table = document.getElementById("comparison-table");

  if (counter) {
    counter.textContent = `${state.settings.competitorDomains.length} competitor${
      state.settings.competitorDomains.length === 1 ? "" : "s"
    } added`;
  }

  if (list) {
    list.replaceChildren();

    if (state.settings.competitorDomains.length === 0) {
      list.appendChild(
        note(
          "Add a competitor domain to compare title, description, headings and word count."
        )
      );
    } else {
      state.settings.competitorDomains.forEach((domain) => {
        const row = document.createElement("div");
        row.className = "competitor-item";

        const label = document.createElement("span");
        label.className = "domain";
        label.textContent = domain;

        const actions = document.createElement("span");

        const compare = document.createElement("button");
        compare.className = "small-btn";
        compare.textContent = "Compare";
        compare.addEventListener("click", async () => {
          compare.disabled = true;
          compare.textContent = "Loading…";
          await compareCompetitor(domain);
          compare.disabled = false;
          compare.textContent = "Compare";
        });

        const remove = document.createElement("button");
        remove.className = "remove";
        remove.textContent = "Remove";
        remove.addEventListener("click", () => {
          removeCompetitorDomain(domain);
          if (table) table.replaceChildren();
        });

        actions.append(compare, remove);
        row.append(label, actions);
        list.appendChild(row);
      });
    }
  }

  if (table) {
    table.replaceChildren();

    if (state.competitors.length === 0) return;

    const headers = ["Metric", "This page", ...state.competitors.map((c) => c.domain)];

    const rows = [
      [
        "Title",
        truncate(state.analysis ? state.analysis.metaTitle : "—", 60),
        ...state.competitors.map((c) => truncate(c.title, 60)),
      ],
      [
        "Title length",
        String(state.analysis ? state.analysis.metaTitleChars : "—"),
        ...state.competitors.map((c) => String(c.titleLength)),
      ],
      [
        "Description length",
        String(state.analysis ? state.analysis.metaDescChars : "—"),
        ...state.competitors.map((c) => String(c.descriptionLength)),
      ],
      [
        "H1 count",
        String(state.analysis ? state.analysis.h1Count : "—"),
        ...state.competitors.map((c) => String(c.h1Count)),
      ],
      [
        "H2 count",
        String(state.analysis ? state.analysis.h2Count : "—"),
        ...state.competitors.map((c) => String(c.h2Count)),
      ],
      [
        "Word count",
        String(state.analysis && state.analysis.content ? state.analysis.content.wordCount : "—"),
        ...state.competitors.map((c) => String(c.wordCount)),
      ],
      [
        "Images missing ALT",
        String(state.analysis ? state.analysis.imageSummary.missingAlt : "—"),
        ...state.competitors.map((c) => String(c.imagesMissingAlt)),
      ],
      [
        "Schema blocks",
        String(state.analysis ? countSchemaEntities(state.analysis.structuredData) : "—"),
        ...state.competitors.map((c) => String(c.schemaCount)),
      ],
    ];

    table.appendChild(renderTable("Comparison", headers, rows));
  }
}

async function compareCompetitor(domain) {
  const url = /^https?:\/\//.test(domain) ? domain : `https://${domain}`;

  try {
    const response = await fetch(url, { credentials: "omit" });
    const html = await response.text();
    const doc = new DOMParser().parseFromString(html, "text/html");

    const title = (doc.querySelector("title") || {}).textContent || "";
    const descriptionNode = doc.querySelector('meta[name="description"]');
    const description = descriptionNode
      ? descriptionNode.getAttribute("content") || ""
      : "";

    const text = (doc.body ? doc.body.textContent : "").replace(/\s+/g, " ");

    const record = {
      domain: new URL(url).hostname.replace(/^www\./, ""),
      title: title.trim(),
      titleLength: title.trim().length,
      descriptionLength: description.length,
      h1Count: doc.querySelectorAll("h1").length,
      h2Count: doc.querySelectorAll("h2").length,
      wordCount: text.trim() ? text.trim().split(/\s+/).length : 0,
      imagesMissingAlt: Array.from(doc.querySelectorAll("img")).filter(
        (img) => !img.hasAttribute("alt")
      ).length,
      schemaCount: doc.querySelectorAll('script[type="application/ld+json"]').length,
    };

    state.competitors = state.competitors.filter(
      (item) => item.domain !== record.domain
    );
    state.competitors.push(record);
    renderCompetitorList();
  } catch (error) {
    alert(`Could not load ${url}: ${error.message}`);
  }
}

/* ---------------------------------------------------------------------------
 * Render everything
 * ------------------------------------------------------------------------ */

function renderEverything() {
  renderOverview();
  renderSocial();
  renderHeadings();
  renderHidden();
  renderSchema();
  renderLinks();
  renderImages();
  renderContent();
  renderPerformance();
  renderTechnical();
  renderHreflangPanel();
  renderStack();
  renderCompetitorList();
}

/* ---------------------------------------------------------------------------
 * Small utilities
 * ------------------------------------------------------------------------ */

function checked(id) {
  const node = document.getElementById(id);
  return Boolean(node && node.checked);
}

function note(text) {
  const node = document.createElement("p");
  node.className = "not-detected";
  node.textContent = text;
  return node;
}

function truncate(value, maxLength) {
  const text = String(value || "");
  if (text.length <= maxLength) return text;
  return `${text.substring(0, maxLength - 1)}…`;
}

function yesNo(value) {
  return value ? "Yes" : "No";
}

function flash(button, message) {
  const original = button.textContent;
  button.textContent = message;
  window.setTimeout(() => {
    button.textContent = original;
  }, 1200);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    document.body.appendChild(textarea);
    textarea.select();
    document.execCommand("copy");
    textarea.remove();
  }
}

function download(content, filename, mimeType) {
  return new Promise((resolve) => {
    const blob = new Blob([content], { type: `${mimeType};charset=utf-8;` });
    const url = URL.createObjectURL(blob);

    chrome.downloads.download({ url, filename, saveAs: false }, () => {
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
      void chrome.runtime.lastError;
      resolve();
    });
  });
}
