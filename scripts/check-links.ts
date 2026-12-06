// Checks every resource URL and reports anything that isn't reachable.
// Run monthly and on resource PRs (see .github/workflows/check-links.yml).
//
// Many working sites (NY state health pages, Cloudflare-fronted nonprofits)
// refuse automated requests with 403/429 or drop the connection. Those are
// reported as warnings so they stay visible without failing the job. Only
// responses that mean "this page is gone" fail it.
import { appendFileSync, readFileSync } from "node:fs";
import type { Resource } from "../src/types.ts";

const resources: Resource[] = JSON.parse(
  readFileSync(new URL("../src/data/resources.json", import.meta.url), "utf8"),
);

const USER_AGENT = "Mozilla/5.0 (compatible; harmreductionnyc-linkcheck/1.0; +https://harmreductionnyc.com)";
const TIMEOUT_MS = 20_000;
const RETRY_DELAY_MS = 3_000;

type Verdict = "ok" | "warn" | "fail";
type Result = { verdict: Verdict; detail: string; url: string; names: string[] };

// Status codes that a bot wall, rate limiter or login gate returns for a page
// that works fine in a browser. 405 on a plain GET is a WAF refusal (e.g.
// dental.nyu.edu), not a missing page.
const BLOCKED_STATUSES = new Set([401, 403, 405, 406, 429, 451, 999]);
// Network errors where the host clearly no longer exists or has a broken cert.
const DEAD_ERRORS = new Set(["ENOTFOUND", "CERT_HAS_EXPIRED", "ERR_TLS_CERT_ALTNAME_INVALID"]);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const errorCode = (e: unknown): string => {
  const err = e as { name?: string; code?: string; cause?: { code?: string; message?: string } };
  if (err.name === "TimeoutError") return "TIMEOUT";
  return err.cause?.code ?? err.code ?? err.cause?.message ?? (e as Error).message;
};

const classifyStatus = (status: number): Verdict => {
  if (status < 400) return status < 300 ? "ok" : "warn"; // 3xx here = redirect without a usable Location
  if (BLOCKED_STATUSES.has(status)) return "warn";
  if (status >= 520 && status <= 530) return "warn"; // Cloudflare edge errors; often bot filtering in front of a working origin
  return "fail";
};

const attempt = async (url: string): Promise<{ verdict: Verdict; detail: string; retry: boolean }> => {
  try {
    const res = await fetch(url, {
      redirect: "follow",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { "user-agent": USER_AGENT, accept: "text/html,application/xhtml+xml,application/pdf,*/*;q=0.8" },
    });
    await res.body?.cancel();
    const verdict = classifyStatus(res.status);
    return { verdict, detail: String(res.status), retry: res.status === 429 || res.status >= 500 };
  } catch (e) {
    const code = errorCode(e);
    return { verdict: DEAD_ERRORS.has(code) ? "fail" : "warn", detail: code, retry: code !== "ENOTFOUND" };
  }
};

const check = async (url: string): Promise<Omit<Result, "names">> => {
  let r = await attempt(url);
  if (r.verdict !== "ok" && r.retry) {
    await sleep(RETRY_DELAY_MS);
    r = await attempt(url);
  }
  return { verdict: r.verdict, detail: r.detail, url };
};

// Several resources share a URL; check each once.
const byUrl = new Map<string, string[]>();
for (const r of resources) byUrl.set(r.url, [...(byUrl.get(r.url) ?? []), r.name]);

// Hit each host one request at a time so shared hosts (health.ny.gov, nyc.gov)
// don't rate-limit us, while different hosts run in parallel.
const byHost = new Map<string, string[]>();
for (const url of byUrl.keys()) {
  const host = new URL(url).hostname.replace(/^www\./, "");
  byHost.set(host, [...(byHost.get(host) ?? []), url]);
}

const results: Result[] = [];
await Promise.all(
  [...byHost.values()].map(async (urls) => {
    for (const url of urls) results.push({ ...(await check(url)), names: byUrl.get(url)! });
  }),
);

const failures = results.filter((r) => r.verdict === "fail");
const warnings = results.filter((r) => r.verdict === "warn");
const line = (r: Result) => `${r.detail.padEnd(8)} ${r.names.join(" / ")}  ${r.url}`;
const inActions = !!process.env.GITHUB_ACTIONS;

if (warnings.length) {
  console.log(`\n${warnings.length} link(s) couldn't be verified automatically (bot blocking or network trouble):`);
  for (const r of warnings) {
    console.log(`  ${line(r)}`);
    if (inActions) console.log(`::warning title=Unverified link (${r.detail})::${r.names.join(" / ")} ${r.url}`);
  }
}
if (failures.length) {
  console.log(`\n${failures.length} link(s) look dead:`);
  for (const r of failures) {
    console.log(`  ${line(r)}`);
    if (inActions) console.log(`::error title=Dead link (${r.detail})::${r.names.join(" / ")} ${r.url}`);
  }
}

const ok = results.length - failures.length - warnings.length;
const summary = `${ok} OK, ${warnings.length} unverified, ${failures.length} dead (${results.length} unique URLs, ${resources.length} resources)`;
console.log(`\n${summary}`);

if (process.env.GITHUB_STEP_SUMMARY) {
  const rows = [...failures, ...warnings]
    .map((r) => `| ${r.verdict === "fail" ? "❌ dead" : "⚠️ unverified"} | ${r.detail} | ${r.names.join(" / ")} | ${r.url} |`)
    .join("\n");
  appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    `### Link check\n\n${summary}\n\n` +
      (rows ? `| Result | Code | Resource | URL |\n|---|---|---|---|\n${rows}\n\nUnverified links are usually bot blocking; open them in a browser if one looks suspicious.\n` : ""),
  );
}

if (failures.length) process.exit(1);
