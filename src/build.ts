import { readFileSync, writeFileSync, mkdirSync, cpSync, rmSync } from "node:fs";
import { BOROUGHS, CATEGORIES, type Category, type Resource } from "./types.ts";
import { site } from "./site.ts";

const root = new URL("..", import.meta.url);
const dist = new URL("dist/", root);

const resources: Resource[] = JSON.parse(
  readFileSync(new URL("src/data/resources.json", root), "utf8"),
);

// --- validation -----------------------------------------------------------

// Sites whose HTTPS certificate is broken (browsers show a warning) but which load fine over
// plain HTTP. Remove a host once its certificate is fixed.
const HTTP_ONLY_HOSTS = new Set(["fsnny1.org", "bronxmovil.org"]);

// Phrases that mean a note is talking to volunteers, not visitors.
const RESEARCH_WORDS =
  /\b(in this session|when checked|fetch(ed)?|TLS|certificate|404|rate-limited|NYS (SSP )?directory|per NYS|lists? (it|this|the)|source|confirmed (via|in|by))\b/i;
const PHONE = /^(\d{3}|(1-)?\d{3}-[\dA-Z]{3}-[\dA-Z]{4,})( ext\. \d+)?$/;

const errors: string[] = [];
const seen = new Set<string>();
for (const [i, r] of resources.entries()) {
  const where = `#${i} ${r.name ?? "(no name)"}`;
  if (!r.name) errors.push(`${where}: missing name`);
  if (seen.has(r.name)) errors.push(`${where}: duplicate name`);
  seen.add(r.name);
  if (!(r.category in CATEGORIES)) errors.push(`${where}: unknown category "${r.category}"`);
  for (const b of r.boroughs ?? []) {
    if (!BOROUGHS.includes(b)) errors.push(`${where}: unknown borough "${b}"`);
  }
  if (!r.boroughs?.length) errors.push(`${where}: no boroughs`);
  if (!/^https:\/\//.test(r.url) && !HTTP_ONLY_HOSTS.has(/^http:\/\/([^/:]+)/.exec(r.url)?.[1] ?? "")) {
    errors.push(`${where}: url must be https`);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(r.verified_on ?? "")) errors.push(`${where}: verified_on must be YYYY-MM-DD`);
  // notes are shown to visitors. Where a fact came from belongs in source_notes or verified_from.
  const leak = RESEARCH_WORDS.exec(r.notes ?? "");
  if (leak) errors.push(`${where}: notes say "${leak[0]}"; move research details to source_notes`);
  if (r.phone && !PHONE.test(r.phone)) errors.push(`${where}: phone "${r.phone}" should look like 212-555-0100, 212-555-0100 ext. 12, or 988`);
}
if (errors.length) {
  console.error(`resources.json has ${errors.length} problem(s):\n  ${errors.join("\n  ")}`);
  process.exit(1);
}
if (process.argv.includes("--check")) {
  console.log(`resources.json OK (${resources.length} entries)`);
  process.exit(0);
}

// --- rendering ------------------------------------------------------------

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

// Vanity numbers like 1-800-BOWERY-1 dial the matching keypad digits.
const KEYPAD: Record<string, string> = Object.fromEntries(
  ["ABC", "DEF", "GHI", "JKL", "MNO", "PQRS", "TUV", "WXYZ"].flatMap((ls, i) => [...ls].map((l) => [l, String(i + 2)])),
);

/** "718-526-2400 ext. 2080" -> "tel:+17185262400,2080" (the comma waits, then dials the extension). */
const telHref = (phone: string) => {
  const [main, ext] = phone.split(/\s*(?:ext\.?|x)\s*(?=\d+$)/i);
  const digits = main.toUpperCase().replace(/[A-Z]/g, (l) => KEYPAD[l]).replace(/\D/g, "");
  const number = digits.length <= 4 ? digits : `+${digits.length === 10 ? "1" + digits : digits}`;
  return `tel:${number}${ext ? `,${ext}` : ""}`;
};

/** "2026-10-07" -> "Oct 7, 2026" */
const humanDate = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

const time = (iso: string) => `<time datetime="${iso}">${humanDate(iso)}</time>`;


const mapHref = (address: string) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;

const card = (r: Resource) => `
<li class="card" data-category="${r.category}" data-boroughs="${esc(r.boroughs.join("|"))}">
  <h3><a href="${esc(r.url)}" rel="noopener">${esc(r.name)}</a></h3>
  <p class="where">${r.boroughs.map(esc).join(" · ")}</p>
  <p class="desc">${esc(r.description)}</p>
  ${r.services.length ? `<ul class="tags">${r.services.map((s) => `<li>${esc(s)}</li>`).join("")}</ul>` : ""}
  <p class="actions">
    ${r.phone ? `<a class="btn" href="${telHref(r.phone)}">Call ${esc(r.phone)}</a>` : ""}
    ${r.address ? `<a class="btn" href="${mapHref(r.address)}" rel="noopener">Map: <span class="addr">${esc(r.address)}</span></a>` : ""}
    <a class="btn" href="${esc(r.url)}" rel="noopener">Website<span class="sr"> for ${esc(r.name)}</span></a>
  </p>
  ${r.notes ? `<p class="note">${esc(r.notes)}</p>` : ""}
  <p class="verified">Last checked ${time(r.verified_on)}.${r.confidence === "medium" ? " Not yet confirmed with the provider, so call ahead." : ""}</p>
</li>`;

const byCategory = Object.entries(CATEGORIES)
  .map(([key, label]) => ({
    key: key as Category,
    label,
    items: resources
      .filter((r) => r.category === key)
      .sort((a, b) => a.name.localeCompare(b.name)),
  }))
  .filter((c) => c.items.length);

const lastChecked = resources.map((r) => r.verified_on).sort().at(-1)!;

/** Absolute URL for a file in dist/. index.html maps to its directory, e.g. "/". */
const pageUrl = (file: string) => new URL(file.replace(/(^|\/)index\.html$/, "$1"), site.url + "/").href;

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(site.title)}</title>
<meta name="description" content="${esc(site.description)}">
<link rel="canonical" href="${pageUrl("index.html")}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Harm Reduction NYC">
<meta property="og:locale" content="en_US">
<meta property="og:title" content="${esc(site.title)}">
<meta property="og:description" content="${esc(site.description)}">
<meta property="og:url" content="${pageUrl("index.html")}">
<meta name="twitter:card" content="summary">
<script type="application/ld+json">${JSON.stringify({
  "@context": "https://schema.org",
  "@type": "WebSite",
  name: "Harm Reduction NYC",
  url: pageUrl("index.html"),
  description: site.description,
  publisher: { "@type": "Organization", name: site.orgName, url: site.orgUrl },
}).replace(/</g, "\\u003c")}</script>
<meta name="theme-color" content="#111111">
<script>document.documentElement.classList.add("js")</script>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/styles.css">
</head>
<body>
<a class="skip" href="#directory">Skip to resources</a>

<aside class="emergency" aria-label="Emergency">
  <strong>Overdose? Call 911.</strong> Give naloxone, do rescue breaths, stay with them.
  New York's Good Samaritan law protects you and the person overdosing from most drug possession charges.
  <span class="lines">
    <a href="tel:988">988 crisis line</a>
    <a href="tel:+18004843731">Never Use Alone: 800-484-3731</a>
  </span>
</aside>

<header class="hero">
  <h1>harmreduction<span>nyc</span></h1>
  <p>${esc(site.tagline)}</p>
</header>

<main id="directory">
  <form class="filters" role="search" id="filters">
    <label>Search <input type="search" id="q" placeholder="naloxone, showers, Bronx, Spanish…" autocomplete="off"></label>
    <label>Borough
      <select id="borough">
        <option value="">All boroughs</option>
        ${BOROUGHS.slice(0, 5).map((b) => `<option>${b}</option>`).join("")}
      </select>
    </label>
    <label>Type
      <select id="category">
        <option value="">Everything</option>
        ${byCategory.map((c) => `<option value="${c.key}">${esc(c.label)}</option>`).join("")}
      </select>
    </label>
    <p id="count" aria-live="polite"></p>
  </form>

  <nav aria-label="Sections">
    <details class="toc">
      <summary>Jump to a section</summary>
      <ul>${byCategory.map((c) => `<li><a href="#${c.key}">${esc(c.label)}</a></li>`).join("")}</ul>
    </details>
  </nav>

  ${byCategory
    .map(
      (c) => `<section id="${c.key}" data-section="${c.key}">
    <h2>${esc(c.label)}</h2>
    <ul class="cards">${c.items.map(card).join("")}</ul>
  </section>`,
    )
    .join("\n")}
  <p id="empty" hidden>Nothing matches. Try fewer words, or call 311 / 988 for help finding services.</p>
</main>

<footer>
  <p>Something wrong, closed, or missing? <a href="${site.editUrl}">Tell us</a>. Services change often, so call ahead when you can.</p>
  <p>Directory last checked ${time(lastChecked)}. Not medical advice. In an emergency, call 911.</p>
  <p>Maintained by <a href="${site.orgUrl}">${esc(site.orgName)}</a>. <a href="${site.donateUrl}">Support this work</a>. <a href="/press/">Press</a>.</p>
</footer>
<script src="/filter.js" defer></script>
</body>
</html>
`;


// --- press kit ------------------------------------------------------------

const count = (pred: (r: Resource) => boolean) => resources.filter(pred).length;
const boroughCounts = BOROUGHS.slice(0, 5).map((b) => `${b} ${count((r) => r.boroughs.includes(b))}`).join(", ");
const wideCount = count((r) => r.boroughs.every((b) => !BOROUGHS.slice(0, 5).includes(b)));
const categoryCounts = [...byCategory]
  .sort((a, b) => b.items.length - a.items.length)
  .map((c) => `${c.label} ${c.items.length}`)
  .join(", ");

const shots = [
  { file: "phone-light.png", alt: "harmreductionnyc.com on a phone: emergency banner, search box and the first syringe service listings", caption: "Phone, light mode" },
  { file: "phone-dark.png", alt: "harmreductionnyc.com on a phone in dark mode, filtered to showers", caption: "Phone, dark mode, searching “showers”" },
  { file: "desktop.png", alt: "harmreductionnyc.com on a laptop screen showing listing cards in a grid", caption: "Desktop" },
];

const pressTitle = "Press kit · Harm Reduction NYC";
const pressDescription = "Facts, boilerplate, screenshots and contact for reporters covering harmreductionnyc.com.";
const pressHtml = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(pressTitle)}</title>
<meta name="description" content="${esc(pressDescription)}">
<link rel="canonical" href="${pageUrl("press/index.html")}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Harm Reduction NYC">
<meta property="og:title" content="${esc(pressTitle)}">
<meta property="og:description" content="${esc(pressDescription)}">
<meta property="og:url" content="${pageUrl("press/index.html")}">
<meta property="og:image" content="${pageUrl("press/phone-light.png")}">
<meta name="theme-color" content="#111111">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/styles.css">
</head>
<body class="press">
<header class="hero">
  <p class="crumb"><a href="/">harmreductionnyc.com</a></p>
  <h1>Press kit</h1>
  <p>Everything you need to write about harmreductionnyc.com. Screenshots and the logo are free to use with credit to Don't Forget the Streets.</p>
</header>

<main>
  <section aria-labelledby="contact">
    <h2 id="contact">Press contact</h2>
    <p>${esc(site.pressContact)}, ${esc(site.orgName)}<br>
    <a href="mailto:${site.pressEmail}">${site.pressEmail}</a></p>
    <p>We can arrange interviews, an outreach shift with our volunteers on a Thursday night on the Lower East Side, and introductions to providers who have confirmed their listings.</p>
  </section>

  <section aria-labelledby="facts">
    <h2 id="facts">Fact sheet</h2>
    <dl class="facts">
      <dt>What it is</dt><dd>A free directory of harm reduction and street services in New York City.</dd>
      <dt>Launched</dt><dd>${esc(site.launched)}</dd>
      <dt>Listings</dt><dd>${resources.length} services in ${byCategory.length} categories (last checked ${time(lastChecked)})</dd>
      <dt>By borough</dt><dd>${boroughCounts}, plus ${wideCount} citywide, statewide or national services</dd>
      <dt>By category</dt><dd>${esc(categoryCounts)}</dd>
      <dt>How to search</dt><dd>Plain words (“showers,” “Spanish,” “Bronx”), a borough filter, tap to call and tap for directions</dd>
      <dt>Privacy</dt><dd>No app, no login, no ads, no tracking</dd>
      <dt>Built for</dt><dd>Cheap phones on weak signal: one light page, and every listing still shows without JavaScript</dd>
      <dt>How listings are checked</dt><dd>Volunteers check each listing by hand against the provider's own website and the New York State syringe program directory. Every listing shows the date it was last checked, and providers are invited to confirm their own.</dd>
      <dt>Cost</dt><dd>Free to use. Built and maintained by volunteers.</dd>
      <dt>Code and data</dt><dd>Open source: <a href="${site.repoUrl}">${esc(site.repoUrl.replace("https://", ""))}</a>. The full listing data is at <a href="/resources.json">/resources.json</a>.</dd>
    </dl>
  </section>

  <section aria-labelledby="about">
    <h2 id="about">Boilerplate</h2>
    <h3>One line</h3>
    <p class="copy">harmreductionnyc.com is a free directory of New York City harm reduction services, maintained by the volunteer outreach group Don't Forget the Streets.</p>
    <h3>About harmreductionnyc.com</h3>
    <p class="copy">harmreductionnyc.com is a free, plain directory of ${resources.length} harm reduction and street services across New York City's five boroughs, from syringe programs, overdose prevention centers and naloxone to shelter, Code Blue warming centers, showers, dental care, phones and replacement IDs. It needs no app or login, has no ads or tracking, and shows the date each listing was last checked.</p>
    <h3>About Don't Forget the Streets</h3>
    <p class="copy">${esc(site.orgName)} is a volunteer-run harm reduction outreach group in New York City. For more than six years, volunteers have walked the Lower East Side on Thursday nights with naloxone, supplies and information. The group also runs naloxone trainings and tabling, and is fiscally sponsored by Pact Collective, a 501(c)(3). <a href="${site.orgUrl}">${esc(site.orgUrl.replace("https://", ""))}</a></p>
  </section>

  <section aria-labelledby="images">
    <h2 id="images">Screenshots and logo</h2>
    <ul class="shots">
      ${shots.map((s) => `<li><figure><a href="/press/${s.file}"><img src="/press/${s.file}" alt="${esc(s.alt)}" loading="lazy"></a><figcaption>${esc(s.caption)} · <a href="/press/${s.file}" download>Download PNG</a></figcaption></figure></li>`).join("\n      ")}
      <li><figure><a href="/press/logo.svg"><img class="logo" src="/press/logo.svg" alt="Harm Reduction NYC logo" loading="lazy"></a><figcaption>Logo · <a href="/press/logo.svg" download>SVG</a> · <a href="/press/logo.png" download>PNG</a></figcaption></figure></li>
    </ul>
  </section>
</main>

<footer>
  <p>In an emergency, call 911. For the directory itself, go to <a href="/">harmreductionnyc.com</a>.</p>
</footer>
</body>
</html>
`;

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
cpSync(new URL("public/", root), dist, { recursive: true });

// Every HTML page the build emits. The sitemap is generated from this list, so a new page
// only needs adding here to be indexed.
const pages: { file: string; html: string; lastmod: string }[] = [
  { file: "index.html", html, lastmod: lastChecked },
  { file: "press/index.html", html: pressHtml, lastmod: lastChecked },
];
mkdirSync(new URL("press/", dist), { recursive: true });
for (const p of pages) writeFileSync(new URL(p.file, dist), p.html);

const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${pages.map((p) => `  <url><loc>${esc(pageUrl(p.file))}</loc><lastmod>${p.lastmod}</lastmod></url>`).join("\n")}
</urlset>
`;
writeFileSync(new URL("sitemap.xml", dist), sitemap);
writeFileSync(new URL("robots.txt", dist), `User-agent: *\nAllow: /\n\nSitemap: ${pageUrl("sitemap.xml")}\n`);

writeFileSync(new URL("resources.json", dist), JSON.stringify(resources, null, 2));
console.log(
  `Built dist/ with ${resources.length} resources in ${byCategory.length} categories, ${pages.length} page(s) in sitemap.xml`,
);
