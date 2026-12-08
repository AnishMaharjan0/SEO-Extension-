/**
 * Export Utilities for SEO Inspector Pro
 * Handles CSV, TSV, and JSON export of all analysis data
 */

/**
 * Export SERP data as CSV
 * @param {Array} results - Array of SERP result objects
 * @returns {string} CSV formatted string
 */
function exportSerpCsv(results) {
  if (!results || !Array.isArray(results) || results.length === 0) {
    return "No SERP data available";
  }

  // Define headers - excluding sponsored, ads, PAA, AI Overviews, shopping, maps
  const headers = [
    "Rank",
    "Position",
    "Title",
    "URL",
    "Display URL",
    "Description",
    "Domain",
    "Featured Snippet",
    "SERP Feature Type",
  ];

  let csv = headers.join(",") + "\n";

  results.forEach((result, index) => {
    // Skip non-organic results
    if (result.isSponsored || result.isAd || result.isPaa || result.isAIO || result.isShopping || result.isMapPack) {
      return; // Skip this result
    }

    const rank = index + 1;
    const position = result.position || index + 1;
    const title = escapeCsv(result.title || "");
    const url = escapeCsv(result.url || "");
    const displayUrl = extractDisplayUrl(result.url || "");
    const description = escapeCsv(result.description || "");
    const domain = escapeCsv(result.domain || "");
    const featuredSnippet = result.featuredSnippet !== undefined
      ? result.featuredSnippet ? "Yes" : "No"
      : "No";
    const serpFeatureType = result.serpFeatureType || "organic";

    csv += `${rank},${position},${title},${url},${displayUrl},${description},${domain},${featuredSnippet},${serpFeatureType}\n`;
  });

  return csv;
}

/**
 * Export SERP data as TSV
 * @param {Array} results - Array of SERP result objects
 * @returns {string} TSV formatted string
 */
function exportSerpTsv(results) {
  if (!results || !Array.isArray(results) || results.length === 0) {
    return "No SERP data available";
  }

  const headers = [
    "Rank",
    "Position",
    "Title",
    "URL",
    "Display URL",
    "Description",
    "Domain",
    "Featured Snippet",
    "SERP Feature Type",
  ];

  let tsv = headers.join("\t") + "\n";

  results.forEach((result, index) => {
    if (result.isSponsored || result.isAd || result.isPaa || result.isAIO || result.isShopping || result.isMapPack) {
      return;
    }

    const rank = index + 1;
    const position = result.position || index + 1;
    const title = escapeTsv(result.title || "");
    const url = escapeTsv(result.url || "");
    const displayUrl = escapeTsv(extractDisplayUrl(result.url || ""));
    const description = escapeTsv(result.description || "");
    const domain = escapeTsv(result.domain || "");
    const featuredSnippet = result.featuredSnippet !== undefined
      ? result.featuredSnippet ? "Yes" : "No"
      : "No";
    const serpFeatureType = result.serpFeatureType || "organic";

    tsv += `${rank}\t${position}\t${title}\t${url}\t${displayUrl}\t${description}\t${domain}\t${featuredSnippet}\t${serpFeatureType}\n`;
  });

  return tsv;
}

/**
 * Export SERP data as JSON
 * @param {Array} results - Array of SERP result objects
 * @param {Object} options - Export options
 * @returns {string} JSON formatted string
 */
function exportSerpJson(results, options = {}) {
  if (!results || !Array.isArray(results) || results.length === 0) {
    return JSON.stringify({ error: "No SERP data available" }, null, 2);
  }

  // Filter options
  const filter = options.filter || "organic"; // organic, all
  const includeFeatures = options.includeFeatures || false;

  let filteredResults = [];

  if (filter === "all") {
    filteredResults = results;
  } else {
    // Filter out sponsored, ads, PAA, AI Overviews, shopping, map packs
    filteredResults = results.filter(
      (result) =>
        !result.isSponsored &&
        !result.isAd &&
        !result.isPaa &&
        !result.isAIO &&
        !result.isShopping &&
        !result.isMapPack
    );
  }

  // Format for export
  const exportData = filteredResults.map((result, index) => ({
    rank: index + 1,
    position: result.position || index + 1,
    title: result.title || "",
    url: result.url || "",
    displayUrl: extractDisplayUrl(result.url || ""),
    description: result.description || "",
    domain: result.domain || "",
    featuredSnippet: result.featuredSnippet,
    serpFeatureType: result.serpFeatureType || "organic",
    html: result.html || false,
    amp: result.amp || false,
    datePublished: result.datePublished,
    author: result.author,
  }));

  return JSON.stringify(
    {
      metadata: {
        totalResults: results.length,
        filteredResults: filteredResults.length,
        exportDate: new Date().toISOString(),
        filter: filter,
      },
      results: exportData,
    },
    null,
    2
  );
}

/**
 * Export heading structure as various formats
 * @param {Array} headings - Array of heading objects
 * @param {Object} options - Extraction options
 * @param {string} format - Output format: "plain", "markdown", "tsv", "csv", "json"
 * @returns {string} Formatted export string
 */
function exportHeadings(headings, options = {}, format = "plain") {
  if (!headings || !Array.isArray(headings) || headings.length === 0) {
    return `No heading data available (format: ${format})`;
  }

  // Apply filtering options
  const visibleOnly = options.visibleOnly || false;
  const hiddenOnly = options.hiddenOnly || false;
  const h1Only = options.h1Only || false;
  const h2Only = options.h2Only || false;
  const selectedLevels = options.selectedLevels || []; // e.g., [1, 2, 3]
  const withVisibility = options.withVisibility || false;
  const withSourceLocation = options.withSourceLocation || false;
  const withCssSelectors = options.withCssSelectors || false;

  let filteredHeadings = [];

  headings.forEach((heading) => {
    // Filter by visibility
    if (visibleOnly && heading.visibility !== "visible") return;
    if (hiddenOnly && heading.visibility !== "hidden") return;

    // Filter by H1/H2 only
    if (h1Only && heading.level !== 1) return;
    if (h2Only && heading.level !== 2) return;

    // Filter by selected levels
    if (selectedLevels.length > 0 && !selectedLevels.includes(heading.level))
      return;

    filteredHeadings.push(heading);
  });

  switch (format) {
    case "plain":
      return exportHeadingsPlain(filteredHeadings);

    case "markdown":
      return exportHeadingsMarkdown(filteredHeadings);

    case "tsv":
      return exportHeadingsTsv(filteredHeadings);

    case "csv":
      return exportHeadingsCsv(filteredHeadings);

    case "json":
      return exportHeadingsJson(filteredHeadings);

    default:
      return exportHeadingsPlain(filteredHeadings);
  }
}

/**
 * Export headings as plain text
 */
function exportHeadingsPlain(headings) {
  let text = "";
  headings.forEach((heading) => {
    const prefix = withVisibility
      ? `[${heading.visibility}] `
      : "";
    const source = withSourceLocation
      ? `(${heading.selector})`
      : "";
    const duplicate = heading.isDuplicate ? " (Duplicate)" : "";

    text += `${prefix}H${heading.level}: ${heading.text}${source}${duplicate}\n`;
  });
  return text;
}

/**
 * Export headings as Markdown
 */
function exportHeadingsMarkdown(headings) {
  let text = "# Heading Structure\n\n";
  text += `| Level | Text | ID | Selector | Visible | Duplicate |\n`;
  text += `|-------|------|----|----------|---------|-----------|\n`;

  headings.forEach((heading) => {
    const visible = heading.visibility === "visible" ? "✓" : "✗";
    const duplicate = heading.isDuplicate ? "Yes" : "No";
    const id = heading.id || "—";
    const selector = heading.selector || "—";

    text += `| H${heading.level} | ${heading.text
      .replace(/\|/g, "·")
      .substring(0, 30)} | ${id} | ${selector} | ${visible} | ${duplicate} |\n`;
  });

  return text;
}

/**
 * Export headings as TSV
 */
function exportHeadingsTsv(headings) {
  let tsv = "Level\tText\tCharacters\tID\tSelector\tVisibility\tDuplicate\n";

  headings.forEach((heading) => {
    const text = heading.text.replace(/\t/g, "·").replace(/\n/g, " ");
    const chars = heading.chars || 0;
    const id = heading.id || "";
    const selector = heading.selector || "";
    const visible =
      heading.visibility === "visible" ? "visible" : heading.visibility || "unknown";
    const duplicate = heading.isDuplicate ? "Yes" : "No";

    tsv += `${heading.level}\t${text}\t${chars}\t${id}\t${selector}\t${visible}\t${duplicate}\n`;
  });

  return tsv;
}

/**
 * Export headings as CSV
 */
function exportHeadingsCsv(headings) {
  let csv = "Level,Text,Characters,ID,Selector,Visibility,Duplicate\n";

  headings.forEach((heading) => {
    const text = heading.text.replace(/"/g, '""').replace(/\t/g, "·");
    const chars = heading.chars || 0;
    const id = heading.id || "";
    const selector = heading.selector || "";
    const visible =
      heading.visibility === "visible" ? "visible" : heading.visibility || "unknown";
    const duplicate = heading.isDuplicate ? "Yes" : "No";

    csv += `${heading.level},"${text}",${chars},${id},"${selector}",${visible},${duplicate}\n`;
  });

  return csv;
}

/**
 * Export headings as JSON
 */
function exportHeadingsJson(headings) {
  if (!headings || headings.length === 0) {
    return JSON.stringify({ error: "No heading data available" }, null, 2);
  }

  const data = headings.map((heading) => ({
    level: heading.level,
    text: heading.text,
    characters: heading.chars,
    id: heading.id,
    selector: heading.selector,
    visibility: heading.visibility,
    isDuplicate: heading.isDuplicate,
    inMainContent: heading.inMainContent,
  }));

  return JSON.stringify(data, null, 2);
}

/**
 * Export hidden elements detection results
 * @param {Array} elements - Array of hidden element objects
 * @param {Object} options - Export options
 * @param {string} format - Output format
 * @returns {string} Formatted export string
 */
function exportHiddenElements(elements, options = {}, format = "plain") {
  if (!elements || !Array.isArray(elements) || elements.length === 0) {
    return `No hidden elements detected (format: ${format})`;
  }

  const withReason = options.withReason || false;
  const withParent = options.withParent || false;
  const withSelector = options.withSelector || false;
  const withAttributes = options.withAttributes || false;

  switch (format) {
    case "plain":
      return exportHiddenElementsPlain(elements, withReason, withParent, withSelector, withAttributes);

    case "csv":
      return exportHiddenElementsCsv(elements, withReason, withParent, withSelector, withAttributes);

    case "json":
      return exportHiddenElementsJson(elements, withReason, withParent, withSelector, withAttributes);

    default:
      return exportHiddenElementsPlain(elements, withReason, withParent, withSelector, withAttributes);
  }
}

/**
 * Export hidden elements as plain text
 */
function exportHiddenElementsPlain(elements, withReason, withParent, withSelector, withAttributes) {
  let text = "Hidden Element Detection Results\n";
  text += "=".repeat(50) + "\n\n";

  elements.forEach((element, index) => {
    const type = element.type || "unknown";
    const textContent = element.text || "";
    const visibility = element.visibility || "unknown";
    const reason = withReason ? `Reason: ${element.reason || "N/A"}\n` : "";
    const parent = withParent && element.parentContainer
      ? `Parent: ${element.parentContainer}\n`
      : "";
    const selector = withSelector && element.cssSelector
      ? `Selector: ${element.cssSelector}\n`
      : "";
    const attrs = withAttributes && element.attributes
      ? `Attributes: ${JSON.stringify(element.attributes)}\n`
      : "";

    text += `${index + 1}. Element Type: ${type}\n`;
    text += `   Text: ${textContent}\n`;
    text += `   Visibility Status: ${visibility}\n`;
    text += reason;
    text += parent;
    text += selector;
    text += attrs;
    text += "\n---\n";
  });

  return text;
}

/**
 * Export hidden elements as CSV
 */
function exportHiddenElementsCsv(elements, withReason, withParent, withSelector, withAttributes) {
  let csv = "Rank,Element Type,Text,Visibility,Reason,Parent Container,CSS Selector,Attributes\n";

  elements.forEach((element, index) => {
    const type = element.type || "unknown";
    const textContent = element.text ? `"${element.text.replace(/"/g, '""')}"` : '""';
    const visibility = element.visibility || "unknown";
    const reason = withReason ? `"${element.reason || ""}"` : '""';
    const parent = withParent && element.parentContainer
      ? `"${element.parentContainer}"`
      : '""';
    const selector = withSelector && element.cssSelector
      ? `"${element.cssSelector}"`
      : "\"\"";
    const attrs = withAttributes && element.attributes
      ? `"${JSON.stringify(element.attributes).replace(/"/g, '""')}"`
      : "\"{}\"";

    csv += `${index + 1},${type},${textContent},${visibility},${reason},${parent},${selector},${attrs}\n`;
  });

  return csv;
}

/**
 * Export hidden elements as JSON
 */
function exportHiddenElementsJson(elements, withReason, withParent, withSelector, withAttributes) {
  if (!elements || elements.length === 0) {
    return JSON.stringify({ error: "No hidden elements detected" }, null, 2);
  }

  const data = elements.map((element, index) => {
    const item = {
      rank: index + 1,
      type: element.type,
      text: element.text,
      visibility: element.visibility,
    };

    if (withReason) item.reason = element.reason;
    if (withParent && element.parentContainer) item.parentContainer = element.parentContainer;
    if (withSelector && element.cssSelector) item.cssSelector = element.cssSelector;
    if (withAttributes && element.attributes) item.attributes = element.attributes;

    return item;
  });

  return JSON.stringify(data, null, 2);
}

/**
 * Export link analysis data
 * @param {Array} links - Array of link objects
 * @param {Object} options - Export options
 * @param {string} format - Output format
 * @returns {string} Formatted export string
 */
function exportLinks(links, options = {}, format = "plain") {
  if (!links || !Array.isArray(links) || links.length === 0) {
    return "No link data available";
  }

  const includeInternal = options.includeInternal !== false;
  const includeExternal = options.includeExternal !== false;
  const includeNofollow = options.includeNofollow || false;
  const includeSponsored = options.includeSponsored || false;
  const includeUgc = options.includeUgc || false;
  const includeHidden = options.includeHidden || false;
  const includeImageLinks = options.includeImageLinks || false;
  const includeBroken = options.includeBroken || false;

  // Filter links
  let filteredLinks = links.filter((link) => {
    // Skip hidden links if not included
    if (!includeHidden && link.isHidden) return false;

    // Skip image links if not included
    if (!includeImageLinks && link.linkType === "image") return false;

    // Skip sponsored links if not included
    if (!includeSponsored && link.relAttributes.includes("sponsored")) return false;

    // Skip UGC links if not included
    if (!includeUgc && link.relAttributes.includes("ugc")) return false;

    // Skip nofollow links if not included
    if (!includeNofollow && link.relAttributes.includes("nofollow")) return false;

    return true;
  });

  // Skip broken links if not included
  if (!includeBroken) {
    filteredLinks = filteredLinks.filter((link) => !link.isBroken);
  }

  switch (format) {
    case "plain":
      return exportLinksPlain(filteredLinks);

    case "tsv":
      return exportLinksTsv(filteredLinks);

    case "csv":
      return exportLinksCsv(filteredLinks);

    case "json":
      return exportLinksJson(filteredLinks);

    default:
      return exportLinksPlain(filteredLinks);
  }
}

/**
 * Export links as plain text
 */
function exportLinksPlain(links) {
  let text = "Link Analysis Results\n";
  text += "=".repeat(50) + "\n\n";

  links.forEach((link, index) => {
    const anchor = link.anchorText || "(no anchor text)";
    const destination = link.destinationUrl || "";
    const rel = link.relAttributes.join(" ") || "";
    const visibility = link.isVisible ? "visible" : "hidden";
    const isInternal = link.isInternal ? "Internal" : "External";
    const linkType = link.linkType || "anchor";

    text += `${index + 1}. ${linkType}: ${anchor}\n`;
    text += `   URL: ${destination}\n`;
    text += `   Type: ${isInternal} | Rel: ${rel}\n`;
    text += `   Visibility: ${visibility}\n`;
    text += `\n`;
  });

  return text;
}

/**
 * Export links as TSV
 */
function exportLinksTsv(links) {
  let tsv = "Anchor Text\tDestination URL\tRel Attributes\tInternal/External\tVisibility\tLink Type\n";

  links.forEach((link) => {
    const anchor = link.anchorText.replace(/\t/g, "·").replace(/\n/g, " ");
    const destination = link.destinationUrl || "";
    const rel = link.relAttributes.join(" ") || "";
    const internalExternal = link.isInternal ? "Internal" : "External";
    const visibility = link.isVisible ? "visible" : "hidden";
    const linkType = link.linkType || "anchor";

    tsv += `${anchor}\t${destination}\t${rel}\t${internalExternal}\t${visibility}\t${linkType}\n`;
  });

  return tsv;
}

/**
 * Export links as CSV
 */
function exportLinksCsv(links) {
  let csv = "Anchor Text,Destination URL,Rel Attributes,Internal/External,Visibility,Link Type,Is Broken\n";

  links.forEach((link) => {
    const anchor = link.anchorText.replace(/"/g, '""').replace(/\t/g, "·");
    const destination = link.destinationUrl.replace(/"/g, '""');
    const rel = link.relAttributes.join(" ") || "";
    const internalExternal = link.isInternal ? "Internal" : "External";
    const visibility = link.isVisible ? "visible" : "hidden";
    const isBroken = link.isBroken ? "Yes" : "No";
    const linkType = link.linkType || "anchor";

    csv += `"${anchor}",${destination},${rel},${internalExternal},${visibility},${linkType},${isBroken}\n`;
  });

  return csv;
}

/**
 * Export links as JSON
 */
function exportLinksJson(links) {
  if (!links || links.length === 0) {
    return JSON.stringify({ error: "No link data available" }, null, 2);
  }

  const data = links.map((link) => ({
    anchorText: link.anchorText || "",
    destinationUrl: link.destinationUrl || "",
    originalHref: link.originalHref || "",
    isInternal: link.isInternal,
    relAttributes: link.relAttributes,
    isVisible: link.isVisible,
    cssSelector: link.cssSelector || "",
    target: link.target || "",
    isHidden: link.isHidden,
    isEmptyHref: link.isEmptyHref,
    linkType: link.linkType,
    location: link.location,
    isBroken: link.isBroken,
  }));

  return JSON.stringify(data, null, 2);
}

/**
 * Export image analysis data
 * @param {Array} images - Array of image objects
 * @param {Object} options - Export options
 * @param {string} format - Output format
 * @returns {string} Formatted export string
 */
function exportImages(images, options = {}, format = "plain") {
  if (!images || !Array.isArray(images) || images.length === 0) {
    return "No image data available";
  }

  const visibleOnly = options.visibleOnly || false;
  const lazyOnly = options.lazyOnly || false;
  const missingAlt = options.missingAlt || false;

  // Filter images
  let filteredImages = images.filter((image) => {
    if (visibleOnly && !image.isVisible) return false;
    if (lazyOnly && !image.lazyLoading) return false;
    if (missingAlt && !image.altEmpty) return false;
    return true;
  });

  switch (format) {
    case "plain":
      return exportImagesPlain(filteredImages);

    case "tsv":
      return exportImagesTsv(filteredImages);

    case "csv":
      return exportImagesCsv(filteredImages);

    case "json":
      return exportImagesJson(filteredImages);

    default:
      return exportImagesPlain(filteredImages);
  }
}

/**
 * Export images as plain text
 */
function exportImagesPlain(images) {
  let text = "Image SEO Analysis\n";
  text += "=".repeat(50) + "\n\n";

  images.forEach((image, index) => {
    const source = image.sourceUrl || "unknown";
    const alt = image.altAttribute || "(no ALT)";
    const title = image.titleAttribute || "";
    const format = image.imageFormat || "unknown";
    const width = image.renderedWidth || image.naturalWidth || 0;
    const height = image.renderedHeight || image.naturalHeight || 0;
    const lazy = image.lazyLoading ? "Lazy-loaded" : "Eager";
    const missingAlt = image.altMissing ? "Missing ALT" : "";
    const visible = image.isVisible ? "Visible" : "Hidden";

    text += `${index + 1}. Source: ${source}\n`;
    text += `   ALT: ${alt} ${missingAlt}\n`;
    text += `   Title: ${title}\n`;
    text += `   Format: ${format} | Dimensions: ${width}x${height}\n`;
    text += `   Loading: ${lazy} | Visible: ${visible}\n`;
    text += `\n`;
  });

  return text;
}

/**
 * Export images as TSV
 */
function exportImagesTsv(images) {
  let tsv = "Source URL\tFilename\tALT\tTitle\tFormat\tDimensions\tLazy Loading\tVisible\n";

  images.forEach((image) => {
    const source = image.sourceUrl || "";
    const filename = image.filename || "unknown";
    const alt = image.altAttribute || "";
    const title = image.titleAttribute || "";
    const format = image.imageFormat || "unknown";
    const dims = `${image.renderedWidth || 0}x${image.renderedHeight || 0}`;
    const lazy = image.lazyLoading ? "Yes" : "No";
    const visible = image.isVisible ? "Yes" : "No";

    tsv += `${source}\t${filename}\t${alt}\t${title}\t${format}\t${dims}\t${lazy}\t${visible}\n`;
  });

  return tsv;
}

/**
 * Export images as CSV
 */
function exportImagesCsv(images) {
  let csv = "Source URL,Filename,ALT,Title,Format,Dimensions,Lazy Loading,Visible,Missing ALT,File Size\n";

  images.forEach((image) => {
    const source = image.sourceUrl || "";
    const filename = image.filename || "unknown";
    const alt = image.altAttribute || "";
    const title = image.titleAttribute || "";
    const format = image.imageFormat || "unknown";
    const dims = `${image.renderedWidth || 0}x${image.renderedHeight || 0}`;
    const lazy = image.lazyLoading ? "Yes" : "No";
    const visible = image.isVisible ? "Yes" : "No";
    const missingAlt = image.altMissing ? "Yes" : "No";
    const fileSize = image.fileSize || "unknown";

    csv += `"${source}",${filename},${alt},${title},${format},${dims},${lazy},${visible},${missingAlt},${fileSize}\n`;
  });

  return csv;
}

/**
 * Export images as JSON
 */
function exportImagesJson(images) {
  if (!images || images.length === 0) {
    return JSON.stringify({ error: "No image data available" }, null, 2);
  }

  const data = images.map((image) => ({
    sourceUrl: image.sourceUrl || "",
    renderedSource: image.renderedSource || "",
    filename: image.filename || "",
    altAttribute: image.altAttribute || "",
    titleAttribute: image.titleAttribute || "",
    naturalWidth: image.naturalWidth || 0,
    naturalHeight: image.naturalHeight || 0,
    renderedWidth: image.renderedWidth || 0,
    renderedHeight: image.renderedHeight || 0,
    imageFormat: image.imageFormat || "unknown",
    fileSize: image.fileSize || null,
    lazyLoading: image.lazyLoading || false,
    srcset: image.srcset || "",
    isVisible: image.isVisible || false,
    parentLink: image.parentLink || "",
    altEmpty: image.altEmpty || false,
    altMissing: image.altMissing || false,
    visibility: image.visibility || "visible",
  }));

  return JSON.stringify(data, null, 2);
}

/**
 * Export content analysis data
 * @param {Object} contentData - Content analysis results
 * @param {Object} options - Export options
 * @param {string} format - Output format
 * @returns {string} Formatted export string
 */
function exportContent(contentData, options = {}, format = "plain") {
  if (!contentData) {
    return "No content data available";
  }

  const includeKeywords = options.includeKeywords || true;
  const includeNgrams = options.includeNgrams || true;
  const includeFreq = options.includeFreq || true;
  const excludeNav = options.excludeNav || true;
  const excludeFooter = options.excludeFooter || true;
  const excludeSidebar = options.excludeSidebar || true;

  switch (format) {
    case "plain":
      return exportContentPlain(contentData);

    case "tsv":
      return exportContentTsv(contentData);

    case "csv":
      return exportContentCsv(contentData);

    case "json":
      return exportContentJson(contentData);

    default:
      return exportContentPlain(contentData);
  }
}

/**
 * Export content as plain text
 */
function exportContentPlain(contentData) {
  let text = "Content & Semantic SEO Analysis\n";
  text += "=".repeat(50) + "\n\n";

  text += `Word Count: ${contentData.wordCount || 0}\n`;
  text += `Sentence Count: ${contentData.sentenceCount || 0}\n`;
  text += `Paragraph Count: ${contentData.paragraphCount || 0}\n\n`;

  if (includeFreq && contentData.topKeywords) {
    text += "Top Keywords (by frequency):\n";
    contentData.topKeywords.forEach((kw, i) => {
      text += `  ${i + 1}. ${kw.word}: ${kw.count} occurrences (${kw.density}% density)\n`;
    });
    text += "\n";
  }

  if (includeNgrams && contentData.bigrams) {
    text += "Top Bigrams:\n";
    contentData.bigrams.forEach((bg, i) => {
      text += `  ${i + 1}. "${bg[0]}" (${bg[1]} occurrences)\n`;
    });
    text += "\n";
  }

  if (includeNgrams && contentData.trigrams) {
    text += "Top Trigrams:\n";
    contentData.trigrams.forEach((tg, i) => {
      text += `  ${i + 1}. "${tg[0]}" (${tg[1]} occurrences)\n`;
    });
    text += "\n";
  }

  if (contentData.wordFrequency) {
    text += "Word Frequency Distribution:\n";
    // Show top 20
    const freqLimit = Math.min(contentData.wordFrequency.length, 20);
    for (let i = 0; i < freqLimit; i++) {
      const kw = contentData.wordFrequency[i];
      text += `  ${kw.word}: ${kw.count} times\n`;
    }
    text += "\n";
  }

  return text;
}

/**
 * Export content as TSV
 */
function exportContentTsv(contentData) {
  let tsv = "Metric\tValue\n";

  tsv += `Word Count\t${contentData.wordCount || 0}\n`;
  tsv += `Sentence Count\t${contentData.sentenceCount || 0}\n`;
  tsv += `Paragraph Count\t${contentData.paragraphCount || 0}\n`;

  if (contentData.topKeywords) {
    contentData.topKeywords.forEach((kw) => {
      const safeWord = kw.word.replace(/\t/g, "·");
      tsv += `Keyword\t${safeWord}\n`;
      tsv += `Count\t${kw.count}\n`;
      tsv += `Density\t${kw.density}%\n`;
    });
  }

  if (contentData.bigrams) {
    tsv += `\nTop Bigrams\n`;
    contentData.bigrams.forEach((bg) => {
      const safeBigram = bg[0].replace(/\t/g, "·");
      tsv += `${safeBigram}\t${bg[1]}\n`;
    });
  }

  if (contentData.trigrams) {
    tsv += `\nTop Trigrams\n`;
    contentData.trigrams.forEach((tg) => {
      const safeTrigram = tg[0].replace(/\t/g, "·");
      tsv += `${safeTrigram}\t${tg[1]}\n`;
    });
  }

  return tsv;
}

/**
 * Export content as CSV
 */
function exportContentCsv(contentData) {
  let csv = "Metric,Value\n";

  csv += `Word Count,${contentData.wordCount || 0}\n`;
  csv += `Sentence Count,${contentData.sentenceCount || 0}\n`;
  csv += `Paragraph Count,${contentData.paragraphCount || 0}\n`;

  if (contentData.topKeywords) {
    contentData.topKeywords.forEach((kw) => {
      const safeWord = kw.word.replace(/"/g, '""');
      csv += `Keyword,"${safeWord}",${kw.count},${kw.density}\n`;
    });
  }

  if (contentData.bigrams) {
    csv += `\nTop Bigrams\n`;
    contentData.bigrams.forEach((bg) => {
      const safeBigram = bg[0].replace(/"/g, '""');
      csv += `"${safeBigram}",${bg[1]}\n`;
    });
  }

  if (contentData.trigrams) {
    csv += `\nTop Trigrams\n`;
    contentData.trigrams.forEach((tg) => {
      const safeTrigram = tg[0].replace(/"/g, '""');
      csv += `"${safeTrigram}",${tg[1]}\n`;
    });
  }

  return csv;
}

/**
 * Export content as JSON
 */
function exportContentJson(contentData) {
  if (!contentData) {
    return JSON.stringify({ error: "No content data available" }, null, 2);
  }

  const data = {
    wordCount: contentData.wordCount || 0,
    sentenceCount: contentData.sentenceCount || 0,
    paragraphCount: contentData.paragraphCount || 0,
    topKeywords: contentData.topKeywords || [],
    bigrams: contentData.bigrams || [],
    trigrams: contentData.trigrams || [],
    wordFrequency: contentData.wordFrequency || [],
  };

  return JSON.stringify(data, null, 2);
}

/**
 * Export competitor comparison data
 * @param {Array} comparisons - Array of comparison objects
 * @param {Object} options - Export options
 * @param {string} format - Output format
 * @returns {string} Formatted export string
 */
function exportCompetitor(comparisons, options = {}, format = "plain") {
  if (!comparisons || !Array.isArray(comparisons) || comparisons.length === 0) {
    return "No competitor comparison data available";
  }

  switch (format) {
    case "plain":
      return exportCompetitorPlain(comparisons);

    case "tsv":
      return exportCompetitorTsv(comparisons);

    case "csv":
      return exportCompetitorCsv(comparisons);

    case "json":
      return exportCompetitorJson(comparisons);

    default:
      return exportCompetitorPlain(comparisons);
  }
}

/**
 * Export competitor comparison as plain text
 */
function exportCompetitorPlain(comparisons) {
  let text = "Competitor Comparison Analysis\n";
  text += "=".repeat(60) + "\n\n";

  comparisons.forEach((comp, index) => {
    text += `Competitor ${index + 1}: ${comp.domain || "Unknown"}\n`;
    text += `-`.repeat(40) + "\n";

    if (comp.metaTitle) {
      text += `  Meta Title: ${comp.metaTitle}\n`;
    }
    if (comp.metaDescription) {
      text += `  Meta Description: ${comp.metaDescription}\n`;
    }
    if (comp.h1Headings && comp.h1Headings.length > 0) {
      text += `  H1 Headings: ${comp.h1Headings.join(", ")}\n`;
    }
    if (comp.wordCount !== undefined) {
      text += `  Content Word Count: ${comp.wordCount}\n`;
    }
    if (comp.schemaTypes && comp.schemaTypes.length > 0) {
      text += `  Schema Types: ${comp.schemaTypes.join(", ")}\n`;
    }
    if (comp.keywordFrequencies && Object.keys(comp.keywordFrequencies).length > 0) {
      text += `  Top Keywords: ${Object.keys(comp.keywordFrequencies)
        .slice(0, 5)
        .join(", ")}\n`;
    }

    text += "\n";
  });

  return text;
}

/**
 * Export competitor comparison as TSV
 */
function exportCompetitorTsv(comparisons) {
  let tsv = "Competitor\tMeta Title\tMeta Description\tH1 Count\tWord Count\tSchema Types\n";

  comparisons.forEach((comp) => {
    const competitorDomain = comp.domain || "Unknown";
    const metaTitle = comp.metaTitle ? comp.metaTitle.replace(/\t/g, "·") : "";
    const metaDesc = comp.metaDescription ? comp.metaDescription.replace(/\t/g, "·") : "";
    const h1Count = comp.h1Headings ? comp.h1Headings.length : 0;
    const wordCount = comp.wordCount || 0;
    const schemaTypes = comp.schemaTypes ? comp.schemaTypes.join(", ") : "";

    tsv += `${competitorDomain}\t${metaTitle}\t${metaDesc}\t${h1Count}\t${wordCount}\t${schemaTypes}\n`;
  });

  return tsv;
}

/**
 * Export competitor comparison as CSV
 */
function exportCompetitorCsv(comparisons) {
  let csv = "Competitor,Meta Title,Meta Description,H1 Count,Word Count,Schema Types\n";

  comparisons.forEach((comp) => {
    const competitorDomain = comp.domain || "Unknown";
    const metaTitle = comp.metaTitle ? `"${comp.metaTitle.replace(/"/g, '""')}"` : '""';
    const metaDesc = comp.metaDescription ? `"${comp.metaDescription.replace(/"/g, '""')}"` : "\"\"";
    const h1Count = comp.h1Headings ? comp.h1Headings.length : 0;
    const wordCount = comp.wordCount || 0;
    const schemaTypes = comp.schemaTypes ? comp.schemaTypes.join(" | ") : "";

    csv += `${competitorDomain},${metaTitle},${metaDesc},${h1Count},${wordCount},${schemaTypes}\n`;
  });

  return csv;
}

/**
 * Export competitor comparison as JSON
 */
function exportCompetitorJson(comparisons) {
  if (!comparisons || comparisons.length === 0) {
    return JSON.stringify({ error: "No competitor comparison data available" }, null, 2);
  }

  const data = comparisons.map((comp) => ({
    domain: comp.domain || "Unknown",
    metaTitle: comp.metaTitle || "",
    metaDescription: comp.metaDescription || "",
    h1Count: comp.h1Headings ? comp.h1Headings.length : 0,
    wordCount: comp.wordCount || 0,
    schemaTypes: comp.schemaTypes || [],
    keywordFrequencies: comp.keywordFrequencies || {},
    contentOverlap: comp.contentOverlap || 0,
  }));

  return JSON.stringify(data, null, 2);
}

/**
 * Generate a summary report combining multiple analysis types
 * @param {Object} allData - Combined analysis data
 * @param {Object} options - Report options
 * @returns {string} Summary report
 */
function generateSummaryReport(allData, options = {}) {
  const format = options.format || "plain";
  const includeSEO = options.includeSEO !== false;
  const includeContent = options.includeContent !== false;
  const includeTechnical = options.includeTechnical !== false;

  switch (format) {
    case "plain":
      return generateSummaryPlain(allData);

    case "tsv":
      return generateSummaryTsv(allData);

    case "csv":
      return generateSummaryCsv(allData);

    case "json":
      return generateSummaryJson(allData);

    default:
      return generateSummaryPlain(allData);
  }
}

/**
 * Generate plain text summary report
 */
function generateSummaryPlain(allData) {
  let text = "SEO Inspector Pro - Summary Report\n";
  text += "=".repeat(50) + "\n\n";

  if (allData.pageUrl) {
    text += `Page: ${allData.pageUrl}\n`;
    text += `Domain: ${allData.domain || "Unknown"}\n\n`;
  }

  // SEO Attributes
  if (includeSEO && allData.metaTitle) {
    text += "On-Page SEO:\n";
    text += `- Meta Title: ${allData.metaTitle}\n`;
    text += `- Meta Description: ${allData.metaDescription || "Not set"}\n`;
    if (allData.metaTitleChars !== undefined) {
      text += `- Title Length: ${allData.metaTitleChars} chars\n`;
    }
    if (allData.metaDescChars !== undefined) {
      text += `- Description Length: ${allData.metaDescChars} chars\n`;
    }
    text += "\n";
  }

  // Headings
  if (includeSEO && allData.totalHeadings !== undefined) {
    text += "Headings:\n";
    text += `- Total Headings: ${allData.totalHeadings}\n`;
    text += `- H1 Count: ${allData.h1Count || 0}\n`;
    text += `- H2 Count: ${allData.h2Count || 0}\n`;
    text += "\n";
  }

  // Links
  if (includeSEO && allData.links && allData.links.length > 0) {
    text += "Links:\n";
    text += `- Total Links: ${allData.links.length}\n`;
    const internalLinks = allData.links.filter((l) => l.isInternal).length;
    const externalLinks = allData.links.filter((l) => !l.isInternal).length;
    text += `- Internal Links: ${internalLinks}\n`;
    text += `- External Links: ${externalLinks}\n`;
    const nofollowLinks = allData.links.filter((l) => l.relAttributes.includes("nofollow")).length;
    text += `- Nofollow Links: ${nofollowLinks}\n`;
    text += "\n";
  }

  // Images
  if (includeSEO && allData.images && allData.images.length > 0) {
    text += "Images:\n";
    text += `- Total Images: ${allData.images.length}\n`;
    const imagesWithAlt = allData.images.filter((i) => i.altAttribute && i.altAttribute.trim()).length;
    text += `- Images with ALT: ${imagesWithAlt}\n`;
    text += "\n";
  }

  // Content
  if (includeContent && allData.content) {
    text += "Content:\n";
    text += `- Word Count: ${allData.content.wordCount || 0}\n`;
    text += `- Sentence Count: ${allData.content.sentenceCount || 0}\n`;
    text += `- Paragraph Count: ${allData.content.paragraphCount || 0}\n`;
    text += "\n";
  }

  // Technical SEO
  if (includeTechnical && allData.technical) {
    text += "Technical SEO:\n";
    if (allData.technical.canonical && allData.technical.canonical.ok) {
      text += `- Canonical: ${allData.technical.canonical.status}\n`;
    }
    if (allData.technical.https !== undefined) {
      text += `- HTTPS: ${allData.technical.https.status}\n`;
    }
    text += "\n";
  }

  text += "Report generated by SEO Inspector Pro\n";
  return text;
}

/**
 * Generate TSV summary report
 */
function generateSummaryTsv(allData) {
  let tsv = "Metric\tValue\n";

  if (allData.pageUrl) {
    tsv += `Page\t${allData.pageUrl}\n`;
    tsv += `Domain\t${allData.domain || "Unknown"}\n`;
  }

  if (includeSEO && allData.metaTitle) {
    tsv += `Meta Title\t${allData.metaTitle}\n`;
    tsv += `Meta Description\t${allData.metaDescription || "Not set"}\n`;
  }

  if (allData.totalHeadings !== undefined) {
    tsv += `Total Headings\t${allData.totalHeadings}\n`;
    tsv += `H1 Count\t${allData.h1Count || 0}\n`;
    tsv += `H2 Count\t${allData.h2Count || 0}\n`;
  }

  if (includeSEO && allData.links && allData.links.length > 0) {
    const internalLinks = allData.links.filter((l) => l.isInternal).length;
    const externalLinks = allData.links.filter((l) => !l.isInternal).length;
    const nofollowLinks = allData.links.filter((l) => l.relAttributes.includes("nofollow")).length;
    tsv += `Total Links\t${allData.links.length}\n`;
    tsv += `Internal Links\t${internalLinks}\n`;
    tsv += `External Links\t${externalLinks}\n`;
    tsv += `Nofollow Links\t${nofollowLinks}\n`;
  }

  if (includeSEO && allData.images && allData.images.length > 0) {
    tsv += `Total Images\t${allData.images.length}\n`;
    const imagesWithAlt = allData.images.filter((i) => i.altAttribute && i.altAttribute.trim()).length;
    tsv += `Images with ALT\t${imagesWithAlt}\n`;
  }

  if (includeContent && allData.content) {
    tsv += `Word Count\t${allData.content.wordCount || 0}\n`;
    tsv += `Sentence Count\t${allData.content.sentenceCount || 0}\n`;
    tsv += `Paragraph Count\t${allData.content.paragraphCount || 0}\n`;
  }

  if (includeTechnical && allData.technical) {
    if (allData.technical.canonical && allData.technical.canonical.ok) {
      tsv += `Canonical\t${allData.technical.canonical.status}\n`;
    }
    if (allData.technical.https !== undefined) {
      tsv += `HTTPS\t${allData.technical.https.status}\n`;
    }
  }

  return tsv;
}

/**
 * Generate CSV summary report
 */
function generateSummaryCsv(allData) {
  let csv = "Metric,Value\n";

  if (allData.pageUrl) {
    csv += `Page,${allData.pageUrl}\n`;
    csv += `Domain,${allData.domain || "Unknown"}\n`;
  }

  if (includeSEO && allData.metaTitle) {
    csv += `Meta Title,${allData.metaTitle}\n`;
    csv += `Meta Description,${allData.metaDescription || "Not set"}\n`;
  }

  if (allData.totalHeadings !== undefined) {
    csv += `Total Headings,${allData.totalHeadings}\n`;
    csv += `H1 Count,${allData.h1Count || 0}\n`;
    csv += `H2 Count,${allData.h2Count || 0}\n`;
  }

  if (includeSEO && allData.links && allData.links.length > 0) {
    const internalLinks = allData.links.filter((l) => l.isInternal).length;
    const externalLinks = allData.links.filter((l) => !l.isInternal).length;
    const nofollowLinks = allData.links.filter((l) => l.relAttributes.includes("nofollow")).length;
    csv += `Total Links,${allData.links.length}\n`;
    csv += `Internal Links,${internalLinks}\n`;
    csv += `External Links,${externalLinks}\n`;
    csv += `Nofollow Links,${nofollowLinks}\n`;
  }

  if (includeSEO && allData.images && allData.images.length > 0) {
    csv += `Total Images,${allData.images.length}\n`;
    const imagesWithAlt = allData.images.filter((i) => i.altAttribute && i.altAttribute.trim()).length;
    csv += `Images with ALT,${imagesWithAlt}\n`;
  }

  if (includeContent && allData.content) {
    csv += `Word Count,${allData.content.wordCount || 0}\n`;
    csv += `Sentence Count,${allData.content.sentenceCount || 0}\n`;
    csv += `Paragraph Count,${allData.content.paragraphCount || 0}\n`;
  }

  if (includeTechnical && allData.technical) {
    if (allData.technical.canonical && allData.technical.canonical.ok) {
      csv += `Canonical,${allData.technical.canonical.status}\n`;
    }
    if (allData.technical.https !== undefined) {
      csv += `HTTPS,${allData.technical.https.status}\n`;
    }
  }

  return csv;
}

/**
 * Generate JSON summary report
 */
function generateSummaryJson(allData) {
  if (!allData) {
    return JSON.stringify({ error: "No data available for summary" }, null, 2);
  }

  const summary = {};

  if (allData.pageUrl) {
    summary.pageUrl = allData.pageUrl;
    summary.domain = allData.domain || "Unknown";
  }

  if (allData.metaTitle) {
    summary.metaTitle = allData.metaTitle;
    summary.metaDescription = allData.metaDescription;
    if (allData.metaTitleChars !== undefined) {
      summary.metaTitleChars = allData.metaTitleChars;
    }
    if (allData.metaDescChars !== undefined) {
      summary.metaDescChars = allData.metaDescChars;
    }
  }

  if (allData.totalHeadings !== undefined) {
    summary.totalHeadings = allData.totalHeadings;
    summary.h1Count = allData.h1Count || 0;
    summary.h2Count = allData.h2Count || 0;
  }

  if (allData.links && allData.links.length > 0) {
    summary.totalLinks = allData.links.length;
    const internalLinks = allData.links.filter((l) => l.isInternal).length;
    const externalLinks = allData.links.filter((l) => !l.isInternal).length;
    const nofollowLinks = allData.links.filter((l) => l.relAttributes.includes("nofollow")).length;
    summary.internalLinks = internalLinks;
    summary.externalLinks = externalLinks;
    summary.nofollowLinks = nofollowLinks;
  }

  if (allData.images && allData.images.length > 0) {
    summary.totalImages = allData.images.length;
    const imagesWithAlt = allData.images.filter((i) => i.altAttribute && i.altAttribute.trim()).length;
    summary.imagesWithAlt = imagesWithAlt;
  }

  if (allData.content) {
    summary.wordCount = allData.content.wordCount || 0;
    summary.sentenceCount = allData.content.sentenceCount || 0;
    summary.paragraphCount = allData.content.paragraphCount || 0;
  }

  if (allData.technical) {
    if (allData.technical.canonical && allData.technical.canonical.ok) {
      summary.canonical = allData.technical.canonical.status;
    }
    if (allData.technical.https !== undefined) {
      summary.https = allData.technical.https.status;
    }
  }

  return JSON.stringify(summary, null, 2);
}

/* ---------------------------------------------------------------------------
 * Shared field helpers
 * ------------------------------------------------------------------------ */

function escapeCsv(value) {
  const text = value === undefined || value === null ? "" : String(value);
  if (text.includes('"') || text.includes(",") || /[\r\n]/.test(text)) {
    return '"' + text.replace(/"/g, '""') + '"';
  }
  return text;
}

function escapeTsv(value) {
  const text = value === undefined || value === null ? "" : String(value);
  if (text.includes('"') || text.includes("\t") || /[\r\n]/.test(text)) {
    return '"' + text.replace(/"/g, '""') + '"';
  }
  return text;
}

function extractDisplayUrl(url) {
  if (!url) return "";
  try {
    const parsed = new URL(url);
    const path = parsed.pathname === "/" ? "" : parsed.pathname;
    return `${parsed.hostname.replace(/^www\./, "")}${path}`;
  } catch {
    return String(url);
  }
}

// Export all functions
if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    exportSerpCsv,
    exportSerpTsv,
    exportSerpJson,
    exportHeadings,
    exportHiddenElements,
    exportLinks,
    exportImages,
    exportContent,
    exportCompetitor,
    generateSummaryReport,
  };
}