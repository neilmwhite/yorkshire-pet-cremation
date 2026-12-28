#!/usr/bin/env node
// Minimal static site builder for Expert Media regional directories.
// Usage: node scripts/build.mjs [config/<region>.json]   (defaults to config/*.json if there is exactly one)
// Output: site/  (plain HTML + one CSS file + compressed WebP images; no trackers, no cookies)
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { applyFacts, computeFacts, formatUkDate, loadPageDates, pageModified, pageRecord, slugify as accuracySlugify } from "./accuracy.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "site");

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const jsonLdScript = (obj) => '<script type="application/ld+json">' + JSON.stringify(obj).replace(/</g, "\\u003c") + '</script>';
const slugify = accuracySlugify;
const telHref = (p) => "tel:" + p.replace(/[^\d+]/g, "");
const hasIndividual = (p) => (p.services || []).some((s) => /individual/i.test(s));
const tag = (s) => s.charAt(0).toUpperCase() + s.slice(1);

function loadImageCredits() {
  const p = path.join(ROOT, "assets", "images", "credits.json");
  if (!fs.existsSync(p)) return {};
  try {
    const arr = JSON.parse(fs.readFileSync(p, "utf8"));
    const map = {};
    for (const item of arr) {
      if (item && item.filename) map[item.filename] = item;
    }
    return map;
  } catch (_) {
    return {};
  }
}

function imgTag(credits, filename, opts = {}) {
  const meta = credits[filename];
  if (!meta) return "";
  const cls = opts.className ? ' class="' + esc(opts.className) + '"' : "";
  const loading = opts.eager ? ' fetchpriority="high" decoding="async"' : ' loading="lazy" decoding="async"';
  return '<img src="/images/' + esc(filename) + '" alt="' + esc(meta.alt || "") + '" width="' + esc(meta.width || 800) + '" height="' + esc(meta.height || 533) + '"' + cls + loading + '>';
}

// Cookieless Cloudflare Web Analytics beacon. Rendered only when a token is set and auto_install is false
// (auto_install injects the beacon at the edge, so embedding it too would double-count).
function analyticsSnippet(cfg) {
  const a = cfg.analytics || {};
  const token = a.cloudflare_web_analytics_token;
  if (!token || a.auto_install === true) return "";
  return "<script type=\"module\" src=\"https://static.cloudflareinsights.com/beacon.min.js\" data-cf-beacon='" + JSON.stringify({ token }) + "'></script>";
}

function modifiedOf(cfg, urlPath) {
  return pageModified(cfg._dates, urlPath);
}

function ukModified(cfg, urlPath) {
  return formatUkDate(modifiedOf(cfg, urlPath));
}

function pageUpdatedHtml(cfg, urlPath, label = "Page updated") {
  return '<p class="small">' + esc(label) + " " + esc(ukModified(cfg, urlPath)) + ".</p>";
}

function webPageLd(cfg, canonical, name, urlPath) {
  const rec = pageRecord(cfg._dates, urlPath);
  return {
    "@context": "https://schema.org",
    "@type": "WebPage",
    name,
    url: canonical,
    datePublished: rec.published,
    dateModified: rec.modified
  };
}

function layout(cfg, { title, description, canonical, body, jsonLd = [], modified = "" }) {
  const ldHtml = jsonLd.map(jsonLdScript).join("\n");
  return '<!doctype html>\n' + [
'<html lang="en-GB">',
'<head>',
'<meta charset="utf-8">',
'<meta name="viewport" content="width=device-width, initial-scale=1">',
'<title>' + esc(title) + '</title>',
'<meta name="description" content="' + esc(description) + '">',
'<link rel="canonical" href="' + esc(canonical) + '">',
'<meta property="og:title" content="' + esc(title) + '">',
'<meta property="og:description" content="' + esc(description) + '">',
'<meta property="og:type" content="website">',
'<meta property="og:url" content="' + esc(canonical) + '">',
modified ? '<meta property="article:modified_time" content="' + esc(modified) + '">' : "",
'<meta name="theme-color" content="#f7f4ef">',
'<link rel="icon" href="/favicon.svg" type="image/svg+xml">',
'<link rel="stylesheet" href="/styles.css">',
ldHtml,
'</head>',
'<body>',
'<a class="skip" href="#main">Skip to content</a>',
'<header class="site-header">',
'  <div class="wrap header-inner">',
'    <a class="brand" href="/"><svg class="brand-mark" viewBox="0 0 32 32" width="20" height="20" aria-hidden="true" focusable="false"><g fill="var(--accent)"><ellipse cx="16" cy="9.4" rx="4.3" ry="6.2"/><ellipse cx="16" cy="9.4" rx="4.3" ry="6.2" transform="rotate(72 16 16)"/><ellipse cx="16" cy="9.4" rx="4.3" ry="6.2" transform="rotate(144 16 16)"/><ellipse cx="16" cy="9.4" rx="4.3" ry="6.2" transform="rotate(216 16 16)"/><ellipse cx="16" cy="9.4" rx="4.3" ry="6.2" transform="rotate(288 16 16)"/></g><circle cx="16" cy="16" r="3" fill="#efe8dc"/></svg>' + esc(cfg.directory_name) + '</a>',
'    <nav aria-label="Main"><a href="/#providers">Providers</a> <a href="/#pricing">Prices</a> <a href="/#faq">FAQs</a> <a href="/#updates">Updates</a>' + (cfg.memorials_page ? ' <a href="/' + esc(cfg.memorials_page.slug) + '/">' + esc(cfg.memorials_page.nav_label || "Pet Urns") + '</a>' : "") + ' <a href="/resources/">Resources</a> <a href="/privacy/">Privacy</a> <a href="/contact/">Contact</a></nav>',
'  </div>',
'</header>',
'<main id="main">',
body,
'</main>',
'<footer class="site-footer">',
'  <div class="wrap">',
'    <p class="footer-legal">' + esc(cfg.legal_footer) + '<br>' + esc(cfg.business_address) + '</p>',
'    <p class="footer-links">' + (cfg.memorials_page ? '<a href="/' + esc(cfg.memorials_page.slug) + '/">' + esc(cfg.memorials_page.title) + '</a> · ' : "") + '<a href="/resources/">Resources</a> · <a href="/privacy/">Privacy notice</a> · <a href="/contact/">Contact</a> · <a href="/llms.txt">llms.txt</a> · <a href="mailto:' + esc(cfg.contact_email) + '">' + esc(cfg.contact_email) + '</a></p>',
'    <p class="footer-note">Listings are provided for information only. Please check details and prices directly with each provider. Spot an error or run a provider? <a href="mailto:' + esc(cfg.contact_email) + '">Let us know</a>.</p>',
'  </div>',
'</footer>',
analyticsSnippet(cfg),
'</body>',
'</html>',
''].filter(Boolean).join("\n");
}

function badges(p) {
  const out = [];
  if (p.featured === true) out.push('<span class="badge badge-featured">Featured</span>');
  if (p.appcc_member === true) out.push('<span class="badge badge-appcc" title="Verified APPCC member">APPCC member</span>');
  return out.length ? '<div class="badges">' + out.join("") + '</div>' : "";
}

function contacts(p) {
  const items = [];
  if (p.phone) {
    const first = p.phone.split("/")[0].trim();
    items.push('<a class="contact" href="' + esc(telHref(first)) + '">Call ' + esc(p.phone) + '</a>');
  }
  if (p.website) items.push('<a class="contact" href="' + esc(p.website) + '" rel="noopener" target="_blank">Website</a>');
  if (p.email) items.push('<a class="contact" href="mailto:' + esc(p.email) + '">Email</a>');
  if (!p.phone && !p.email && p.contact_url && p.contact_url !== p.website) items.push('<a class="contact" href="' + esc(p.contact_url) + '" rel="noopener" target="_blank">Contact page</a>');
  return items.join("\n      ");
}

function priceLine(p) {
  if (p.starting_price) return '<p class="price">Prices from <strong>' + esc(p.starting_price) + '</strong></p>';
  if (p.pricing_public === true) return '<p class="price price-muted">Prices published on provider\'s website</p>';
  return '<p class="price price-muted">Prices on request</p>';
}

// Location line as plain text: town · postcode · area (missing parts left out, no stray separators).
function placeText(p, withPostcode) {
  return [p.town, withPostcode ? p.postcode : "", p.area].map((x) => (x == null ? "" : String(x).trim())).filter(Boolean).map(esc).join(" · ");
}

function card(p) {
  return '    <article class="card' + (p.featured === true ? " is-featured" : "") + '" id="' + esc(p.slug) + '" data-area="' + esc(p.area) + '" data-individual="' + hasIndividual(p) + '" data-prices="' + (p.pricing_public === true) + '">\n' +
'      ' + badges(p) + '\n' +
'      <h3 class="card-title"><a href="/providers/' + esc(p.slug) + '/">' + esc(p.name) + '</a><span class="card-chevron" aria-hidden="true">&rsaquo;</span></h3>\n' +
'      <p class="card-place">' + placeText(p, true) + '</p>\n' +
'      <ul class="tags">' + (p.services || []).map((s) => '<li>' + esc(tag(s)) + '</li>').join("") + '</ul>\n' +
'      ' + priceLine(p) + '\n' +
'      <div class="card-contacts">\n      ' + contacts(p) + '\n      </div>\n' +
'    </article>';
}

function pricingSection(cfg, credits) {
  const g = cfg.pricing_guide;
  if (!g) return "";
  const cards = (g.tiers || []).map((t) => [
    '        <article class="tier-card">',
    t.image && credits[t.image] ? '          <div class="tier-media">' + imgTag(credits, t.image, { className: "tier-img" }) + '</div>' : "",
    '          <div class="tier-body">',
    '            <h3>' + esc(t.title) + '</h3>',
    '            <p class="tier-sub">' + esc(t.subtitle) + '</p>',
    '            <p class="tier-range">' + esc(t.range) + '</p>',
    '            <p class="tier-detail">' + esc(t.detail) + '</p>',
    '          </div>',
    '        </article>'
  ].filter(Boolean).join("\n")).join("\n");
  return [
'  <section class="band band-surface" id="pricing" aria-labelledby="pricing-title">',
'    <div class="wrap">',
'      <h2 id="pricing-title">' + esc(g.heading) + '</h2>',
'      <p class="section-intro">' + esc(g.intro) + '</p>',
'      <div class="tier-grid">',
cards,
'      </div>',
g.communal_note ? '      <p class="callout">' + esc(g.communal_note) + '</p>' : "",
'      ' + discountsParagraph(),
g.sources_note ? '      <p class="small">' + esc(g.sources_note) + '</p>' : "",
'    </div>',
'  </section>'
  ].filter(Boolean).join("\n");
}

function servicesSection(cfg, credits) {
  const s = cfg.service_types;
  if (!s) return "";
  const cards = (s.items || []).map((item) => [
    '        <article class="info-card">',
    item.image && credits[item.image] ? '          <div class="info-media">' + imgTag(credits, item.image, { className: "info-img" }) + '</div>' : "",
    '          <h3>' + esc(item.title) + '</h3>',
    '          <p>' + esc(item.text) + '</p>',
    '        </article>'
  ].filter(Boolean).join("\n")).join("\n");
  return [
'  <section class="band" id="services" aria-labelledby="services-title">',
'    <div class="wrap">',
'      <h2 id="services-title">' + esc(s.heading) + '</h2>',
'      <p class="section-intro">' + esc(s.intro) + '</p>',
'      <div class="info-grid">',
cards,
'      </div>',
'    </div>',
'  </section>'
  ].join("\n");
}

function memorialsSection(cfg, credits) {
  const m = cfg.memorials;
  if (!m) return "";
  const linksHtml = (m.links || []).map((l) =>
    '            <li><a href="' + esc(l.url) + '" target="_blank" rel="sponsored noopener noreferrer">' + esc(l.label) + '</a> <span class="aff-tag">(affiliate link)</span></li>'
  ).join("\n");
  return [
'  <section class="band band-surface" id="memorials" aria-labelledby="memorials-title">',
'    <div class="wrap">',
'      <div class="split-card">',
m.image && credits[m.image] ? '        <div class="split-media">' + imgTag(credits, m.image, { className: "split-img" }) + '</div>' : "",
'        <div class="split-body">',
'          <h2 id="memorials-title">' + esc(m.heading) + '</h2>',
'          <p>' + esc(m.intro) + '</p>',
'          <p>' + esc(m.body) + '</p>',
'          <ul class="aff-list">',
linksHtml,
'          </ul>',
'          <p class="small">' + esc(m.disclosure) + '</p>',
cfg.memorials_page ? '          <p class="guide-link"><a href="/' + esc(cfg.memorials_page.slug) + '/">' + esc(m.guide_link_label || cfg.memorials_page.title) + ' →</a></p>' : "",
'        </div>',
'      </div>',
'    </div>',
'  </section>'
  ].filter(Boolean).join("\n");
}

function checklistSection(cfg) {
  const c = cfg.booking_checklist;
  if (!c) return "";
  const items = (c.items || []).map((t) => '        <li>' + esc(t) + '</li>').join("\n");
  return [
'  <section class="band" id="checklist" aria-labelledby="checklist-title">',
'    <div class="wrap narrow">',
'      <h2 id="checklist-title">' + esc(c.heading) + '</h2>',
'      <p class="section-intro">' + esc(c.intro) + '</p>',
'      <ol class="checklist">',
items,
'      </ol>',
'    </div>',
'  </section>'
  ].join("\n");
}

function townsSection(cfg) {
  const t = cfg.towns_covered;
  if (!t) return "";
  const blocks = (t.areas || []).map((a) => [
    '        <div class="area-card">',
    '          <h3>' + esc(a.name) + '</h3>',
    '          <p>' + esc(a.towns) + '</p>',
    '        </div>'
  ].join("\n")).join("\n");
  return [
'  <section class="band band-surface" id="areas" aria-labelledby="areas-title">',
'    <div class="wrap">',
'      <h2 id="areas-title">' + esc(t.heading) + '</h2>',
'      <p class="section-intro">' + esc(t.intro) + '</p>',
'      <div class="area-grid">',
blocks,
'      </div>',
'    </div>',
'  </section>'
  ].join("\n");
}

function faqSection(cfg) {
  const faqs = cfg.faqs || [];
  if (!faqs.length) return "";
  const items = faqs.map((f, idx) => [
    '        <details class="faq-item"' + (idx === 0 ? " open" : "") + '>',
    '          <summary>' + esc(f.q) + '</summary>',
    '          <div class="faq-answer"><p>' + esc(f.a) + '</p></div>',
    '        </details>'
  ].join("\n")).join("\n");
  return [
'  <section class="band" id="faq" aria-labelledby="faq-title">',
'    <div class="wrap narrow">',
'      <h2 id="faq-title">Frequently asked questions</h2>',
'      <p class="section-intro">Clear, gentle answers about pet cremation in Yorkshire, how long ashes take to come home, choosing a crematorium, and UK rules on burying a pet.</p>',
'      <div class="faq-list">',
items,
'      </div>',
'    </div>',
'  </section>'
  ].join("\n");
}

function emailBox(cfg) {
  const e = cfg.email_capture;
  return [
'  <section class="updates" id="updates" aria-labelledby="updates-title">',
'    <div class="wrap narrow">',
'      <h2 id="updates-title">' + esc(e.heading) + '</h2>',
'      <p>' + esc(e.text) + '</p>',
'      <form class="signup" id="signup-form" method="post" action="/api/subscribe">',
'        <label for="email">' + esc(e.field_label) + '</label>',
'        <input type="email" id="email" name="email" autocomplete="email" required maxlength="254" placeholder="you@example.com">',
'        <div class="hp" aria-hidden="true"><label for="website">Leave this field empty</label><input type="text" id="website" name="website" tabindex="-1" autocomplete="off"></div>',
'        <input type="hidden" name="source_path" value="/">',
'        <label class="consent"><input type="checkbox" name="consent" value="yes" required> <span>' + esc(e.consent) + '</span></label>',
'        <button type="submit">' + esc(e.button) + '</button>',
'        <p class="signup-status" id="signup-status" role="status" aria-live="polite"></p>',
'        <p class="small">We\'ll only use your email for these updates. Read our <a href="/privacy/">privacy notice</a>.</p>',
'      </form>',
'    </div>',
'  </section>'].join("\n");
}

const signupScript = [
'  <script>',
'  (function () {',
'    var form = document.getElementById("signup-form");',
'    if (!form || !window.fetch) return;',
'    var status = document.getElementById("signup-status");',
'    var btn = form.querySelector("button[type=submit]");',
'    var label = btn.textContent;',
'    function show(msg, kind) { status.textContent = msg; status.className = "signup-status " + kind; }',
'    form.addEventListener("submit", function (ev) {',
'      ev.preventDefault();',
'      btn.disabled = true;',
'      btn.textContent = "Signing up\u2026";',
'      show("", "");',
'      fetch("/api/subscribe", {',
'        method: "POST",',
'        headers: { "Content-Type": "application/json", "Accept": "application/json" },',
'        body: JSON.stringify({ email: form.elements.email.value, consent: form.elements.consent.checked, website: form.elements.website.value, source_path: window.location.pathname })',
'      }).then(function (res) {',
'        return res.json().catch(function () { return {}; }).then(function (data) { return { ok: res.ok, data: data }; });',
'      }).then(function (r) {',
'        if (r.ok && r.data.ok) {',
'          show(r.data.message || "Thank you, you\'re signed up.", "is-ok");',
'          form.reset();',
'        } else {',
'          show(r.data.error || "Sorry, something went wrong. Please try again.", "is-error");',
'        }',
'      }).catch(function () {',
'        show("Sorry, something went wrong. Please check your connection and try again.", "is-error");',
'      }).then(function () {',
'        btn.disabled = false;',
'        btn.textContent = label;',
'      });',
'    });',
'  })();',
'  <\/script>'].join("\n");

const filterScript = [
'  <script>',
'  (function () {',
'    var cards = Array.prototype.slice.call(document.querySelectorAll("#grid .card"));',
'    var btns = Array.prototype.slice.call(document.querySelectorAll(".filter-btn"));',
'    var ind = document.getElementById("f-individual");',
'    var pri = document.getElementById("f-prices");',
'    var count = document.getElementById("result-count");',
'    var none = document.getElementById("no-results");',
'    var area = "all";',
'    function apply() {',
'      var shown = 0;',
'      cards.forEach(function (c) {',
'        var ok = (area === "all" || c.dataset.area === area) && (!ind.checked || c.dataset.individual === "true") && (!pri.checked || c.dataset.prices === "true");',
'        c.hidden = !ok;',
'        if (ok) shown++;',
'      });',
'      count.textContent = "Showing " + shown + " provider" + (shown === 1 ? "" : "s");',
'      none.hidden = shown !== 0;',
'    }',
'    btns.forEach(function (b) {',
'      b.addEventListener("click", function () {',
'        area = b.dataset.area;',
'        btns.forEach(function (x) { var on = x === b; x.classList.toggle("is-active", on); x.setAttribute("aria-pressed", on ? "true" : "false"); });',
'        apply();',
'      });',
'    });',
'    ind.addEventListener("change", apply);',
'    pri.addEventListener("change", apply);',
'  })();',
'  <\/script>'].join("\n");

function indexPage(cfg, providers, credits) {
  const areaBtns = ['<button type="button" class="filter-btn is-active" data-area="all" aria-pressed="true">All ' + esc(cfg.region_name) + '</button>']
    .concat(cfg.areas.map((a) => '<button type="button" class="filter-btn" data-area="' + esc(a) + '" aria-pressed="false">' + esc(a) + '</button>')).join("\n        ");
  const sorted = providers.map((p, i) => [p, i]).sort((a, b) => ((b[0].featured === true) - (a[0].featured === true)) || (a[1] - b[1])).map((x) => x[0]);
  const areaList = cfg.areas.join(", ").replace(/, ([^,]*)$/, " and $1");
  const trustHtml = (cfg.trust_strip || []).length
    ? '      <ul class="trust-strip">' + cfg.trust_strip.map((t) => '<li>' + esc(t) + '</li>').join("") + '</ul>'
    : "";
  const heroMedia = credits["hero-yorkshire-pet.webp"]
    ? '      <div class="hero-media">' + imgTag(credits, "hero-yorkshire-pet.webp", { className: "hero-img", eager: true }) + '</div>'
    : "";

  const jsonLd = [
    {
      "@context": "https://schema.org",
      "@type": "Organization",
      "@id": cfg.base_url + "/#organization",
      "name": cfg.directory_name,
      "url": cfg.base_url + "/",
      "description": cfg.meta_description,
      "areaServed": cfg.areas.map((a) => ({ "@type": "AdministrativeArea", "name": a })),
      "contactPoint": {
        "@type": "ContactPoint",
        "contactType": "customer support",
        "email": cfg.contact_email,
        "url": cfg.base_url + "/contact/"
      },
      "parentOrganization": { "@type": "Organization", "name": "Expert Media" }
    },
    {
      "@context": "https://schema.org",
      "@type": "WebSite",
      "name": cfg.directory_name,
      "url": cfg.base_url + "/",
      "description": cfg.meta_description,
      "dateModified": modifiedOf(cfg, "/")
    },
    {
      "@context": "https://schema.org",
      "@type": "ItemList",
      "name": cfg.directory_name + " — Verified Providers",
      "numberOfItems": sorted.length,
      "itemListElement": sorted.map((p, idx) => ({
        "@type": "ListItem",
        "position": idx + 1,
        "name": p.name,
        "url": cfg.base_url + "/providers/" + p.slug + "/"
      }))
    }
  ];
  if ((cfg.faqs || []).length) {
    jsonLd.push({
      "@context": "https://schema.org",
      "@type": "FAQPage",
      "mainEntity": cfg.faqs.map((f) => ({
        "@type": "Question",
        "name": f.q,
        "acceptedAnswer": { "@type": "Answer", "text": f.a }
      }))
    });
  }

  const body = [
'  <section class="hero">',
'    <div class="wrap hero-grid">',
'      <div class="hero-copy">',
'        <h1>' + esc(cfg.hero_title) + '</h1>',
'        <p class="lead">' + esc(cfg.hero_text) + '</p>',
'        <div class="hero-actions">',
'          <a class="btn-primary" href="#providers">Browse ' + providers.length + ' providers</a>',
'          <a class="btn-secondary" href="#pricing">Typical Yorkshire costs</a>',
'        </div>',
'        <p class="hero-meta">' + providers.length + ' providers listed across ' + esc(areaList) + '. Last checked ' + esc(cfg.last_updated) + '. Page updated ' + esc(ukModified(cfg, "/")) + '.</p>',
trustHtml,
'      </div>',
heroMedia,
'    </div>',
'  </section>',
'',
'  <section class="providers" id="providers" aria-labelledby="providers-title">',
'    <div class="wrap">',
'      <h2 id="providers-title">Verified pet cremation providers in ' + esc(cfg.region_name) + '</h2>',
'      <div class="filters" role="group" aria-label="Filter by area">',
'        ' + areaBtns,
'      </div>',
'      <div class="toggles">',
'        <label><input type="checkbox" id="f-individual"> Individual cremation</label>',
'        <label><input type="checkbox" id="f-prices"> Public prices</label>',
'      </div>',
'      <p class="result-count" id="result-count" aria-live="polite">Showing ' + providers.length + ' providers</p>',
'      <div class="grid" id="grid">',
sorted.map(card).join("\n"),
'      </div>',
'      <p class="no-results" id="no-results" hidden>No providers match those filters. Try choosing "All ' + esc(cfg.region_name) + '".</p>',
'    </div>',
'  </section>',
'',
pricingSection(cfg, credits),
'',
servicesSection(cfg, credits),
'',
memorialsSection(cfg, credits),
'',
checklistSection(cfg),
'',
townsSection(cfg),
'',
'  <section class="band" id="local-pages" aria-label="Local and cost pages">',
'    <div class="wrap">',
localPagesLinks("Pet cremation in Leeds, Sheffield, York, Hull and Doncaster, and Yorkshire costs"),
'    </div>',
'  </section>',
'',
faqSection(cfg),
'',
emailBox(cfg),
'',
filterScript,
'',
signupScript].filter(Boolean).join("\n");
  jsonLd.push(webPageLd(cfg, cfg.base_url + "/", cfg.seo_title || cfg.directory_name, "/"));
  return layout(cfg, { title: cfg.seo_title || (cfg.directory_name + " | " + cfg.hero_title), description: cfg.meta_description, canonical: cfg.base_url + "/", body, jsonLd, modified: modifiedOf(cfg, "/") });
}

function providerPage(cfg, p) {
  const rows = [];
  rows.push(["Area", esc(p.area)]);
  rows.push(["Town", esc(p.town) + (p.postcode ? ", " + esc(p.postcode) : "")]);
  rows.push(["Services", '<ul class="tags">' + (p.services || []).map((s) => '<li>' + esc(tag(s)) + '</li>').join("") + '</ul>']);
  if (p.pricing_tiers) {
    const t = p.pricing_tiers;
    const parts = [];
    if (t.small_pet) parts.push("Small pets: " + esc(t.small_pet));
    if (t.cat) parts.push("Cats: " + esc(t.cat));
    if (t.dog_small) parts.push("Small dogs: " + esc(t.dog_small));
    if (t.dog_medium) parts.push("Medium dogs: " + esc(t.dog_medium));
    if (t.dog_large) parts.push("Large / XL dogs: " + esc(t.dog_large));
    if (t.communal) parts.push("Communal / non-return: " + esc(t.communal));
    const list = '<ul class="tier-list">' + parts.map((x) => '<li>' + x + '</li>').join("") + '</ul>' +
      (t.notes ? '<p class="small">' + esc(t.notes) + '</p>' : "");
    rows.push(["Published prices", list]);
  } else {
    rows.push(["Prices", p.starting_price ? "From " + esc(p.starting_price) : p.pricing_public === true ? 'Published on the <a href="' + esc(p.website) + '" rel="noopener" target="_blank">provider\'s website</a>' : "On request from the provider"]);
  }
  rows.push(["Hours &amp; availability", availabilityHtml(p)]);
  if (p.appcc_member === true) rows.push(["Accreditation", "APPCC member (verified)"]);
  if (p.phone) rows.push(["Phone", p.phone.split("/").map((n) => '<a href="' + esc(telHref(n.trim())) + '">' + esc(n.trim()) + '</a>').join(" / ")]);
  if (p.email) rows.push(["Email", '<a href="mailto:' + esc(p.email) + '">' + esc(p.email) + '</a>']);
  if (p.website) rows.push(["Website", '<a href="' + esc(p.website) + '" rel="noopener" target="_blank">' + esc(p.website.replace(/^https?:\/\//, "").replace(/\/$/, "")) + '</a>']);
  if (p.contact_url && p.contact_url !== p.website) rows.push(["Contact page", '<a href="' + esc(p.contact_url) + '" rel="noopener" target="_blank">Contact ' + esc(p.name) + '</a>']);

  const canonical = cfg.base_url + "/providers/" + p.slug + "/";
  const localBiz = {
    "@context": "https://schema.org",
    "@type": "LocalBusiness",
    "name": p.name,
    "url": p.website || canonical,
    "address": {
      "@type": "PostalAddress",
      "addressLocality": p.town,
      "addressRegion": p.area,
      ...(p.postcode ? { "postalCode": p.postcode } : {}),
      "addressCountry": "GB"
    },
    ...(p.phone ? { "telephone": p.phone.split("/")[0].trim() } : {}),
    ...(p.notes ? { "description": p.notes } : {})
  };
  const breadcrumb = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    "itemListElement": [
      { "@type": "ListItem", "position": 1, "name": cfg.directory_name, "item": cfg.base_url + "/" },
      { "@type": "ListItem", "position": 2, "name": "Providers", "item": cfg.base_url + "/#providers" },
      { "@type": "ListItem", "position": 3, "name": p.name, "item": canonical }
    ]
  };

  const body = [
'  <article class="detail">',
'    <div class="wrap narrow">',
'      <nav class="breadcrumb" aria-label="Breadcrumb"><a href="/">Home</a> › <a href="/#providers">Providers</a> › <span>' + esc(p.name) + '</span></nav>',
'      ' + badges(p),
'      <h1>' + esc(p.name) + '</h1>',
'      <p class="card-place">' + placeText(p, false) + '</p>',
p.notes ? '      <p class="lead">' + esc(p.notes) + '</p>' : "",
arrangeBlock(p),
'      <dl class="facts">',
'        ' + rows.map(([k, v]) => '<div><dt>' + k + '</dt><dd>' + v + '</dd></div>').join("\n        "),
'      </dl>',
'      <div class="card-contacts">',
'      ' + contacts(p),
'      </div>',
'      <p class="small">Details checked on ' + esc(formatUkDate(p.verified_on || cfg._dates.listings_checked)) + ' from the provider\'s public information. Please confirm services and prices directly with the provider.</p>',
'      ' + pageUpdatedHtml(cfg, "/providers/" + p.slug + "/"),
providerCityLinks(p),
'      <p class="back"><a href="/#' + esc(p.slug) + '">← Back to the directory</a></p>',
'    </div>',
'  </article>'].join("\n");
  return layout(cfg, {
    title: p.seo_title || (p.name + ", " + p.town),
    description: p.meta_description || (p.name + " in " + p.town + ", " + p.area + ": services, contact details and prices where published."),
    canonical,
    body,
    jsonLd: [localBiz, breadcrumb, webPageLd(cfg, canonical, p.seo_title || p.name, "/providers/" + p.slug + "/")],
    modified: modifiedOf(cfg, "/providers/" + p.slug + "/"),
  });
}

function privacyPage(cfg) {
  const mail = '<a href="mailto:' + esc(cfg.contact_email) + '">' + esc(cfg.contact_email) + '</a>';
  const body = [
'  <article class="detail prose">',
'    <div class="wrap narrow">',
'      <p class="back"><a href="/">← Back to the directory</a></p>',
'      <h1>Privacy notice — ' + esc(cfg.directory_name) + '</h1>',
'      <p>Expert Media, ' + esc(cfg.business_address) + ', is the controller of the personal data described here.</p>',
'',
'      <h2>What we collect</h2>',
'      <ul>',
'        <li>If you sign up for updates: your email address, the date you signed up, and your consent.</li>',
'        <li>If you email us: your email address and anything you include in your message. Messages sent to our contact address are delivered to our shared inbox.</li>',
'      </ul>',
'',
'      <h2>Why we use it</h2>',
'      <ul>',
'        <li>To send you the occasional updates you asked for. We rely on your consent for this.</li>',
'        <li>To reply to your questions or listing enquiries.</li>',
'      </ul>',
'      <p>We don\'t sell your data or pass it to the providers listed in the directory.</p>',
'',
'      <h2>Who helps us</h2>',
'      <p>Our website is hosted by Cloudflare, and our email is handled by Cloudflare Email Routing and our email provider, who process data on our behalf.</p>',
'',
'      <h2>Cookies</h2>',
'      <p>This website does not use cookies' + ((cfg.analytics || {}).cloudflare_web_analytics_token && (cfg.analytics || {}).auto_install !== true ? ', and it does not use third-party advertising trackers. We use Cloudflare Web Analytics, a cookieless service, to count visits and see which pages and referring sites bring people here. It does not store personal data or track you across other websites' : ' or third-party tracking') + '.</p>',
'',
'      <h2>How long we keep it</h2>',
'      <p>We keep your email address until you unsubscribe, and then keep a minimal record of your unsubscribe request so we don\'t email you again. Emails to us are kept only as long as needed to deal with your enquiry.</p>',
'',
'      <h2>Your rights</h2>',
'      <p>You can unsubscribe at any time using the link in any email, or by contacting us. You can also ask to see, correct or delete your data, or object to how we use it. Contact: ' + mail + '.</p>',
'      <p>You can also complain to the Information Commissioner\'s Office (ico.org.uk) if you\'re unhappy with how we handle your data.</p>',
'',
'      <p class="small">Last updated: ' + esc(cfg.last_updated) + '</p>',
'    </div>',
'  </article>'].join("\n");
  return layout(cfg, { title: "Privacy notice | " + cfg.directory_name, description: "Privacy notice for the " + cfg.directory_name + ".", canonical: cfg.base_url + "/privacy/", body });
}


const asinOf = (url) => { const m = String(url).match(/\/dp\/([A-Z0-9]{10})/); return m ? m[1] : ""; };
const affLink = (l) => '<a href="' + esc(l.url) + '" target="_blank" rel="sponsored noopener noreferrer">' + esc(l.label) + '</a> <span class="aff-tag">(affiliate link)</span>';

function memorialsPage(cfg, credits) {
  const pg = cfg.memorials_page;
  const m = cfg.memorials || {};
  const all = m.links || [];
  const byAsin = {};
  for (const l of all) { const a = asinOf(l.url); if (a) byAsin[a] = l; }
  const generic = all.find((l) => !asinOf(l.url));
  const canonical = cfg.base_url + "/" + pg.slug + "/";
  const cats = (pg.categories || []).map((c, i) => [
    '        <section class="info-card urn-card" aria-labelledby="cat-' + (i + 1) + '">',
    '          <h2 id="cat-' + (i + 1) + '">' + esc(c.title) + '</h2>',
    '          <p>' + esc(c.text) + '</p>',
    '          <ul class="aff-list">',
    (c.asins || []).map((a) => { if (!byAsin[a]) throw new Error("Memorials page: no affiliate link for ASIN " + a); return '            <li>' + affLink(byAsin[a]) + '</li>'; }).join("\n"),
    '          </ul>',
    '        </section>'
  ].join("\n")).join("\n");
  const breadcrumb = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    "itemListElement": [
      { "@type": "ListItem", "position": 1, "name": cfg.directory_name, "item": cfg.base_url + "/" },
      { "@type": "ListItem", "position": 2, "name": pg.title, "item": canonical }
    ]
  };
  const body = [
'  <article class="detail urns-page">',
'    <div class="wrap">',
'      <nav class="breadcrumb" aria-label="Breadcrumb"><a href="/">Home</a> › <a href="/#memorials">Memorials, urns &amp; keepsakes</a> › <span>' + esc(pg.title) + '</span></nav>',
'      <div class="urns-head">',
'        <div>',
'      <h1>' + esc(pg.title) + '</h1>',
'      <p class="lead">' + esc(pg.intro) + '</p>',
pg.note ? '      <p class="small">' + esc(pg.note) + '</p>' : "",
'        </div>',
m.image && credits[m.image] ? '        <div class="urns-media">' + imgTag(credits, m.image, { className: "split-img" }) + '</div>' : "",
'      </div>',
'      <div class="info-grid urn-grid">',
cats,
'      </div>',
generic ? '      <div class="callout"><p>' + esc(pg.browse_text || "") + '</p><p>' + affLink(generic) + '</p></div>' : "",
'      <p class="small">' + esc(m.disclosure || "") + '</p>',
'      ' + pageUpdatedHtml(cfg, "/" + pg.slug + "/"),
'      <p class="back"><a href="/#memorials">← Back to the directory</a></p>',
'    </div>',
'  </article>'].filter(Boolean).join("\n");
  return layout(cfg, { title: pg.seo_title || pg.title, description: pg.meta_description, canonical, body, jsonLd: [breadcrumb, webPageLd(cfg, canonical, pg.seo_title || pg.title, "/" + pg.slug + "/")], modified: modifiedOf(cfg, "/" + pg.slug + "/") });
}

const contactScript = [
'  <script>',
'  (function () {',
'    var form = document.getElementById("contact-form");',
'    if (!form || !window.fetch) return;',
'    var status = document.getElementById("contact-status");',
'    var btn = form.querySelector("button[type=submit]");',
'    var label = btn.textContent;',
'    function show(msg, kind) { status.textContent = msg; status.className = "signup-status " + kind; }',
'    form.addEventListener("submit", function (ev) {',
'      ev.preventDefault();',
'      btn.disabled = true;',
'      btn.textContent = "Sending…";',
'      show("", "");',
'      fetch("/api/contact", {',
'        method: "POST",',
'        headers: { "Content-Type": "application/json", "Accept": "application/json" },',
'        body: JSON.stringify({ name: form.elements.name.value, email: form.elements.email.value, message: form.elements.message.value, company: form.elements.company.value })',
'      }).then(function (res) {',
'        return res.json().catch(function () { return {}; }).then(function (data) { return { ok: res.ok, data: data }; });',
'      }).then(function (r) {',
'        if (r.ok && r.data.ok) {',
'          show(r.data.message || "Thank you, your message has been sent.", "is-ok");',
'          form.reset();',
'        } else {',
'          show(r.data.error || "Sorry, something went wrong. Please try again.", "is-error");',
'        }',
'      }).catch(function () {',
'        show("Sorry, something went wrong. Please check your connection and try again.", "is-error");',
'      }).then(function () {',
'        btn.disabled = false;',
'        btn.textContent = label;',
'      });',
'    });',
'  })();',
'  <\/script>'].join("\n");

function contactPage(cfg) {
  const canonical = cfg.base_url + "/contact/";
  const mail = '<a href="mailto:' + esc(cfg.contact_email) + '">' + esc(cfg.contact_email) + '</a>';
  const breadcrumb = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    "itemListElement": [
      { "@type": "ListItem", "position": 1, "name": cfg.directory_name, "item": cfg.base_url + "/" },
      { "@type": "ListItem", "position": 2, "name": "Contact", "item": canonical }
    ]
  };
  const body = [
'  <article class="detail prose contact-page">',
'    <div class="wrap narrow">',
'      <nav class="breadcrumb" aria-label="Breadcrumb"><a href="/">Home</a> › <span>Contact</span></nav>',
'      <h1>Contact the ' + esc(cfg.directory_name) + '</h1>',
'      <p class="lead">Whether you have a question, have spotted an error in a listing, or run a pet cremation service in Yorkshire and would like to be listed or update your details, you\'re welcome to send us a message. We\'ll reply by email.</p>',
'      <p>You can also email us directly at ' + mail + '.</p>',
'      <form class="signup contact-form" id="contact-form" method="post" action="/api/contact">',
'        <label for="contact-name">Name</label>',
'        <input type="text" id="contact-name" name="name" autocomplete="name" required maxlength="100">',
'        <label for="contact-email">Email</label>',
'        <input type="email" id="contact-email" name="email" autocomplete="email" required maxlength="254">',
'        <label for="contact-message">Message</label>',
'        <textarea id="contact-message" name="message" rows="6" required maxlength="5000"></textarea>',
'        <div class="hp" aria-hidden="true"><label for="contact-company">Leave this field empty</label><input type="text" id="contact-company" name="company" tabindex="-1" autocomplete="off"></div>',
'        <button type="submit">Send message</button>',
'        <p class="signup-status" id="contact-status" role="status" aria-live="polite"></p>',
'        <p class="small">Expert Media only uses your details to reply to your enquiry. Read our <a href="/privacy/">privacy notice</a>.</p>',
'      </form>',
'      <p class="back"><a href="/">← Back to the directory</a></p>',
'    </div>',
'  </article>',
contactScript].join("\n");
  return layout(cfg, { title: "Contact | " + cfg.directory_name, description: "Contact the " + cfg.directory_name + ". Send a message or email " + cfg.contact_email + ".", canonical, body, jsonLd: [breadcrumb] });
}

// ---- Resources section (data/resources.json) ----
function loadResources(cfg) {
  const rel = cfg.resources_file || "data/resources.json";
  const p = path.join(ROOT, rel);
  if (!fs.existsSync(p)) return null;
  const r = JSON.parse(fs.readFileSync(p, "utf8"));
  if (!r || !Array.isArray(r.pages) || !r.pages.length) return null;
  return r;
}

// Inline markup for resource text: **bold** and [label](/path) or [label](https://...).
function rich(s) {
  return esc(s)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, label, url) => /^https?:/.test(url)
      ? '<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + label + '</a>'
      : '<a href="' + url + '">' + label + '</a>');
}
const plainText = (s) => String(s ?? "").replace(/\*\*(.+?)\*\*/g, "$1").replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, "$1");

function resourceBreadcrumb(cfg, items) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    "itemListElement": [{ "@type": "ListItem", "position": 1, "name": cfg.directory_name, "item": cfg.base_url + "/" }]
      .concat(items.map((it, i) => ({ "@type": "ListItem", "position": i + 2, "name": it.name, "item": cfg.base_url + it.path })))
  };
}

function relatedGuides(res, currentSlug) {
  const others = res.pages.filter((p) => p.slug !== currentSlug);
  return [
'      <section class="related-guides" aria-labelledby="related-title">',
'        <h2 id="related-title">Related guides</h2>',
'        <ul>',
others.map((p) => '          <li><a href="/resources/' + esc(p.slug) + '/">' + esc(p.title) + '</a></li>').join("\n"),
'        </ul>',
'        <p>Find and compare providers in the <a href="/#providers">Yorkshire pet cremation directory</a>, see <a href="/#pricing">typical pet cremation costs in Yorkshire</a>, or browse the <a href="/most-popular-pet-urns/">most popular pet urns and memorials</a>. All guides are listed under <a href="/resources/">Resources</a>.</p>',
'      </section>'
  ].join("\n");
}

function renderSection(sec) {
  const out = [];
  if (sec.heading) out.push('      <h2>' + esc(sec.heading) + '</h2>');
  for (const p of sec.paragraphs || []) out.push('      <p>' + rich(p) + '</p>');
  if (sec.list) out.push('      <ul class="guide-list">' + sec.list.map((li) => '<li>' + rich(li) + '</li>').join("") + '</ul>');
  if (sec.table) {
    const t = sec.table;
    out.push('      <div class="table-scroll"><table class="guide-table">');
    if (t.caption) out.push('        <caption>' + esc(t.caption) + '</caption>');
    out.push('        <thead><tr>' + t.headers.map((h) => '<th scope="col">' + esc(h) + '</th>').join("") + '</tr></thead>');
    out.push('        <tbody>' + t.rows.map((r) => '<tr>' + r.map((c, i) => i === 0 ? '<th scope="row">' + rich(c) + '</th>' : '<td>' + rich(c) + '</td>').join("") + '</tr>').join("") + '</tbody>');
    out.push('      </table></div>');
  }
  for (const p of sec.after || []) out.push('      <p>' + rich(p) + '</p>');
  if (sec.after_heading) out.push('      <p>' + rich(sec.after_heading) + '</p>');
  if (sec.after_list) out.push('      <ul class="guide-list">' + sec.after_list.map((li) => '<li>' + rich(li) + '</li>').join("") + '</ul>');
  return out.join("\n");
}

function renderFaqs(faqs, asHeadings) {
  return faqs.map((f) => asHeadings
    ? '      <section class="guide-qa"><h2>' + esc(f.q) + '</h2><p>' + rich(f.a) + '</p></section>'
    : '        <div class="guide-qa"><h3>' + esc(f.q) + '</h3><p>' + rich(f.a) + '</p></div>').join("\n");
}

function faqJsonLd(faqs) {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    "mainEntity": faqs.map((f) => ({ "@type": "Question", "name": plainText(f.q), "acceptedAnswer": { "@type": "Answer", "text": plainText(f.a) } }))
  };
}

function resourcePage(cfg, res, pg) {
  const canonical = cfg.base_url + "/resources/" + pg.slug + "/";
  const isFaq = pg.schema === "FAQPage";
  const jsonLd = [];
  if (isFaq) {
    jsonLd.push(faqJsonLd(pg.faqs || []));
    jsonLd.push(webPageLd(cfg, canonical, pg.seo_title || pg.title, "/resources/" + pg.slug + "/"));
  } else {
    jsonLd.push({
      "@context": "https://schema.org",
      "@type": "Article",
      "headline": pg.seo_title || pg.title,
      "description": pg.meta_description,
      "inLanguage": "en-GB",
      "datePublished": pageRecord(cfg._dates, "/resources/" + pg.slug + "/").published,
      "dateModified": modifiedOf(cfg, "/resources/" + pg.slug + "/"),
      "mainEntityOfPage": canonical,
      "author": { "@type": "Organization", "name": "Expert Media" },
      "publisher": { "@type": "Organization", "name": "Expert Media" }
    });
    if ((pg.faqs || []).length) jsonLd.push(faqJsonLd(pg.faqs));
  }
  jsonLd.push(resourceBreadcrumb(cfg, [{ name: res.hub.nav_label || "Resources", path: "/resources/" }, { name: pg.title, path: "/resources/" + pg.slug + "/" }]));
  const body = [
'  <article class="detail prose guide-page">',
'    <div class="wrap narrow">',
'      <nav class="breadcrumb" aria-label="Breadcrumb"><a href="/">Home</a> › <a href="/resources/">Resources</a> › <span>' + esc(pg.title) + '</span></nav>',
'      <h1>' + esc(pg.title) + '</h1>',
'      <p class="lead">' + rich(pg.lead) + '</p>',
isFaq ? renderFaqs(pg.faqs || [], true) : (pg.sections || []).map(renderSection).join("\n"),
!isFaq && (pg.faqs || []).length ? '      <h2>Common questions</h2>\n      <div class="guide-qas">\n' + renderFaqs(pg.faqs, false) + '\n      </div>' : "",
(pg.sources || []).length ? '      <h2>Sources</h2>\n      <ul class="guide-list">' + pg.sources.map((s) => '<li><a href="' + esc(s.url) + '" target="_blank" rel="noopener noreferrer">' + esc(s.label) + '</a></li>').join("") + '</ul>' : "",
'      <p class="small">Guide updated ' + esc(ukModified(cfg, "/resources/" + pg.slug + "/")) + '. Details and prices can change, so please confirm directly with each provider.</p>',
relatedGuides(res, pg.slug),
'    </div>',
'  </article>'].filter(Boolean).join("\n");
  return layout(cfg, { title: pg.seo_title || pg.title, description: pg.meta_description, canonical, body, jsonLd, modified: modifiedOf(cfg, "/resources/" + pg.slug + "/") });
}

function resourcesHubPage(cfg, res) {
  const hub = res.hub;
  const canonical = cfg.base_url + "/resources/";
  const itemList = {
    "@context": "https://schema.org",
    "@type": "ItemList",
    "name": hub.title,
    "itemListElement": res.pages.map((p, i) => ({ "@type": "ListItem", "position": i + 1, "name": p.title, "url": cfg.base_url + "/resources/" + p.slug + "/" }))
  };
  const cards = res.pages.map((p, i) => [
'        <section class="info-card resource-card" aria-labelledby="res-' + (i + 1) + '">',
'          <h2 id="res-' + (i + 1) + '"><a href="/resources/' + esc(p.slug) + '/">' + esc(p.title) + '</a></h2>',
'          <p>' + esc(p.summary || "") + '</p>',
'          <p class="more"><a href="/resources/' + esc(p.slug) + '/">Read the guide →</a></p>',
'        </section>'].join("\n")).join("\n");
  const body = [
'  <article class="detail resources-hub">',
'    <div class="wrap">',
'      <nav class="breadcrumb" aria-label="Breadcrumb"><a href="/">Home</a> › <span>Resources</span></nav>',
'      <h1>' + esc(hub.title) + '</h1>',
'      <p class="lead">' + rich(hub.intro) + '</p>',
'      <div class="info-grid resource-grid">',
cards,
'      </div>',
localPagesLinks("Local and cost pages"),
'      ' + pageUpdatedHtml(cfg, "/resources/"),
'      <p class="back"><a href="/">← Back to the directory</a></p>',
'    </div>',
'  </article>'].join("\n");
  return layout(cfg, { title: hub.seo_title || hub.title, description: hub.meta_description, canonical, body, jsonLd: [itemList, resourceBreadcrumb(cfg, [{ name: hub.nav_label || "Resources", path: "/resources/" }]), webPageLd(cfg, canonical, hub.seo_title || hub.title, "/resources/")], modified: modifiedOf(cfg, "/resources/") });
}
// ---- end Resources section ----

function notFoundPage(cfg) {
  const body = '  <section class="detail"><div class="wrap narrow">\n      <h1>Page not found</h1>\n      <p class="lead">Sorry, we couldn\'t find that page.</p>\n      <p><a href="/">Go to the ' + esc(cfg.directory_name) + '</a></p>\n    </div></section>';
  return layout(cfg, { title: "Page not found | " + cfg.directory_name, description: "Page not found.", canonical: cfg.base_url + "/404.html", body });
}

function buildLlmsTxt(cfg, providers) {
  const lines = [
    "# " + cfg.directory_name,
    "",
    "> " + cfg.meta_description,
    "",
    "- Website: " + cfg.base_url + "/",
    "- Provider feed (read-only JSON): " + cfg.base_url + "/providers.json",
    "- OpenAPI description: " + cfg.base_url + "/openapi.json",
    "- Agent card: " + cfg.base_url + "/.well-known/agent-card.json",
    "- Region: " + cfg.region_name + " (" + cfg.areas.join(", ") + ")",
    "- Last checked: " + cfg.last_updated,
    "- Last updated: " + formatUkDate(cfg._dates.current_update),
    "- Providers by area: " + cfg.areas.map((a) => a + ": " + cfg._facts.areaCounts[a]).join("; "),
    "- Contact: " + cfg.contact_email,
    "- Publisher: " + cfg.legal_footer,
    ""
  ];
  if (cfg.pricing_guide && cfg.pricing_guide.tiers) {
    lines.push("## Typical Individual Pet Cremation Costs in " + cfg.region_name);
    for (const t of cfg.pricing_guide.tiers) {
      lines.push("- " + t.title + " (" + t.subtitle + "): " + t.range);
    }
    if (cfg.pricing_guide.communal_note) lines.push("- " + cfg.pricing_guide.communal_note);
    lines.push("");
  }
  lines.push("## Key Pages");
  lines.push("- [Directory Homepage](" + cfg.base_url + "/): Searchable directory of " + providers.length + " verified providers, pricing orientation, service types, checklist, and FAQs.");
  if (cfg.memorials_page) lines.push("- [" + cfg.memorials_page.title + "](" + cfg.base_url + "/" + cfg.memorials_page.slug + "/): Guide to popular pet urn and memorial types. Contains clearly labelled affiliate links.");
  const res = loadResources(cfg);
  if (res) {
    lines.push("- [" + res.hub.title + "](" + cfg.base_url + "/resources/): " + plainText(res.hub.intro));
    for (const pg of res.pages) lines.push("  - [" + pg.title + "](" + cfg.base_url + "/resources/" + pg.slug + "/): " + pg.summary);
  }
    for (const pg of AEO_PAGES) lines.push("- [" + pg.title + "](" + cfg.base_url + "/" + pg.slug + "/)");
  lines.push("- [Privacy Notice](" + cfg.base_url + "/privacy/): Expert Media privacy and data handling notice.");
  lines.push("- [Contact](" + cfg.base_url + "/contact/): Contact form and email address (" + cfg.contact_email + ") for questions, corrections and listing enquiries.");
  lines.push("");
  lines.push("## Verified Providers (" + providers.length + ")");
  for (const p of providers) {
    const price = p.starting_price ? " — prices from " + p.starting_price : p.pricing_public ? " — prices published online" : " — prices on request";
    lines.push("- [" + p.name + "](" + cfg.base_url + "/providers/" + p.slug + "/): " + p.town + ", " + p.area + price);
  }
  lines.push("");
  if ((cfg.faqs || []).length) {
    lines.push("## Key Questions Answered on the Homepage");
    for (const f of cfg.faqs) lines.push("- " + f.q);
    lines.push("");
  }
  return lines.join("\n");
}

function buildRobotsTxt(cfg) {
  return [
    "User-agent: GPTBot",
    "Allow: /",
    "",
    "User-agent: OAI-SearchBot",
    "Allow: /",
    "",
    "User-agent: ClaudeBot",
    "Allow: /",
    "",
    "User-agent: PerplexityBot",
    "Allow: /",
    "",
    "User-agent: Google-Extended",
    "Allow: /",
    "",
    "User-agent: *",
    "Allow: /",
    "",
    "Sitemap: " + cfg.base_url + "/sitemap.xml",
    ""
  ].join("\n");
}

const css = [
"/* Expert Media directory template: calm, warm, mobile-first */",
":root{--bg:#f7f4ef;--surface:#fffdfa;--ink:#2f3330;--muted:#5f6661;--line:#e4ddd2;--accent:#5b7a6a;--accent-dark:#44604f;--accent-soft:#e6eee8;--warm:#b98a5e;--warm-soft:#f4eadf;--radius:14px}",
"*{box-sizing:border-box}",
"html{-webkit-text-size-adjust:100%;scroll-behavior:smooth}",
"body{margin:0;background:var(--bg);color:var(--ink);font-family:system-ui,-apple-system,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;font-size:1.0625rem;line-height:1.6}",
"img{max-width:100%;height:auto;display:block}",
"h1,h2,h3{font-family:Georgia,'Iowan Old Style','Palatino Linotype',serif;font-weight:500;line-height:1.25;margin:0 0 .5em;color:#27302b}",
"h1{font-size:clamp(1.9rem,4.6vw,2.75rem)}",
"h2{font-size:clamp(1.4rem,3.2vw,1.9rem)}",
"h3{font-size:1.2rem}",
"a{color:var(--accent-dark)}",
"a:hover{color:var(--warm)}",
".wrap{max-width:1100px;margin:0 auto;padding:0 1.1rem}",
".narrow{max-width:760px}",
".skip{position:absolute;left:-999px;top:0;background:#fff;padding:.5rem 1rem}",
".skip:focus{left:0;z-index:10}",
".visually-hidden{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}",
".site-header{background:var(--surface);border-bottom:1px solid var(--line)}",
".header-inner{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:.5rem 1rem;padding-top:.9rem;padding-bottom:.9rem}",
".brand{display:flex;align-items:center;gap:.55rem;font-family:Georgia,serif;font-size:1.1rem;color:var(--ink);text-decoration:none}",
".brand-mark{width:20px;height:20px;flex:none;display:block}",
".site-header nav{display:flex;flex-wrap:wrap;gap:.2rem .9rem}",
".site-header nav a{text-decoration:none;color:var(--muted);font-size:.96rem}",
".hero{padding:2.2rem 0 2rem;border-bottom:1px solid var(--line)}",
".hero-grid{display:grid;grid-template-columns:1fr;gap:1.6rem;align-items:center}",
"@media (min-width:860px){.hero-grid{grid-template-columns:1.15fr .85fr;gap:2.2rem}}",
".lead{font-size:1.12rem;color:#3d4440;margin-top:.3rem}",
".hero-actions{display:flex;flex-wrap:wrap;gap:.65rem;margin:1.1rem 0 .9rem}",
".btn-primary,.btn-secondary{display:inline-block;padding:.6rem 1.15rem;border-radius:9px;text-decoration:none;font-weight:500;font-size:.98rem}",
".btn-primary{background:var(--accent);color:#fff}",
".btn-primary:hover{background:var(--accent-dark);color:#fff}",
".btn-secondary{background:var(--surface);color:var(--ink);border:1px solid var(--line)}",
".btn-secondary:hover{border-color:var(--accent);color:var(--accent-dark)}",
".hero-meta{color:var(--muted);font-size:.92rem;margin:.3rem 0 .7rem}",
".trust-strip{list-style:none;padding:0;margin:.7rem 0 0;display:flex;flex-wrap:wrap;gap:.45rem .8rem}",
".trust-strip li{font-size:.86rem;background:var(--accent-soft);color:var(--accent-dark);padding:.22rem .65rem;border-radius:999px}",
".hero-img{border-radius:var(--radius);border:1px solid var(--line);box-shadow:0 4px 16px rgba(40,40,30,.08);aspect-ratio:16/9;object-fit:cover;width:100%}",
".providers{padding:2.2rem 0 2.6rem}",
".section-intro{color:#3d4440;max-width:70ch;margin-top:0}",
".filters{display:flex;flex-wrap:wrap;gap:.5rem;margin:1rem 0 .8rem}",
".filter-btn{border:1px solid var(--line);background:var(--surface);color:var(--ink);border-radius:999px;padding:.45rem .95rem;font:inherit;font-size:.95rem;cursor:pointer}",
".filter-btn:hover{border-color:var(--accent)}",
".filter-btn.is-active{background:var(--accent);border-color:var(--accent);color:#fff}",
".toggles{display:flex;flex-wrap:wrap;gap:.4rem 1.4rem;margin-bottom:.6rem;font-size:.97rem}",
".toggles label,.consent{display:flex;align-items:flex-start;gap:.45rem;cursor:pointer}",
"input[type=checkbox]{width:1.1rem;height:1.1rem;margin-top:.25rem;accent-color:var(--accent)}",
".result-count{color:var(--muted);font-size:.92rem;margin:.4rem 0 1rem}",
".grid{display:grid;grid-template-columns:1fr;gap:1rem}",
"@media (min-width:640px){.grid{grid-template-columns:repeat(2,1fr)}}",
"@media (min-width:960px){.grid{grid-template-columns:repeat(3,1fr)}}",
".card{position:relative;background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);padding:1.15rem 1.2rem 1.1rem;display:flex;flex-direction:column;gap:.35rem;box-shadow:0 1px 2px rgba(40,40,30,.04);transition:border-color .18s ease,box-shadow .18s ease,background-color .18s ease}",
".card[hidden]{display:none}",
".card.is-featured{border-color:var(--warm);background:#fffaf4}",
".card:hover{border-color:#c9bfb0;box-shadow:0 4px 14px rgba(40,40,30,.08)}",
".card.is-featured:hover{border-color:#a9794d}",
".card:focus-within{outline:3px solid var(--warm);outline-offset:2px}",
".card-title{display:flex;align-items:flex-start;justify-content:space-between;gap:.6rem}",
".card-title a{color:inherit;text-decoration:none}",
".card-title a::after{content:\"\";position:absolute;inset:0;border-radius:inherit;z-index:1}",
".card-title a:focus-visible{outline:none}",
".card:hover .card-title a{text-decoration:underline}",
".card-chevron{flex:none;color:var(--muted);font-family:system-ui,-apple-system,'Segoe UI',sans-serif;font-size:1.6rem;line-height:1.05;transition:transform .18s ease,color .18s ease}",
".card:hover .card-chevron{transform:translateX(3px);color:var(--accent-dark)}",
"@media (prefers-reduced-motion:reduce){.card,.card-chevron{transition:none}.card:hover .card-chevron{transform:none}}",
".card-place{margin:0;color:var(--muted);font-size:.95rem}",
".badges{display:flex;gap:.4rem;flex-wrap:wrap}",
".badge{font-size:.75rem;letter-spacing:.02em;padding:.1rem .55rem;border-radius:999px;text-transform:uppercase}",
".badge-featured{background:var(--warm-soft);color:#7a5530}",
".badge-appcc{background:var(--accent-soft);color:var(--accent-dark)}",
".tags{list-style:none;padding:0;margin:.3rem 0;display:flex;flex-wrap:wrap;gap:.35rem}",
".tags li{font-size:.82rem;background:#f1ede6;border-radius:6px;padding:.12rem .5rem;color:#454b47}",
".price{margin:.2rem 0;font-size:.97rem}",
".price-muted{color:var(--muted)}",
".card-contacts{display:flex;flex-wrap:wrap;gap:.4rem .9rem;margin-top:auto;padding-top:.4rem;font-size:.95rem}",
".card .card-contacts a{position:relative;z-index:2}",
".more{font-size:.92rem;margin-top:.3rem}",
".no-results{color:var(--muted)}",
".band{padding:2.5rem 0;border-top:1px solid var(--line)}",
".band-surface{background:var(--surface)}",
".tier-grid{display:grid;grid-template-columns:1fr;gap:1.1rem;margin:1.3rem 0 1rem}",
"@media (min-width:740px){.tier-grid{grid-template-columns:repeat(3,1fr)}}",
".tier-card{background:var(--bg);border:1px solid var(--line);border-radius:var(--radius);overflow:hidden;display:flex;flex-direction:column}",
".tier-img{width:100%;aspect-ratio:3/2;object-fit:cover}",
".tier-body{padding:1.1rem 1.15rem 1.2rem}",
".tier-sub{margin:0 0 .4rem;color:var(--muted);font-size:.92rem}",
".tier-range{font-family:Georgia,serif;font-size:1.5rem;color:var(--accent-dark);margin:.2rem 0 .55rem;font-weight:500}",
".tier-detail{margin:0;font-size:.94rem;color:#3d4440}",
".callout{background:var(--warm-soft);border-left:4px solid var(--warm);padding:.8rem 1rem;border-radius:8px;margin:1rem 0 .6rem;font-size:.96rem}",
".info-grid{display:grid;grid-template-columns:1fr;gap:1rem;margin-top:1.2rem}",
"@media (min-width:640px){.info-grid{grid-template-columns:repeat(2,1fr)}}",
"@media (min-width:960px){.info-grid{grid-template-columns:repeat(3,1fr)}}",
".info-card{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);padding:1.1rem 1.15rem}",
".info-media{margin:-1.1rem -1.15rem .85rem}",
".info-img{width:100%;aspect-ratio:16/9;object-fit:cover;border-radius:var(--radius) var(--radius) 0 0}",
".info-card p{margin:0;font-size:.95rem;color:#3d4440}",
".split-card{display:grid;grid-template-columns:1fr;gap:1.4rem;align-items:center;background:var(--bg);border:1px solid var(--line);border-radius:var(--radius);padding:1.2rem}",
"@media (min-width:780px){.split-card{grid-template-columns:.85fr 1.15fr;padding:1.5rem}}",
".split-img{width:100%;aspect-ratio:3/2;object-fit:cover;border-radius:10px}",
".aff-list{padding-left:1.2rem;margin:.7rem 0 .9rem}",
".aff-list li{margin:.45rem 0}",
".aff-tag{font-size:.82rem;color:var(--muted)}",
".checklist{padding-left:1.3rem;margin:1.1rem 0 0}",
".checklist li{margin:.7rem 0;padding-left:.25rem}",
".area-grid{display:grid;grid-template-columns:1fr;gap:1rem;margin-top:1.1rem}",
"@media (min-width:640px){.area-grid{grid-template-columns:repeat(2,1fr)}}",
"@media (min-width:960px){.area-grid{grid-template-columns:repeat(4,1fr)}}",
".area-card{background:var(--bg);border:1px solid var(--line);border-radius:var(--radius);padding:1rem 1.1rem}",
".area-card p{margin:0;font-size:.93rem;color:#3d4440}",
".faq-list{margin-top:1.2rem;display:flex;flex-direction:column;gap:.65rem}",
".faq-item{background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:.85rem 1.1rem}",
".faq-item summary{cursor:pointer;font-weight:600;color:#27302b;list-style:none;display:flex;justify-content:space-between;align-items:center;gap:1rem}",
".faq-item summary::-webkit-details-marker{display:none}",
".faq-item summary::after{content:'+';font-size:1.25rem;color:var(--accent);flex-shrink:0}",
".faq-item[open] summary::after{content:'−'}",
".faq-answer{margin-top:.65rem;color:#3d4440;font-size:.97rem}",
".faq-answer p{margin:0}",
".updates{background:var(--accent-soft);padding:2.4rem 0;border-top:1px solid var(--line)}",
".signup{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);padding:1.1rem 1.2rem;margin-top:1rem}",
".signup label[for=email]{display:block;font-weight:600;margin-bottom:.3rem}",
".signup input[type=email]{width:100%;font:inherit;padding:.6rem .75rem;border:1px solid #cfc7ba;border-radius:8px;background:#fff}",
".consent{margin:.8rem 0;font-size:.95rem}",
".signup button{font:inherit;background:var(--accent);color:#fff;border:0;border-radius:8px;padding:.6rem 1.2rem;cursor:pointer}",
".signup button:hover{background:var(--accent-dark)}",
".signup button[disabled]{opacity:.7;cursor:progress}",
".contact-form label{display:block;font-weight:600;margin:.7rem 0 .3rem}",
".contact-form label[for=contact-name]{margin-top:0}",
".contact-form input[type=text],.contact-form input[type=email],.contact-form textarea{width:100%;font:inherit;padding:.6rem .75rem;border:1px solid #cfc7ba;border-radius:8px;background:#fff;box-sizing:border-box}",
".contact-form textarea{resize:vertical;min-height:8rem}",
".contact-form button{margin-top:.9rem}",
".hp{position:absolute;left:-10000px;width:1px;height:1px;overflow:hidden}",
".signup-status{margin:.7rem 0 0;font-weight:600}",
".signup-status:empty{display:none}",
".signup-status.is-ok{color:var(--accent-dark)}",
".signup-status.is-error{color:#8a3b2a}",
".small{font-size:.86rem;color:var(--muted)}",
".detail{padding:2rem 0 3rem}",
".breadcrumb{font-size:.9rem;color:var(--muted);margin-bottom:1rem}",
".breadcrumb a{color:var(--muted);text-decoration:none}",
".breadcrumb a:hover{text-decoration:underline}",
".back{font-size:.95rem}",
".facts{margin:1.2rem 0;border-top:1px solid var(--line)}",
".facts>div{display:grid;grid-template-columns:1fr;gap:.1rem;padding:.7rem 0;border-bottom:1px solid var(--line)}",
"@media (min-width:560px){.facts>div{grid-template-columns:160px 1fr;gap:1rem}}",
".facts dt{font-weight:600;color:var(--muted)}",
".facts dd{margin:0}",
".tier-list{margin:0 0 .35rem;padding-left:1.1rem}",
".tier-list li{margin:.15rem 0}",
".prose h2{font-size:1.25rem;margin-top:1.6rem}",
".guide-link{margin:.9rem 0 0;font-weight:500}",
".urns-head{display:grid;grid-template-columns:1fr;gap:1.4rem;align-items:center;margin-bottom:1.6rem}",
"@media (min-width:780px){.urns-head{grid-template-columns:1.2fr .8fr}}",
".urn-card h2{font-size:1.2rem}",
".urn-card .aff-list{margin-bottom:0}",
".site-footer{background:#efeae2;border-top:1px solid var(--line);padding:1.8rem 0;font-size:.92rem;color:var(--muted)}",
".footer-legal{color:var(--ink)}",
":focus-visible{outline:3px solid var(--warm);outline-offset:2px}",
".guide-page h2{margin-top:1.8rem}",
".guide-list{padding-left:1.25rem}",
".guide-list li{margin:.35rem 0}",
".guide-qa h2{font-size:1.2rem}",
".guide-qa h3{font-size:1.05rem;margin:1rem 0 .3rem}",
".table-scroll{overflow-x:auto;margin:1rem 0}",
".guide-table{border-collapse:collapse;width:100%;font-size:.93rem;background:var(--surface)}",
".guide-table caption{text-align:left;font-weight:600;margin-bottom:.4rem}",
".guide-table th,.guide-table td{border:1px solid var(--line);padding:.45rem .6rem;text-align:left;vertical-align:top}",
".guide-table thead th{background:#efeae2}",
".related-guides{margin-top:2rem;padding:1rem 1.15rem;background:var(--surface);border:1px solid var(--line);border-radius:var(--radius)}",
".related-guides h2{margin-top:0}",
".resource-card h2{font-size:1.15rem;margin-top:0}",
".resource-card .more{margin-top:.6rem}",
"/* AEO draft additions */",
".arrange{background:var(--surface);border:1px solid var(--line);border-left:4px solid var(--accent);border-radius:var(--radius);padding:1rem 1.15rem;margin:1.2rem 0}",
".arrange h2{font-size:1.25rem;margin-bottom:.4rem}",
".arrange-actions{display:flex;flex-wrap:wrap;gap:.5rem;margin:.6rem 0}",
".arrange-hours{margin:.4rem 0}",
".avail-list{margin:0;padding-left:1.1rem}",
".avail-list li{margin:.15rem 0}",
".local-pages-title{font-size:1.2rem}",
".local-pages ul{padding-left:1.2rem}",
".local-pages li{margin:.25rem 0}",
".landing-page h2{margin-top:1.8rem}",
".landing-card h3{margin-top:0}",
""].join("\n");

const favicon = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#f7f4ef"/><g fill="#5b7a6a"><ellipse cx="16" cy="9.4" rx="4.3" ry="6.2"/><ellipse cx="16" cy="9.4" rx="4.3" ry="6.2" transform="rotate(72 16 16)"/><ellipse cx="16" cy="9.4" rx="4.3" ry="6.2" transform="rotate(144 16 16)"/><ellipse cx="16" cy="9.4" rx="4.3" ry="6.2" transform="rotate(216 16 16)"/><ellipse cx="16" cy="9.4" rx="4.3" ry="6.2" transform="rotate(288 16 16)"/></g><circle cx="16" cy="16" r="3" fill="#f7f4ef"/></svg>\n';

function write(rel, content) {
  const f = path.join(OUT, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, content);
}

function copyImages() {
  const srcDir = path.join(ROOT, "assets", "images");
  if (!fs.existsSync(srcDir)) return 0;
  const dstDir = path.join(OUT, "images");
  fs.mkdirSync(dstDir, { recursive: true });
  let count = 0;
  for (const name of fs.readdirSync(srcDir)) {
    if (name.endsWith(".webp")) {
      fs.copyFileSync(path.join(srcDir, name), path.join(dstDir, name));
      count++;
    }
  }
  return count;
}


// ---- AEO draft additions (local draft only, 24 Dec 2026) ----
function loadAvailability(cfg) {
  const p = path.join(ROOT, "data", (cfg.region_slug || "yorkshire") + "-availability.json");
  if (!fs.existsSync(p)) return {};
  try { return JSON.parse(fs.readFileSync(p, "utf8")).providers || {}; } catch (_) { return {}; }
}
const availOf = (p) => p._avail || {};
const CONFIRM_HOURS = "Please confirm opening hours and same-day availability directly with this provider.";

function priceText(p) {
  if (p.starting_price) return "From " + p.starting_price;
  if (p.pricing_public === true) return "Published on the provider's website";
  return "On request";
}

function tierParts(p) {
  const t = p.pricing_tiers;
  if (!t) return [];
  const parts = [];
  if (t.small_pet) parts.push("Small pets: " + t.small_pet);
  if (t.cat) parts.push("Cats: " + t.cat);
  if (t.dog_small) parts.push("Small dogs: " + t.dog_small);
  if (t.dog_medium) parts.push("Medium dogs: " + t.dog_medium);
  if (t.dog_large) parts.push("Large / XL dogs: " + t.dog_large);
  if (t.communal) parts.push("Communal / non-return: " + t.communal);
  return parts;
}

// Fix 4: discounts and concessions, stated honestly (no concessions are confirmed in the listings).
function discountsParagraph() {
  return '<p class="callout discounts-note" id="discounts"><strong>Discounts and concessions:</strong> This directory does not offer any discounts or promotions of its own. None of the providers listed here currently has a confirmed discount or concession in our listings, such as a reduced rate for more than one pet or through a vet. If cost is a concern, it is perfectly all right to ask your chosen provider directly whether any concession might be available. You may also find our guide to <a href="/resources/low-cost-help-pet-cremation/">low-cost help when pet cremation feels hard to afford</a> useful.</p>';
}

// Fix 3: hours and availability, only where verified.
function availabilityHtml(p) {
  const a = availOf(p);
  const items = [];
  items.push("<li><strong>Opening hours:</strong> " + (a.opening_hours ? esc(a.opening_hours) : "Please confirm opening hours directly with this provider.") + "</li>");
  if (a.same_day === true) items.push("<li><strong>Same-day:</strong> " + esc(a.same_day_note || "Same-day service listed by this provider; please confirm availability.") + "</li>");
  else if (a.same_day_note) items.push("<li><strong>Same-day:</strong> " + esc(a.same_day_note) + " Please confirm same-day availability directly with this provider.</li>");
  else items.push("<li><strong>Same-day:</strong> Please confirm same-day availability directly with this provider.</li>");
  if (a.weekend_note) items.push("<li><strong>Weekends:</strong> " + esc(a.weekend_note) + "</li>");
  else if (a.weekend === true) items.push("<li><strong>Weekends:</strong> The opening hours above include weekend availability.</li>");
  else items.push("<li><strong>Weekends:</strong> Please confirm weekend availability directly with this provider.</li>");
  if (a.availability_note) items.push("<li><strong>Appointments:</strong> " + esc(a.availability_note) + "</li>");
  if (a.booking_url) items.push('<li><strong>Booking page:</strong> <a href="' + esc(a.booking_url) + '" rel="noopener" target="_blank">Book with ' + esc(p.name) + '</a></li>');
  else if (a.booking_note) items.push("<li><strong>Booking:</strong> " + esc(a.booking_note) + "</li>");
  return '<ul class="avail-list">' + items.join("") + "</ul>";
}

function availabilitySummary(p) {
  const a = availOf(p);
  const bits = [];
  bits.push(a.opening_hours ? esc(a.opening_hours) : "Opening hours: please confirm with this provider.");
  if (a.same_day === true) bits.push(esc(a.same_day_note || "Same-day service offered; please confirm."));
  return bits.join(" ");
}

// Fix 2: arrange with this provider.
function arrangeBlock(p) {
  const a = availOf(p);
  const btns = [];
  if (p.phone) {
    for (const n of p.phone.split("/").map((x) => x.trim()).filter(Boolean)) {
      btns.push('<a class="btn-primary" href="' + esc(telHref(n)) + '">Call ' + esc(n) + '</a>');
    }
  }
  if (p.email) btns.push('<a class="btn-secondary" href="mailto:' + esc(p.email) + '">Email ' + esc(p.email) + '</a>');
  if (a.booking_url) btns.push('<a class="btn-secondary" href="' + esc(a.booking_url) + '" rel="noopener" target="_blank">Book online with this provider</a>');
  if (p.website) btns.push('<a class="btn-secondary" href="' + esc(p.website) + '" rel="noopener" target="_blank">Visit the provider\'s website</a>');
  if (p.contact_url && p.contact_url !== p.website) btns.push('<a class="btn-secondary" href="' + esc(p.contact_url) + '" rel="noopener" target="_blank">Provider contact page</a>');
  return [
'      <section class="arrange" aria-labelledby="arrange-title">',
'        <h2 id="arrange-title">Arrange with this provider</h2>',
'        <p>Cremations are arranged directly with ' + esc(p.name) + ', rather than through this directory. You can contact them using the details below, and they will be able to talk you through the arrangements gently and at your own pace.</p>',
'        <div class="arrange-actions">',
'          ' + btns.join("\n          "),
'        </div>',
'        <p class="small arrange-hours">' + availabilitySummary(p) + '</p>',
'        <p class="small">The directory\'s <a href="/contact/">contact page</a> is for questions about the listings themselves, and cannot make arrangements with a provider.</p>',
'      </section>'
  ].join("\n");
}

// Fix 1: query-titled landing pages.
const AEO_PAGES = [
  { slug: "individual-pet-cremation-leeds", city: "Leeds", area: "West Yorkshire", title: "Pet cremation in Leeds: local providers and prices", heading: "Pet cremation in Leeds" },
  { slug: "individual-pet-cremation-sheffield", city: "Sheffield", area: "South Yorkshire", title: "Pet cremation in Sheffield: local providers and prices", heading: "Pet cremation in Sheffield" },
  { slug: "individual-pet-cremation-york", city: "York", area: "North Yorkshire", title: "Pet cremation in York: local providers and prices", heading: "Pet cremation in York" },
  { slug: "individual-pet-cremation-hull", city: "Hull", area: "East Yorkshire", title: "Pet cremation in Hull: local providers and prices", heading: "Pet cremation in Hull" },
  { slug: "individual-pet-cremation-doncaster", city: "Doncaster", area: "South Yorkshire", title: "Pet cremation in Doncaster: local providers and prices", heading: "Pet cremation in Doncaster" },
  { slug: "how-much-does-individual-pet-cremation-cost-yorkshire", title: "How much does dog or cat cremation cost? Yorkshire prices", heading: "How much does dog or cat cremation cost in Yorkshire?" }
];
const cityPages = () => AEO_PAGES.filter((x) => x.city);

function cityGroups(providers, city) {
  const re = new RegExp("\\b" + city + "\\b", "i");
  const local = [], serving = [];
  for (const p of providers) {
    if (re.test(p.town + " " + p.name)) local.push(p);
    else if (re.test(p.notes || "")) serving.push(p);
  }
  return { local, serving };
}

function landingProviderCard(p) {
  const tiers = tierParts(p);
  return [
'        <article class="info-card landing-card">',
'          <h3><a href="/providers/' + esc(p.slug) + '/">' + esc(p.name) + '</a></h3>',
'          <p class="card-place">' + placeText(p, true) + '</p>',
p.notes ? '          <p>' + esc(p.notes) + '</p>' : "",
'          <p class="price">' + (p.starting_price ? 'Individual cremation from <strong>' + esc(p.starting_price) + '</strong>' : esc(priceText(p))) + '</p>',
tiers.length ? '          <ul class="tier-list">' + tiers.map((x) => "<li>" + esc(x) + "</li>").join("") + "</ul>" : "",
'          <p class="small">' + availabilitySummary(p) + '</p>',
'          <div class="card-contacts">\n          ' + contacts(p) + '\n          </div>',
'          <p class="more"><a href="/providers/' + esc(p.slug) + '/">More details and how to arrange →</a></p>',
'        </article>'
  ].filter(Boolean).join("\n");
}

function otherPagesNav(currentSlug, providerCount) {
  return [
'      <nav class="related-guides" aria-label="Other local and cost pages">',
'        <h2>More local and cost pages</h2>',
'        <ul>',
AEO_PAGES.filter((x) => x.slug !== currentSlug).map((x) => '          <li><a href="/' + esc(x.slug) + '/">' + esc(x.title) + '</a></li>').join("\n"),
'          <li><a href="/#providers">All ' + providerCount + ' Yorkshire providers</a></li>',
'        </ul>',
'      </nav>'
  ].join("\n");
}

function providerCityLinks(p) {
  const matches = cityPages().filter((pg) => {
    const { local, serving } = cityGroups([p], pg.city);
    return local.length + serving.length > 0;
  });
  if (!matches.length) return "";
  return [
'      <nav class="related-guides" aria-label="Local pet cremation pages">',
'        <h2>Local pet cremation pages</h2>',
'        <ul>',
matches.map((pg) => '          <li><a href="/' + esc(pg.slug) + '/">' + esc(pg.title) + '</a></li>').join("\n"),
'        </ul>',
'      </nav>'
  ].join("\n");
}

function cityPage(cfg, providers, pg) {
  const canonical = cfg.base_url + "/" + pg.slug + "/";
  const { local, serving } = cityGroups(providers, pg.city);
  const listed = [...local, ...serving];
  const breadcrumb = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    "itemListElement": [
      { "@type": "ListItem", "position": 1, "name": cfg.directory_name, "item": cfg.base_url + "/" },
      { "@type": "ListItem", "position": 2, "name": pg.title, "item": canonical }
    ]
  };
  const itemList = {
    "@context": "https://schema.org",
    "@type": "ItemList",
    "name": pg.title,
    "numberOfItems": listed.length,
    "itemListElement": listed.map((p, i) => ({ "@type": "ListItem", "position": i + 1, "name": p.name, "url": cfg.base_url + "/providers/" + p.slug + "/" }))
  };
  const body = [
'  <article class="detail landing-page">',
'    <div class="wrap">',
'      <nav class="breadcrumb" aria-label="Breadcrumb"><a href="/">Home</a> › <span>' + esc(pg.title) + '</span></nav>',
'      <h1>' + esc(pg.heading || pg.title) + '</h1>',
'      <p class="lead">If you are looking for pet cremation in ' + esc(pg.city) + ', including an individual cremation where your pet is cared for alone and their ashes are returned to you, this page brings together the providers in this directory that are based in the ' + esc(pg.city) + ' area or say they cover ' + esc(pg.city) + '. You arrange the cremation directly with the provider you choose.</p>',
'      <h2>Providers based in the ' + esc(pg.city) + ' area</h2>',
local.length ? '      <div class="info-grid landing-grid">\n' + local.map(landingProviderCard).join("\n") + '\n      </div>' : '      <p>No provider in this directory is based in ' + esc(pg.city) + ' itself.</p>',
'      <h2>Other providers that mention covering ' + esc(pg.city) + '</h2>',
serving.length ? '      <div class="info-grid landing-grid">\n' + serving.map(landingProviderCard).join("\n") + '\n      </div>' : '      <p>No other provider in this directory currently mentions covering ' + esc(pg.city) + ' in its listing.</p>',
'      <p class="small">Coverage can change, and collection may depend on distance, so please check directly with the provider. Other providers elsewhere in ' + esc(pg.area) + ' and across Yorkshire may also be able to help; see <a href="/#providers">all ' + providers.length + ' Yorkshire providers</a>.</p>',
'      ' + pageUpdatedHtml(cfg, "/" + pg.slug + "/"),
'      <h2>Prices and same-day options</h2>',
'      <p>Where a provider publishes its prices, they are shown above and on its listing. Where prices are not published, the provider will give you a quote. Same-day availability and opening hours are shown only where the provider has published them; otherwise, please ask the provider directly. For typical costs across the region, see <a href="/how-much-does-individual-pet-cremation-cost-yorkshire/">how much dog or cat cremation costs in Yorkshire</a>. If you are arranging care after a loss, you may also find <a href="/resources/what-to-do-when-your-pet-dies-at-home/">what to do if your dog or cat dies at home</a> and <a href="/resources/how-and-when-pet-ashes-are-returned/">how and when a pet\'s ashes are returned</a> helpful.</p>',
otherPagesNav(pg.slug, providers.length),
'      <p class="back"><a href="/">← Back to the directory</a></p>',
'    </div>',
'  </article>'
  ].join("\n");
  return layout(cfg, {
    title: pg.title,
    description: "Pet cremation in " + pg.city + ": local providers based in or covering " + pg.city + ", with contact details, published prices where available and how to arrange directly.",
    canonical, body, jsonLd: [itemList, breadcrumb, webPageLd(cfg, canonical, pg.title, "/" + pg.slug + "/")],
    modified: modifiedOf(cfg, "/" + pg.slug + "/"),
  });
}

function costPage(cfg, providers) {
  const pg = AEO_PAGES.find((x) => !x.city);
  const canonical = cfg.base_url + "/" + pg.slug + "/";
  const g = cfg.pricing_guide || {};
  const withPrices = providers.filter((p) => p.starting_price || p.pricing_tiers || p.pricing_public === true);
  const onRequest = providers.filter((p) => !(p.starting_price || p.pricing_tiers || p.pricing_public === true));
  const row = (p) => '          <tr><th scope="row"><a href="/providers/' + esc(p.slug) + '/">' + esc(p.name) + '</a><br><span class="small">' + esc(p.town) + ', ' + esc(p.area) + '</span></th><td>' + esc(priceText(p)) + (tierParts(p).length ? '<ul class="tier-list">' + tierParts(p).map((x) => "<li>" + esc(x) + "</li>").join("") + "</ul>" : "") + '</td></tr>';
  const breadcrumb = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    "itemListElement": [
      { "@type": "ListItem", "position": 1, "name": cfg.directory_name, "item": cfg.base_url + "/" },
      { "@type": "ListItem", "position": 2, "name": pg.title, "item": canonical }
    ]
  };
  const tierLis = (g.tiers || []).map((t) => '        <li><strong>' + esc(t.title) + '</strong> (' + esc(t.subtitle) + '): ' + esc(t.range) + '. ' + esc(t.detail) + '</li>').join("\n");
  const body = [
'  <article class="detail landing-page prose">',
'    <div class="wrap">',
'      <nav class="breadcrumb" aria-label="Breadcrumb"><a href="/">Home</a> › <span>' + esc(pg.title) + '</span></nav>',
'      <h1>' + esc(pg.heading || pg.title) + '</h1>',
'      <p class="lead">' + esc(g.intro || "") + '</p>',
'      <h2>Typical individual cremation prices</h2>',
'      <ul class="guide-list">',
tierLis,
'      </ul>',
g.communal_note ? '      <p class="callout">' + esc(g.communal_note) + '</p>' : "",
'      <h2>Published prices by provider</h2>',
'      <div class="table-scroll">',
'        <table class="guide-table">',
'          <caption>Yorkshire providers with published prices or prices published on their website</caption>',
'          <thead><tr><th scope="col">Provider</th><th scope="col">Individual cremation prices</th></tr></thead>',
'          <tbody>',
withPrices.map(row).join("\n"),
'          </tbody>',
'        </table>',
'      </div>',
onRequest.length ? '      <h2>Providers whose prices are on request</h2>\n      <p>These providers do not publish prices that we could record, so please ask them directly for a quote:</p>\n      <ul class="guide-list">\n' + onRequest.map((p) => '        <li><a href="/providers/' + esc(p.slug) + '/">' + esc(p.name) + '</a> (' + esc(p.town) + ', ' + esc(p.area) + ')</li>').join("\n") + '\n      </ul>' : "",
'      <h2>Discounts and concessions</h2>',
'      ' + discountsParagraph(),
g.sources_note ? '      <p class="small">' + esc(g.sources_note) + '</p>' : "",
'      <p>Prices were checked on ' + esc(cfg.last_updated) + '. Please confirm the current price directly with the provider before making arrangements.</p>',
'      ' + pageUpdatedHtml(cfg, "/" + pg.slug + "/"),
otherPagesNav(pg.slug, providers.length),
'      <p class="back"><a href="/">← Back to the directory</a></p>',
'    </div>',
'  </article>'
  ].filter(Boolean).join("\n");
  return layout(cfg, {
    title: pg.title,
    description: "How much dog or cat cremation costs in Yorkshire: typical individual prices for small pets, cats and dogs, published provider prices, and a note on discounts.",
    canonical, body, jsonLd: [breadcrumb, webPageLd(cfg, canonical, pg.title, "/" + pg.slug + "/")],
    modified: modifiedOf(cfg, "/" + pg.slug + "/"),
  });
}

function localPagesLinks(heading) {
  return [
'      <div class="local-pages">',
'        <h2 class="local-pages-title">' + esc(heading) + '</h2>',
'        <ul>',
AEO_PAGES.map((x) => '          <li><a href="/' + esc(x.slug) + '/">' + esc(x.title) + '</a></li>').join("\n"),
'        </ul>',
'      </div>'
  ].join("\n");
}

// Fix 5: read-only machine-readable files.
function buildProvidersJson(cfg, providers) {
  return JSON.stringify({
    name: cfg.directory_name,
    description: cfg.meta_description,
    url: cfg.base_url + "/",
    region: cfg.region_name,
    areas: cfg.areas,
    last_checked: cfg.last_updated,
    date_modified: cfg._dates.current_update,
    read_only: true,
    note: "Read-only listing of the providers in this directory. Cremations are arranged directly with each provider. Fields that are null have not been verified by the directory; please confirm them directly with the provider.",
    provider_count: providers.length,
    area_counts: cfg._facts.areaCounts,
    providers: providers.map((p) => {
      const a = availOf(p);
      return {
        slug: p.slug,
        name: p.name,
        area: p.area,
        town: p.town,
        postcode: p.postcode || null,
        individual_cremation_price: priceText(p),
        pricing_tiers: p.pricing_tiers ? Object.fromEntries(Object.entries(p.pricing_tiers).filter(([k]) => !["source_url", "verified_on"].includes(k))) : null,
        opening_hours: a.opening_hours || null,
        same_day: a.same_day === true ? true : null,
        same_day_note: a.same_day_note || null,
        weekend: a.weekend === true ? true : null,
        weekend_note: a.weekend_note || null,
        attended: null,
        appointment_note: a.availability_note || null,
        phone: p.phone || null,
        email: p.email || null,
        website: p.website || null,
        contact_url: p.contact_url && p.contact_url !== p.website ? p.contact_url : null,
        booking_url: a.booking_url || null,
        listing_url: cfg.base_url + "/providers/" + p.slug + "/",
        services: (p.services || []).map(tag)
      };
    })
  }, null, 2) + "\n";
}

function buildOpenApi(cfg) {
  const nullableString = { type: ["string", "null"] };
  const nullableBool = { type: ["boolean", "null"] };
  return JSON.stringify({
    openapi: "3.1.0",
    info: {
      title: cfg.directory_name + " – read-only provider listing",
      version: "1.0.0",
      description: "Read-only JSON feed of the pet cremation providers listed by the " + cfg.directory_name + ". No authentication is required. There is no booking API; cremations are arranged directly with each provider."
    },
    servers: [{ url: cfg.base_url }],
    paths: {
      "/providers.json": {
        get: {
          operationId: "listProviders",
          summary: "List all providers in the directory",
          description: "Returns every provider with area, town, individual cremation prices where published, verified hours and availability where known (otherwise null), and contact details.",
          responses: {
            "200": {
              description: "The provider listing.",
              content: { "application/json": { schema: { $ref: "#/components/schemas/ProviderFeed" } } }
            }
          }
        }
      }
    },
    components: {
      schemas: {
        ProviderFeed: {
          type: "object",
          required: ["name", "url", "read_only", "provider_count", "area_counts", "providers"],
          properties: {
            name: { type: "string" },
            description: { type: "string" },
            url: { type: "string", format: "uri" },
            region: { type: "string" },
            areas: { type: "array", items: { type: "string" } },
            last_checked: { type: "string" },
            date_modified: { type: "string" },
            read_only: { type: "boolean", const: true },
            note: { type: "string" },
            provider_count: { type: "integer" },
            area_counts: { type: "object", additionalProperties: { type: "integer" } },
            providers: { type: "array", items: { $ref: "#/components/schemas/Provider" } }
          }
        },
        Provider: {
          type: "object",
          required: ["slug", "name", "area", "town", "individual_cremation_price", "listing_url", "services"],
          properties: {
            slug: { type: "string" },
            name: { type: "string" },
            area: { type: "string", description: "One of North, East, South or West Yorkshire." },
            town: { type: "string" },
            postcode: nullableString,
            individual_cremation_price: { type: "string", description: "Starting price where published, 'Published on the provider's website', or 'On request'." },
            pricing_tiers: { type: ["object", "null"], additionalProperties: { type: "string" } },
            opening_hours: { ...nullableString, description: "Verified opening hours, or null if not verified." },
            same_day: { ...nullableBool, description: "true where same-day service is verified; otherwise null." },
            same_day_note: nullableString,
            weekend: { ...nullableBool, description: "true where weekend opening is verified; otherwise null." },
            weekend_note: { type: ["string", "null"] },
            attended: { ...nullableBool, description: "Attended cremation availability; null if not verified." },
            appointment_note: nullableString,
            phone: nullableString,
            email: nullableString,
            website: nullableString,
            contact_url: nullableString,
            booking_url: { ...nullableString, description: "Direct online booking page, or null if none is recorded." },
            listing_url: { type: "string", format: "uri" },
            services: { type: "array", items: { type: "string" } }
          }
        }
      }
    }
  }, null, 2) + "\n";
}

function buildAgentCard(cfg) {
  return JSON.stringify({
    name: cfg.directory_name,
    description: cfg.meta_description + " This is a read-only information service: there is no live booking API, and cremations are arranged directly with each provider.",
    url: cfg.base_url + "/",
    version: "1.0.0",
    protocolVersion: "0.3.0",
    provider: { organization: "Expert Media", url: cfg.base_url + "/" },
    capabilities: { streaming: false, pushNotifications: false, stateTransitionHistory: false },
    defaultInputModes: ["application/json", "text/plain"],
    defaultOutputModes: ["application/json", "text/plain"],
    readOnly: true,
    skills: [
      {
        id: "list-providers",
        name: "List Yorkshire pet cremation providers",
        description: "Read the static JSON feed of providers, including area, town, published prices, verified hours and availability where known, and contact details.",
        tags: ["directory", "pet cremation", "yorkshire", "read-only"],
        examples: ["Which providers offer individual pet cremation near Leeds?"]
      }
    ],
    resources: {
      providers: cfg.base_url + "/providers.json",
      openapi: cfg.base_url + "/openapi.json",
      llms: cfg.base_url + "/llms.txt",
      sitemap: cfg.base_url + "/sitemap.xml",
      contact: cfg.base_url + "/contact/"
    }
  }, null, 2) + "\n";
}
// ---- end AEO draft additions ----

function buildRegion(configPath) {
  const rawCfg = JSON.parse(fs.readFileSync(configPath, "utf8"));
  const data = JSON.parse(fs.readFileSync(path.join(ROOT, rawCfg.data_file), "utf8"));
  const credits = loadImageCredits();
  rawCfg.region_name = rawCfg.region_name || data.region?.name || rawCfg.region_slug;
  rawCfg.areas = rawCfg.areas || data.region?.areas || [];
  const seen = new Set();
  const availability = loadAvailability(rawCfg);
  const providers = data.providers.map((p) => {
    const slug = p.slug || slugify(p.name);
    if (seen.has(slug)) throw new Error("Duplicate slug: " + slug);
    seen.add(slug);
    return { ...p, slug, _avail: availability[slug] || {} };
  });
  const facts = computeFacts(providers, rawCfg.areas);
  const cfg = applyFacts(rawCfg, facts);
  cfg._facts = facts;
  cfg._dates = loadPageDates(cfg);
  if (cfg.last_updated !== formatUkDate(cfg._dates.listings_checked)) {
    throw new Error("config last_updated must match listings_checked in the page dates file");
  }
  fs.rmSync(OUT, { recursive: true, force: true });
  const imgCount = copyImages();
  write("index.html", indexPage(cfg, providers, credits));
  for (const p of providers) write("providers/" + p.slug + "/index.html", providerPage(cfg, p));
  if (cfg.memorials_page) write(cfg.memorials_page.slug + "/index.html", memorialsPage(cfg, credits));
  write("privacy/index.html", privacyPage(cfg));
  write("contact/index.html", contactPage(cfg));
  const resources = loadResources(cfg);
  if (resources) {
    write("resources/index.html", resourcesHubPage(cfg, resources));
    for (const pg of resources.pages) write("resources/" + pg.slug + "/index.html", resourcePage(cfg, resources, pg));
  }
  for (const pg of AEO_PAGES) write(pg.slug + "/index.html", pg.city ? cityPage(cfg, providers, pg) : costPage(cfg, providers));
  write("providers.json", buildProvidersJson(cfg, providers));
  write("openapi.json", buildOpenApi(cfg));
  write(".well-known/agent-card.json", buildAgentCard(cfg));
  write("404.html", notFoundPage(cfg));
  write("styles.css", css);
  write("favicon.svg", favicon);
  write("robots.txt", buildRobotsTxt(cfg));
  write("llms.txt", buildLlmsTxt(cfg, providers));
  const urls = ["/", ...providers.map((p) => "/providers/" + p.slug + "/"), ...(cfg.memorials_page ? ["/" + cfg.memorials_page.slug + "/"] : []), "/privacy/", "/contact/", ...(resources ? ["/resources/", ...resources.pages.map((pg) => "/resources/" + pg.slug + "/")] : []), ...AEO_PAGES.map((pg) => "/" + pg.slug + "/")];
  write("sitemap.xml", '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + urls.map((u) => "  <url><loc>" + cfg.base_url + u + "</loc><lastmod>" + modifiedOf(cfg, u) + "</lastmod></url>").join("\n") + "\n</urlset>\n");
  const workerSrc = fs.readFileSync(path.join(ROOT, "functions", "api", "subscribe.js"), "utf8")
    .replace("__DIRECTORY__", () => JSON.stringify(cfg.region_slug))
    .replace("__CONSENT_TEXT__", () => JSON.stringify(cfg.email_capture.consent));
  if (workerSrc.includes("__DIRECTORY__") || workerSrc.includes("__CONSENT_TEXT__")) throw new Error("Worker placeholders not filled");
  fs.writeFileSync(path.join(ROOT, "_worker.js"), workerSrc);
  write("_headers", "/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: strict-origin-when-cross-origin\n  X-Frame-Options: SAMEORIGIN\n/images/*\n  Cache-Control: public, max-age=31536000, immutable\n");
  console.log("Built " + cfg.directory_name + ": " + providers.length + " providers, " + imgCount + " images -> " + path.relative(ROOT, OUT) + "/");
}

const args = process.argv.slice(2);
const skipChecks = args.includes("--skip-checks");
const configArgs = args.filter((a) => a !== "--skip-checks");
const configs = configArgs.length ? configArgs : fs.readdirSync(path.join(ROOT, "config")).filter((f) => f.endsWith(".json")).map((f) => path.join("config", f));
if (configs.length !== 1) {
  console.error("Pass exactly one region config, e.g. node scripts/build.mjs config/yorkshire.json");
  process.exit(1);
}
buildRegion(path.resolve(ROOT, configs[0]));
if (!skipChecks) {
  const check = spawnSync(process.execPath, [path.join(ROOT, "scripts", "accuracy.mjs"), "check", configs[0]], { stdio: "inherit" });
  if (check.status) process.exit(check.status || 1);
}
