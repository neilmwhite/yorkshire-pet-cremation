// Expert Media directory template: email signup endpoint (Cloudflare Pages advanced-mode worker).
// scripts/build.mjs fills in the DIRECTORY and CONSENT_TEXT placeholders from the region config
// and writes the result to _worker.js, which is uploaded with the deployment (not served as a static file).
// Binding required on the Pages project: D1 database "expert-media-signups" bound as SIGNUPS_DB.
// Handles POST /api/subscribe and POST /api/contact; every other request is passed through to the static assets.

const DIRECTORY = "yorkshire";
const CONSENT_TEXT = "Yes, please email me occasional updates from the Yorkshire Pet Cremation Directory. I understand I can unsubscribe at any time.";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

function isTruthy(v) {
  if (v === true) return true;
  if (typeof v === "number") return v === 1;
  if (typeof v === "string") return ["true", "yes", "on", "1"].includes(v.trim().toLowerCase());
  return false;
}

async function readInput(request) {
  const type = (request.headers.get("content-type") || "").toLowerCase();
  if (type.includes("application/json")) {
    const data = await request.json();
    return data && typeof data === "object" ? data : {};
  }
  if (type.includes("application/x-www-form-urlencoded") || type.includes("multipart/form-data")) {
    const form = await request.formData();
    const out = {};
    for (const [k, v] of form.entries()) out[k] = typeof v === "string" ? v : "";
    return out;
  }
  // Unknown content type: try JSON, then form encoding.
  const text = await request.text();
  try {
    const data = JSON.parse(text);
    if (data && typeof data === "object") return data;
  } catch (_) {}
  return Object.fromEntries(new URLSearchParams(text));
}

function sourcePath(input, request) {
  let p = typeof input.source_path === "string" ? input.source_path : "";
  if (!p) {
    const ref = request.headers.get("referer");
    if (ref) { try { p = new URL(ref).pathname; } catch (_) {} }
  }
  p = p.split("?")[0].split("#")[0];
  return p.startsWith("/") ? p.slice(0, 200) : "/";
}

async function handleSubscribe(request, env) {
  if (request.method !== "POST") {
    return new Response(JSON.stringify({ ok: false, error: "Method not allowed." }), {
      status: 405,
      headers: { "content-type": "application/json; charset=utf-8", allow: "POST" },
    });
  }

  let input;
  try { input = await readInput(request); } catch (_) {
    return json({ ok: false, error: "Please enter a valid email address." }, 400);
  }

  // Honeypot: real visitors never fill this hidden field. Pretend success and store nothing.
  if (typeof input.website === "string" && input.website.trim() !== "") {
    return json({ ok: true, status: "subscribed", message: "Thank you, you're signed up. You can unsubscribe at any time." });
  }

  const email = String(input.email ?? "").trim().toLowerCase();
  if (!email || email.length > 254 || !EMAIL_RE.test(email)) {
    return json({ ok: false, error: "Please enter a valid email address." }, 400);
  }
  if (!isTruthy(input.consent)) {
    return json({ ok: false, error: "Please tick the box to agree to receive occasional updates." }, 400);
  }
  if (!env.SIGNUPS_DB) {
    return json({ ok: false, error: "Sorry, sign-ups are temporarily unavailable. Please try again later." }, 503);
  }

  try {
    const result = await env.SIGNUPS_DB
      .prepare("INSERT OR IGNORE INTO signups (directory, email, consented, consent_text, source_path) VALUES (?, ?, 1, ?, ?)")
      .bind(DIRECTORY, email, CONSENT_TEXT, sourcePath(input, request))
      .run();
    const changes = result && result.meta ? result.meta.changes : 0;
    if (changes > 0) {
      return json({ ok: true, status: "subscribed", message: "Thank you, you're signed up. You can unsubscribe at any time." });
    }
    return json({ ok: true, status: "already_subscribed", message: "You're already signed up for updates. You can unsubscribe at any time." });
  } catch (err) {
    return json({ ok: false, error: "Sorry, something went wrong. Please try again later." }, 500);
  }
}

// Contact form endpoint: validates the submission and stores it in D1 table "contact_messages".
// (Cloudflare Pages does not support send_email bindings, so no notification email is sent from here.)
const CONTACT_OK = "Thank you, your message has been sent. We'll reply by email.";

function wantsJson(request) {
  const accept = (request.headers.get("accept") || "").toLowerCase();
  const type = (request.headers.get("content-type") || "").toLowerCase();
  return accept.includes("application/json") || type.includes("application/json");
}

function htmlEscape(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// Without JavaScript the browser posts the form directly, so reply with a small page (or JSON for fetch()).
function contactReply(request, body, status = 200) {
  if (wantsJson(request)) return json(body, status);
  const title = body.ok ? "Message sent" : "Message not sent";
  const text = body.ok ? body.message : body.error;
  const html = '<!doctype html>\n<html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>' + title + '</title><link rel="stylesheet" href="/styles.css"></head><body><main id="main"><section class="detail"><div class="wrap narrow"><h1>' + title + '</h1><p class="lead">' + htmlEscape(text || "") + '</p><p><a href="/contact/">Back to the contact page</a> · <a href="/">Home</a></p></div></section></main></body></html>\n';
  return new Response(html, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}

async function handleContact(request, env) {
  if (request.method !== "POST") {
    return new Response(JSON.stringify({ ok: false, error: "Method not allowed." }), {
      status: 405,
      headers: { "content-type": "application/json; charset=utf-8", allow: "POST" },
    });
  }

  let input;
  try { input = await readInput(request); } catch (_) {
    return contactReply(request, { ok: false, error: "Please fill in your name, email address and message." }, 400);
  }

  // Honeypot: real visitors never fill this hidden field. Pretend success and store nothing.
  if (typeof input.company === "string" && input.company.trim() !== "") {
    return contactReply(request, { ok: true, status: "received", message: CONTACT_OK });
  }

  const name = String(input.name ?? "").trim().replace(/\s+/g, " ");
  const email = String(input.email ?? "").trim().toLowerCase();
  const message = String(input.message ?? "").trim();
  if (!name || name.length > 100) {
    return contactReply(request, { ok: false, error: "Please enter your name (up to 100 characters)." }, 400);
  }
  if (!email || email.length > 254 || !EMAIL_RE.test(email)) {
    return contactReply(request, { ok: false, error: "Please enter a valid email address." }, 400);
  }
  if (message.length < 2 || message.length > 5000) {
    return contactReply(request, { ok: false, error: "Please enter a message (up to 5,000 characters)." }, 400);
  }
  if (!env.SIGNUPS_DB) {
    return contactReply(request, { ok: false, error: "Sorry, the contact form is temporarily unavailable. Please email us instead." }, 503);
  }

  try {
    await env.SIGNUPS_DB
      .prepare("INSERT INTO contact_messages (directory, name, email, message) VALUES (?, ?, ?, ?)")
      .bind(DIRECTORY, name, email, message)
      .run();
    return contactReply(request, { ok: true, status: "received", message: CONTACT_OK });
  } catch (err) {
    return contactReply(request, { ok: false, error: "Sorry, something went wrong. Please try again later or email us directly." }, 500);
  }
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === "/api/subscribe" || pathname === "/api/subscribe/") {
      return handleSubscribe(request, env);
    }
    if (pathname === "/api/contact" || pathname === "/api/contact/") {
      return handleContact(request, env);
    }
    return env.ASSETS.fetch(request);
  },
};
