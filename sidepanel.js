/**
 * Side Panel Script for SEO Inspector Pro
 * Requests the analysis from the active tab's content script and renders it.
 * All page-derived strings are inserted with textContent so page markup can
 * never be injected into the extension UI.
 */

document.addEventListener("DOMContentLoaded", () => {
  const el = (id) => document.getElementById(id);

  const ui = {
    wordCount: el("summary-word-count"),
    h1Summary: el("summary-h1-count"),
    titleLength: el("summary-title-length"),
    descLength: el("summary-desc-length"),

    serpToggle: el("serp-sidepanel-toggle"),
    serpStatus: el("sidepanel-serp-status"),
    serpResults: el("sidepanel-serp-results"),

    pageUrl: el("attr-page-url"),
    domain: el("attr-domain-name"),
    metaTitle: el("attr-meta-title"),
    metaDesc: el("attr-meta-desc"),
    titleChars: el("attr-title-chars"),
    descChars: el("attr-desc-chars"),

    totalHeadings: el("total-headings"),
    h1Count: el("h1-count"),
    h2Count: el("h2-count"),
    headingsList: el("sidepanel-headings-list"),

    schemaEntities: el("sidepanel-schema-entities"),

    internalLinks: el("internal-links"),
    externalLinks: el("external-links"),
    nofollowLinks: el("nofollow-links"),
    linksList: el("sidepanel-links-list"),

    imagesList: el("sidepanel-images-list"),
    technicalChecks: el("sidepanel-technical-checks"),

    contentWordCount: el("content-word-count"),
    sentenceCount: el("sentence-count"),
    paragraphCount: el("paragraph-count"),
  };

  let lastAnalysis = null;

  /* -----------------------------------------------------------------------
   * Data loading
   * -------------------------------------------------------------------- */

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

  async function refresh() {
    const tab = await getActiveTab();
    if (!tab || !tab.id) return;

    const response = await sendToTab(tab.id, { type: "initiate-analysis" });

    if (!response || response.status !== "ok") {
      renderUnavailable();
      return;
    }

    render(response.data);
  }

  /* -----------------------------------------------------------------------
   * Rendering
   * -------------------------------------------------------------------- */

  function renderUnavailable() {
    if (ui.pageUrl) ui.pageUrl.textContent = "Not available";
    if (ui.serpStatus) {
      ui.serpStatus.textContent = "Reload the page, then reopen this panel";
    }
  }

  function render(data) {
    if (!data) {
      renderUnavailable();
      return;
    }
    lastAnalysis = data;

    renderSummary(data);
    renderAttributes(data);
    renderHeadings(data.headings || []);
    renderSchema(data.structuredData);
    renderLinks(data.links || [], data.linkSummary || {});
    renderImages(data.images || []);
    renderTechnical(data.technical || {});
    renderContent(data.content || {});
    renderSerpState(data);
  }

  function renderSummary(data) {
    setText(ui.wordCount, data.content ? data.content.wordCount : "0");
    setText(ui.h1Summary, data.h1Count || 0);
    setText(ui.titleLength, data.metaTitleChars || 0);
    setText(ui.descLength, data.metaDescChars || 0);
  }

  function renderAttributes(data) {
    setText(ui.pageUrl, data.pageUrl || "Not available", true);
    setText(ui.domain, data.domain || "Not available");
    setText(ui.metaTitle, data.metaTitle || "Not detected", true);
    setText(ui.metaDesc, data.metaDescription || "Not detected", true);
    setText(
      ui.titleChars,
      data.metaTitleChars !== undefined ? `${data.metaTitleChars} chars` : "—"
    );
    setText(
      ui.descChars,
      data.metaDescChars !== undefined ? `${data.metaDescChars} chars` : "—"
    );
  }

  function renderHeadings(headings) {
    setText(ui.totalHeadings, headings.length);
    setText(
      ui.h1Count,
      headings.filter((heading) => heading.level === 1).length
    );
    setText(
      ui.h2Count,
      headings.filter((heading) => heading.level === 2).length
    );

    if (!ui.headingsList) return;
    ui.headingsList.replaceChildren();

    if (headings.length === 0) {
      ui.headingsList.appendChild(emptyState("No headings found"));
      return;
    }

    headings.slice(0, 200).forEach((heading) => {
      const row = document.createElement("div");
      row.className = "heading-item";
      if (heading.duplicate) row.classList.add("heading-duplicate");
      if (heading.visibility === "hidden") {
        row.classList.add("visibility-hidden");
      }

      const label = document.createElement("span");
      label.className = `heading-level H${heading.level}`;
      label.textContent = `H${heading.level}: ${truncate(heading.text, 60)}`;
      label.title = heading.text;

      const chars = document.createElement("span");
      chars.className = "heading-chars";
      chars.textContent = `${heading.chars} chars`;

      row.append(label, chars);
      ui.headingsList.appendChild(row);
    });
  }

  function renderSchema(structuredData) {
    if (!ui.schemaEntities) return;
    ui.schemaEntities.replaceChildren();

    const entities = flattenSchema(structuredData);

    if (entities.length === 0) {
      ui.schemaEntities.appendChild(emptyState("No schema markup found"));
      return;
    }

    entities.slice(0, 50).forEach((entity) => {
      const row = document.createElement("div");
      row.className = "sidepanel-schema-entity";

      const type = document.createElement("strong");
      type.textContent = entity.type;

      const impl = document.createElement("span");
      impl.textContent = ` (${entity.implementation})`;

      row.append(type, impl);

      const names = Object.entries(entity.properties)
        .filter(([key]) => ["name", "headline", "url", "description"].includes(key))
        .slice(0, 2)
        .map(([key, value]) => `${key}: ${truncate(value, 60)}`);

      if (names.length > 0) {
        const detail = document.createElement("div");
        detail.textContent = names.join(" · ");
        row.appendChild(detail);
      }

      ui.schemaEntities.appendChild(row);
    });
  }

  function renderLinks(links, summary) {
    setText(ui.internalLinks, summary.internal || 0);
    setText(ui.externalLinks, summary.external || 0);
    setText(ui.nofollowLinks, summary.nofollow || 0);

    if (!ui.linksList) return;
    ui.linksList.replaceChildren();

    if (links.length === 0) {
      ui.linksList.appendChild(emptyState("No links found"));
      return;
    }

    links.slice(0, 100).forEach((link) => {
      const row = document.createElement("div");
      row.className = "sidepanel-link-item";

      const anchor = document.createElement("span");
      anchor.className = "link-anchor";
      anchor.textContent = truncate(link.anchorText || "(no anchor text)", 40);

      const domain = document.createElement("span");
      domain.className = "link-domain";
      domain.textContent = domainOf(link.destinationUrl);

      const rel = document.createElement("span");
      rel.className = "link-rel";
      rel.textContent = link.isInternal ? "internal" : "external";

      row.append(anchor, domain, rel);
      ui.linksList.appendChild(row);
    });
  }

  function renderImages(images) {
    if (!ui.imagesList) return;
    ui.imagesList.replaceChildren();

    if (images.length === 0) {
      ui.imagesList.appendChild(emptyState("No images found"));
      return;
    }

    images.slice(0, 60).forEach((image) => {
      const row = document.createElement("div");
      row.className = "sidepanel-image-item";

      if (image.renderedSource && /^data:image\//.test(image.renderedSource)) {
        const thumb = document.createElement("img");
        thumb.src = image.renderedSource;
        thumb.alt = "";
        thumb.width = 20;
        thumb.height = 20;
        row.appendChild(thumb);
      }

      const alt = document.createElement("span");
      alt.textContent = image.altAttribute
        ? truncate(image.altAttribute, 30)
        : "(no ALT)";

      const format = document.createElement("span");
      format.textContent = image.imageFormat || "unknown";

      row.append(alt, format);
      ui.imagesList.appendChild(row);
    });
  }

  function renderTechnical(technical) {
    if (!ui.technicalChecks) return;
    ui.technicalChecks.replaceChildren();

    const checks = [
      ["Canonical", technical.canonical],
      ["Robots meta", technical.robots],
      ["X-Robots-Tag", technical["x-robots-tag"]],
      ["HTTPS", technical.https],
      ["Redirects", technical.redirects],
      ["Hreflang", technical.hreflang],
      ["Viewport", technical.viewport],
      ["Rendered", technical.rendered],
    ];

    checks.forEach(([label, check]) => {
      const row = document.createElement("div");
      row.className = "sidepanel-check-item";

      const icon = document.createElement("div");
      icon.className = `check-icon ${check && check.ok ? "passed" : "error"}`;

      const text = document.createElement("span");
      text.className = "check-label";
      text.textContent = `${label}: ${(check && check.status) || "Not set"}`;
      text.title = text.textContent;

      row.append(icon, text);
      ui.technicalChecks.appendChild(row);
    });
  }

  function renderContent(content) {
    setText(ui.contentWordCount, content.wordCount || 0);
    setText(ui.sentenceCount, content.sentenceCount || 0);
    setText(ui.paragraphCount, content.paragraphCount || 0);
  }

  function renderSerpState() {
    if (!ui.serpStatus) return;
    ui.serpStatus.textContent = ui.serpToggle && ui.serpToggle.checked
      ? "Counting results on search pages"
      : "Disabled";
  }

  /* -----------------------------------------------------------------------
   * Helpers
   * -------------------------------------------------------------------- */

  function setText(node, value, keepTitle) {
    if (!node) return;
    const text = value === undefined || value === null ? "—" : String(value);
    node.textContent = text;
    if (keepTitle) node.title = text;
  }

  function emptyState(message) {
    const node = document.createElement("p");
    node.className = "small-text";
    node.textContent = message;
    return node;
  }

  function truncate(value, maxLength) {
    const text = String(value || "");
    if (text.length <= maxLength) return text;
    return `${text.substring(0, maxLength - 1)}…`;
  }

  function domainOf(url) {
    if (!url) return "";
    try {
      return new URL(url, lastAnalysis ? lastAnalysis.pageUrl : location.href)
        .hostname.replace(/^www\./, "");
    } catch {
      return truncate(url, 30);
    }
  }

  function flattenSchema(structuredData) {
    if (!Array.isArray(structuredData)) return [];
    const entities = [];

    structuredData.forEach((entry) => {
      if (entry.type === "json-ld") {
        if (entry.parseError || !entry.data) {
          entities.push({
            type: "Invalid JSON-LD",
            implementation: "JSON-LD",
            properties: {},
          });
          return;
        }
        const blocks = Array.isArray(entry.data)
          ? entry.data
          : Array.isArray(entry.data["@graph"])
          ? entry.data["@graph"]
          : [entry.data];

        blocks.forEach((block) => {
          if (!block || typeof block !== "object") return;
          const properties = {};
          Object.entries(block).forEach(([key, value]) => {
            if (key.startsWith("@")) return;
            if (typeof value === "object") return;
            properties[key] = String(value);
          });
          const type = block["@type"];
          entities.push({
            type: Array.isArray(type) ? type.join(", ") : type || "Unknown",
            implementation: "JSON-LD",
            properties,
          });
        });
        return;
      }

      if (Array.isArray(entry.implementations)) {
        entry.implementations.forEach((impl) => {
          entities.push({
            type: impl.vocabulary || impl.type || "Unknown",
            implementation: String(entry.type || "").toUpperCase(),
            properties: impl.properties || {},
          });
        });
      }
    });

    return entities;
  }

  /* -----------------------------------------------------------------------
   * Events
   * -------------------------------------------------------------------- */

  if (ui.serpToggle) {
    chrome.storage.local.get(["serpEnabled"], (result) => {
      ui.serpToggle.checked = result.serpEnabled !== false;
      renderSerpState();
    });

    ui.serpToggle.addEventListener("change", async () => {
      const enabled = ui.serpToggle.checked;
      chrome.storage.local.set({ serpEnabled: enabled });

      const tab = await getActiveTab();
      if (tab && tab.id) {
        sendToTab(tab.id, { type: "toggle-serp", enabled });
      }
      renderSerpState();
    });
  }

  const refreshButton = document.getElementById("btn-refresh-sidepanel");
  if (refreshButton) {
    refreshButton.addEventListener("click", async () => {
      if (refreshButton.disabled) return;
      refreshButton.disabled = true;
      refreshButton.classList.add("is-loading");
      await refresh();
      refreshButton.classList.remove("is-loading");
      refreshButton.disabled = false;
    });
  }

  const closeButton = document.getElementById("btn-close-sidepanel");
  if (closeButton) {
    closeButton.addEventListener("click", () => {
      window.close();
    });
  }

  // Live updates pushed by the content script
  chrome.runtime.onMessage.addListener((message) => {
    if (!message) return;

    if (message.type === "serp-data") {
      renderSerpInPanel(message.data);
      return;
    }

    if (message.type === "analysis-complete" && message.data) {
      render(message.data);
    }
  });

  function renderSerpInPanel(data) {
    if (!ui.serpResults) return;
    ui.serpResults.replaceChildren();

    if (!data || !Array.isArray(data.results) || data.results.length === 0) {
      ui.serpResults.appendChild(emptyState("No organic results detected"));
      return;
    }

    data.results.forEach((result) => {
      const row = document.createElement("div");
      row.className = "serp-result-item";

      const rank = document.createElement("span");
      rank.className = "serp-rank";
      rank.textContent = String(result.position);

      const title = document.createElement("span");
      title.className = "serp-title";
      title.textContent = truncate(result.title, 60);

      const domain = document.createElement("span");
      domain.className = "serp-url";
      domain.textContent = truncate(domainOf(result.url), 40);

      row.append(rank, title, domain);
      ui.serpResults.appendChild(row);
    });
  }

  refresh();

  // Re-run when the panel regains focus (e.g. after switching tabs)
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) refresh();
  });
});
