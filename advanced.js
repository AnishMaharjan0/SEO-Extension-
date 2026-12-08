/**
 * Advanced renderers for SEO Inspector Pro.
 *
 * Loaded after popup.js. Provides the social preview, technology stack,
 * hreflang table, schema helpers and the crawl tools (HTTP headers, raw
 * source vs rendered DOM, robots.txt, sitemaps).
 *
 * Every page-derived string is inserted with textContent; nothing from the
 * inspected page is ever parsed as HTML inside the extension UI.
 */

/* ===========================================================================
 * Shared schema helpers
 * ======================================================================== */

function schemaToneClass(type) {
  const map = {
    Article: "blue",
    NewsArticle: "blue",
    BlogPosting: "blue",
    TechArticle: "blue",
    Product: "emerald",
    Offer: "emerald",
    AggregateOffer: "emerald",
    Organization: "violet",
    LocalBusiness: "violet",
    Corporation: "violet",
    Person: "amber",
    FAQPage: "sky",
    Question: "sky",
    Answer: "sky",
    BreadcrumbList: "teal",
    ListItem: "teal",
    WebSite: "indigo",
    WebPage: "indigo",
    CollectionPage: "indigo",
    Event: "pink",
    Recipe: "orange",
    VideoObject: "rose",
    Review: "amber",
    AggregateRating: "amber",
    ItemList: "purple",
    HowTo: "cyan",
    Course: "lime",
    JobPosting: "slate",
  };

  return `tone-${map[type] || "slate"}`;
}

function prettifyUrl(url) {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname === "/" ? "" : parsed.pathname;
    return `${parsed.hostname}${path}`.replace(/\/$/, "");
  } catch {
    return truncate(url, 60);
  }
}

function inlineCode(text) {
  const code = document.createElement("code");
  code.className = "schema-inline";
  code.textContent = text;
  code.title = text;
  return code;
}

function socialBadge(id, ok, okLabel, badLabel, badTone) {
  const node = document.getElementById(id);
  if (!node) return;

  const tone = ok ? "ok" : badTone || "err";
  node.textContent = ok ? okLabel : badLabel;
  node.className = `preview-badge ${tone}`;
}

/* ===========================================================================
 * Social sharing preview
 * ======================================================================== */

function renderSocial() {
  const summaryBox = document.getElementById("social-summary");
  const googleBox = document.getElementById("preview-google");
  const ogBox = document.getElementById("preview-og");
  const xBox = document.getElementById("preview-x");
  const checksBox = document.getElementById("social-checks");

  if (!summaryBox) return;

  [summaryBox, googleBox, ogBox, xBox, checksBox].forEach((box) => {
    if (box) box.replaceChildren();
  });

  const analysis = state.analysis;
  const social = analysis ? analysis.social : null;

  if (!social) {
    summaryBox.appendChild(note("Social metadata is not available for this page."));
    return;
  }

  const { summary, checks } = social;

  const og = social.og || {};
  const twitter = social.twitter || {};

  socialBadge(
    "badge-google",
    Boolean(analysis.metaTitle && analysis.metaDescription),
    "Valid",
    "Missing"
  );
  socialBadge(
    "badge-og",
    Boolean(og.title && og.description && og.image),
    "Valid",
    "Incomplete",
    "warn"
  );
  socialBadge(
    "badge-x",
    Boolean(twitter.card),
    "Valid",
    "Fallback",
    "warn"
  );

  const chips = document.createElement("div");
  chips.className = "social-chips";

  [
    [summary.passed, "ok", "ok"],
    [summary.warnings, "to improve", "warn"],
    [summary.errors, "missing", "err"],
  ].forEach(([count, label, tone]) => {
    const chip = document.createElement("span");
    chip.className = `health-chip ${tone}${count === 0 ? " zero" : ""}`;

    const strong = document.createElement("b");
    strong.textContent = String(count);

    chip.append(strong, document.createTextNode(` ${label}`));
    chips.appendChild(chip);
  });

  const caption = document.createElement("p");
  caption.className = "social-caption";
  caption.textContent =
    summary.errors === 0 && summary.warnings === 0
      ? "Every core social tag is in place."
      : "Fix the red items first — those tags control the title, description and image on shares.";
  chips.appendChild(caption);

  summaryBox.appendChild(chips);

  if (googleBox) googleBox.appendChild(buildGooglePreview(analysis, social));
  if (ogBox) ogBox.appendChild(buildOgPreview(social));
  if (xBox) xBox.appendChild(buildXPreview(social));

  if (checksBox) {
    checks.forEach((item) => {
      const row = document.createElement("div");
      row.className = "social-check";

      const dot = document.createElement("span");
      dot.className = `social-dot ${item.status}`;

      const label = document.createElement("code");
      label.className = "social-key";
      label.textContent = item.label;

      const detail = document.createElement("span");
      detail.className = "social-detail";
      detail.textContent = item.detail;

      row.append(dot, label, detail);
      checksBox.appendChild(row);
    });
  }
}

function buildGooglePreview(analysis, social) {
  const card = document.createElement("div");
  card.className = "google-preview";

  const url = document.createElement("div");
  url.className = "google-preview-url";

  const favicon = document.createElement("span");
  favicon.className = "google-preview-favicon";
  favicon.textContent = "\u25CF";

  const breadcrumb = document.createElement("span");
  breadcrumb.className = "google-preview-breadcrumb";
  breadcrumb.textContent = googleBreadcrumb(social.effective.url);

  url.append(favicon, breadcrumb);

  const title = document.createElement("div");
  title.className = "google-preview-title";
  title.textContent = truncate(social.effective.title || "Title missing", 62);

  const description = document.createElement("div");
  description.className = "google-preview-desc";
  description.textContent = truncate(
    social.effective.description ||
      "Meta description missing — Google will generate one from the page.",
    160
  );

  card.append(url, title, description);

  const meta = document.createElement("div");
  meta.className = "preview-meta";
  meta.textContent = `${analysis.metaTitleChars || 0} char title \u00B7 ${
    analysis.metaDescChars || 0
  } char description`;
  card.appendChild(meta);

  return card;
}

function googleBreadcrumb(url) {
  try {
    const parsed = new URL(url);
    const parts = parsed.pathname.split("/").filter(Boolean).slice(0, 2);
    return [parsed.hostname, ...parts].join(" \u203A ");
  } catch {
    return String(url || "").replace(/^https?:\/\//, "").slice(0, 60);
  }
}

function buildOgPreview(social) {
  const card = document.createElement("div");
  card.className = "og-preview";

  const media = document.createElement("div");
  media.className = "og-preview-media";
  addPreviewImage(media, social.effective.image);

  const body = document.createElement("div");
  body.className = "og-preview-body";

  const site = document.createElement("div");
  site.className = "og-preview-site";
  site.textContent = social.effective.siteName || "Website";

  const title = document.createElement("div");
  title.className = "og-preview-title";
  title.textContent = truncate(social.effective.title || "Title missing", 90);

  const desc = document.createElement("div");
  desc.className = "og-preview-desc";
  desc.textContent = truncate(social.effective.description || "No og:description", 130);

  const domain = document.createElement("div");
  domain.className = "og-preview-domain";
  domain.textContent = prettifyUrl(social.effective.url);

  body.append(site, title, desc, domain);
  card.append(media, body);
  return card;
}

function buildXPreview(social) {
  const card = document.createElement("div");
  card.className = "x-preview";

  const media = document.createElement("div");
  media.className = "x-preview-media";
  addPreviewImage(media, social.effective.image);

  const body = document.createElement("div");
  body.className = "x-preview-body";

  const title = document.createElement("div");
  title.className = "x-preview-title";
  title.textContent = truncate(social.effective.title || "Title missing", 70);

  const desc = document.createElement("div");
  desc.className = "x-preview-desc";
  desc.textContent = truncate(social.effective.description || "No description", 120);

  const domain = document.createElement("div");
  domain.className = "x-preview-domain";
  domain.textContent = prettifyUrl(social.effective.url);

  body.append(title, desc, domain);

  const type = document.createElement("div");
  type.className = "preview-meta";
  type.textContent = `twitter:card = ${social.effective.card}`;

  card.append(media, body, type);
  return card;
}

function addPreviewImage(container, src) {
  if (!src) {
    const empty = document.createElement("span");
    empty.className = "preview-image-empty";
    empty.textContent = "No image";
    container.appendChild(empty);
    return;
  }

  const img = document.createElement("img");
  img.className = "preview-image";
  img.alt = "";
  img.referrerPolicy = "no-referrer";
  img.src = src;

  const empty = document.createElement("span");
  empty.className = "preview-image-empty";
  empty.textContent = "Image failed to load";
  empty.hidden = true;

  img.addEventListener("error", () => {
    img.hidden = true;
    empty.hidden = false;
  });

  container.append(img, empty);
}

/* ===========================================================================
 * Technology stack
 * ======================================================================== */

function renderStack() {
  const summaryBox = document.getElementById("stack-summary");
  const groupsBox = document.getElementById("stack-groups");
  if (!summaryBox || !groupsBox) return;

  summaryBox.replaceChildren();
  groupsBox.replaceChildren();

  const tech = state.analysis ? state.analysis.technologies : null;

  if (!tech || tech.items.length === 0) {
    summaryBox.appendChild(
      note("No platforms or libraries were recognisable from the page markup.")
    );
    return;
  }

  const chips = document.createElement("div");
  chips.className = "social-chips";

  const count = document.createElement("span");
  count.className = "health-chip ok zero";
  const strong = document.createElement("b");
  strong.textContent = String(tech.count);
  count.append(strong, document.createTextNode(" detected"));
  chips.appendChild(count);

  if (tech.generator) {
    const gen = document.createElement("span");
    gen.className = "badge";
    gen.textContent = `generator: ${truncate(tech.generator, 46)}`;
    chips.appendChild(gen);
  }

  summaryBox.appendChild(chips);

  tech.groups.forEach((group) => {
    const block = document.createElement("div");
    block.className = "stack-group";

    const heading = document.createElement("h3");
    heading.textContent = group.category;

    const list = document.createElement("div");
    list.className = "stack-chips";

    group.items.forEach((item) => {
      const chip = document.createElement("span");
      chip.className = `stack-chip ${stackTone(item.category)}`;
      chip.textContent = item.name;
      chip.title = `${item.confidence} \u00B7 ${item.category}`;
      list.appendChild(chip);
    });

    block.append(heading, list);
    groupsBox.appendChild(block);
  });
}

function stackTone(category) {
  const map = {
    CMS: "blue",
    "E-commerce": "emerald",
    Framework: "violet",
    "JavaScript library": "amber",
    "UI framework": "sky",
    Analytics: "teal",
    Marketing: "pink",
    Support: "indigo",
    Payments: "lime",
    Security: "rose",
    SEO: "purple",
    "Page builder": "orange",
    "CDN / infrastructure": "slate",
  };
  return `tone-${map[category] || "slate"}`;
}

/* ===========================================================================
 * Hreflang panel
 * ======================================================================== */

function renderHreflangPanel() {
  const badge = document.getElementById("hreflang-count");
  const box = document.getElementById("hreflang-output");
  if (!box) return;

  box.replaceChildren();

  const details = state.analysis ? state.analysis.hreflangDetails : null;

  if (!details) {
    if (badge) badge.textContent = "0 tags";
    box.appendChild(note("Hreflang data is not available."));
    return;
  }

  if (badge) {
    badge.textContent = `${details.summary.total} ${
      details.summary.total === 1 ? "tag" : "tags"
    }`;
  }

  if (details.entries.length === 0) {
    box.appendChild(
      note("No hreflang annotations — fine for a single-language site.")
    );
    return;
  }

  const header = document.createElement("div");
  header.className = "hreflang-row hreflang-head";
  ["Language", "URL", "Flags"].forEach((label) => {
    const cell = document.createElement("span");
    cell.textContent = label;
    header.appendChild(cell);
  });
  box.appendChild(header);

  details.entries.forEach((entry) => {
    const row = document.createElement("div");
    row.className = "hreflang-row";

    const code = document.createElement("span");
    code.className = "hreflang-code";
    code.textContent = entry.hreflang;
    code.title = [entry.language, entry.region].filter(Boolean).join(" \u00B7 ");

    const link = document.createElement("a");
    link.className = "hreflang-url";
    link.href = entry.href;
    link.textContent = entry.href;
    link.title = entry.href;
    link.addEventListener("click", (event) => {
      event.preventDefault();
      if (entry.href) chrome.tabs.create({ url: entry.href });
    });

    const flags = document.createElement("span");
    flags.className = "hreflang-flags";

    if (entry.isDefault) flags.appendChild(hreflangFlag("x-default", "teal"));
    if (entry.selfReferencing) flags.appendChild(hreflangFlag("self", "emerald"));
    entry.problems.forEach((problem) => {
      const tone =
        problem === "Duplicate hreflang" || problem === "Invalid language code"
          ? "rose"
          : "amber";
      flags.appendChild(hreflangFlag(problem, tone));
    });
    if (flags.children.length === 0) flags.appendChild(hreflangFlag("ok", "emerald"));

    row.append(code, link, flags);
    box.appendChild(row);
  });

  if (details.issues.length > 0) {
    const list = document.createElement("div");
    list.className = "hreflang-issues";

    details.issues.forEach((issue) => {
      const row = document.createElement("div");
      row.className = `schema-finding ${
        issue.level === "error" ? "error" : "warning"
      }`;
      row.textContent = issue.text;
      list.appendChild(row);
    });

    box.appendChild(list);
  }
}

function hreflangFlag(text, tone) {
  const flag = document.createElement("span");
  flag.className = `hl-flag tone-${tone}`;
  flag.textContent = text;
  return flag;
}

/* ===========================================================================
 * Technical tools — headers, crawler view, robots.txt, sitemaps
 * ======================================================================== */

function bindAdvancedControls() {
  document.querySelectorAll("[data-schema-view]").forEach((button) => {
    button.setAttribute(
      "aria-pressed",
      button.classList.contains("active") ? "true" : "false"
    );
    button.addEventListener("click", () => {
      state.schemaView = button.dataset.schemaView;
      document.querySelectorAll("[data-schema-view]").forEach((node) => {
        const active = node === button;
        node.classList.toggle("active", active);
        node.setAttribute("aria-pressed", active ? "true" : "false");
      });
      renderSchema();
    });
  });

  const copySocial = document.getElementById("btn-copy-social");
  if (copySocial) {
    copySocial.addEventListener("click", async () => {
      const social = state.analysis && state.analysis.social;
      if (!social) return;
      const lines = [
        ...Object.entries(social.og).map(([key, value]) => `og:${key} = ${value}`),
        ...Object.entries(social.twitter).map(
          ([key, value]) => `twitter:${key} = ${value}`
        ),
      ];
      await copyText(lines.join("\n"));
      flash(copySocial, "Copied");
    });
  }

  const headersButton = document.getElementById("btn-fetch-headers");
  if (headersButton) {
    headersButton.addEventListener("click", () =>
      loadPageData(true).then(renderHeaders)
    );
  }

  const sourceButton = document.getElementById("btn-source-diff");
  if (sourceButton) {
    sourceButton.addEventListener("click", () =>
      loadPageData(true).then(renderSourceComparison)
    );
  }

  const robotsButton = document.getElementById("btn-robots");
  if (robotsButton) {
    robotsButton.addEventListener("click", () => loadRobots(true));
  }

  const sitemapButton = document.getElementById("btn-sitemap");
  if (sitemapButton) {
    sitemapButton.addEventListener("click", () => loadSitemap(true));
  }

  const refreshDiscovery = document.getElementById("btn-refresh-discovery");
  if (refreshDiscovery) {
    refreshDiscovery.addEventListener("click", async () => {
      if (refreshDiscovery.disabled) return;
      refreshDiscovery.disabled = true;
      refreshDiscovery.textContent = "Checking…";
      await loadDiscoveryFiles(true);
      refreshDiscovery.textContent = "Refresh";
      refreshDiscovery.disabled = false;
    });
  }

  const pagespeed = document.getElementById("btn-pagespeed");
  if (pagespeed) {
    pagespeed.addEventListener("click", () => {
      const url = currentPageUrl();
      if (!url) return;
      chrome.tabs.create({
        url: `https://pagespeed.web.dev/analysis?url=${encodeURIComponent(url)}`,
      });
    });
  }

  const richResults = document.getElementById("btn-rich-results");
  if (richResults) {
    richResults.addEventListener("click", () => {
      const url = currentPageUrl();
      if (!url) return;
      chrome.tabs.create({
        url: `https://search.google.com/test/rich-results?url=${encodeURIComponent(
          url
        )}`,
      });
    });
  }

  const indexStatus = document.getElementById("btn-index-status");
  if (indexStatus) {
    indexStatus.addEventListener("click", () => {
      const url = currentPageUrl();
      if (!url) return;
      let host = "";
      try {
        host = new URL(url).hostname;
      } catch {
        host = String(url);
      }
      chrome.tabs.create({
        url: `https://www.google.com/search?q=${encodeURIComponent(`site:${host}`)}`,
      });
    });
  }

  document.querySelectorAll('.tab-btn[data-tab="tools"]').forEach((button) => {
    button.addEventListener("click", () => {
      if (state.pageData) return;
      loadPageData(false).then(() => {
        renderHeaders();
        renderSourceComparison();
      });
    });
  });
}

function currentPageUrl() {
  return state.analysis ? state.analysis.pageUrl : state.pageUrl;
}

/**
 * Fetch a text resource (robots.txt, sitemap.xml, raw HTML). The request goes
 * through the background service worker, which owns <all_urls> host
 * permissions; a direct fetch is only used when that path is unavailable.
 * Always resolves with { ok, status, text, finalUrl, redirected, headers }.
 */
async function fetchText(url) {
  const proxied = await new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage({ type: "fetch-text", url }, (response) => {
        if (chrome.runtime.lastError) {
          resolve(null);
          return;
        }
        resolve(response && typeof response.status === "number" ? response : null);
      });
    } catch {
      resolve(null);
    }
  });

  if (proxied && proxied.status > 0) return proxied;

  // Background unavailable (e.g. reloaded mid-flight) or the request failed
  // outright — try once from the popup before giving up.
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 15000);

  try {
    const response = await fetch(url, {
      cache: "no-store",
      credentials: "include",
      redirect: "follow",
      signal: controller.signal,
    });
    const text = await response.text();
    const headers = {};
    response.headers.forEach((value, key) => {
      headers[key] = value;
    });

    return {
      ok: response.ok,
      status: response.status,
      finalUrl: response.url || url,
      redirected: response.redirected,
      headers,
      text,
    };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      text: "",
      finalUrl: url,
      redirected: false,
      headers: {},
      error:
        proxied && proxied.error
          ? proxied.error
          : error && error.name === "AbortError"
          ? "Request timed out."
          : "Request failed.",
    };
  } finally {
    window.clearTimeout(timer);
  }
}

async function loadPageData(force) {
  if (state.pageData && !force) return state.pageData;

  const url = currentPageUrl();
  if (!url) return null;

  state.pageData = null;

  const response = await fetchText(url);
  if (!response || response.status === 0) {
    state.pageData = {
      url,
      error: (response && response.error) || "Request failed.",
    };
    return state.pageData;
  }

  state.pageData = {
    url,
    finalUrl: response.finalUrl || url,
    status: response.status,
    ok: response.ok,
    redirected: Boolean(response.redirected),
    headers: response.headers || {},
    text: response.text || "",
    bytes: (response.text || "").length,
    fetchedAt: new Date(),
  };

  return state.pageData;
}

function renderHeaders() {
  const box = document.getElementById("headers-output");
  if (!box) return;

  box.replaceChildren();

  const data = state.pageData;
  if (!data) {
    box.appendChild(note("Not fetched yet."));
    return;
  }

  if (data.error) {
    box.appendChild(note(`${data.error} The site may block extension requests.`));
    return;
  }

  const statusRow = document.createElement("div");
  statusRow.className = "header-status";

  const status = document.createElement("span");
  const tone =
    data.status >= 200 && data.status < 300
      ? "passed"
      : data.status >= 300 && data.status < 400
      ? "warning"
      : "error";
  status.className = `check-status ${tone}`;
  status.textContent = `${data.status} ${data.status === 200 ? "OK" : ""}`.trim();
  statusRow.appendChild(status);

  const size = document.createElement("span");
  size.className = "header-meta";
  size.textContent = `${Math.round(data.bytes / 1024)} KB HTML`;
  statusRow.appendChild(size);

  if (data.redirected) {
    const redirect = document.createElement("span");
    redirect.className = "header-meta";
    redirect.textContent = `redirected \u2192 ${data.finalUrl}`;
    redirect.title = data.finalUrl;
    statusRow.appendChild(redirect);
  }

  box.appendChild(statusRow);

  const interesting = [
    ["content-type", "Content-Type"],
    ["server", "Server"],
    ["cache-control", "Cache-Control"],
    ["x-robots-tag", "X-Robots-Tag"],
    ["strict-transport-security", "HSTS"],
    ["content-encoding", "Encoding"],
    ["cf-cache-status", "CDN cache"],
  ];

  const grid = document.createElement("div");
  grid.className = "header-grid";

  interesting.forEach(([key, label]) => {
    if (!data.headers[key]) return;

    const cell = document.createElement("div");
    cell.className = "header-cell";

    const name = document.createElement("span");
    name.className = "header-name";
    name.textContent = label;

    const value = document.createElement("span");
    value.className = "header-value";
    value.textContent = data.headers[key];
    value.title = data.headers[key];

    cell.append(name, value);
    grid.appendChild(cell);
  });

  if (grid.children.length) box.appendChild(grid);

  if (
    data.headers["x-robots-tag"] &&
    /noindex/i.test(data.headers["x-robots-tag"])
  ) {
    const warning = document.createElement("div");
    warning.className = "schema-finding error";
    warning.textContent =
      "X-Robots-Tag contains noindex \u2014 the page will not be indexed.";
    box.appendChild(warning);
  }
}

function renderSourceComparison() {
  const box = document.getElementById("source-output");
  if (!box) return;

  box.replaceChildren();

  const data = state.pageData;
  const analysis = state.analysis;

  if (!data) {
    box.appendChild(note("Not compared yet."));
    return;
  }

  if (data.error) {
    box.appendChild(note(`${data.error} The site may block extension requests.`));
    return;
  }

  let sourceDoc;
  try {
    sourceDoc = new DOMParser().parseFromString(data.text, "text/html");
  } catch {
    box.appendChild(note("The raw HTML could not be parsed."));
    return;
  }

  const sourceText = sourceDoc.body
    ? (sourceDoc.body.textContent || "").replace(/\s+/g, " ").trim()
    : "";
  const sourceWords = sourceText ? sourceText.split(/\s+/).length : 0;

  const sourceJsonLd = sourceDoc.querySelectorAll(
    'script[type="application/ld+json"]'
  ).length;
  const renderedJsonLd = (analysis.structuredData || []).filter(
    (entry) => entry.type === "json-ld"
  ).length;

  const sourceMeta = sourceDoc.querySelector('meta[name="description"]');
  const renderedMeta =
    analysis.metaDescription && analysis.metaDescription !== "Not detected";

  const rows = [
    {
      label: "Title",
      source: sourceDoc.title || "\u2014",
      rendered: analysis.metaTitle || "\u2014",
      same: Boolean(sourceDoc.title) === Boolean(analysis.metaTitle),
    },
    {
      label: "Meta description",
      source: sourceMeta ? sourceMeta.getAttribute("content") || "\u2014" : "\u2014",
      rendered: renderedMeta ? analysis.metaDescription : "\u2014",
      same: Boolean(sourceMeta) === Boolean(renderedMeta),
    },
    {
      label: "H1 elements",
      source: String(sourceDoc.querySelectorAll("h1").length),
      rendered: String(analysis.h1Count),
      same: sourceDoc.querySelectorAll("h1").length === analysis.h1Count,
    },
    {
      label: "Links",
      source: String(sourceDoc.querySelectorAll("a[href]").length),
      rendered: String(analysis.links.length),
      same: sourceDoc.querySelectorAll("a[href]").length === analysis.links.length,
    },
    {
      label: "Images",
      source: String(sourceDoc.querySelectorAll("img").length),
      rendered: String(analysis.images.length),
      same: sourceDoc.querySelectorAll("img").length === analysis.images.length,
    },
    {
      label: "JSON-LD blocks",
      source: String(sourceJsonLd),
      rendered: String(renderedJsonLd),
      same: sourceJsonLd === renderedJsonLd,
    },
    {
      label: "Body words",
      source: String(sourceWords),
      rendered: String(analysis.content ? analysis.content.wordCount : 0),
      same: Math.abs(
        sourceWords - (analysis.content ? analysis.content.wordCount : 0)
      ) < 20,
    },
  ];

  const table = document.createElement("div");
  table.className = "source-table";

  const head = document.createElement("div");
  head.className = "source-row source-head";
  ["Metric", "Raw HTML", "Rendered DOM", ""].forEach((label) => {
    const cell = document.createElement("span");
    cell.textContent = label;
    head.appendChild(cell);
  });
  table.appendChild(head);

  rows.forEach((row) => {
    const line = document.createElement("div");
    line.className = "source-row";

    const label = document.createElement("span");
    label.className = "source-label";
    label.textContent = row.label;

    const source = document.createElement("span");
    source.className = "source-value";
    source.textContent = truncate(row.source, 44);
    source.title = row.source;

    const rendered = document.createElement("span");
    rendered.className = "source-value";
    rendered.textContent = truncate(row.rendered, 44);
    rendered.title = row.rendered;

    const flag = document.createElement("span");
    flag.className = `source-flag ${row.same ? "passed" : "warning"}`;
    flag.textContent = row.same ? "match" : "differs";

    line.append(label, source, rendered, flag);
    table.appendChild(line);
  });

  box.appendChild(table);

  const renderedWords = analysis.content ? analysis.content.wordCount : 0;
  const delta = renderedWords - sourceWords;

  if (delta > 150) {
    const warning = document.createElement("div");
    warning.className = "schema-finding warning";
    warning.textContent = `${delta} more words are rendered than the raw HTML contains \u2014 this page depends on JavaScript. Google can render it, but AI crawlers and social scrapers often cannot.`;
    box.appendChild(warning);
  }

  if (!sourceDoc.title && analysis.metaTitle) {
    const warning = document.createElement("div");
    warning.className = "schema-finding error";
    warning.textContent =
      "The title tag only exists after JavaScript runs \u2014 non-rendering crawlers see no title.";
    box.appendChild(warning);
  }
}

async function loadRobots(force) {
  const box = document.getElementById("crawl-files-output");
  if (!box) return;

  if (state.robots && !force) {
    renderRobots();
    return;
  }

  box.replaceChildren(note("Loading robots.txt\u2026"));

  const url = currentPageUrl();
  if (!url) return;

  let origin;
  try {
    origin = new URL(url).origin;
  } catch {
    box.replaceChildren(note("The page URL is not valid."));
    return;
  }

  const robotsUrl = `${origin}/robots.txt`;

  try {
    const response = await fetchText(robotsUrl);
    state.robots = {
      url: robotsUrl,
      status: response.status || 0,
      ok: Boolean(response.ok),
      text: response.text || "",
      parsed: parseRobots(response.text || "", url),
      error: response.error || "",
    };
  } catch {
    state.robots = {
      url: robotsUrl,
      status: 0,
      ok: false,
      text: "",
      parsed: null,
    };
  }

  renderRobots();
  renderDiscoveryFiles();
}

function parseRobots(text, targetUrl) {
  const groups = [];
  const sitemaps = [];
  let current = null;

  String(text || "")
    .split(/\r?\n/)
    .forEach((rawLine) => {
      const line = rawLine.replace(/#.*$/, "").trim();
      if (!line) return;

      const separator = line.indexOf(":");
      if (separator === -1) return;

      const key = line.slice(0, separator).trim().toLowerCase();
      const value = line.slice(separator + 1).trim();

      if (key === "user-agent") {
        if (!current) {
          current = { agents: [], rules: [] };
          groups.push(current);
        }
        current.agents.push(value.toLowerCase());
        return;
      }

      if (key === "sitemap") {
        if (value) sitemaps.push(value);
        return;
      }

      if (!current) return;

      if (key === "disallow" || key === "allow") {
        current.rules.push({ type: key, path: value });
      }
    });

  let path = "/";
  try {
    const parsed = new URL(targetUrl);
    path = parsed.pathname + parsed.search;
  } catch {
    path = "/";
  }

  const googleGroups = groups.filter((group) =>
    group.agents.includes("googlebot")
  );
  const chosen = googleGroups.length
    ? googleGroups
    : groups.filter((group) => group.agents.includes("*"));

  const rules = chosen
    .flatMap((group) => group.rules)
    .filter((rule) => rule.path);

  let match = null;

  rules.forEach((rule) => {
    const pattern = rule.path
      .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
      .replace(/\*/g, ".*");
    const test = new RegExp(`^${pattern}`);
    if (!test.test(path)) return;

    if (!match || rule.path.length > match.path.length) match = rule;
    else if (
      match &&
      rule.path.length === match.path.length &&
      rule.type === "allow"
    ) {
      match = rule;
    }
  });

  return {
    sitemaps,
    allowed: match ? match.type !== "disallow" : true,
    matched: match,
    groupCount: groups.length,
  };
}

function renderRobots() {
  const box = document.getElementById("crawl-files-output");
  if (!box) return;

  box.replaceChildren();

  const robots = state.robots;
  if (!robots) {
    box.appendChild(note("Robots.txt has not been checked yet."));
    return;
  }

  const head = document.createElement("div");
  head.className = "crawl-head";

  const status = document.createElement("span");
  status.className = `check-status ${
    robots.ok ? "passed" : robots.status === 404 ? "unavailable" : "error"
  }`;
  status.textContent = robots.status
    ? `${robots.status} ${robots.ok ? "found" : "error"}`
    : "Request failed";
  head.appendChild(status);

  const link = document.createElement("button");
  link.type = "button";
  link.className = "small-btn";
  link.textContent = "Open robots.txt";
  link.addEventListener("click", () => chrome.tabs.create({ url: robots.url }));
  head.appendChild(link);

  box.appendChild(head);

  if (robots.ok && robots.parsed) {
    const verdict = document.createElement("div");
    verdict.className = `schema-finding ${
      robots.parsed.allowed ? "success" : "error"
    }`;
    verdict.textContent = robots.parsed.allowed
      ? "Googlebot is allowed to crawl this URL."
      : `Googlebot is blocked from this URL by \u201C${robots.parsed.matched.path}\u201D.`;
    box.appendChild(verdict);

    if (robots.parsed.sitemaps.length) {
      const sitemaps = document.createElement("div");
      sitemaps.className = "crawl-sitemaps";
      robots.parsed.sitemaps.slice(0, 4).forEach((sitemap) => {
        const row = document.createElement("div");
        row.className = "crawl-sitemap";
        row.textContent = sitemap;
        sitemaps.appendChild(row);
      });
      box.appendChild(sitemaps);
    }
  }

  if (robots.text) {
    const pre = document.createElement("pre");
    pre.className = "crawl-pre";
    pre.textContent =
      robots.text.slice(0, 3000) + (robots.text.length > 3000 ? "\n\u2026" : "");
    box.appendChild(pre);
  } else if (robots.ok) {
    box.appendChild(note("robots.txt is empty."));
  }
}

async function loadSitemap(force) {
  const box = document.getElementById("crawl-files-output");
  if (!box) return;

  if (state.sitemap && !force) {
    renderSitemap();
    return;
  }

  box.replaceChildren(note("Looking for a sitemap\u2026"));

  const url = currentPageUrl();
  if (!url) return;

  let origin;
  try {
    origin = new URL(url).origin;
  } catch {
    box.replaceChildren(note("The page URL is not valid."));
    return;
  }

  if (!state.robots) {
    try {
      const robotsResponse = await fetchText(`${origin}/robots.txt`);
      const text = robotsResponse.text || "";
      state.robots = {
        url: `${origin}/robots.txt`,
        status: robotsResponse.status || 0,
        ok: Boolean(robotsResponse.ok),
        text,
        parsed: parseRobots(text, url),
      };
    } catch {
      // robots.txt is optional
    }
  }

  const candidates = [];
  if (state.robots && state.robots.parsed && state.robots.parsed.sitemaps.length) {
    candidates.push(...state.robots.parsed.sitemaps);
  }
  candidates.push(`${origin}/sitemap.xml`, `${origin}/sitemap_index.xml`);

  let result = null;

  for (const candidate of Array.from(new Set(candidates)).slice(0, 5)) {
    const response = await fetchText(candidate);
    if (!response || !response.ok) continue;

    const text = response.text || "";
    if (!/<(urlset|sitemapindex)/i.test(text)) continue;

    result = { url: candidate, status: response.status, text };
    break;
  }

  state.sitemap = result
    ? { ...result, parsed: parseSitemap(result.text, url) }
    : null;

  renderSitemap();
  renderDiscoveryFiles();
}

function parseSitemap(text, targetUrl) {
  const doc = new DOMParser().parseFromString(text, "text/xml");
  if (doc.querySelector("parsererror")) return null;

  const index = doc.querySelector("sitemapindex");
  if (index) {
    const children = Array.from(
      index.querySelectorAll("sitemap > loc")
    ).map((node) => (node.textContent || "").trim());
    return { kind: "index", urls: [], children };
  }

  const urls = Array.from(doc.querySelectorAll("urlset > url > loc")).map(
    (node) => (node.textContent || "").trim()
  );
  const normalized = urls.map(normalizeUrlForPopup);

  return {
    kind: "urlset",
    urls,
    children: [],
    includesCurrent: normalized.includes(normalizeUrlForPopup(targetUrl)),
  };
}

function normalizeUrlForPopup(url) {
  try {
    const parsed = new URL(url);
    parsed.hash = "";
    const path = parsed.pathname.replace(/\/+$/, "") || "/";
    return `${parsed.protocol}//${parsed.host.toLowerCase()}${path}${parsed.search}`;
  } catch {
    return String(url || "")
      .replace(/#.*$/, "")
      .replace(/\/+$/, "");
  }
}

function renderSitemap() {
  const box = document.getElementById("crawl-files-output");
  if (!box) return;

  box.replaceChildren();

  const sitemap = state.sitemap;

  if (!sitemap) {
    box.appendChild(
      note(
        "No sitemap found at /sitemap.xml, /sitemap_index.xml or in robots.txt. If the site has one, submit it in Search Console."
      )
    );
    return;
  }

  const head = document.createElement("div");
  head.className = "crawl-head";

  const status = document.createElement("span");
  status.className = "check-status passed";
  status.textContent = sitemap.parsed
    ? sitemap.parsed.kind === "index"
      ? "Sitemap index"
      : `${sitemap.parsed.urls.length} URLs`
    : "Sitemap found";
  head.appendChild(status);

  const open = document.createElement("button");
  open.type = "button";
  open.className = "small-btn";
  open.textContent = "Open sitemap";
  open.addEventListener("click", () => chrome.tabs.create({ url: sitemap.url }));
  head.appendChild(open);

  box.appendChild(head);

  if (!sitemap.parsed) {
    box.appendChild(note("The sitemap could not be parsed as XML."));
    return;
  }

  if (sitemap.parsed.kind === "index") {
    box.appendChild(note(`${sitemap.parsed.children.length} child sitemaps listed.`));

    const list = document.createElement("div");
    list.className = "crawl-sitemaps";
    sitemap.parsed.children.slice(0, 8).forEach((child) => {
      const row = document.createElement("div");
      row.className = "crawl-sitemap";
      row.textContent = child;
      row.title = child;
      list.appendChild(row);
    });
    box.appendChild(list);
    return;
  }

  const verdict = document.createElement("div");
  verdict.className = `schema-finding ${
    sitemap.parsed.includesCurrent ? "success" : "warning"
  }`;
  verdict.textContent = sitemap.parsed.includesCurrent
    ? "This URL is listed in the sitemap."
    : "This URL is not listed in the first sitemap found.";
  box.appendChild(verdict);

  const list = document.createElement("div");
  list.className = "crawl-sitemaps";
  sitemap.parsed.urls.slice(0, 8).forEach((url) => {
    const row = document.createElement("div");
    row.className = "crawl-sitemap";
    row.textContent = url;
    row.title = url;
    list.appendChild(row);
  });
  box.appendChild(list);
}

/* ---------------------------------------------------------------------------
 * Discovery files — robots.txt + sitemap, always visible in the Tools tab
 * ------------------------------------------------------------------------ */

async function loadDiscoveryFiles(force) {
  const box = document.getElementById("discovery-files");
  if (!box) return;

  if (!force && state.discoveryLoaded) {
    renderDiscoveryFiles();
    return;
  }

  const url = currentPageUrl();
  if (!url) {
    box.replaceChildren(note("Open a page first."));
    return;
  }

  let origin;
  try {
    origin = new URL(url).origin;
  } catch {
    box.replaceChildren(note("The page URL is not valid."));
    return;
  }

  box.replaceChildren(note("Checking robots.txt and sitemap…"));

  if (!state.robots || force) {
    const response = await fetchText(`${origin}/robots.txt`);
    state.robots = {
      url: `${origin}/robots.txt`,
      status: response.status || 0,
      ok: Boolean(response.ok),
      text: response.text || "",
      parsed: parseRobots(response.text || "", url),
      error: response.error || "",
    };
  }

  if (!state.sitemap || force) {
    const candidates = [];
    if (state.robots && state.robots.parsed && state.robots.parsed.sitemaps.length) {
      candidates.push(...state.robots.parsed.sitemaps);
    }
    candidates.push(`${origin}/sitemap.xml`, `${origin}/sitemap_index.xml`);

    let result = null;
    for (const candidate of Array.from(new Set(candidates)).slice(0, 5)) {
      const response = await fetchText(candidate);
      if (!response || !response.ok) continue;
      const text = response.text || "";
      if (!/<(urlset|sitemapindex)/i.test(text)) continue;
      result = { url: candidate, status: response.status, text };
      break;
    }

    state.sitemap = result
      ? { ...result, parsed: parseSitemap(result.text, url) }
      : null;
  }

  state.discoveryLoaded = true;
  renderDiscoveryFiles();
}

function renderDiscoveryFiles() {
  const box = document.getElementById("discovery-files");
  if (!box) return;

  box.replaceChildren();

  const robots = state.robots;
  const sitemap = state.sitemap;
  const origin = (() => {
    try {
      return new URL(currentPageUrl()).origin;
    } catch {
      return "";
    }
  })();

  // robots.txt
  if (!robots) {
    box.appendChild(
      discoveryRow({
        title: "robots.txt",
        subtitle: `${origin}/robots.txt`,
        status: "Not checked",
        tone: "neutral",
      })
    );
  } else {
    const status = robots.status
      ? `${robots.status}${statusText(robots.status)}`
      : "Failed";
    box.appendChild(
      discoveryRow({
        title: "robots.txt",
        subtitle: robots.url,
        status,
        tone: robots.ok ? "ok" : robots.status === 404 ? "warn" : "err",
        openUrl: robots.url,
        detail: robots.parsed
          ? `${
              robots.parsed.allowed ? "This URL is allowed" : "This URL is disallowed"
            } · ${robots.parsed.sitemaps.length} sitemap reference(s)`
          : "",
      })
    );
  }

  // sitemap
  if (!sitemap) {
    box.appendChild(
      discoveryRow({
        title: "Sitemap",
        subtitle: "Not found at /sitemap.xml, /sitemap_index.xml or in robots.txt",
        status: "Missing",
        tone: "warn",
      })
    );
  } else {
    const parsed = sitemap.parsed;
    const detail = parsed
      ? parsed.kind === "index"
        ? `${parsed.children.length} child sitemap(s)`
        : `${parsed.urls.length} URL(s) listed`
      : "";
    box.appendChild(
      discoveryRow({
        title: parsed && parsed.kind === "index" ? "Sitemap index" : "Sitemap",
        subtitle: sitemap.url,
        status: `${sitemap.status}${statusText(sitemap.status)}`,
        tone: "ok",
        openUrl: sitemap.url,
        detail,
      })
    );
  }
}

function statusText(status) {
  if (status >= 200 && status < 300) return " OK";
  if (status >= 300 && status < 400) return " redirect";
  if (status === 404) return " missing";
  return " error";
}

function discoveryRow(options) {
  const row = document.createElement("div");
  row.className = "discovery-row";

  const main = document.createElement("div");
  main.className = "discovery-main";

  const head = document.createElement("div");
  head.className = "discovery-head";

  const title = document.createElement("span");
  title.className = "discovery-title";
  title.textContent = options.title;
  head.appendChild(title);

  const badge = document.createElement("span");
  badge.className = `http-badge ${options.tone || "neutral"}`;
  badge.textContent = options.status || "—";
  head.appendChild(badge);

  main.appendChild(head);

  const subtitle = document.createElement("div");
  subtitle.className = "discovery-url";
  subtitle.textContent = options.subtitle || "";
  subtitle.title = options.subtitle || "";
  main.appendChild(subtitle);

  if (options.detail) {
    const detail = document.createElement("div");
    detail.className = "discovery-detail";
    detail.textContent = options.detail;
    main.appendChild(detail);
  }

  row.appendChild(main);

  if (options.openUrl) {
    const open = document.createElement("button");
    open.type = "button";
    open.className = "small-btn";
    open.textContent = "Open";
    open.addEventListener("click", () =>
      chrome.tabs.create({ url: options.openUrl })
    );
    row.appendChild(open);
  }

  return row;
}
