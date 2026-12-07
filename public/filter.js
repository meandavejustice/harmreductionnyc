// Progressive enhancement: the full list renders without JS; this only filters it.
// The filter form is hidden until the <html class="js"> flag is set, so no-JS visitors
// never see controls that do nothing.
const form = document.getElementById("filters");
const q = document.getElementById("q");
const borough = document.getElementById("borough");
const category = document.getElementById("category");
const count = document.getElementById("count");
const empty = document.getElementById("empty");
const cards = [...document.querySelectorAll(".card")];
const sections = [...document.querySelectorAll("[data-section]")];

// Citywide/statewide/national services apply to every borough.
const WIDE = ["Citywide", "Statewide", "National"];

// Lowercase and drop accents so "movil" finds "Móvil".
const fold = (s) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

// Search text is read from the cards themselves (name, boroughs, description, tags, address,
// notes, section name) instead of being duplicated into the HTML, which keeps the page small.
const PARTS = "h3, .where, .desc, .tags, .addr, .note";
const index = new Map(
  cards.map((el) => [
    el,
    fold([...el.querySelectorAll(PARTS), el.closest("section").querySelector("h2")].map((n) => n.textContent).join(" ")),
  ]),
);

let announce;

function apply() {
  const terms = fold(q.value).split(/\s+/).filter(Boolean);
  const b = borough.value;
  const c = category.value;
  let shown = 0;
  for (const el of cards) {
    const bs = el.dataset.boroughs.split("|");
    const ok =
      (!c || el.dataset.category === c) &&
      (!b || bs.includes(b) || bs.some((x) => WIDE.includes(x))) &&
      terms.every((t) => index.get(el).includes(t));
    el.hidden = !ok;
    if (ok) shown++;
  }
  for (const s of sections) s.hidden = !s.querySelector(".card:not([hidden])");
  empty.hidden = shown > 0;

  // The count is a live region: only fill it while filtering, and wait for typing to pause
  // so screen readers announce one result instead of one per keystroke.
  const filtering = terms.length || b || c;
  clearTimeout(announce);
  announce = setTimeout(() => {
    count.textContent = filtering ? `Showing ${shown} of ${cards.length}` : "";
  }, 500);

  const params = new URLSearchParams();
  if (q.value) params.set("q", q.value);
  if (b) params.set("borough", b);
  if (c) params.set("type", c);
  try {
    history.replaceState(null, "", params.size ? `?${params}` : location.pathname);
  } catch {}
}

// Restore filters from the URL so outreach workers can share filtered links.
const params = new URLSearchParams(location.search);
q.value = params.get("q") ?? "";
borough.value = params.get("borough") ?? "";
category.value = params.get("type") ?? "";

for (const el of [q, borough, category]) el.addEventListener("input", apply);
// Enter / "Go" on a phone keyboard: close the keyboard so the results are visible.
form.addEventListener("submit", (e) => {
  e.preventDefault();
  q.blur();
});
apply();
