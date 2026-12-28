#!/usr/bin/env node
// Accuracy checks for Expert Media regional directories.
// Counts, listing integrity and page dates are validated against the source data.
// Usage:
//   node scripts/accuracy.mjs check [config/yorkshire.json]
//   node scripts/accuracy.mjs refresh [config/yorkshire.json]
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export const slugify = (s) => s.toLowerCase().replace(/&/g, " and ").replace(/\(.*?\)/g, " ").normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

export function formatUkDate(iso) {
  const m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) throw new Error("Expected an ISO date, got: " + iso);
  return Number(m[3]) + " " + MONTHS[Number(m[2]) - 1] + " " + m[1];
}

export function parseUkDate(text) {
  const m = String(text || "").trim().match(/^(\d{1,2}) ([A-Za-z]+) (\d{4})$/);
  if (!m) return "";
  const month = MONTHS.findIndex((name) => name.toLowerCase() === m[2].toLowerCase());
  if (month < 0) return "";
  return m[3] + "-" + String(month + 1).padStart(2, "0") + "-" + String(m[1]).padStart(2, "0");
}

function readJson(rel) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, rel), "utf8"));
}

function datesPath(cfg) {
  return "data/" + (cfg.region_slug || "yorkshire") + "-page-dates.json";
}

function manifestPath(cfg) {
  return "data/" + (cfg.region_slug || "yorkshire") + "-page-manifest.json";
}

function csvPath(cfg) {
  return (cfg.data_file || "").replace(/\.json$/, ".csv");
}

function availabilityPath(cfg) {
  return "data/" + (cfg.region_slug || "yorkshire") + "-availability.json";
}

export function loadPageDates(cfg) {
  const rel = datesPath(cfg);
  if (!fs.existsSync(path.join(ROOT, rel))) throw new Error("Missing page dates file: " + rel);
  return readJson(rel);
}

export function pageRecord(dates, urlPath) {
  const rec = dates.pages && dates.pages[urlPath];
  if (!rec || !rec.modified) throw new Error("No modified date recorded for " + urlPath);
  return rec;
}

export function pageModified(dates, urlPath) {
  return pageRecord(dates, urlPath).modified;
}

export function applyFacts(value, facts) {
  if (typeof value === "string") {
    return value
      .replaceAll("{provider_count}", String(facts.providerCount))
      .replaceAll("{tiered_price_count}", String(facts.tieredPriceCount))
      .replaceAll("{area_count}", String(facts.areaCount));
  }
  if (Array.isArray(value)) return value.map((item) => applyFacts(item, facts));
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = applyFacts(v, facts);
    return out;
  }
  return value;
}

export function computeFacts(providers, areas) {
  const areaCounts = {};
  for (const area of areas) areaCounts[area] = 0;
  for (const p of providers) {
    if (areaCounts[p.area] == null) areaCounts[p.area] = 0;
    areaCounts[p.area] += 1;
  }
  return {
    providerCount: providers.length,
    uniqueNames: new Set(providers.map((p) => p.name)).size,
    uniqueSlugs: new Set(providers.map((p) => p.slug || slugify(p.name))).size,
    areaCount: areas.length,
    areaCounts,
    tieredPriceCount: providers.filter((p) => p.pricing_tiers).length,
    publicPriceCount: providers.filter((p) => p.pricing_public === true).length,
  };
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; }
        else quoted = false;
      } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else if (ch !== "\r") cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c !== ""));
}

function fail(errors, message) {
  errors.push(message);
}

export function validateSource(cfg, data, providers, dates) {
  const errors = [];
  const facts = computeFacts(providers, cfg.areas || []);
  if (!providers.length) fail(errors, "Provider list is empty.");
  if (facts.uniqueNames !== facts.providerCount) fail(errors, "Duplicate provider names in " + cfg.data_file);
  if (facts.uniqueSlugs !== facts.providerCount) fail(errors, "Duplicate provider slugs in " + cfg.data_file);

  const areas = new Set(cfg.areas || []);
  for (const p of providers) {
    if (!p.name) fail(errors, "A provider is missing a name.");
    if (!p.town) fail(errors, p.name + " is missing a town.");
    if (!areas.has(p.area)) fail(errors, p.name + " has area '" + p.area + "', which is not in the region area list.");
    if (!p.verified_on) fail(errors, p.name + " is missing verified_on.");
  }
  const areaSum = Object.values(facts.areaCounts).reduce((a, b) => a + b, 0);
  if (areaSum !== facts.providerCount) fail(errors, "Per-area provider counts do not add up to the directory total.");

  const csvRel = csvPath(cfg);
  if (fs.existsSync(path.join(ROOT, csvRel))) {
    const rows = parseCsv(fs.readFileSync(path.join(ROOT, csvRel), "utf8"));
    const header = rows[0] || [];
    const nameIdx = header.indexOf("name");
    const areaIdx = header.indexOf("area");
    const verifiedIdx = header.indexOf("verified_on");
    const csvProviders = rows.slice(1);
    if (csvProviders.length !== providers.length) {
      fail(errors, csvRel + " has " + csvProviders.length + " providers, but " + cfg.data_file + " has " + providers.length + ".");
    }
    const jsonByName = new Map(providers.map((p) => [p.name, p]));
    for (const row of csvProviders) {
      const name = row[nameIdx];
      const match = jsonByName.get(name);
      if (!match) fail(errors, csvRel + " lists '" + name + "', which is not in " + cfg.data_file + ".");
      else {
        if (areaIdx >= 0 && row[areaIdx] !== match.area) fail(errors, name + " has a different area in the CSV and JSON files.");
        if (verifiedIdx >= 0 && row[verifiedIdx] !== match.verified_on) fail(errors, name + " has a different verified_on date in the CSV and JSON files.");
      }
    }
  }

  const availRel = availabilityPath(cfg);
  if (fs.existsSync(path.join(ROOT, availRel))) {
    const avail = readJson(availRel).providers || {};
    const slugs = new Set(providers.map((p) => p.slug));
    for (const slug of slugs) {
      if (!avail[slug]) fail(errors, "Availability data is missing for " + slug + ".");
    }
    for (const slug of Object.keys(avail)) {
      if (!slugs.has(slug)) fail(errors, "Availability data has an extra provider slug: " + slug);
    }
  }

  if (data.region && Array.isArray(data.region.areas)) {
    const listed = data.region.areas.join("|");
    const configured = (cfg.areas || []).join("|");
    if (listed !== configured) fail(errors, "Region areas in the config and provider data do not match.");
  }

  if (!dates.current_update || !/^\d{4}-\d{2}-\d{2}$/.test(dates.current_update)) {
    fail(errors, "page dates file needs current_update as YYYY-MM-DD.");
  }
  if (!dates.listings_checked || !/^\d{4}-\d{2}-\d{2}$/.test(dates.listings_checked)) {
    fail(errors, "page dates file needs listings_checked as YYYY-MM-DD.");
  }
  const listingsUk = formatUkDate(dates.listings_checked);
  if (cfg.last_updated !== listingsUk) {
    fail(errors, "config last_updated is '" + cfg.last_updated + "', but listings_checked is " + listingsUk + ".");
  }

  const rawConfig = fs.readFileSync(path.join(ROOT, "config", (cfg.region_slug || "yorkshire") + ".json"), "utf8");
  if (/"\d+ verified /.test(rawConfig) || /: \d+ providers /.test(rawConfig) || /Our \d+ listed/.test(rawConfig) || /from \d+ Yorkshire providers/.test(rawConfig) || /across \d+ providers/.test(rawConfig)) {
    fail(errors, "config still hardcodes a provider count. Use {provider_count} or {tiered_price_count} so the figure is generated from the data.");
  }

  return { errors, facts };
}

function walkFiles(dir, acc = []) {
  if (!fs.existsSync(dir)) return acc;
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    const st = fs.statSync(full);
    if (st.isDirectory()) walkFiles(full, acc);
    else acc.push(full);
  }
  return acc;
}

function sitePathForUrl(urlPath) {
  if (urlPath === "/") return "index.html";
  if (urlPath.endsWith("/")) return urlPath.slice(1) + "index.html";
  return urlPath.slice(1);
}

function sha256File(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function collectBuiltPages(outDir) {
  const pages = {};
  for (const file of walkFiles(outDir)) {
    const rel = path.relative(outDir, file).replaceAll("\\", "/");
    if (rel.startsWith("images/")) continue;
    if (rel === "_headers" || rel === "_worker.js" || rel === "styles.css" || rel === "favicon.svg") continue;
    let urlPath = "/" + rel;
    if (rel === "index.html") urlPath = "/";
    else if (rel.endsWith("/index.html")) urlPath = "/" + rel.slice(0, -"index.html".length);
    pages[urlPath] = { file, rel, hash: sha256File(file) };
  }
  return pages;
}

function extractJsonLd(html) {
  const blocks = [];
  const re = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g;
  let m;
  while ((m = re.exec(html))) {
    try { blocks.push(JSON.parse(m[1])); } catch (_) { blocks.push(null); }
  }
  return blocks;
}

export function validateBuiltSite(cfg, providers, dates, facts) {
  const errors = [];
  const outDir = path.join(ROOT, "site");
  if (!fs.existsSync(outDir)) {
    return ["site/ has not been built."];
  }
  const built = collectBuiltPages(outDir);
  const sitemap = fs.readFileSync(path.join(outDir, "sitemap.xml"), "utf8");
  const sitemapUrls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].replace(cfg.base_url, "") || "/");
  const sitemapMods = [...sitemap.matchAll(/<url><loc>([^<]+)<\/loc><lastmod>([^<]+)<\/lastmod><\/url>/g)];

  if (sitemapUrls.length !== sitemapMods.length) fail(errors, "Every sitemap URL needs a lastmod date.");
  if (new Set(sitemapUrls).size !== sitemapUrls.length) fail(errors, "Sitemap contains duplicate URLs.");

  const expected = new Set(["/", ...providers.map((p) => "/providers/" + p.slug + "/"), "/privacy/", "/contact/"]);
  if (cfg.memorials_page) expected.add("/" + cfg.memorials_page.slug + "/");
  const resourcesFile = path.join(ROOT, cfg.resources_file || "data/resources.json");
  if (fs.existsSync(resourcesFile)) {
    const res = JSON.parse(fs.readFileSync(resourcesFile, "utf8"));
    expected.add("/resources/");
    for (const pg of res.pages || []) expected.add("/resources/" + pg.slug + "/");
  }
  for (const urlPath of sitemapUrls) expected.add(urlPath);
  for (const urlPath of expected) {
    if (!sitemapUrls.includes(urlPath) && urlPath !== "/404.html") fail(errors, "Sitemap is missing " + urlPath);
    if (!dates.pages[urlPath]) fail(errors, "No page date recorded for " + urlPath);
    const builtPage = built[urlPath] || built[urlPath === "/" ? "/" : urlPath];
    if (!builtPage && urlPath !== "/404.html") fail(errors, "Built site is missing " + urlPath);
  }

  for (const urlPath of sitemapUrls) {
    const rec = dates.pages[urlPath];
    const mod = sitemapMods.find((m) => (m[1].replace(cfg.base_url, "") || "/") === urlPath);
    if (rec && mod && mod[2] !== rec.modified) fail(errors, "Sitemap lastmod for " + urlPath + " is " + mod[2] + ", expected " + rec.modified + ".");
    if (rec && rec.modified > dates.current_update) fail(errors, urlPath + " has a modified date after current_update.");
    if (rec && rec.published && rec.published > rec.modified) fail(errors, urlPath + " has published date after modified date.");
  }

  const homepage = fs.readFileSync(path.join(outDir, "index.html"), "utf8");
  const count = facts.providerCount;
  const expectSnippets = [
    count + " providers listed across",
    "Browse " + count + " providers",
    "Showing " + count + " providers",
    count + " verified Yorkshire providers",
    "Our " + count + " listed crematoria",
    "published prices from " + facts.tieredPriceCount + " Yorkshire providers",
    "Published prices checked across " + facts.tieredPriceCount + " providers",
    "Page updated " + formatUkDate(pageModified(dates, "/")),
    "Last checked " + cfg.last_updated,
  ];
  for (const snippet of expectSnippets) {
    if (!homepage.includes(snippet)) fail(errors, "Homepage is missing expected text: " + snippet);
  }
  if (homepage.includes("{provider_count}") || homepage.includes("{tiered_price_count}")) fail(errors, "Homepage still contains unreplaced count placeholders.");

  const homeLd = extractJsonLd(homepage);
  const itemList = homeLd.find((b) => b && b["@type"] === "ItemList");
  if (!itemList || itemList.numberOfItems !== count || (itemList.itemListElement || []).length !== count) {
    fail(errors, "Homepage ItemList count does not match the provider data.");
  }
  const website = homeLd.find((b) => b && b["@type"] === "WebSite");
  if (!website || website.dateModified !== pageModified(dates, "/")) fail(errors, "Homepage WebSite dateModified does not match the page date.");

  const cards = [...homepage.matchAll(/<article class="card/g)];
  if (cards.length !== count) fail(errors, "Homepage shows " + cards.length + " provider cards, expected " + count + ".");

  for (const p of providers) {
    const urlPath = "/providers/" + p.slug + "/";
    const html = fs.readFileSync(path.join(outDir, sitePathForUrl(urlPath)), "utf8");
    const verifiedUk = formatUkDate(p.verified_on);
    if (!html.includes("Details checked on " + verifiedUk)) {
      fail(errors, urlPath + " should keep the provider verification date " + verifiedUk + ".");
    }
    if (!html.includes("Page updated " + formatUkDate(pageModified(dates, urlPath)))) {
      fail(errors, urlPath + " is missing its page updated date.");
    }
    const ld = extractJsonLd(html).find((b) => b && b["@type"] === "WebPage");
    if (!ld || ld.dateModified !== pageModified(dates, urlPath)) fail(errors, urlPath + " WebPage dateModified does not match the page date.");
  }

  const privacy = fs.readFileSync(path.join(outDir, "privacy/index.html"), "utf8");
  const privacyDate = formatUkDate(pageModified(dates, "/privacy/"));
  if (!privacy.includes("Last updated: " + privacyDate)) fail(errors, "Privacy notice date does not match the recorded page date.");

  const llms = fs.readFileSync(path.join(outDir, "llms.txt"), "utf8");
  if (!llms.includes("Verified Providers (" + count + ")")) fail(errors, "llms.txt provider count is wrong.");
  if (!llms.includes("Searchable directory of " + count + " verified providers")) fail(errors, "llms.txt homepage provider count is wrong.");
  for (const area of cfg.areas) {
    const line = area + ": " + facts.areaCounts[area];
    if (!llms.includes(line)) fail(errors, "llms.txt is missing area count '" + line + "'.");
  }
  if (!llms.includes("Last checked: " + cfg.last_updated)) fail(errors, "llms.txt listings checked date is wrong.");
  if (!llms.includes("Last updated: " + formatUkDate(dates.current_update))) fail(errors, "llms.txt last updated date is wrong.");

  const feed = JSON.parse(fs.readFileSync(path.join(outDir, "providers.json"), "utf8"));
  if (feed.provider_count !== count) fail(errors, "providers.json provider_count is " + feed.provider_count + ", expected " + count + ".");
  if ((feed.providers || []).length !== count) fail(errors, "providers.json providers array length does not match provider_count.");
  if (feed.last_checked !== cfg.last_updated) fail(errors, "providers.json last_checked should stay as the listings checked date.");
  if (!feed.area_counts) fail(errors, "providers.json is missing area_counts.");
  else {
    for (const area of cfg.areas) {
      if (feed.area_counts[area] !== facts.areaCounts[area]) fail(errors, "providers.json area_counts for " + area + " is wrong.");
    }
  }

  const staleCount = new RegExp("\\b(?!" + count + "\\b)\\d+ (?:verified Yorkshire providers|listed crematoria|providers listed)", "g");
  for (const [urlPath, info] of Object.entries(built)) {
    if (!info.rel.endsWith(".html") && info.rel !== "llms.txt" && info.rel !== "providers.json") continue;
    const text = fs.readFileSync(info.file, "utf8");
    if (text.includes("{provider_count}") || text.includes("{tiered_price_count}")) fail(errors, urlPath + " still contains a count placeholder.");
    if (urlPath.endsWith(".html") || urlPath === "/") {
      const rec = dates.pages[urlPath];
      if (rec && rec.modified === dates.current_update && urlPath !== "/privacy/" && urlPath !== "/contact/" && urlPath !== "/404.html") {
        const visible = formatUkDate(rec.modified);
        const markers = ["Page updated " + visible, "Guide updated " + visible, "Last updated: " + visible, "article:modified_time\" content=\"" + rec.modified];
        if (!markers.some((m) => text.includes(m))) fail(errors, urlPath + " changed on " + visible + " but does not show that update date.");
      }
    }
    const wrong = text.match(staleCount);
    if (wrong) fail(errors, urlPath + " states a provider count that does not match the data: " + wrong[0]);
  }

  const allProvidersLink = "All " + count + " Yorkshire providers";
  for (const file of ["individual-pet-cremation-leeds/index.html", "individual-pet-cremation-doncaster/index.html", "how-much-does-individual-pet-cremation-cost-yorkshire/index.html"]) {
    const html = fs.readFileSync(path.join(outDir, file), "utf8");
    if (!html.includes(allProvidersLink) && !html.includes("all " + count + " Yorkshire providers")) {
      fail(errors, file + " does not use the generated provider count.");
    }
  }

  const manifestFile = path.join(ROOT, manifestPath(cfg));
  if (!fs.existsSync(manifestFile)) fail(errors, "Missing page manifest: " + manifestPath(cfg) + ". Run node scripts/accuracy.mjs refresh after updating dates.");
  else {
    const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
    const tracked = Object.keys(built).filter((u) => dates.pages[u] || u === "/llms.txt" || u === "/providers.json" || u === "/sitemap.xml" || u === "/openapi.json" || u === "/.well-known/agent-card.json");
    for (const urlPath of Object.keys(dates.pages)) {
      if (!built[urlPath] && urlPath !== "/404.html") continue;
      const current = built[urlPath];
      const stored = manifest.pages && manifest.pages[urlPath];
      if (!current) { fail(errors, "Manifest check could not find built page " + urlPath); continue; }
      if (!stored) { fail(errors, "Manifest is missing " + urlPath + ". Refresh the manifest after updating dates."); continue; }
      if (stored.hash !== current.hash) {
        fail(errors, urlPath + " content has changed. Update its modified date in " + datesPath(cfg) + " to " + dates.current_update + " if needed, then run node scripts/accuracy.mjs refresh.");
      }
      if (stored.modified !== dates.pages[urlPath].modified) {
        fail(errors, urlPath + " date changed without a manifest refresh.");
      }
    }
    for (const extra of ["/llms.txt", "/providers.json", "/sitemap.xml", "/openapi.json", "/.well-known/agent-card.json", "/robots.txt"]) {
      const current = built[extra];
      const stored = manifest.pages && manifest.pages[extra];
      if (current && stored && stored.hash !== current.hash) {
        fail(errors, extra + " content has changed. Refresh the page manifest after checking dates.");
      }
    }
    void tracked;
  }

  return errors;
}

export function refreshManifest(cfg, dates) {
  const outDir = path.join(ROOT, "site");
  const built = collectBuiltPages(outDir);
  const manifestFile = path.join(ROOT, manifestPath(cfg));
  const previous = fs.existsSync(manifestFile) ? JSON.parse(fs.readFileSync(manifestFile, "utf8")) : { pages: {} };
  const errors = [];
  if (previous.current_update && dates.current_update < previous.current_update) {
    errors.push("current_update moved backwards from " + previous.current_update + " to " + dates.current_update + ".");
  }
  const next = { generated_from: datesPath(cfg), current_update: dates.current_update, pages: {} };

  const urls = new Set([...Object.keys(dates.pages), "/llms.txt", "/providers.json", "/sitemap.xml", "/openapi.json", "/.well-known/agent-card.json", "/robots.txt", "/404.html"]);
  for (const urlPath of urls) {
    const current = built[urlPath];
    if (!current) {
      if (urlPath !== "/404.html") errors.push("Cannot refresh manifest; missing built file for " + urlPath);
      continue;
    }
    const prev = previous.pages[urlPath];
    const modified = dates.pages[urlPath] ? dates.pages[urlPath].modified : dates.current_update;
    if (prev && prev.hash !== current.hash && dates.pages[urlPath]) {
      if (dates.pages[urlPath].modified !== dates.current_update) {
        errors.push(urlPath + " content changed, so set its modified date to current_update (" + dates.current_update + ") before refreshing.");
      }
      if (prev.modified && dates.pages[urlPath].modified < prev.modified) {
        errors.push(urlPath + " modified date moved backwards.");
      }
      if (prev.modified && dates.pages[urlPath].modified === prev.modified && prev.modified !== dates.current_update) {
        errors.push(urlPath + " content changed, but its modified date is still " + prev.modified + ".");
      }
    }
    next.pages[urlPath] = { hash: current.hash, modified };
  }
  if (errors.length) return errors;
  fs.writeFileSync(manifestFile, JSON.stringify(next, null, 2) + "\n");
  return [];
}

export function runCheck(configPath) {
  const cfg = JSON.parse(fs.readFileSync(configPath, "utf8"));
  const data = readJson(cfg.data_file);
  cfg.region_name = cfg.region_name || data.region?.name || cfg.region_slug;
  cfg.areas = cfg.areas || data.region?.areas || [];
  const providers = data.providers.map((p) => ({ ...p, slug: p.slug || slugify(p.name) }));
  const dates = loadPageDates(cfg);
  const source = validateSource(cfg, data, providers, dates);
  const builtErrors = validateBuiltSite(cfg, providers, dates, source.facts);
  return { errors: [...source.errors, ...builtErrors], facts: source.facts, dates };
}

function resolveConfig(args) {
  const configs = args.filter((a) => !a.startsWith("-"));
  if (configs.length) return path.resolve(ROOT, configs[0]);
  const found = fs.readdirSync(path.join(ROOT, "config")).filter((f) => f.endsWith(".json"));
  if (found.length !== 1) throw new Error("Pass exactly one region config, e.g. config/yorkshire.json");
  return path.join(ROOT, "config", found[0]);
}

const isDirect = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirect) {
  const cmd = process.argv[2] || "check";
  const configPath = resolveConfig(process.argv.slice(3));
  if (cmd === "refresh") {
    const cfg = JSON.parse(fs.readFileSync(configPath, "utf8"));
    const dates = loadPageDates(cfg);
    const errors = refreshManifest(cfg, dates);
    if (errors.length) {
      console.error("Manifest refresh failed:");
      for (const e of errors) console.error("- " + e);
      process.exit(1);
    }
    console.log("Updated " + manifestPath(cfg));
  } else if (cmd === "check") {
    const result = runCheck(configPath);
    if (result.errors.length) {
      console.error("Accuracy check failed:");
      for (const e of result.errors) console.error("- " + e);
      process.exit(1);
    }
    console.log("Accuracy check passed: " + result.facts.providerCount + " providers.");
  } else {
    console.error("Usage: node scripts/accuracy.mjs check|refresh [config/yorkshire.json]");
    process.exit(1);
  }
}
