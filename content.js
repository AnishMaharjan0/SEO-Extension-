/**
 * Content Script for SEO Inspector Pro
 * Extracts all SEO data from webpages and communicates with background/popup
 */

(function () {
  "use strict";

  // Bumped with manifest.json. The popup compares this with its own copy so it
  // can detect a content script that is still running from an older install
  // (extension updated but the inspected tab was never reloaded).
  const CONTENT_SCRIPT_VERSION = "1.4.1";

  if (window.__SEO_INSPECTOR_CONTENT_VERSION__ === CONTENT_SCRIPT_VERSION) {
    return;
  }
  window.__SEO_INSPECTOR_CONTENT_VERSION__ = CONTENT_SCRIPT_VERSION;

// Message type constants kept for reference by external tooling
const MESSAGE_TYPES = {
  ANALYSIS_COMPLETE: "analysis-complete",
  SERP_DATA: "serp-data",
  TOGGLE_SERP: "toggle-serp",
};

// Debounce function for MutationObserver
function debounce(func, wait) {
  let timeout;
  return function executedFunction(...args) {
    const later = () => {
      clearTimeout(timeout);
      func(...args);
    };
    clearTimeout(timeout);
    timeout = setTimeout(later, wait);
  };
}

// Check if element is in viewport
function isInViewport(element) {
  const rect = element.getBoundingClientRect();
  return (
    rect.top >= 0 &&
    rect.left >= 0 &&
    rect.bottom <=
      (window.innerHeight || document.documentElement.clientHeight) &&
    rect.right <=
      (window.innerWidth || document.documentElement.clientWidth)
  );
}

// Escape HTML special characters
function escapeHtml(text) {
  if (typeof text !== "string") return String(text);
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

// Extract domain from URL
function extractDomain(url) {
  try {
    return new URL(url).hostname.replace("www.", "");
  } catch {
    return "";
  }
}

// Collapse whitespace and trim — keeps character counts honest.
function normalizeText(value) {
  if (value === null || value === undefined) return "";
  return String(value).replace(/\s+/g, " ").trim();
}

// Check if an element (or any ancestor) is hidden via CSS.
// Being below the fold is NOT hidden: a long page legitimately has content,
// links and images outside the first viewport.
function isCssHidden(element) {
  if (!element || element.nodeType !== Node.ELEMENT_NODE) return false;

  let node = element;
  while (node && node.nodeType === Node.ELEMENT_NODE) {
    const computedStyle = window.getComputedStyle(node);
    const display = computedStyle.getPropertyValue("display");
    const visibility = computedStyle.getPropertyValue("visibility");

    if (display === "none") return true;
    if (visibility === "hidden" || visibility === "collapse") return true;

    node = node.parentElement;
  }

  const ownStyle = window.getComputedStyle(element);
  if (parseFloat(ownStyle.getPropertyValue("opacity")) === 0) return true;

  return false;
}

// Check if element has hidden attribute
function hasHiddenAttribute(element) {
  return element.hasAttribute("hidden");
}

// Check if element has aria-hidden attribute
function hasAriaHidden(element) {
  return element.hasAttribute("aria-hidden");
}

// Check if element is off-screen
function isOffScreen(element) {
  const rect = element.getBoundingClientRect();
  const viewportHeight = window.innerHeight || document.documentElement.clientHeight;
  const viewportWidth = window.innerWidth || document.documentElement.clientWidth;

  return (
    rect.bottom < 0 ||
    rect.top > viewportHeight ||
    rect.right < 0 ||
    rect.left > viewportWidth
  );
}

// Check if element is inside a hidden parent
function hasHiddenParent(element) {
  let parent = element.parentElement;
  while (parent && parent.nodeType === Node.ELEMENT_NODE) {
    const computedStyle = window.getComputedStyle(parent);
    const display = computedStyle.getPropertyValue("display");
    const visibility = computedStyle.getPropertyValue("visibility");
    if (display === "none" || visibility === "hidden") {
      return true;
    }
    parent = parent.parentElement;
  }
  return false;
}

// Main analysis function
function analyzePage() {
  const errors = [];

  // One broken engine must never take the whole report down. Each section is
  // isolated and falls back to an empty-but-valid value.
  const safe = (engine, run, fallback) => {
    try {
      return run();
    } catch (error) {
      errors.push({ engine, message: String((error && error.message) || error) });
      return fallback;
    }
  };

  const results = {
    pageUrl: window.location.href,
    domain: extractDomain(window.location.href),
    timestamp: new Date().toISOString(),
    scriptVersion: CONTENT_SCRIPT_VERSION,
    engineErrors: errors,
  };

  // 1. Meta information
  results.metaTitle = safe("metaTitle", extractMetaTitle, "Not detected");
  results.metaDescription = safe("metaDescription", extractMetaDescription, "Not detected");
  results.metaTitleChars = isMissingValue(results.metaTitle) ? 0 : results.metaTitle.length;
  results.metaDescChars = isMissingValue(results.metaDescription)
    ? 0
    : results.metaDescription.length;
  results.metaRobots = safe("metaRobots", extractMetaRobots, "Not detected");
  results.canonicalUrl = safe("canonicalUrl", extractCanonicalUrl, null);
  results.canonicalType = safe("canonicalType", extractCanonicalType, "none");
  results.htmlLanguage = safe("htmlLanguage", extractHtmlLanguage, "Not detected");
  results.hreflangAnnotations = safe("hreflang", extractHreflang, null);
  results.viewportConfig = safe("viewport", extractViewport, "Not detected");
  results.characterEncoding = safe("characterEncoding", extractCharacterEncoding, "Not detected");
  results.favicon = safe("favicon", extractFavicon, "Not detected");
  results.openGraphTags = safe("openGraph", extractOpenGraphTags, {});
  results.twitterCard = safe("twitterCard", extractTwitterCard, { card: "Not set" });
  results.structuredData = safe("structuredData", extractStructuredData, null);

  // 2. Headings
  results.headings = safe("headings", extractHeadings, []);
  results.totalHeadings = results.headings.length;
  results.h1Count = results.headings.filter((h) => h.level === 1).length;
  results.h2Count = results.headings.filter((h) => h.level === 2).length;
  results.h3Count = results.headings.filter((h) => h.level === 3).length;

  // 3. Links
  results.links = safe("links", extractLinks, []);
  results.linkSummary = safe("linkSummary", () => summarizeLinks(results.links), {
    total: 0,
    internal: 0,
    external: 0,
    nofollow: 0,
    sponsored: 0,
    ugc: 0,
    emptyHref: 0,
    hidden: 0,
    newTab: 0,
    byLocation: {},
  });

  // 4. Images
  results.images = safe("images", extractImages, []);
  results.imageSummary = safe("imageSummary", () => summarizeImages(results.images), {
    total: 0,
    missingAlt: 0,
    emptyAlt: 0,
    lazy: 0,
    hidden: 0,
    oversized: 0,
    byFormat: {},
  });

  // 5. Hidden elements
  results.hiddenElements = safe("hiddenElements", detectHiddenElements, []);

  // 6. Technical SEO
  results.technical = safe("technical", analyzeTechnicalSeo, null);

  // 7. Content analysis
  results.content = safe("content", () => analyzeContent(), null);
  results.performance = safe("performance", analyzePerformance, null);

  // 8. Social metadata, hreflang, technology stack and the schema graph
  results.social = safe("social", () => analyzeSocial(results), null);
  results.hreflangDetails = safe("hreflangDetails", analyzeHreflangDetails, {
    entries: [],
    issues: [],
  });
  results.technologies = safe("technologies", detectTechnologies, null);
  results.schemaGraph = safe("schemaGraph", () => buildSchemaGraph(results.structuredData), {
    roots: [],
    typeCounts: [],
    entityCount: 0,
    invalidCount: 0,
    findings: { errors: 0, warnings: 0, total: 0 },
    hasSchema: false,
  });

  // Make the raw sections available to the renderers that expect them
  // (side panel listens for individual message types).
  safe("persist", () => persistAnalysis(results), null);

  return results;
}

// True when a meta value was not found on the page
function isMissingValue(value) {
  return !value || value === "Not detected" || value === "Not set";
}

// Persist the analysis so popup/side panel can read it after the fact
function persistAnalysis(results) {
  const payload = {
    analysisData: results,
    headingData: { headings: results.headings },
    hiddenData: { elements: results.hiddenElements },
    schemaData: { entities: flattenStructuredData(results.structuredData) },
    linkData: { links: results.links, summary: results.linkSummary },
    imageData: { images: results.images, summary: results.imageSummary },
    technicalData: results.technical,
    contentData: results.content,
    performanceData: results.performance,
    socialData: results.social,
    hreflangData: results.hreflangDetails,
    technologyData: results.technologies,
    schemaGraphData: results.schemaGraph,
  };

  try {
    chrome.storage.local.set(payload);
  } catch (error) {
    // Extension context can be invalidated after an update/reload.
  }
}

// Flatten JSON-LD / microdata / RDFa into a common entity shape
function flattenStructuredData(structuredData) {
  if (!Array.isArray(structuredData)) return [];

  const entities = [];

  structuredData.forEach((entry) => {
    if (entry.type === "json-ld") {
      if (entry.parseError || !entry.data) {
        entities.push({
          type: "Invalid JSON-LD",
          implementation: "JSON-LD",
          properties: { error: "Malformed JSON" },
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
        const { "@context": _context, "@type": type, ...rest } = block;
        entities.push({
          type: Array.isArray(type)
            ? type.map((value) => shortSchemaType(value) || "Unknown").join(", ")
            : shortSchemaType(type) || "Unknown",
          implementation: "JSON-LD",
          properties: pickScalarProperties(rest),
        });
      });
      return;
    }

    if (Array.isArray(entry.implementations)) {
      entry.implementations.forEach((impl) => {
        entities.push({
          type: impl.vocabulary || impl.type || "Unknown",
          implementation: entry.type.toUpperCase(),
          properties: pickScalarProperties(impl.properties || {}),
        });
      });
    }
  });

  return entities;
}

function pickScalarProperties(source) {
  const output = {};
  Object.entries(source || {}).forEach(([key, value]) => {
    if (value === null || value === undefined) return;
    if (typeof value === "object") {
      if (Array.isArray(value)) {
        output[key] = value
          .map((item) =>
            typeof item === "object" ? JSON.stringify(item) : String(item)
          )
          .join(", ");
      } else {
        output[key] = value["@type"] || JSON.stringify(value);
      }
      return;
    }
    output[key] = String(value);
  });
  return output;
}

// Extract meta title
function extractMetaTitle() {
  const titleElement = document.querySelector("title");
  if (titleElement) {
    const text = normalizeText(titleElement.textContent);
    if (text) return text;
  }
  // Also check og:title
  const ogTitle = document.querySelector('meta[property="og:title"]');
  if (ogTitle) {
    const text = normalizeText(ogTitle.getAttribute("content"));
    if (text) return text;
  }
  return "Not detected";
}

// Extract meta description
function extractMetaDescription() {
  const metaDesc = document.querySelector('meta[name="description"]');
  if (metaDesc) {
    const text = normalizeText(metaDesc.getAttribute("content"));
    if (text) return text;
  }
  return "Not detected";
}

// Extract meta robots
function extractMetaRobots() {
  const values = [];
  document
    .querySelectorAll('meta[name="robots"], meta[name="googlebot"]')
    .forEach((node) => {
      const content = normalizeText(node.getAttribute("content"));
      if (content) values.push(content);
    });
  return values.length > 0 ? values.join(", ") : "Not detected";
}

// Extract canonical URL (resolved to an absolute URL)
function extractCanonicalUrl() {
  const canonical = document.querySelector('link[rel="canonical"]');
  if (!canonical) return null;
  const href = (canonical.getAttribute("href") || "").trim();
  if (!href) return null;
  try {
    return new URL(href, window.location.href).href;
  } catch {
    return href;
  }
}

// Extract canonical type
function extractCanonicalType() {
  const href = extractCanonicalUrl();
  if (!href) return "none";
  return normalizeUrlForCompare(href) === normalizeUrlForCompare(window.location.href)
    ? "self-referencing"
    : "cross-canonical";
}

// Extract HTML language
function extractHtmlLanguage() {
  const htmlEl = document.querySelector("html");
  if (htmlEl) {
    return htmlEl.getAttribute("lang");
  }
  return "Not detected";
}

// Extract hreflang annotations
function extractHreflang() {
  const hreflinks = document.querySelectorAll('link[rel="alternate"][hreflang]');
  const annotations = [];
  hreflinks.forEach((link) => {
    annotations.push({
      hreflang: link.getAttribute("hreflang"),
      href: link.getAttribute("href"),
    });
  });
  return annotations.length > 0 ? annotations : null;
}

// Extract viewport configuration
function extractViewport() {
  const metaViewport = document.querySelector('meta[name="viewport"]');
  if (metaViewport) {
    return metaViewport.getAttribute("content");
  }
  return "Not detected";
}

// Extract character encoding
function extractCharacterEncoding() {
  const charset = document.querySelector('meta[charset]');
  if (charset) {
    return charset.getAttribute("charset");
  }
  // Check content-type
  const contentType = document.querySelector('meta[http-equiv="Content-Type"]');
  if (contentType) {
    const match = contentType.getAttribute("content").match(/charset=[^;]+/);
    if (match) return match[0].replace("charset=", "");
  }
  return "Not detected";
}

// Extract favicon
function extractFavicon() {
  const favicon = document.querySelector('link[rel="icon"]');
  if (favicon) {
    return favicon.getAttribute("href");
  }
  const shortcutIcon = document.querySelector('link[rel="shortcut icon"]');
  if (shortcutIcon) {
    return shortcutIcon.getAttribute("href");
  }
  return "Not detected";
}

// Extract Open Graph tags
function extractOpenGraphTags() {
  const tags = {};
  const ogElements = document.querySelectorAll('meta[property^="og:"]');
  ogElements.forEach((element) => {
    const property = element.getAttribute("property").replace("og:", "");
    const content = element.getAttribute("content");
    if (content) {
      tags[property] = content;
    }
  });
  return tags;
}

// Extract Twitter Card metadata
function extractTwitterCard() {
  const card = document.querySelector('meta[name="twitter:card"]');
  const title = document.querySelector('meta[name="twitter:title"]');
  const description = document.querySelector('meta[name="twitter:description"]');
  const image = document.querySelector('meta[name="twitter:image"]');

  return {
    card: card ? card.getAttribute("content") : "Not set",
    title: title ? title.getAttribute("content") : undefined,
    description: description
      ? description.getAttribute("content")
      : undefined,
    image: image ? image.getAttribute("content") : undefined,
  };
}

// Extract structured data (JSON-LD, Microdata, RDFa)

// "https://schema.org/Product" / "schema:Product" -> "Product"
function shortSchemaType(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  const tail = raw.split(/[\/#]/).pop() || raw;
  return tail.replace(/^schema:/i, "");
}

// Read a Microdata/RDFa property the way the spec intends (content, datetime,
// href/src, value) instead of "whatever content attribute exists".
function readSchemaValue(element) {
  const tag = element.tagName;

  if (element.hasAttribute("content")) return normalizeText(element.getAttribute("content"));
  if (element.hasAttribute("datetime")) return normalizeText(element.getAttribute("datetime"));
  if (tag === "A" || tag === "AREA" || tag === "LINK") {
    return normalizeText(element.getAttribute("href"));
  }
  if (tag === "IMG" || tag === "AUDIO" || tag === "VIDEO" || tag === "SOURCE" || tag === "IFRAME" || tag === "EMBED") {
    return normalizeText(element.getAttribute("src"));
  }
  if (tag === "META") return normalizeText(element.getAttribute("content"));
  if (tag === "DATA" || tag === "METER") return normalizeText(element.getAttribute("value"));

  return normalizeText(element.textContent);
}

// Properties that belong to this scope, excluding ones inside a nested scope
// (a nested Offer's price must not look like the Product's price).
function ownPropertyElements(scope, attribute, scopeSelector = "[itemscope]") {
  return Array.from(scope.querySelectorAll(`[${attribute}]`)).filter((prop) => {
    const parent = prop.parentElement;
    const owner = parent ? parent.closest(scopeSelector) : null;
    return owner === scope;
  });
}

function extractStructuredData() {
  const entities = [];

  // JSON-LD
  const jsonLdScripts = document.querySelectorAll('script[type="application/ld+json"]');
  jsonLdScripts.forEach((script) => {
    try {
      const data = JSON.parse(script.textContent);
      entities.push({
        type: "json-ld",
        implementation: "JSON-LD",
        data: data,
        source: script.src || script.getAttribute("id"),
      });
    } catch (e) {
      // Malformed JSON-LD
      entities.push({
        type: "json-ld",
        implementation: "JSON-LD",
        data: null,
        parseError: true,
        source: script.src || script.getAttribute("id"),
      });
    }
  });

  // Microdata — every itemscope with an itemtype is an entity (roots and
  // nested types alike), so a Product that wraps an Offer is not skipped.
  const microdataElements = document.querySelectorAll("[itemscope][itemtype]");
  const microdata = [];
  microdataElements.forEach((element) => {
    const vocab = element.getAttribute("itemtype");
    const properties = {};

    ownPropertyElements(element, "itemprop").forEach((prop) => {
      const names = (prop.getAttribute("itemprop") || "").split(/\s+/).filter(Boolean);
      const value = readSchemaValue(prop);
      names.forEach((name) => {
        if (!(name in properties)) properties[name] = value;
      });
    });

    if (vocab) {
      microdata.push({
        type: "microdata",
        vocabulary: shortSchemaType(vocab),
        vocabularyUrl: vocab,
        properties,
        text: normalizeText(element.textContent).substring(0, 100),
      });
    }
  });
  if (microdata.length > 0) {
    entities.push({
      type: "microdata",
      implementations: microdata,
    });
  }

  // RDFa
  const rdfaElements = document.querySelectorAll("[typeof]");
  const rdfa = [];
  rdfaElements.forEach((element) => {
    const types = (element.getAttribute("typeof") || "").split(/\s+/).filter(Boolean);
    const properties = {};

    ownPropertyElements(element, "property", "[typeof]").forEach((prop) => {
      const names = (prop.getAttribute("property") || "").split(/\s+/).filter(Boolean);
      const value = readSchemaValue(prop);
      names.forEach((name) => {
        if (!(name in properties)) properties[name] = value;
      });
    });

    if (types.length > 0) {
      rdfa.push({
        type: shortSchemaType(types[0]),
        types: types.map(shortSchemaType),
        properties,
        text: normalizeText(element.textContent).substring(0, 100),
      });
    }
  });
  if (rdfa.length > 0) {
    entities.push({
      type: "rdfa",
      implementations: rdfa,
    });
  }

  return entities.length > 0 ? entities : null;
}

// Extract headings H1-H6
function extractHeadings() {
  const headings = [];

  // Extract H1-H6 elements in document order so the outline is meaningful
  const elements = document.querySelectorAll(
    "h1, h2, h3, h4, h5, h6"
  );

  elements.forEach((element) => {
    if (element.classList.contains("seo-inspector-highlight")) return;
    if (element.closest("[data-seo-inspector-ignore]")) return;

    const level = Number(element.tagName.substring(1));
    const text = (element.textContent || "").trim().replace(/\s+/g, " ");
    headings.push({
      level,
      text,
      chars: text.length,
      id: element.getAttribute("id") || "",
      selector: getCssSelector(element),
      visibility: isCssHidden(element) ? "hidden" : "visible",
      inMainContent: isInMainContent(element),
      duplicate: false,
    });
  });

  markDuplicateHeadings(headings);
  return headings;
}

// Flag headings whose text repeats at the same level
function markDuplicateHeadings(headings) {
  const counts = new Map();
  headings.forEach((heading) => {
    const key = `${heading.level}::${heading.text.toLowerCase()}`;
    counts.set(key, (counts.get(key) || 0) + 1);
  });

  headings.forEach((heading) => {
    const key = `${heading.level}::${heading.text.toLowerCase()}`;
    heading.duplicate = (counts.get(key) || 0) > 1;
    heading.isDuplicate = heading.duplicate;
  });
}

// Get CSS selector for element
function getCssSelector(element) {
  if (!element || !element.tagName) return "";

  if (element.id) {
    return `#${CSS.escape(element.id)}`;
  }

  let selector = element.tagName.toLowerCase();

  const className =
    typeof element.className === "string" ? element.className.trim() : "";

  if (className) {
    const classes = className
      .split(/\s+/)
      .filter((name) => /^[A-Za-z0-9_-]+$/.test(name))
      .slice(0, 2)
      .map((name) => `.${name}`);
    selector += classes.join("");
  }

  // Add up to two ancestors for context
  let parent = element.parentElement;
  let depth = 0;
  while (parent && depth < 2 && parent.tagName) {
    const parentTag = parent.tagName.toLowerCase();
    if (parentTag === "body" || parentTag === "html") break;
    const parentId = parent.id ? `#${CSS.escape(parent.id)}` : "";
    selector = `${parentTag}${parentId} > ${selector}`;
    parent = parent.parentElement;
    depth++;
  }

  return selector;
}

// Check if element is in main content area
function isInMainContent(element) {
  // Simple check: is the element inside <main>, <article>, or has sufficient parent depth
  let parent = element.parentElement;
  let depth = 0;
  while (parent && depth < 10) {
    const tag = parent.tagName.toLowerCase();
    if (tag === "main" || tag === "article") {
      return true;
    }
    if (tag === "body") {
      break;
    }
    parent = parent.parentElement;
    depth++;
  }
  return false;
}

// Extract links
function extractLinks() {
  const links = [];

  const anchorElements = document.querySelectorAll(
    'a[href]:not(.seo-inspector-highlight)'
  );

  anchorElements.forEach((element) => {
    const href = (element.getAttribute("href") || "").trim();
    const anchorText = normalizeText(element.textContent);
    const rel = element.getAttribute("rel") || "";
    const protocol = classifyHref(href);
    const isInternal = isInternalLink(href);
    const isVisible = isElementVisible(element);
    const target = element.getAttribute("target") || "";

    // Get CSS selector
    const selector = getCssSelector(element);

    // Check if hidden
    const isHidden = isCssHidden(element) || hasHiddenAttribute(element);

    // Check for empty href ("#" and "" both render as a dead link)
    const hasEmptyHref = !href || href === "#";
    let absoluteUrl = "";
    try {
      absoluteUrl = href ? new URL(href, window.location.href).href : "";
    } catch {
      absoluteUrl = href;
    }

    links.push({
      anchorText,
      destinationUrl: href,
      originalHref: href,
      absoluteUrl,
      protocol,
      isInternal,
      relAttributes: rel.split(/\s+/).filter(Boolean),
      isVisible,
      cssSelector: selector,
      target,
      isHidden,
      isEmptyHref: hasEmptyHref,
      linkType: "anchor",
      location: determineLinkLocation(element),
    });
  });

  // Also check image links
  const imageElements = document.querySelectorAll('img[usemap]');
  imageElements.forEach((element) => {
    links.push({
      anchorText: "",
      destinationUrl: element.getAttribute("usemap") || "",
      originalHref: element.getAttribute("usemap") || "",
      isInternal: false,
      relAttributes: [],
      isVisible: isElementVisible(element),
      cssSelector: getCssSelector(element),
      isHidden: isCssHidden(element),
      isEmptyHref: false,
      linkType: "image-map",
      location: "footer",
    });
  });

  return links;
}

// Check if link is internal (only real web links count)
function isInternalLink(href) {
  if (!href) return false;
  const trimmed = String(href).trim();
  if (!trimmed || trimmed.startsWith("#")) return false;
  if (/^(mailto|tel|sms|javascript|data|blob):/i.test(trimmed)) return false;
  try {
    const url = new URL(trimmed, window.location.href);
    return /^https?:$/.test(url.protocol) && url.hostname === window.location.hostname;
  } catch {
    return false;
  }
}

// Classify an href so mailto:/tel:/javascript: links are not reported as
// "external" web links (a common source of inflated external-link counts).
function classifyHref(href) {
  const trimmed = String(href || "").trim();
  if (!trimmed || trimmed === "#") return "empty";
  if (trimmed.startsWith("#")) return "fragment";
  if (/^mailto:/i.test(trimmed)) return "mailto";
  if (/^tel:/i.test(trimmed)) return "tel";
  if (/^sms:/i.test(trimmed)) return "sms";
  if (/^javascript:/i.test(trimmed)) return "javascript";
  if (/^data:/i.test(trimmed)) return "data";
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) && !/^(https?):/i.test(trimmed)) return "other";
  return "web";
}

// Determine link location
function determineLinkLocation(element) {
  // Check parent elements for location clues
  let parent = element.parentElement;
  let depth = 0;
  while (parent && depth < 6) {
    const tag = (parent.tagName || "").toLowerCase();
    const className = getElementClassList(parent);

    if (className.includes("footer") || tag === "footer") {
      return "footer";
    }
    if (className.includes("header") || tag === "header") {
      return "header";
    }
    if (
      className.includes("nav") ||
      className.includes("navigation") ||
      className.includes("menu") ||
      tag === "nav"
    ) {
      return "navigation";
    }
    if (className.includes("sidebar")) {
      return "sidebar";
    }
    if (className.includes("breadcrumb")) {
      return "breadcrumbs";
    }
    if (className.includes("accordion") || tag === "details") {
      return "accordion";
    }
    if (tag === "main" || tag === "article" || className.includes("content")) {
      return "main-content";
    }
    if (tag === "body") {
      break;
    }
    parent = parent.parentElement;
    depth++;
  }
  return "content"; // default
}

// Safe class list access (className can be an SVGAnimatedString)
function getElementClassList(element) {
  if (!element) return "";
  const value = element.className;
  if (typeof value === "string") return value.toLowerCase();
  if (value && typeof value.baseVal === "string") return value.baseVal.toLowerCase();
  return (element.getAttribute && element.getAttribute("class") || "").toLowerCase();
}

// Visibility = actually rendered, not "inside the current viewport".
// A link or image 3 screens down is still visible to users and crawlers.
function isElementVisible(element) {
  if (!element || element.nodeType !== Node.ELEMENT_NODE) return false;

  if (isCssHidden(element)) return false;
  if (element.closest("[hidden], [aria-hidden='true']")) return false;

  // getClientRects() is empty when the element (or an ancestor) is display:none
  // or otherwise not rendered, regardless of scroll position.
  if (typeof element.getClientRects === "function" && element.getClientRects().length === 0) {
    return false;
  }

  return true;
}

// Extract images
function extractImages() {
  const images = [];

  // Include lazy images that carry the real URL in data-* instead of src.
  const imgElements = document.querySelectorAll("img:not(.seo-inspector-highlight)");

  imgElements.forEach((element) => {
    const getAttr = (name) => (element.getAttribute(name) || "").trim();

    const src = getAttr("src");
    const lazySrc =
      getAttr("data-src") ||
      getAttr("data-lazy-src") ||
      getAttr("data-original") ||
      getAttr("data-lazy") ||
      (getAttr("data-srcset") || getAttr("srcset")).split(",")[0].trim().split(/\s+/)[0];

    // 1x1 data-URI placeholders are not the real image.
    const placeholder = !src || /^data:image\/(gif|png|webp);/i.test(src);
    const sourceUrl = placeholder && lazySrc ? lazySrc : src || lazySrc;
    if (!sourceUrl) return;

    const renderedSource = (() => {
      try {
        return new URL(sourceUrl, window.location.href).href;
      } catch {
        return sourceUrl;
      }
    })();
    const filename = getFilenameFromUrl(sourceUrl);
    const altAttribute = element.getAttribute("alt") || "";
    const titleAttribute = element.getAttribute("title") || "";
    const naturalWidth = element.naturalWidth || 0;
    const naturalHeight = element.naturalHeight || 0;
    const rect =
      typeof element.getBoundingClientRect === "function"
        ? element.getBoundingClientRect()
        : { width: 0, height: 0 };
    const renderedWidth = Math.round(rect.width) || element.width || naturalWidth;
    const renderedHeight = Math.round(rect.height) || element.height || naturalHeight;
    const imageFormat = detectImageFormat(sourceUrl);
    const fileSize = undefined;
    const lazyLoading =
      element.getAttribute("loading") === "lazy" || Boolean(lazySrc && !src);
    const srcset = getAttr("srcset") || getAttr("data-srcset") || "";

    const isVisible = isElementVisible(element);
    const parentLink =
      element.parentElement && element.parentElement.tagName.toLowerCase() === "a"
        ? element.parentElement.getAttribute("href")
        : "";

    // Check for missing ALT
    const altEmpty = altAttribute.trim() === "";
    const altMissing = !element.hasAttribute("alt");

    images.push({
      sourceUrl,
      renderedSource,
      filename,
      altAttribute,
      titleAttribute,
      naturalWidth,
      naturalHeight,
      renderedWidth,
      renderedHeight,
      imageFormat,
      fileSize,
      lazyLoading,
      srcset,
      isVisible,
      parentLink,
      altEmpty,
      altMissing,
      visibility: isCssHidden(element) ? "hidden" : "visible",
    });
  });

  return images;
}

// Detect image format from URL
function detectImageFormat(url) {
  if (!url) return "unknown";
  const lowerUrl = url.toLowerCase().split("?")[0].split("#")[0];
  if (lowerUrl.startsWith("data:image/")) {
    const match = lowerUrl.match(/^data:image\/([a-z0-9.+-]+)/);
    if (!match) return "Inline";
    const subtype = match[1].replace("svg+xml", "svg");
    return subtype.toUpperCase();
  }
  if (lowerUrl.endsWith(".svg")) return "SVG";
  if (lowerUrl.endsWith(".png")) return "PNG";
  if (lowerUrl.endsWith(".jpg") || lowerUrl.endsWith(".jpeg")) return "JPEG";
  if (lowerUrl.endsWith(".gif")) return "GIF";
  if (lowerUrl.endsWith(".webp")) return "WebP";
  if (lowerUrl.endsWith(".avif")) return "AVIF";
  if (lowerUrl.endsWith(".bmp")) return "BMP";
  if (lowerUrl.endsWith(".ico")) return "ICO";
  if (lowerUrl.endsWith(".tiff") || lowerUrl.endsWith(".tif")) return "TIFF";
  return "unknown";
}

// File name from a URL, without query string or fragment
function getFilenameFromUrl(url) {
  if (!url) return "unknown";
  if (url.startsWith("data:")) return "inline-data";
  const clean = url.split("?")[0].split("#")[0];
  const parts = clean.split("/");
  return parts[parts.length - 1] || clean;
}

// Summaries used by the popup / side panel
function summarizeLinks(links) {
  const summary = {
    total: links.length,
    internal: 0,
    external: 0,
    nofollow: 0,
    sponsored: 0,
    ugc: 0,
    emptyHref: 0,
    hidden: 0,
    newTab: 0,
    mailto: 0,
    tel: 0,
    javascript: 0,
    fragment: 0,
    other: 0,
    byLocation: {},
  };

  links.forEach((link) => {
    const protocol = link.protocol || classifyHref(link.destinationUrl);

    if (protocol === "web") {
      if (link.isInternal) summary.internal++;
      else if (!link.isEmptyHref) summary.external++;
    } else if (protocol === "mailto") summary.mailto++;
    else if (protocol === "tel") summary.tel++;
    else if (protocol === "sms") summary.tel++;
    else if (protocol === "javascript") summary.javascript++;
    else if (protocol === "fragment") summary.fragment++;
    else if (protocol === "other" || protocol === "data") summary.other++;

    if (link.relAttributes && link.relAttributes.includes("nofollow")) summary.nofollow++;
    if (link.relAttributes && link.relAttributes.includes("sponsored")) summary.sponsored++;
    if (link.relAttributes && link.relAttributes.includes("ugc")) summary.ugc++;
    if (link.isEmptyHref) summary.emptyHref++;
    if (link.isHidden) summary.hidden++;
    if (link.target === "_blank") summary.newTab++;
    const location = link.location || "content";
    summary.byLocation[location] = (summary.byLocation[location] || 0) + 1;
  });

  return summary;
}

function summarizeImages(images) {
  const summary = {
    total: images.length,
    missingAlt: 0,
    emptyAlt: 0,
    lazy: 0,
    hidden: 0,
    oversized: 0,
    byFormat: {},
  };

  images.forEach((image) => {
    if (image.altMissing) summary.missingAlt++;
    else if (image.altEmpty) summary.emptyAlt++;
    if (image.lazyLoading) summary.lazy++;
    if (!image.isVisible) summary.hidden++;
    if (image.naturalWidth > 2000 || image.naturalHeight > 2000) summary.oversized++;
    const format = image.imageFormat || "unknown";
    summary.byFormat[format] = (summary.byFormat[format] || 0) + 1;
  });

  return summary;
}

/* ---------------------------------------------------------------------------
 * Hidden element detection
 * Reports elements that render nothing (CSS / ARIA / collapsed / off-screen)
 * ------------------------------------------------------------------------ */

const HIDDEN_REASON_LABELS = {
  "display-none": "display: none",
  "visibility-hidden": "visibility: hidden",
  "opacity-zero": "opacity: 0",
  "hidden-attribute": "hidden attribute",
  "aria-hidden": "aria-hidden",
  "zero-size": "zero width/height",
  "clip": "clipped / sr-only",
  "offscreen": "positioned off-screen",
  "collapsed": "collapsed accordion or tab",
  "text-indent": "text-indent outlier",
};

function detectHiddenElements() {
  const hidden = [];
  const candidates = document.querySelectorAll(
    "h1, h2, h3, h4, h5, h6, p, span, div, a, img, li, section, article, form"
  );

  candidates.forEach((element) => {
    if (hidden.length >= 500) return;
    if (element.classList.contains("seo-inspector-highlight")) return;

    const directText = Array.from(element.childNodes)
      .filter((node) => node.nodeType === Node.TEXT_NODE)
      .map((node) => node.textContent.trim())
      .join(" ")
      .trim();

    const isImage = element.tagName === "IMG";
    if (!directText && !isImage) return;

    const reasons = getHiddenReasons(element, isImage);
    if (reasons.length === 0) return;

    hidden.push({
      tagName: element.tagName.toLowerCase(),
      type: element.tagName.toLowerCase(),
      text: isImage
        ? element.getAttribute("alt") || element.getAttribute("src") || "(image)"
        : directText.substring(0, 200),
      visibility: "hidden",
      reasons,
      reason: reasons
        .map((reason) => HIDDEN_REASON_LABELS[reason] || reason)
        .join(", "),
      parentContainer: describeParent(element),
      cssSelector: getCssSelector(element),
      attributes: getKeyAttributes(element),
    });
  });

  return hidden;
}

function getHiddenReasons(element, isImage) {
  const reasons = [];
  const computed = window.getComputedStyle(element);

  if (computed.display === "none") reasons.push("display-none");
  if (computed.visibility === "hidden" || computed.visibility === "collapse") {
    reasons.push("visibility-hidden");
  }
  if (parseFloat(computed.opacity) === 0) reasons.push("opacity-zero");
  if (element.hasAttribute("hidden")) reasons.push("hidden-attribute");
  if (element.getAttribute("aria-hidden") === "true") reasons.push("aria-hidden");

  const rect = element.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0 && computed.display !== "none") {
    reasons.push("zero-size");
  }

  if (
    (computed.position === "absolute" || computed.position === "fixed") &&
    (rect.right < 0 || rect.bottom < 0)
  ) {
    reasons.push("offscreen");
  }

  if (computed.clip === "rect(0px, 0px, 0px, 0px)" || computed.clipPath === "inset(50%)") {
    reasons.push("clip");
  }

  if (parseInt(computed.textIndent, 10) <= -999) reasons.push("text-indent");

  // Collapsed accordions / tabs: inside a hidden panel container
  const panel = element.closest(
    'details:not([open]), [aria-expanded="false"] ~ *, [role="tabpanel"][hidden], .accordion-panel[style*="display: none"], .tab-panel:not(.active)'
  );
  if (panel) reasons.push("collapsed");

  // Images that have not loaded yet report a zero-size rect; that is lazy
  // loading, not hidden content. Only CSS-hidden images keep a reason above.

  return Array.from(new Set(reasons));
}

function describeParent(element) {
  const parent = element.parentElement;
  if (!parent) return "";
  const id = parent.id ? `#${parent.id}` : "";
  const cls =
    typeof parent.className === "string" && parent.className.trim()
      ? `.${parent.className.trim().split(/\s+/).slice(0, 2).join(".")}`
      : "";
  return `${parent.tagName.toLowerCase()}${id}${cls}`;
}

function getKeyAttributes(element) {
  const attributes = {};
  ["class", "id", "aria-hidden", "style", "hidden", "role"].forEach((name) => {
    const value = element.getAttribute(name);
    if (value) attributes[name] = value.substring(0, 200);
  });
  return attributes;
}


// Analyze technical SEO
function analyzeTechnicalSeo() {
  const technical = {
    canonical: {
      status: "Not set",
      ok: false,
    },
    robots: {
      status: "Not set",
      ok: false,
    },
    "x-robots-tag": {
      status: "Not accessible from the page",
      ok: false,
      unavailable: true,
    },
    https: {
      status: "Not verified",
      ok: false,
    },
    redirects: {
      status: "None",
      ok: true,
    },
    hreflang: {
      status: "Not configured",
      ok: false,
    },
    viewport: {
      status: "Not set",
      ok: false,
    },
    rendered: {
      status: "Not verified",
      ok: false,
    },
  };

  // Check canonical
  const canonicalUrl = extractCanonicalUrl();
  if (canonicalUrl) {
    const isSelfReferencing =
      normalizeUrlForCompare(canonicalUrl) === normalizeUrlForCompare(window.location.href);
    technical.canonical.status = isSelfReferencing
      ? `Self-referencing (${canonicalUrl})`
      : `Points to ${canonicalUrl}`;
    technical.canonical.ok = true;
    technical.canonical.selfReferencing = isSelfReferencing;
  }

  // Check robots meta
  const metaRobots = extractMetaRobots();
  if (metaRobots !== "Not detected") {
    const lower = String(metaRobots).toLowerCase();
    technical.robots.status = metaRobots;
    technical.robots.ok = !lower.includes("noindex") && !lower.includes("none");
    technical.robots.noindex = !technical.robots.ok;
  }

  // Check the X-Robots-Tag header (same-origin HEAD request, best effort)
  technical["x-robots-tag"].status = "Not sent or not visible to JavaScript";

  // Check hreflang
  const hreflang = extractHreflang();
  if (hreflang && hreflang.length > 0) {
    technical.hreflang.status = `${hreflang.length} hreflang tag(s)`;
    technical.hreflang.ok = true;
  }

  // Check HTTPS
  const isHttps = window.location.protocol === "https:";
  technical.https.status = isHttps ? "HTTPS" : "HTTP";
  technical.https.ok = isHttps;

  // Check viewport
  const viewport = extractViewport();
  if (viewport !== "Not detected") {
    technical.viewport.status = viewport;
    technical.viewport.ok = true;
  }

  // Redirect depth, from the Navigation Timing API
  try {
    const navigation = performance.getEntriesByType("navigation")[0];
    if (navigation && typeof navigation.redirectCount === "number") {
      technical.redirects.status =
        navigation.redirectCount === 0
          ? "No redirects"
          : `${navigation.redirectCount} redirect(s)`;
      technical.redirects.ok = navigation.redirectCount === 0;
      technical.redirects.warning = navigation.redirectCount > 0;
    }
  } catch {
    // Navigation Timing not available
  }

  // Rendered content: the content script always reads the live DOM, so this
  // reports what a rendering crawler would see.
  const renderedText = document.body ? document.body.innerText || "" : "";
  const renderedWords = renderedText.trim() ? renderedText.trim().split(/\s+/).length : 0;
  technical.rendered.status = `${renderedWords} words in the rendered DOM`;
  technical.rendered.ok = renderedWords > 0;

  return technical;
}

// Analyze content
function analyzeContent(options = {}) {
  const settings = {
    excludeNav: Boolean(options.excludeNav),
    excludeFooter: Boolean(options.excludeFooter),
    excludeSidebar: Boolean(options.excludeSidebar),
    excludeAds: Boolean(options.excludeAds),
    keyword: (options.keyword || "").trim(),
  };

  const mainClone = cloneBodyWithSettings(settings);
  const fullText = getPageText({});
  const mainText = mainClone ? normalizeText(mainClone.textContent) : "";

  const words = tokenize(mainText);
  const fullWords = tokenize(fullText);
  const wordCount = words.length;

  const sentences = mainText.match(/[^.!?]+[.!?]+/g) || [];
  const paragraphCount = countContentParagraphs(settings);
  const STOPWORDS = getStopwords();

  // Single word frequency (stopwords removed from the "keyword" list)
  const wordFreq = {};
  words.forEach((word) => {
    const normalized = word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
    if (normalized.length < 2 || STOPWORDS.has(normalized)) return;
    wordFreq[normalized] = (wordFreq[normalized] || 0) + 1;
  });

  const sortedWords = Object.entries(wordFreq)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 25);

  const topKeywords = sortedWords.map(([word, count]) => ({
    word,
    count,
    density: wordCount ? Number(((count / wordCount) * 100).toFixed(2)) : 0,
  }));

  const bigrams = buildNgrams(words, 2, STOPWORDS);
  const trigrams = buildNgrams(words, 3, STOPWORDS);

  const paragraphStats = getParagraphStats(mainClone);
  const sentenceStats = getSentenceStats(sentences, wordCount);
  const contentToHtmlRatio = getContentToHtmlRatio(fullText.length);
  const readability = computeReadability(words, sentences);
  const headingRelevance = computeTextToHeadingRelevance(
    STOPWORDS,
    mainClone
  );
  const semanticSuggestions = buildSemanticSuggestions(
    words,
    STOPWORDS,
    settings.keyword
  );

  let keywordAnalysis = null;
  if (settings.keyword) {
    keywordAnalysis = analyzeKeyword(settings.keyword, mainText, wordCount);
  }

  const content = {
    wordCount,
    fullWordCount: fullWords.length,
    sentenceCount: sentences.length,
    paragraphCount,
    averageSentenceLength: sentences.length
      ? Math.round(wordCount / sentences.length)
      : 0,
    readingTimeMinutes: Math.max(1, Math.round(wordCount / 200)),
    topKeywords,
    bigrams,
    trigrams,
    wordFrequency: sortedWords,
    contentToHtmlRatio,
    paragraphStats,
    sentenceStats,
    readability,
    headingRelevance,
    semanticSuggestions,
    thinContent: analyzeThinContent({
      wordCount,
      paragraphCount,
      contentToHtmlRatio,
      contentLength: mainText.length,
      hasH1: Boolean(document.querySelector("h1")),
      keywordDensity: keywordAnalysis ? keywordAnalysis.density : 0,
      longParagraphCount: paragraphStats.longCount,
    }),
    excluded: {
      nav: settings.excludeNav,
      footer: settings.excludeFooter,
      sidebar: settings.excludeSidebar,
      ads: settings.excludeAds,
    },
  };

  if (keywordAnalysis) content.keywordAnalysis = keywordAnalysis;

  return content;
}

// Text of the page, optionally with boilerplate regions removed
function cloneBodyWithSettings(settings = {}) {
  if (!document.body) return null;

  const clone = document.body.cloneNode(true);
  clone
    .querySelectorAll(
      "script, style, noscript, template, svg, iframe, canvas, [aria-hidden='true']"
    )
    .forEach((node) => node.remove());

  const remove = (selector) => {
    clone.querySelectorAll(selector).forEach((node) => node.remove());
  };

  if (settings.excludeNav) {
    // Only the page-level header is boilerplate. An <header> inside an
    // <article> usually holds the H1 or byline and must be kept.
    remove(
      "nav, [role='navigation'], :scope > header, [role='banner'], .nav, .navbar, .navigation, .menu, #menu, #nav, #navigation, .breadcrumb, .breadcrumbs"
    );
  }
  if (settings.excludeFooter) {
    remove("footer, [role='contentinfo'], .footer, #footer");
  }
  if (settings.excludeSidebar) {
    remove("aside, [role='complementary'], .sidebar, #sidebar, .widget-area");
  }
  if (settings.excludeAds) {
    remove(
      "[class*='advert'], [id*='advert'], .ad, .ads, .adslot, [data-ad], ins.adsbygoogle, [class*='sponsor']"
    );
  }

  return clone;
}

function getPageText(settings = {}) {
  const clone = cloneBodyWithSettings(settings);
  if (!clone) return "";
  return normalizeText(clone.textContent);
}

function countContentParagraphs(settings = {}) {
  const clone = cloneBodyWithSettings(settings);
  return clone ? clone.querySelectorAll("p").length : 0;
}

function tokenize(text) {
  if (!text) return [];
  return text
    .split(/\s+/)
    .map((word) => word.trim())
    .filter(Boolean);
}

function buildNgrams(words, size, stopwords) {
  const counts = {};
  for (let i = 0; i <= words.length - size; i++) {
    const parts = [];
    let hasStopword = false;
    for (let j = 0; j < size; j++) {
      const token = words[i + j].toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
      if (!token) {
        hasStopword = true;
        break;
      }
      if (stopwords.has(token)) hasStopword = true;
      parts.push(token);
    }
    if (hasStopword) continue;
    const phrase = parts.join(" ");
    counts[phrase] = (counts[phrase] || 0) + 1;
  }

  return Object.entries(counts)
    .filter(([, count]) => count > 1)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10);
}

function analyzeKeyword(keyword, text, wordCount) {
  const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const matches = text.match(new RegExp(escaped, "gi")) || [];
  const occurrences = matches.length;
  const keywordWords = keyword.split(/\s+/).length;

  const inHeading = (level) =>
    Array.from(document.querySelectorAll(`h${level}`)).some((element) =>
      (element.textContent || "").toLowerCase().includes(keyword.toLowerCase())
    );

  const metaDescription = extractMetaDescription();
  const firstParagraph = Array.from(document.querySelectorAll("p"))
    .map((p) => (p.textContent || "").trim())
    .find((text) => text.length > 40) || "";

  return {
    keyword,
    occurrences,
    density: wordCount
      ? Number(((occurrences * keywordWords * 100) / wordCount).toFixed(2))
      : 0,
    inTitle: (extractMetaTitle() || "").toLowerCase().includes(keyword.toLowerCase()),
    inMetaDescription: String(metaDescription)
      .toLowerCase()
      .includes(keyword.toLowerCase()),
    inH1: inHeading(1),
    inH2: inHeading(2),
    inFirstParagraph: firstParagraph.toLowerCase().includes(keyword.toLowerCase()),
    inUrl: window.location.href.toLowerCase().includes(keyword.toLowerCase()),
  };
}

function getStopwords() {
  return new Set(
    (
      "a about above after again against all am an and any are aren't as at be because been before being below between both but by can't cannot could " +
      "couldn't did didn't do does doesn't doing don't down during each few for from further had hadn't has hasn't have haven't having he he'd he'll " +
      "he's her here here's hers herself him himself his how how's i i'd i'll i'm i've if in into is isn't it it's its itself let's me more most mustn't " +
      "my myself no nor not of off on once only or other ought our ours ourselves out over own same shan't she she'd she'll she's should shouldn't so " +
      "some such than that that's the their theirs them themselves then there there's these they they'd they'll they're they've this those through to " +
      "too under until up very was wasn't we we'd we'll we're we've were weren't what what's when when's where where's which while who who's whom why " +
      "why's with won't would wouldn't you you'd you'll you're you've your yours yourself yourselves also may can just will get got like"
    ).split(/\s+/)
  );
}

/* ---------------------------------------------------------------------------
 * Deep content analysis helpers
 * ------------------------------------------------------------------------ */

function getParagraphStats(clone) {
  const empty = {
    count: 0,
    averageWords: 0,
    longestWords: 0,
    longCount: 0,
    shortCount: 0,
    longest: [],
  };

  if (!clone) return empty;

  const lengths = [];
  Array.from(clone.querySelectorAll("p, blockquote, li")).forEach((node) => {
    // A <p> inside an <li> would otherwise be counted twice.
    if (node.tagName === "LI" && node.querySelector("p, blockquote")) return;

    const text = normalizeText(node.textContent);
    const words = tokenize(text).length;
    if (words === 0) return;

    lengths.push({
      words,
      text: text.length > 180 ? `${text.slice(0, 177)}…` : text,
    });
  });

  if (lengths.length === 0) return empty;

  const total = lengths.reduce((sum, item) => sum + item.words, 0);
  const longest = [...lengths].sort((a, b) => b.words - a.words).slice(0, 3);

  return {
    count: lengths.length,
    averageWords: Math.round(total / lengths.length),
    longestWords: longest[0] ? longest[0].words : 0,
    longCount: lengths.filter((item) => item.words >= 150).length,
    shortCount: lengths.filter((item) => item.words > 0 && item.words < 10).length,
    longest,
  };
}

function getSentenceStats(sentences, wordCount) {
  const lengths = [];
  (sentences || []).forEach((sentence) => {
    const words = tokenize(sentence).length;
    if (words > 0) lengths.push(words);
  });

  const total = lengths.reduce((sum, value) => sum + value, 0);
  return {
    count: lengths.length,
    average: lengths.length ? Math.round(total / lengths.length) : 0,
    longest: lengths.length ? Math.max(...lengths) : 0,
    longCount: lengths.filter((value) => value >= 25).length,
    shortCount: lengths.filter((value) => value < 8).length,
  };
}

function getContentToHtmlRatio(textLength) {
  try {
    const htmlLength = document.documentElement.outerHTML.length;
    if (!htmlLength) return 0;
    return Number(((textLength / htmlLength) * 100).toFixed(2));
  } catch (error) {
    return 0;
  }
}

function countSyllables(word) {
  const value = String(word || "")
    .toLowerCase()
    .replace(/[^a-z]/g, "");
  if (!value) return 0;
  if (value.length <= 3) return 1;

  const trimmed = value
    .replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, "")
    .replace(/^y/, "");
  const groups = trimmed.match(/[aeiouy]{1,2}/g);
  return groups ? groups.length : 1;
}

function readabilityLabel(ease) {
  if (ease >= 90) return "Very easy";
  if (ease >= 80) return "Easy";
  if (ease >= 70) return "Fairly easy";
  if (ease >= 60) return "Standard";
  if (ease >= 50) return "Fairly difficult";
  if (ease >= 30) return "Difficult";
  return "Very difficult";
}

function computeReadability(words, sentences) {
  const wordCount = words.length;
  const sentenceCount = Math.max(1, sentences.length);

  let syllables = 0;
  words.forEach((word) => {
    syllables += countSyllables(word);
  });

  const wordsPerSentence = wordCount / sentenceCount;
  const syllablesPerWord = wordCount ? syllables / wordCount : 0;
  const flesch =
    206.835 - 1.015 * wordsPerSentence - 84.6 * syllablesPerWord;
  const grade = 0.39 * wordsPerSentence + 11.8 * syllablesPerWord - 15.59;
  const ease = Number(Math.max(0, Math.min(100, flesch)).toFixed(1));

  return {
    fleschReadingEase: ease,
    fleschKincaidGrade: Number(Math.max(0, grade).toFixed(1)),
    label: readabilityLabel(ease),
    wordsPerSentence: Number(wordsPerSentence.toFixed(1)),
    syllablesPerWord: Number(syllablesPerWord.toFixed(2)),
  };
}

function analyzeThinContent(input) {
  const reasons = [];
  const push = (level, text) => reasons.push({ level, text });

  if (input.wordCount < 300) {
    push(
      "error",
      `Only ${input.wordCount} words — below the 300-word thin-content threshold.`
    );
  } else if (input.wordCount < 600) {
    push(
      "warning",
      `${input.wordCount} words — on the light side. 600+ words gives a page room to rank.`
    );
  }

  if (input.paragraphCount < 2) {
    push("warning", "Fewer than 2 paragraphs of body text.");
  }

  if (input.contentToHtmlRatio < 5) {
    push(
      "warning",
      `Content-to-HTML ratio is ${input.contentToHtmlRatio}% — most of the HTML is markup, not text.`
    );
  }

  if (input.contentLength < 800) {
    push(
      "error",
      `Only ${input.contentLength} characters of visible text — too little to compete.`
    );
  }

  if (!input.hasH1) {
    push("warning", "No H1 heading was found on the page.");
  }

  if (input.keywordDensity > 5) {
    push(
      "warning",
      `Focus keyword density is ${input.keywordDensity}% — possible keyword stuffing.`
    );
  }

  if (input.longParagraphCount > 0) {
    push(
      "info",
      `${input.longParagraphCount} paragraph(s) are over 150 words — consider breaking them up.`
    );
  }

  const errorCount = reasons.filter((item) => item.level === "error").length;
  const warningCount = reasons.filter((item) => item.level === "warning").length;
  const infoCount = reasons.filter((item) => item.level === "info").length;
  const score = Math.max(
    0,
    100 - errorCount * 30 - warningCount * 12 - infoCount * 4
  );

  return {
    isThin: errorCount > 0 || score < 50,
    score,
    errorCount,
    warningCount,
    infoCount,
    reasons,
  };
}

function computeTextToHeadingRelevance(stopwords, clone) {
  const cleanTerms = (text) =>
    tokenize(text)
      .map((word) => word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ""))
      .filter((word) => word.length > 2 && !stopwords.has(word));

  const headings = Array.from(
    document.querySelectorAll("h1, h2, h3, h4")
  )
    .map((element) => ({
      level: Number(element.tagName.slice(1)),
      text: normalizeText(element.textContent),
    }))
    .filter((heading) => heading.text);

  const bodyText = clone
    ? normalizeText(
        Array.from(clone.querySelectorAll("p, blockquote, li"))
          .map((node) => node.textContent)
          .join(" ")
      )
    : "";
  const bodyTerms = new Set(cleanTerms(bodyText));

  const rows = headings.map((heading) => {
    const terms = Array.from(new Set(cleanTerms(heading.text)));
    if (terms.length === 0) {
      return { ...heading, terms: 0, supported: 0, coverage: 1 };
    }
    const supported = terms.filter((term) => bodyTerms.has(term)).length;
    return {
      ...heading,
      terms: terms.length,
      supported,
      coverage: supported / terms.length,
    };
  });

  const scored = rows.filter((row) => row.terms > 0);
  const average = scored.length
    ? scored.reduce((sum, row) => sum + row.coverage, 0) / scored.length
    : 0;

  return {
    score: Math.round(average * 100),
    total: rows.length,
    weak: rows
      .filter((row) => row.terms > 0 && row.coverage < 0.5)
      .slice(0, 10)
      .map((row) => ({
        level: row.level,
        text: row.text,
        coverage: Math.round(row.coverage * 100),
      })),
  };
}

function buildSemanticSuggestions(words, stopwords, keyword) {
  const clean = (word) =>
    String(word || "")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]/gu, "");

  const tokens = words.map(clean);
  const valid = (token) =>
    token && token.length > 2 && !stopwords.has(token) && !/^\d+$/.test(token);

  const frequencies = (items) => {
    const counts = {};
    items.forEach((item) => {
      counts[item] = (counts[item] || 0) + 1;
    });
    return counts;
  };

  const unigrams = frequencies(tokens.filter(valid));

  const bigrams = {};
  for (let i = 0; i < tokens.length - 1; i++) {
    if (!valid(tokens[i]) || !valid(tokens[i + 1])) continue;
    const phrase = `${tokens[i]} ${tokens[i + 1]}`;
    bigrams[phrase] = (bigrams[phrase] || 0) + 1;
  }

  const trigrams = {};
  for (let i = 0; i < tokens.length - 2; i++) {
    if (
      !valid(tokens[i]) ||
      !valid(tokens[i + 1]) ||
      !valid(tokens[i + 2])
    ) {
      continue;
    }
    const phrase = `${tokens[i]} ${tokens[i + 1]} ${tokens[i + 2]}`;
    trigrams[phrase] = (trigrams[phrase] || 0) + 1;
  }

  const headingTerms = new Set();
  document.querySelectorAll("h1, h2, h3, h4").forEach((element) => {
    tokenize(element.textContent).forEach((word) => {
      const token = clean(word);
      if (valid(token)) headingTerms.add(token);
    });
  });

  // Terms that keep appearing near the focus keyword are strong topic
  // extensions. Everything is computed locally — no external API.
  const keywordTokens = keyword
    ? tokenize(keyword)
        .map(clean)
        .filter((token) => token && !stopwords.has(token))
    : [];
  const nearCounts = {};

  if (keywordTokens.length > 0) {
    const window = 12;
    for (let i = 0; i <= tokens.length - keywordTokens.length; i++) {
      let matched = true;
      for (let j = 0; j < keywordTokens.length; j++) {
        if (tokens[i + j] !== keywordTokens[j]) {
          matched = false;
          break;
        }
      }
      if (!matched) continue;

      const start = Math.max(0, i - window);
      const end = Math.min(
        tokens.length,
        i + keywordTokens.length + window
      );
      for (let k = start; k < end; k++) {
        const token = tokens[k];
        if (!valid(token) || keywordTokens.includes(token)) continue;
        nearCounts[token] = (nearCounts[token] || 0) + 1;
      }
    }
  }

  const candidates = new Map();
  const add = (term, count, kind) => {
    if (
      keywordTokens.length > 0 &&
      keywordTokens.every((token) => term.split(" ").includes(token))
    ) {
      return;
    }
    const existing =
      candidates.get(term) || { term, count: 0, kind };
    existing.count += count;
    if (kind === "phrase") existing.kind = "phrase";
    candidates.set(term, existing);
  };

  Object.entries(unigrams).forEach(([term, count]) => add(term, count, "word"));
  Object.entries(bigrams).forEach(([term, count]) => {
    if (count > 1) add(term, count, "phrase");
  });
  Object.entries(trigrams).forEach(([term, count]) => {
    if (count > 1) add(term, count, "phrase");
  });

  const suggestions = Array.from(candidates.values())
    .filter((item) => item.count > 1)
    .map((item) => {
      const parts = item.term.split(" ");
      const headingSupport = parts.some((part) => headingTerms.has(part))
        ? 1
        : 0;
      const nearKeyword = parts.reduce(
        (sum, part) => sum + (nearCounts[part] || 0),
        0
      );
      return {
        term: item.term,
        count: item.count,
        kind: item.kind,
        nearKeyword: nearKeyword > 0,
        score: Number(
          (item.count + headingSupport * 2 + nearKeyword * 1.5).toFixed(2)
        ),
      };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 15);

  return suggestions;
}

/* ---------------------------------------------------------------------------
 * Performance (Core Web Vitals + page weight)
 * ------------------------------------------------------------------------ */

const PERF_STATE = {
  initialized: false,
  lcp: null,
  lcpElement: null,
  cls: 0,
  clsEntries: 0,
  fcp: null,
  maxEvent: 0,
  firstInput: null,
};

function describePerfElement(element) {
  if (!element || !element.tagName) return null;
  const tag = element.tagName.toLowerCase();
  let label = "";
  if (tag === "img") {
    label = element.currentSrc || element.src || "";
  } else {
    label = normalizeText(element.textContent || "").slice(0, 80);
  }
  return { tag, label };
}

function initPerformanceObservers() {
  if (PERF_STATE.initialized) return;
  PERF_STATE.initialized = true;

  if (typeof PerformanceObserver === "undefined") return;

  const observe = (type, handler) => {
    try {
      const observer = new PerformanceObserver((list) =>
        handler(list.getEntries())
      );
      observer.observe({ type, buffered: true });
    } catch (error) {
      // Entry type is not supported in this browser.
    }
  };

  observe("largest-contentful-paint", (entries) => {
    const last = entries[entries.length - 1];
    if (!last) return;
    PERF_STATE.lcp = Number(last.startTime.toFixed(2));
    PERF_STATE.lcpElement = describePerfElement(last.element);
  });

  observe("layout-shift", (entries) => {
    entries.forEach((entry) => {
      if (entry.hadRecentInput) return;
      PERF_STATE.cls += entry.value;
      PERF_STATE.clsEntries += 1;
    });
  });

  observe("paint", (entries) => {
    entries.forEach((entry) => {
      if (entry.name === "first-contentful-paint") {
        PERF_STATE.fcp = Number(entry.startTime.toFixed(2));
      }
    });
  });

  observe("event", (entries) => {
    entries.forEach((entry) => {
      if (!entry.interactionId) return;
      if (entry.duration > PERF_STATE.maxEvent) {
        PERF_STATE.maxEvent = entry.duration;
      }
    });
  });

  observe("first-input", (entries) => {
    const first = entries[0];
    if (first && typeof first.processingStart === "number") {
      PERF_STATE.firstInput = Number(
        (first.processingStart - first.startTime).toFixed(2)
      );
    }
  });
}

function getPaintMetric(name) {
  try {
    const entry = getPerfEntries("paint").find((item) => item.name === name);
    return entry ? Number(entry.startTime.toFixed(2)) : null;
  } catch (error) {
    return null;
  }
}

function getPerfEntries(type) {
  try {
    if (
      typeof performance !== "undefined" &&
      typeof performance.getEntriesByType === "function"
    ) {
      return performance.getEntriesByType(type) || [];
    }
  } catch (error) {
    // Performance API not available (e.g. restricted context).
  }
  return [];
}

function toAbsoluteUrl(value) {
  try {
    return new URL(value, window.location.href).href;
  } catch (error) {
    return String(value || "");
  }
}

function getRenderBlockingResources() {
  const resources = [];

  document
    .querySelectorAll('link[rel~="stylesheet"][href]')
    .forEach((link) => {
      if ((link.media || "").toLowerCase().includes("print")) return;
      resources.push({
        url: toAbsoluteUrl(link.getAttribute("href")),
        type: "Stylesheet",
      });
    });

  document.querySelectorAll("head script[src]").forEach((script) => {
    if (script.async || script.defer) return;
    if ((script.type || "").toLowerCase() === "module") return;
    resources.push({
      url: toAbsoluteUrl(script.getAttribute("src")),
      type: "Script",
    });
  });

  return resources.slice(0, 30);
}

function analyzePerformance() {
  const navigation = getPerfEntries("navigation")[0] || null;
  const resourceEntries = getPerfEntries("resource");

  let transferSize = 0;
  let decodedSize = 0;
  let encodedSize = 0;

  resourceEntries.forEach((entry) => {
    transferSize += entry.transferSize || 0;
    decodedSize += entry.decodedBodySize || 0;
    encodedSize += entry.encodedBodySize || 0;
  });

  const fcp =
    PERF_STATE.fcp != null
      ? PERF_STATE.fcp
      : getPaintMetric("first-contentful-paint");
  const lcp = PERF_STATE.lcp != null ? PERF_STATE.lcp : null;
  const cls = PERF_STATE.clsEntries
    ? Number(PERF_STATE.cls.toFixed(4))
    : 0;
  const inp = PERF_STATE.maxEvent
    ? Math.round(PERF_STATE.maxEvent)
    : null;

  const largeImages = resourceEntries
    .filter(
      (entry) =>
        entry.initiatorType === "img" ||
        entry.initiatorType === "image" ||
        /\.(png|jpe?g|gif|webp|avif|svg)(\?|$)/i.test(entry.name)
    )
    .map((entry) => ({
      url: entry.name,
      bytes: Math.max(entry.decodedBodySize || 0, entry.transferSize || 0),
      width: 0,
      height: 0,
      type: "resource",
    }))
    .filter((image) => image.bytes >= 150 * 1024)
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, 12);

  // Resource Timing sizes can be hidden for cross-origin images without
  // Timing-Allow-Origin. Attach intrinsic dimensions where the same URL is in
  // the DOM, then add dimension-only matches so a huge image is still flagged
  // when its byte size is unavailable.
  const imageByUrl = new Map();
  Array.from(document.images || []).forEach((image) => {
    const url = image.currentSrc || image.src || "";
    if (url) imageByUrl.set(url, image);
  });
  largeImages.forEach((item) => {
    const image = imageByUrl.get(item.url);
    if (!image) return;
    item.width = image.naturalWidth || 0;
    item.height = image.naturalHeight || 0;
  });

  const seenImages = new Set(largeImages.map((image) => image.url));
  Array.from(document.images || []).forEach((image) => {
    if (largeImages.length >= 12) return;
    const url = image.currentSrc || image.src || "";
    if (url && seenImages.has(url)) return;

    const width = image.naturalWidth || 0;
    const height = image.naturalHeight || 0;
    if (width * height < 1000000) return;

    seenImages.add(url);
    largeImages.push({
      url,
      bytes: 0,
      width,
      height,
      type: "dimensions",
    });
  });

  const renderBlocking = getRenderBlockingResources();

  return {
    lcp,
    lcpElement: PERF_STATE.lcpElement,
    cls,
    fcp,
    inp,
    inpAvailable: inp != null,
    firstInput: PERF_STATE.firstInput,
    interactionCount:
      typeof performance !== "undefined" &&
      typeof performance.interactionCount === "number"
        ? performance.interactionCount
        : 0,
    ttfb: navigation ? Number(navigation.responseStart.toFixed(2)) : null,
    domContentLoaded: navigation
      ? Number(navigation.domContentLoadedEventEnd.toFixed(2))
      : null,
    loadEvent: navigation
      ? Number(navigation.loadEventEnd.toFixed(2))
      : null,
    resourceCount: resourceEntries.length + (navigation ? 1 : 0),
    transferSize,
    decodedSize,
    encodedSize,
    totalSize: decodedSize || encodedSize || transferSize,
    largeImages,
    renderBlocking,
    renderBlockingCount: renderBlocking.length,
    navigationType: navigation ? String(navigation.type || "navigate") : "navigate",
    measuredAt: new Date().toISOString(),
  };
}

/* ---------------------------------------------------------------------------
 * Social metadata (Open Graph + X/Twitter)
 * ------------------------------------------------------------------------ */

function analyzeSocial(analysis) {
  const og = {};
  document.querySelectorAll('meta[property^="og:"]').forEach((element) => {
    const key = (element.getAttribute("property") || "").replace(/^og:/, "");
    const content = element.getAttribute("content");
    if (key && content) og[key] = content;
  });

  const twitter = {};
  document.querySelectorAll('meta[name^="twitter:"]').forEach((element) => {
    const key = (element.getAttribute("name") || "").replace(/^twitter:/, "");
    const content = element.getAttribute("content");
    if (key && content) twitter[key] = content;
  });

  const absolute = (value) => {
    if (!value) return "";
    try {
      return new URL(value, window.location.href).href;
    } catch {
      return value;
    }
  };

  const canonicalUrl = analysis.canonicalUrl || "";
  const title = og.title || twitter.title || analysis.metaTitle || "";
  const description =
    og.description || twitter.description || analysis.metaDescription || "";
  const image = og.image || twitter.image || "";
  const type = og.type || "website";
  const siteName = og.site_name || analysis.domain || "";
  const url = og.url || canonicalUrl || window.location.href;

  const checks = [];
  const check = (key, label, status, detail) =>
    checks.push({ key, label, status, detail });

  if (!og.title) {
    check("og:title", "og:title", "error", "Missing — shares fall back to the page title.");
  } else if (String(og.title).length > 65) {
    check(
      "og:title",
      "og:title",
      "warning",
      `${String(og.title).length} chars — may be truncated (keep under ~65).`
    );
  } else {
    check("og:title", "og:title", "passed", og.title);
  }

  if (!og.description) {
    check(
      "og:description",
      "og:description",
      "error",
      "Missing — social platforms pull random page text instead."
    );
  } else if (String(og.description).length > 200) {
    check(
      "og:description",
      "og:description",
      "warning",
      `${String(og.description).length} chars — longer than most cards show (~200).`
    );
  } else {
    check("og:description", "og:description", "passed", og.description);
  }

  if (!og.image) {
    check("og:image", "og:image", "error", "Missing — the share card has no image.");
  } else {
    const resolved = absolute(og.image);
    const imageAlt = og["image:alt"] || og.image_alt;
    const isAbsolute = /^https?:\/\//i.test(String(og.image));
    if (!isAbsolute) {
      check(
        "og:image",
        "og:image",
        "warning",
        `Relative URL (${og.image}) — use an absolute https URL.`
      );
    } else if (!imageAlt) {
      check(
        "og:image",
        "og:image",
        "warning",
        "Image set, but og:image:alt is missing (accessibility)."
      );
    } else {
      check("og:image", "og:image", "passed", resolved);
    }
  }

  if (!og.url) {
    check("og:url", "og:url", "warning", "Missing — recommend the canonical URL.");
  } else {
    const sameAsCanonical =
      !canonicalUrl ||
      absolute(og.url).replace(/#.*$/, "") === absolute(canonicalUrl).replace(/#.*$/, "");
    check(
      "og:url",
      "og:url",
      sameAsCanonical ? "passed" : "warning",
      sameAsCanonical
        ? og.url
        : `og:url (${og.url}) differs from the canonical (${canonicalUrl}).`
    );
  }

  if (!og.type) {
    check("og:type", "og:type", "warning", "Missing — defaults to “website”.");
  } else {
    check("og:type", "og:type", "passed", og.type);
  }

  if (!og.site_name) {
    check("og:site_name", "og:site_name", "warning", "Missing — the card shows no site name.");
  } else {
    check("og:site_name", "og:site_name", "passed", og.site_name);
  }

  const card = twitter.card || "";
  if (!card || card === "Not set") {
    check(
      "twitter:card",
      "twitter:card",
      "warning",
      "Not set — X falls back to the OG tags and may show no image."
    );
  } else if (!["summary", "summary_large_image", "app", "player"].includes(card)) {
    check("twitter:card", "twitter:card", "warning", `Unrecognised card type “${card}”.`);
  } else {
    check("twitter:card", "twitter:card", "passed", card);
  }

  if (!twitter.image && !og.image) {
    check("twitter:image", "twitter:image", "warning", "No image for X cards.");
  } else if (!twitter.image) {
    check("twitter:image", "twitter:image", "warning", "Falls back to og:image.");
  } else {
    check("twitter:image", "twitter:image", "passed", twitter.image);
  }

  const summary = {
    total: checks.length,
    passed: checks.filter((item) => item.status === "passed").length,
    warnings: checks.filter((item) => item.status === "warning").length,
    errors: checks.filter((item) => item.status === "error").length,
  };

  return {
    og,
    twitter,
    effective: {
      title,
      description,
      image: absolute(image),
      imageRaw: image,
      type,
      siteName,
      url: absolute(url),
      card: card && card !== "Not set" ? card : "summary_large_image",
    },
    checks,
    summary,
  };
}

/* ---------------------------------------------------------------------------
 * Hreflang validation
 * ------------------------------------------------------------------------ */

function analyzeHreflangDetails() {
  const nodes = Array.from(
    document.querySelectorAll('link[rel="alternate"][hreflang]')
  );
  const current = normalizeUrlForCompare(window.location.href);
  const seen = new Map();
  const entries = nodes.map((node, index) => {
    const code = (node.getAttribute("hreflang") || "").trim();
    const rawHref = (node.getAttribute("href") || "").trim();
    const isDefault = code.toLowerCase() === "x-default";
    const codeValid = isDefault || /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(code);
    const isAbsolute = /^https?:\/\//i.test(rawHref);

    let href = rawHref;
    try {
      href = new URL(rawHref, window.location.href).href;
    } catch {
      href = rawHref;
    }

    const problems = [];
    if (!codeValid) problems.push("Invalid language code");
    if (!href) problems.push("Missing URL");
    if (!isAbsolute && href) problems.push("Relative URL");
    if (seen.has(code.toLowerCase())) problems.push("Duplicate hreflang");

    const names = describeHreflangCode(code);
    const entry = {
      index: index + 1,
      hreflang: code || "(empty)",
      href,
      language: names.language,
      region: names.region,
      isDefault,
      codeValid,
      isAbsolute,
      selfReferencing: href ? normalizeUrlForCompare(href) === current : false,
      problems,
    };

    if (code) seen.set(code.toLowerCase(), entry);
    return entry;
  });

  const languages = new Set(
    entries.filter((entry) => !entry.isDefault).map((entry) => entry.hreflang.toLowerCase())
  );

  const summary = {
    total: entries.length,
    languages: languages.size,
    hasXDefault: entries.some((entry) => entry.isDefault),
    selfReferencing: entries.some((entry) => entry.selfReferencing),
    duplicates: entries.filter((entry) => entry.problems.includes("Duplicate hreflang")).length,
    invalid: entries.filter((entry) => !entry.codeValid).length,
    relative: entries.filter((entry) => !entry.isAbsolute).length,
  };

  const issues = [];
  if (entries.length === 0) {
    issues.push({ level: "info", text: "No hreflang annotations on this page." });
  } else {
    if (!summary.hasXDefault) {
      issues.push({ level: "warning", text: "No x-default hreflang for unmatched languages." });
    }
    if (!summary.selfReferencing) {
      issues.push({
        level: "warning",
        text: "No self-referencing hreflang — each page should reference itself.",
      });
    }
    if (summary.duplicates > 0) {
      issues.push({ level: "error", text: `${summary.duplicates} duplicate hreflang value(s).` });
    }
    if (summary.invalid > 0) {
      issues.push({ level: "error", text: `${summary.invalid} invalid hreflang code(s).` });
    }
    if (summary.relative > 0) {
      issues.push({
        level: "warning",
        text: `${summary.relative} hreflang URL(s) are not absolute.`,
      });
    }
  }

  return { entries, summary, issues };
}

function describeHreflangCode(code) {
  if (!code) return { language: "—", region: "" };
  if (/^x-default$/i.test(code)) {
    return { language: "Default", region: "any language" };
  }

  const parts = code.split("-");
  const languageCode = parts[0];
  let language = languageCode;

  try {
    const display = new Intl.DisplayNames(["en"], { type: "language" });
    language = display.of(languageCode) || languageCode;
  } catch {
    language = languageCode;
  }

  let region = "";
  const regionPart = parts.find((part) => part.length === 2 && /^[a-zA-Z]+$/.test(part));
  if (regionPart) {
    try {
      const display = new Intl.DisplayNames(["en"], { type: "region" });
      region = display.of(regionPart.toUpperCase()) || regionPart;
    } catch {
      region = regionPart;
    }
  } else if (parts.length > 1) {
    region = parts.slice(1).join("-");
  }

  return { language, region };
}

function normalizeUrlForCompare(url) {
  try {
    const parsed = new URL(url);
    parsed.hash = "";
    const path = parsed.pathname.replace(/\/+$/, "") || "/";
    return `${parsed.protocol}//${parsed.host.toLowerCase()}${path}${parsed.search}`;
  } catch {
    return String(url || "").replace(/#.*$/, "").replace(/\/+$/, "");
  }
}

/* ---------------------------------------------------------------------------
 * Technology detection
 * ------------------------------------------------------------------------ */

const TECHNOLOGY_DEFINITIONS = [
  { name: "WordPress", category: "CMS", test: (s) => /wp-content|wp-includes/.test(s.html) || /wordpress/i.test(s.generator) },
  { name: "Drupal", category: "CMS", test: (s) => /drupal/i.test(s.generator) || /sites\/default\/files/.test(s.html) },
  { name: "Joomla", category: "CMS", test: (s) => /joomla/i.test(s.generator) || /\/media\/system\/js\//.test(s.html) },
  { name: "Ghost", category: "CMS", test: (s) => /ghost/i.test(s.generator) || /ghost\.io/.test(s.html) },
  { name: "Wix", category: "CMS", test: (s) => /wixstatic|wix\.com/.test(s.html) },
  { name: "Squarespace", category: "CMS", test: (s) => /squarespace/.test(s.html) },
  { name: "Webflow", category: "CMS", test: (s) => /webflow/.test(s.html) },
  { name: "Blogger", category: "CMS", test: (s) => /blogger|blogspot/.test(s.html) },
  { name: "Contentful", category: "CMS", test: (s) => /ctfassets\.net|contentful/.test(s.html) },

  { name: "Shopify", category: "E-commerce", test: (s) => /cdn\.shopify|shopify/.test(s.html) },
  { name: "WooCommerce", category: "E-commerce", test: (s) => /woocommerce/.test(s.html) },
  { name: "Magento", category: "E-commerce", test: (s) => /mage\/cookies|skin\/frontend|static\/version\//.test(s.html) },
  { name: "BigCommerce", category: "E-commerce", test: (s) => /bigcommerce/.test(s.html) },
  { name: "PrestaShop", category: "E-commerce", test: (s) => /prestashop/.test(s.html) },
  { name: "Salesforce Commerce", category: "E-commerce", test: (s) => /demandware|salesforce commerce/.test(s.html) },

  { name: "Next.js", category: "Framework", test: (s) => /__next_data__|\/_next\//.test(s.html) },
  { name: "Nuxt", category: "Framework", test: (s) => /__nuxt__|\/_nuxt\//.test(s.html) },
  { name: "Gatsby", category: "Framework", test: (s) => /___gatsby|gatsby/.test(s.html) },
  { name: "Astro", category: "Framework", test: (s) => /data-astro|astro-island/.test(s.html) },
  { name: "Remix", category: "Framework", test: (s) => /__remix|remix-run/.test(s.html) },
  { name: "Angular", category: "Framework", test: (s) => /ng-version|ng-app/.test(s.html) },
  { name: "React", category: "Framework", test: (s) => /data-reactroot|react-dom|__react/.test(s.html) },
  { name: "Vue.js", category: "Framework", test: (s) => /data-v-[0-9a-f]{6,}|__vue__|vue\.js/.test(s.html) },
  { name: "Svelte", category: "Framework", test: (s) => /svelte-[0-9a-z]|data-svelte/.test(s.html) },
  { name: "Ember.js", category: "Framework", test: (s) => /ember-cli|ember\.js/.test(s.html) },
  { name: "Alpine.js", category: "Framework", test: (s) => /x-data=|alpinejs/.test(s.html) },

  { name: "jQuery", category: "JavaScript library", test: (s) => /jquery/.test(s.scripts) },
  { name: "Bootstrap", category: "UI framework", test: (s) => /bootstrap(\.min)?\.(css|js)/.test(s.html) },
  { name: "Tailwind CSS", category: "UI framework", test: (s) => /tailwind/.test(s.html) },
  { name: "Font Awesome", category: "UI framework", test: (s) => /font-?awesome/.test(s.html) },
  { name: "Google Fonts", category: "UI framework", test: (s) => /fonts\.googleapis\.com/.test(s.html) },
  { name: "Material UI", category: "UI framework", test: (s) => /material-ui|mui-/.test(s.html) },
  { name: "Swiper", category: "UI framework", test: (s) => /swiper/.test(s.html) },

  { name: "Google Tag Manager", category: "Analytics", test: (s) => /googletagmanager\.com\/gtm\.js|gtm-/.test(s.html) },
  { name: "Google Analytics 4", category: "Analytics", test: (s) => /gtag\/js|googletagmanager\.com\/gtag/.test(s.html) },
  { name: "Universal Analytics", category: "Analytics", test: (s) => /\bua-\d{4,}-\d+\b/.test(s.html) },
  { name: "Plausible", category: "Analytics", test: (s) => /plausible\.io/.test(s.html) },
  { name: "Matomo", category: "Analytics", test: (s) => /matomo|piwik/.test(s.html) },
  { name: "Adobe Analytics", category: "Analytics", test: (s) => /omtrdc|adobedtm/.test(s.html) },
  { name: "Microsoft Clarity", category: "Analytics", test: (s) => /clarity\.ms/.test(s.html) },
  { name: "Hotjar", category: "Analytics", test: (s) => /hotjar/.test(s.html) },

  { name: "Meta Pixel", category: "Marketing", test: (s) => /connect\.facebook\.net|fbq\(/.test(s.html) },
  { name: "TikTok Pixel", category: "Marketing", test: (s) => /analytics\.tiktok\.com/.test(s.html) },
  { name: "LinkedIn Insight", category: "Marketing", test: (s) => /snap\.licdn\.com/.test(s.html) },
  { name: "Pinterest Tag", category: "Marketing", test: (s) => /pintrk|ct\.pinterest/.test(s.html) },
  { name: "HubSpot", category: "Marketing", test: (s) => /hs-scripts|hubspot/.test(s.html) },
  { name: "Mailchimp", category: "Marketing", test: (s) => /mailchimp|chimpstatic/.test(s.html) },
  { name: "Klaviyo", category: "Marketing", test: (s) => /klaviyo/.test(s.html) },
  { name: "Segment", category: "Marketing", test: (s) => /cdn\.segment\.com/.test(s.html) },
  { name: "Google Ads", category: "Marketing", test: (s) => /googleadservices|adsbygoogle/.test(s.html) },
  { name: "Optimizely", category: "Marketing", test: (s) => /optimizely/.test(s.html) },
  { name: "VWO", category: "Marketing", test: (s) => /visualwebsiteoptimizer|vwo\.com/.test(s.html) },

  { name: "Intercom", category: "Support", test: (s) => /intercom/.test(s.html) },
  { name: "Drift", category: "Support", test: (s) => /drift\.com|driftt/.test(s.html) },
  { name: "Zendesk", category: "Support", test: (s) => /zendesk|zdassets/.test(s.html) },
  { name: "Crisp", category: "Support", test: (s) => /crisp\.chat/.test(s.html) },
  { name: "Tawk.to", category: "Support", test: (s) => /tawk\.to/.test(s.html) },
  { name: "LiveChat", category: "Support", test: (s) => /livechatinc|livechat\.com/.test(s.html) },
  { name: "OneSignal", category: "Support", test: (s) => /onesignal/.test(s.html) },

  { name: "Stripe", category: "Payments", test: (s) => /js\.stripe\.com/.test(s.html) },
  { name: "PayPal", category: "Payments", test: (s) => /paypal\.com|paypalobjects/.test(s.html) },
  { name: "Klarna", category: "Payments", test: (s) => /klarna/.test(s.html) },
  { name: "Shop Pay", category: "Payments", test: (s) => /shop\.app|shopify-pay/.test(s.html) },

  { name: "reCAPTCHA", category: "Security", test: (s) => /google\.com\/recaptcha|grecaptcha/.test(s.html) },
  { name: "Cloudflare Turnstile", category: "Security", test: (s) => /challenges\.cloudflare\.com/.test(s.html) },
  { name: "Cookiebot", category: "Security", test: (s) => /cookiebot/.test(s.html) },
  { name: "OneTrust", category: "Security", test: (s) => /onetrust/.test(s.html) },

  { name: "Yoast SEO", category: "SEO", test: (s) => /yoast/.test(s.html) },
  { name: "Rank Math", category: "SEO", test: (s) => /rank-math/.test(s.html) },
  { name: "All in One SEO", category: "SEO", test: (s) => /aioseo/.test(s.html) },
  { name: "SEOPress", category: "SEO", test: (s) => /seopress/.test(s.html) },

  { name: "Elementor", category: "Page builder", test: (s) => /elementor/.test(s.html) },
  { name: "Divi", category: "Page builder", test: (s) => /et_pb_/.test(s.html) },
  { name: "WPBakery", category: "Page builder", test: (s) => /js_composer/.test(s.html) },
  { name: "Beaver Builder", category: "Page builder", test: (s) => /fl-builder/.test(s.html) },
  { name: "Bricks", category: "Page builder", test: (s) => /bricks\//.test(s.html) },

  { name: "Cloudflare", category: "CDN / infrastructure", test: (s) => /cloudflareinsights|cdnjs\.cloudflare\.com/.test(s.html) },
  { name: "jsDelivr", category: "CDN / infrastructure", test: (s) => /cdn\.jsdelivr\.net/.test(s.html) },
  { name: "unpkg", category: "CDN / infrastructure", test: (s) => /unpkg\.com/.test(s.html) },
  { name: "Amazon CloudFront", category: "CDN / infrastructure", test: (s) => /cloudfront\.net/.test(s.html) },
  { name: "Algolia", category: "CDN / infrastructure", test: (s) => /algolia/.test(s.html) },
  { name: "Google AdSense", category: "CDN / infrastructure", test: (s) => /pagead2\.googlesyndication/.test(s.html) },
];

function detectTechnologies() {
  let html = "";
  try {
    html = (document.documentElement.innerHTML || "").slice(0, 900000).toLowerCase();
  } catch {
    html = "";
  }

  const generatorNode = document.querySelector('meta[name="generator"]');
  const scripts = Array.from(document.querySelectorAll("script[src]"))
    .map((script) => script.getAttribute("src") || "")
    .join(" ")
    .toLowerCase();

  const stack = {
    html,
    scripts,
    generator: generatorNode ? (generatorNode.getAttribute("content") || "").toLowerCase() : "",
    bodyClass: document.body && document.body.className
      ? String(document.body.className).toLowerCase()
      : "",
  };

  const items = [];

  TECHNOLOGY_DEFINITIONS.forEach((definition) => {
    let matched = false;
    try {
      matched = Boolean(definition.test(stack));
    } catch {
      matched = false;
    }
    if (!matched) return;

    items.push({
      name: definition.name,
      category: definition.category,
      confidence: definition.category === "CMS" ? "likely" : "detected",
    });
  });

  const categoryOrder = [
    "CMS",
    "E-commerce",
    "Framework",
    "JavaScript library",
    "UI framework",
    "Analytics",
    "Marketing",
    "Support",
    "Payments",
    "Security",
    "SEO",
    "Page builder",
    "CDN / infrastructure",
  ];

  const groups = categoryOrder
    .map((category) => ({
      category,
      items: items.filter((item) => item.category === category),
    }))
    .filter((group) => group.items.length > 0);

  return {
    items,
    groups,
    count: items.length,
    generator: generatorNode ? generatorNode.getAttribute("content") : "",
  };
}

/* ---------------------------------------------------------------------------
 * Schema graph + validation
 * ------------------------------------------------------------------------ */

const SCHEMA_RULES = {
  Article: {
    required: ["headline", "image", "datePublished", "author"],
    recommended: ["dateModified", "publisher", "mainEntityOfPage", "description"],
  },
  NewsArticle: {
    required: ["headline", "image", "datePublished", "author"],
    recommended: ["dateModified", "publisher", "mainEntityOfPage"],
  },
  BlogPosting: {
    required: ["headline", "image", "datePublished", "author"],
    recommended: ["dateModified", "publisher", "mainEntityOfPage", "description"],
  },
  Product: {
    required: ["name", "image"],
    anyOf: [["offers", "review", "aggregateRating"]],
    recommended: ["description", "brand", "sku", "gtin", "mpn"],
  },
  Offer: {
    required: ["price", "priceCurrency"],
    recommended: ["availability", "url", "priceValidUntil"],
  },
  FAQPage: { required: ["mainEntity"], recommended: [] },
  Question: { required: ["name", "acceptedAnswer"], recommended: [] },
  BreadcrumbList: { required: ["itemListElement"], recommended: [] },
  Organization: {
    required: ["name", "url"],
    recommended: ["logo", "sameAs", "contactPoint", "description"],
  },
  LocalBusiness: {
    required: ["name", "address", "telephone"],
    recommended: ["openingHoursSpecification", "geo", "priceRange", "url", "image"],
  },
  Person: {
    required: ["name"],
    recommended: ["url", "jobTitle", "sameAs", "image"],
  },
  WebSite: {
    required: ["url", "name"],
    recommended: ["potentialAction", "description"],
  },
  WebPage: {
    required: ["name"],
    recommended: ["url", "description", "isPartOf", "inLanguage"],
  },
  Event: {
    required: ["name", "startDate", "location"],
    recommended: ["endDate", "image", "offers", "description", "performer"],
  },
  Recipe: {
    required: ["name", "image", "recipeIngredient", "recipeInstructions"],
    recommended: ["author", "datePublished", "nutrition", "prepTime", "cookTime"],
  },
  VideoObject: {
    required: ["name", "thumbnailUrl", "uploadDate"],
    recommended: ["description", "duration", "contentUrl", "embedUrl"],
  },
  ItemList: { required: ["itemListElement"], recommended: [] },
  HowTo: {
    required: ["name", "step"],
    recommended: ["image", "totalTime", "supply", "tool"],
  },
  Course: {
    required: ["name", "description"],
    recommended: ["provider", "offers", "hasCourseInstance"],
  },
  JobPosting: {
    required: ["title", "description", "datePosted", "hiringOrganization", "jobLocation"],
    recommended: ["validThrough", "employmentType", "baseSalary"],
  },
  Review: {
    required: ["itemReviewed", "reviewRating", "author"],
    recommended: ["reviewBody", "datePublished"],
  },
  AggregateRating: {
    required: ["ratingValue", "reviewCount"],
    recommended: ["bestRating", "worstRating"],
  },
};

function buildSchemaGraph(structuredData) {
  const roots = [];
  let invalid = 0;

  (structuredData || []).forEach((entry) => {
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
        : Array.isArray(entry.data["@graph"])
        ? entry.data["@graph"]
        : [entry.data];

      blocks.forEach((block) => {
        const entity = describeSchemaEntity(block);
        if (!entity) return;
        roots.push({ implementation: "JSON-LD", ...entity });
      });
      return;
    }

    (entry.implementations || []).forEach((implementation) => {
      const rawType = implementation.vocabulary || implementation.type || "Thing";
      const types =
        Array.isArray(implementation.types) && implementation.types.length > 0
          ? implementation.types
          : [shortSchemaType(rawType) || "Thing"];
      const props = Object.keys(implementation.properties || {}).map((key) => {
        const value = implementation.properties[key];
        return { key, value: { kind: "text", text: String(value || "") } };
      });
      const entity = { types, props };
      roots.push({
        implementation: entry.type === "microdata" ? "Microdata" : "RDFa",
        types,
        props,
        findings: validateSchemaEntity(entity),
      });
    });
  });

  roots.forEach((root) => {
    if (!root.findings) root.findings = validateSchemaEntity(root);
  });

  const typeMap = new Map();
  roots.forEach((root) => {
    (root.types || []).forEach((type) => {
      if (!type || type === "Invalid JSON-LD") return;
      typeMap.set(type, (typeMap.get(type) || 0) + 1);
    });
  });

  const typeCounts = Array.from(typeMap.entries())
    .map(([type, count]) => ({ type, count }))
    .sort((a, b) => b.count - a.count || a.type.localeCompare(b.type));

  const findings = roots.flatMap((root) => root.findings || []);
  const errors = findings.filter((finding) => finding.level === "error").length;
  const warnings = findings.filter((finding) => finding.level === "warning").length;

  return {
    roots,
    typeCounts,
    entityCount: roots.length,
    invalidCount: invalid,
    findings: { errors, warnings, total: findings.length },
    hasSchema: roots.length > 0,
  };
}

function describeSchemaEntity(node) {
  if (!node || typeof node !== "object" || Array.isArray(node)) return null;

  const rawType = node["@type"];
  const types = Array.isArray(rawType)
    ? rawType.map((type) => shortSchemaType(type))
    : rawType
    ? [shortSchemaType(rawType)]
    : ["Thing"];

  const props = [];
  Object.keys(node).forEach((key) => {
    if (key === "@context" || key === "@type") return;
    props.push({
      key: key.replace(/^@/, ""),
      value: describeSchemaValue(node[key], 0),
    });
  });

  return { types, props };
}

function describeSchemaValue(value, depth) {
  if (value === null || value === undefined) return { kind: "empty", text: "" };
  if (depth > 3) return { kind: "text", text: "…" };

  if (Array.isArray(value)) {
    return {
      kind: "array",
      items: value.slice(0, 40).map((item) => describeSchemaValue(item, depth + 1)),
      truncated: value.length > 40,
    };
  }

  if (typeof value === "object") {
    const keys = Object.keys(value);
    if (keys.length === 1 && keys[0] === "@id") {
      return { kind: "ref", text: String(value["@id"]) };
    }
    const nested = describeSchemaEntity(value);
    if (!nested) return { kind: "text", text: "" };
    return { kind: "entity", node: nested, valueType: nested.types.join(", ") };
  }

  if (typeof value === "boolean") return { kind: "bool", text: value ? "true" : "false" };
  if (typeof value === "number") return { kind: "number", text: String(value) };

  const text = String(value);
  return { kind: /^https?:\/\//i.test(text) ? "url" : "text", text };
}

function validateSchemaEntity(entity) {
  const types = (entity && entity.types) || [];
  const keys = new Set(((entity && entity.props) || []).map((prop) => prop.key));
  const findings = [];
  const seen = new Set();

  const add = (level, message) => {
    if (seen.has(message)) return;
    seen.add(message);
    findings.push({ level, message });
  };

  types.forEach((type) => {
    const rule = SCHEMA_RULES[type];
    if (!rule) return;

    (rule.required || []).forEach((key) => {
      if (!keys.has(key)) add("error", `Missing required “${key}” for ${type}.`);
    });

    (rule.anyOf || []).forEach((group) => {
      if (!group.some((key) => keys.has(key))) {
        add("error", `${type} needs at least one of: ${group.join(", ")}.`);
      }
    });

    (rule.recommended || []).forEach((key) => {
      if (!keys.has(key)) add("warning", `Recommended “${key}” is missing for ${type}.`);
    });
  });

  return findings;
}

/* ---------------------------------------------------------------------------
 * SERP position counter
 * Counts organic results on search engine result pages and highlights the
 * configured domains.
 * ------------------------------------------------------------------------ */

const SERP_STATE = {
  anchors: [],
  highlightedDomains: [],
};

function isSearchEngineHost(hostname) {
  const host = String(hostname || "").toLowerCase();
  return (
    /(^|\.)google\.[a-z.]+$/.test(host) ||
    /(^|\.)bing\.com$/.test(host) ||
    /(^|\.)duckduckgo\.com$/.test(host) ||
    /(^|\.)search\.yahoo\.com$/.test(host) ||
    /(^|\.)search\.brave\.com$/.test(host) ||
    /(^|\.)ecosia\.org$/.test(host) ||
    /(^|\.)startpage\.com$/.test(host) ||
    /(^|\.)yandex\.[a-z.]+$/.test(host)
  );
}

function isSerpPage() {
  if (!isSearchEngineHost(window.location.hostname)) return false;
  const host = window.location.hostname.toLowerCase();
  const params = new URLSearchParams(window.location.search);

  if (host.includes("google.")) {
    return params.has("q") && !params.has("tbm");
  }
  if (host.includes("bing.com")) {
    return params.has("q");
  }
  if (host.includes("duckduckgo.com")) {
    return params.has("q");
  }
  if (host.includes("search.yahoo.com") || host.includes("search.brave.com")) {
    return params.has("q");
  }
  return params.has("q") || params.has("query");
}

// Heading-based result detection works across engines and survives their
// frequent class-name churn.
function getSerpHeadingSelector() {
  const host = window.location.hostname.toLowerCase();
  if (host.includes("google.")) return "#search h3, #rso h3, #botstuff h3, #center_col h3";
  if (host.includes("bing.com")) return "#b_results h2, #b_results h3";
  if (host.includes("duckduckgo.com"))
    return "article[data-testid='result'] h2, [data-testid='result'] h2, article h2";
  if (host.includes("search.yahoo.com")) return "#web h3, .algo h3";
  if (host.includes("search.brave.com")) return "#results h2, #results h3, .snippet h2";
  return "#search h3, #rso h3, #results h2, #results h3, main h2, main h3";
}

function isSponsoredResult(element) {
  return Boolean(
    element.closest(
      "[data-text-ad], #tads, #bottomads, #tadsb, .commercial-unit-desktop-top, .commercial-unit-desktop-rhs, li.b_ad, [aria-label='Sponsored'], [data-ad]"
    )
  ) || /(^|\s)sponsored(\s|$)/i.test(
    (element.parentElement && element.parentElement.innerText || "").slice(0, 200)
  );
}

function collectSerpResults() {
  const headings = Array.from(
    document.querySelectorAll(getSerpHeadingSelector())
  );
  const seen = new Set();
  const results = [];
  const anchors = [];

  headings.forEach((heading) => {
    if (isSponsoredResult(heading)) return;

    const anchor = heading.querySelector("a[href]") || heading.closest("a[href]");
    if (!anchor || !anchor.href) return;

    let url;
    try {
      url = new URL(anchor.href, window.location.href);
    } catch {
      return;
    }
    if (!/^https?:$/.test(url.protocol)) return;
    if (isSearchEngineHost(url.hostname)) return;

    const key = `${url.hostname}${url.pathname}`;
    if (seen.has(key)) return;
    seen.add(key);

    const container =
      heading.closest(
        "div.g, div.MjjYud, li.b_algo, article, div[data-hveid], .snippet"
      ) || heading.parentElement;

    results.push({
      position: results.length + 1,
      title: (heading.innerText || heading.textContent || "").trim().substring(0, 300),
      url: url.href,
      domain: url.hostname.replace(/^www\./, ""),
      description: extractSerpSnippet(container, heading),
      featuredSnippet: Boolean(
        heading.closest("[data-feature-id], blockquote, .xpc, .hgKElc")
      ),
      isSponsored: false,
    });
    anchors.push(anchor);
  });

  SERP_STATE.anchors = anchors;
  return results;
}

function extractSerpSnippet(container, heading) {
  if (!container) return "";
  const titleText = (heading.textContent || "").trim();

  const candidates = Array.from(
    container.querySelectorAll("div[data-sncf], .VwiC3b, .IsZvec, p, span")
  )
    .map((node) => (node.innerText || "").trim())
    .filter(
      (text) =>
        text.length > 40 &&
        text !== titleText &&
        !/^https?:\/\//.test(text)
    );

  return (candidates[0] || "").substring(0, 300);
}

function applyDomainHighlight() {
  document.querySelectorAll("[data-seo-inspector-serp-hit]").forEach((node) => {
    node.removeAttribute("data-seo-inspector-serp-hit");
    node.style.removeProperty("outline");
    node.style.removeProperty("outline-offset");
    node.style.removeProperty("background-color");
  });

  if (SERP_STATE.highlightedDomains.length === 0) return;

  const wanted = SERP_STATE.highlightedDomains.map((domain) =>
    String(domain || "").toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "")
  );

  SERP_STATE.anchors.forEach((anchor) => {
    let host;
    try {
      host = new URL(anchor.href, window.location.href).hostname.replace(/^www\./, "");
    } catch {
      return;
    }
    if (!wanted.some((domain) => domain && host.endsWith(domain))) return;

    const container =
      anchor.closest("div.g, div.MjjYud, li.b_algo, article, .snippet") ||
      anchor.parentElement;
    if (!container) return;

    container.setAttribute("data-seo-inspector-serp-hit", "true");
    container.style.setProperty("outline", "2px solid #4285F4", "important");
    container.style.setProperty("outline-offset", "2px", "important");
    container.style.setProperty("background-color", "rgba(66, 133, 244, 0.08)", "important");
  });
}

function updateSerpCounter() {
  if (!isSerpPage()) {
    SERP_STATE.anchors = [];
    return null;
  }

  const results = collectSerpResults();
  const data = {
    engine: window.location.hostname.replace(/^www\./, ""),
    query: new URLSearchParams(window.location.search).get("q") || "",
    pageUrl: window.location.href,
    total: results.length,
    highlightedDomains: SERP_STATE.highlightedDomains,
    timestamp: new Date().toISOString(),
    results,
  };

  applyDomainHighlight();

  try {
    chrome.runtime.sendMessage({ type: "serp-data", data });
  } catch {
    // Extension context invalidated
  }

  return data;
}

/* ---------------------------------------------------------------------------
 * Messaging
 * ------------------------------------------------------------------------ */

function safeSend(message) {
  try {
    chrome.runtime.sendMessage(message);
  } catch {
    // The extension was reloaded; nothing to notify.
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.type) return;

  switch (message.type) {
    case "analyze-v2":
    case "initiate-analysis":
    case "get-analysis":
    case "rescan": {
      try {
        const data = analyzePage();
        if (message.options && message.options.content) {
          try {
            data.content = analyzeContent(message.options.content);
          } catch (error) {
            data.engineErrors.push({
              engine: "contentOptions",
              message: String((error && error.message) || error),
            });
          }
        }
        sendResponse({
          status: "ok",
          scriptVersion: CONTENT_SCRIPT_VERSION,
          data,
        });
      } catch (error) {
        sendResponse({
          status: "error",
          scriptVersion: CONTENT_SCRIPT_VERSION,
          error: String((error && error.message) || error),
        });
      }
      return true;
    }

    case "serp-count": {
      sendResponse({ status: "ok", data: updateSerpCounter() });
      return true;
    }

    case "toggle-serp": {
      chrome.storage.local.set({ serpEnabled: message.enabled !== false });
      if (message.enabled === false) {
        SERP_STATE.anchors = [];
        SERP_STATE.highlightedDomains = [];
        applyDomainHighlight();
      } else {
        updateSerpCounter();
      }
      sendResponse({ status: "ok" });
      return true;
    }

    case "set-highlight-domains": {
      SERP_STATE.highlightedDomains = Array.isArray(message.domains)
        ? message.domains
        : [];
      applyDomainHighlight();
      sendResponse({ status: "ok" });
      return true;
    }

    case "highlight-element": {
      highlightElementBySelector(message.selector, Boolean(message.reveal));
      sendResponse({ status: "ok" });
      return true;
    }

    case "export-csv": {
      chrome.storage.local.get(["serpData"], (result) => {
        sendResponse({ csv: buildSerpCsv(result.serpData) });
      });
      return true;
    }

    case "get-serp-data":
    case "get-heading-data":
    case "get-hidden-data":
    case "get-schema-data":
    case "get-link-data":
    case "get-image-data":
    case "get-technical-data":
    case "get-content-data": {
      const key = message.type
        .replace(/^get-/, "")
        .replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())
        .replace("data", "Data");
      chrome.storage.local.get([key], (result) => {
        sendResponse({ type: message.type, data: result[key] });
      });
      return true;
    }
  }
});

function buildSerpCsv(data) {
  if (!data || !Array.isArray(data.results) || data.results.length === 0) {
    return "No data available";
  }

  const header = "Rank,Position,Title,URL,Description,Domain,Featured Snippet";
  const rows = data.results.map((result, index) =>
    [
      index + 1,
      result.position || index + 1,
      escapeCsv(result.title),
      escapeCsv(result.url),
      escapeCsv(result.description),
      escapeCsv(result.domain),
      result.featuredSnippet ? "Yes" : "No",
    ].join(",")
  );

  return [header, ...rows].join("\n");
}

function highlightElementBySelector(selector, reveal) {
  if (!selector) return;
  let element = null;
  try {
    element = document.querySelector(selector);
  } catch {
    element = null;
  }
  if (!element) return;

  element.classList.add("seo-inspector-highlight");

  // A hidden link cannot be seen, so it cannot be "located" — reveal the
  // ancestors that hide it before scrolling.
  if (reveal) {
    let node = element;
    while (node && node.nodeType === 1) {
      const style = window.getComputedStyle(node);
      if (style.display === "none") node.style.setProperty("display", "block", "important");
      if (style.visibility === "hidden") node.style.setProperty("visibility", "visible", "important");
      if (parseFloat(style.opacity) === 0) node.style.setProperty("opacity", "1", "important");
      node = node.parentElement;
    }
  }

  element.scrollIntoView({ behavior: "smooth", block: "center" });
  window.setTimeout(() => {
    element.classList.remove("seo-inspector-highlight");
  }, 3000);
}

/* ---------------------------------------------------------------------------
 * Boot
 * ------------------------------------------------------------------------ */

function startAnalysis() {
  initPerformanceObservers();
  try {
    analyzePage();
  } catch (error) {
    console.warn("[SEO Inspector Pro] Analysis failed:", error);
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", startAnalysis, { once: true });
} else {
  startAnalysis();
}

// Initialise the SERP counter settings and state
try {
  chrome.storage.local.get(["serpEnabled", "highlightDomain"], (settings) => {
    if (settings.serpEnabled === false) return;

    SERP_STATE.highlightedDomains = settings.highlightDomain
      ? [settings.highlightDomain]
      : [];

    if (!isSerpPage()) return;

    updateSerpCounter();

    // Search engines render results progressively, so recount on DOM
    // changes (debounced) instead of relying on fixed delays only.
    const refreshSerp = debounce(() => {
      if (isSerpPage()) updateSerpCounter();
    }, 1200);

    const observer = new MutationObserver(refreshSerp);
    observer.observe(document.body, { childList: true, subtree: true });

    [2000, 5000].forEach((delay) => {
      window.setTimeout(() => {
        if (isSerpPage()) updateSerpCounter();
      }, delay);
    });
  });
} catch (error) {
  // Extension context was invalidated (e.g. the extension was reloaded)
}

// Escape function
function escapeCsv(value) {
  if (value === undefined || value === null) return "";
  let text = String(value);
  if (text.includes(",") || text.includes('"') || text.includes("\n")) {
    text = '"' + text.replace(/"/g, '""') + '"';
  }
  return text;
}

})();
