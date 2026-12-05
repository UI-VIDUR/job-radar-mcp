import { describeSource, fetchFromSource } from "./ats";
import { cacheGet, cacheSet } from "./cache";
import { COMPANIES } from "./companies";
import type { Company, Job, Source, Tier } from "./types";

export const DEFAULT_TITLE_KEYWORDS = [
  "frontend", "front-end", "front end", "ui engineer", "ui developer", "react", "next.js", "nextjs",
  "react native", "javascript", "typescript", "web developer", "web engineer", "mobile engineer",
  "mobile developer", "sde 2", "sde-2", "sde ii",
];
export const DEFAULT_SEARCH_TERMS = ["frontend", "react", "react native"];
export const DEFAULT_LOCATIONS = ["gurgaon", "gurugram", "noida", "delhi", "ncr", "faridabad", "ghaziabad"];

const EXCLUDE_WORDS = [
  "intern", "internship", "trainee", "apprentice", "backend", "back-end", "back end", "golang", "data engineer",
  "data scientist", "sdet", "qa", "quality", "test engineer", "manager", "director", "principal", "staff", "head of",
  "vp", "architect",
];
const DEFAULT_EXCLUDE = new RegExp(`\\b(${EXCLUDE_WORDS.join("|")})\\b`, "i");

/** Exclusion list for a search: never excludes a word the user is searching for (e.g. "backend", "manager"). */
export function excludeFor(titleKeywords: string[], includeSeniorTitles = false): RegExp | null {
  const base = includeSeniorTitles ? ["intern", "internship", "trainee", "apprentice"] : EXCLUDE_WORDS;
  const wanted = titleKeywords.map((k) => k.toLowerCase());
  const words = base.filter((w) => !wanted.some((k) => k.includes(w) || w.includes(k)));
  return words.length ? new RegExp(`\\b(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\b`, "i") : null;
}
const NATIVE_ONLY = /\b(android|ios|swift|kotlin)\b/i;
const REMOTE = /\bremote\b/i;
const INDIA = /[Ii]ndia|INDIA|\bIND?\b/;
const OTHER_INDIA = /bengaluru|bangalore|hyderabad|pune|mumbai|chennai|kolkata|ahmedabad|jaipur|kochi|chandigarh/i;
const MULTI = /^\d+\s+locations?$/i;

// Cache lifetimes. Feeds change slowly; failures are retried sooner.
const FEED_TTL_SECONDS = 30 * 60;
const FAILURE_TTL_SECONDS = 5 * 60;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const wordsRegex = (words: string[]) => new RegExp(`\\b(${words.map((w) => escape(w.trim())).filter(Boolean).join("|")})\\b`, "i");

export type LocationFit = "preferred-location" | "remote-india" | "remote-unspecified" | "multiple-check" | "other-india";

export function locationFit(job: Job, preferred: RegExp = wordsRegex(DEFAULT_LOCATIONS)): LocationFit | null {
  const loc = `${job.location} ${job.workplace ?? ""}`;
  if (preferred.test(loc)) return "preferred-location";
  if (REMOTE.test(loc)) return INDIA.test(loc) ? "remote-india" : "remote-unspecified";
  if (MULTI.test(job.location.trim())) return "multiple-check";
  if (INDIA.test(loc) || OTHER_INDIA.test(loc)) return "other-india";
  return null;
}

export function titleMatches(title: string, keywords: string[], exclude: RegExp | null = DEFAULT_EXCLUDE): boolean {
  const t = title.toLowerCase();
  if (exclude && exclude.test(t)) return false;
  if (NATIVE_ONLY.test(t) && !/react native/i.test(t)) return false;
  return keywords.some((k) => t.includes(k.toLowerCase()));
}

const resolved = new Map<string, Source>();

export interface CompanyResult {
  company: string;
  status: "ok" | "no-feed" | "failed";
  feed?: string;
  error?: string;
  careersUrl: string;
  totalJobs?: number;
  cached?: boolean;
}

type CompanyFetch = { jobs: Job[]; result: CompanyResult };

export async function fetchCompany(c: Company, searchTerms: string[]): Promise<CompanyFetch> {
  if (!c.sources.length) {
    return { jobs: [], result: { company: c.name, status: "no-feed", careersUrl: c.careersUrl } };
  }
  const key = `jr:v1:${c.name}:${[...searchTerms].sort().join(",").toLowerCase()}`;
  const hit = await cacheGet<CompanyFetch>(key);
  if (hit) return { jobs: hit.jobs, result: { ...hit.result, cached: true } };

  const fresh = await fetchCompanyLive(c, searchTerms);
  await cacheSet(key, fresh, fresh.result.status === "ok" ? FEED_TTL_SECONDS : FAILURE_TTL_SECONDS);
  return fresh;
}

async function fetchCompanyLive(c: Company, searchTerms: string[]): Promise<CompanyFetch> {
  const known = resolved.get(c.name);
  const order = known ? [known, ...c.sources.filter((s) => s !== known)] : c.sources;
  const errors: string[] = [];
  for (const s of order) {
    try {
      const jobs = await fetchFromSource(c, s, searchTerms);
      resolved.set(c.name, s);
      return {
        jobs,
        result: { company: c.name, status: "ok", feed: describeSource(s), careersUrl: c.careersUrl, totalJobs: jobs.length },
      };
    } catch (e: any) {
      errors.push(`${describeSource(s)}: ${e?.message ?? e}`);
    }
  }
  return { jobs: [], result: { company: c.name, status: "failed", error: errors.join(" | "), careersUrl: c.careersUrl } };
}

export async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (i < items.length) {
        const idx = i++;
        out[idx] = await fn(items[idx]);
      }
    }),
  );
  return out;
}

export interface FreshQuery {
  hours: number;
  titleKeywords: string[];
  searchTerms: string[];
  locations?: string[];
  companies?: string[];
  tiers?: Tier[];
  includeOtherIndia: boolean;
  includeUndated: boolean;
  includeSeniorTitles?: boolean;
}

export type MatchedJob = Job & { locationFit: LocationFit };

export async function findFreshJobs(q: FreshQuery) {
  let list = COMPANIES;
  if (q.companies?.length) {
    const wanted = q.companies.map((n) => n.toLowerCase().replace(/[^a-z0-9]/g, ""));
    list = list.filter((c) => wanted.some((w) => c.name.toLowerCase().replace(/[^a-z0-9]/g, "").includes(w)));
  } else if (q.tiers?.length) {
    list = list.filter((c) => q.tiers!.includes(c.tier));
  }

  const preferred = wordsRegex(q.locations?.length ? q.locations : DEFAULT_LOCATIONS);
  const exclude = excludeFor(q.titleKeywords, q.includeSeniorTitles);

  const results = await mapLimit(list, 12, (c) => fetchCompany(c, q.searchTerms));

  const fresh: MatchedJob[] = [];
  const undated: MatchedJob[] = [];
  const seen = new Set<string>();
  for (const { jobs } of results) {
    for (const j of jobs) {
      if (!titleMatches(j.title, q.titleKeywords, exclude)) continue;
      const fit = locationFit(j, preferred);
      if (!fit) continue;
      if (fit === "other-india" && !q.includeOtherIndia) continue;
      const key = `${j.company}|${j.reqId ?? j.url}`;
      if (seen.has(key)) continue;
      seen.add(key);
      // Cached jobs carry the age from when they were fetched; recompute from postedAt.
      const ageHours = j.postedAt ? Math.max(0, Math.round((Date.now() - Date.parse(j.postedAt)) / 36e5)) : j.ageHours;
      const m = { ...j, ageHours, locationFit: fit };
      if (ageHours == null) {
        if (q.includeUndated) undated.push(m);
      } else if (j.source === "workday" ? ageHours < q.hours : ageHours <= q.hours) {
        fresh.push(m);
      }
    }
  }
  fresh.sort((a, b) => (a.ageHours ?? 0) - (b.ageHours ?? 0));

  const companyResults = results.map((r) => r.result);
  return {
    queriedAt: new Date().toISOString(),
    windowHours: q.hours,
    preferredLocations: q.locations?.length ? q.locations : DEFAULT_LOCATIONS,
    counts: {
      companies: list.length,
      feedsOk: companyResults.filter((r) => r.status === "ok").length,
      fromCache: companyResults.filter((r) => r.cached).length,
      noFeed: companyResults.filter((r) => r.status === "no-feed").length,
      failed: companyResults.filter((r) => r.status === "failed").length,
      fresh: fresh.length,
      undated: undated.length,
    },
    fresh,
    undated,
    checkByHand: companyResults
      .filter((r) => r.status !== "ok")
      .map((r) => ({ company: r.company, careersUrl: r.careersUrl, reason: r.status === "no-feed" ? "no public feed" : r.error })),
    feeds: companyResults.filter((r) => r.status === "ok").map((r) => ({ company: r.company, feed: r.feed, totalJobs: r.totalJobs })),
  };
}

const CLOSED = [
  "no longer accepting", "no longer available", "no longer open", "job has expired", "position has been filled",
  "this job is closed", "job is no longer", "posting has expired", "job not found", "page not found",
  "the job you are looking for", "position is closed", "this position has been closed",
];

export async function checkJobLink(url: string) {
  const checkedAt = new Date().toISOString();
  try {
    const res = await fetch(url, {
      redirect: "follow",
      headers: { "User-Agent": "Mozilla/5.0 (compatible; JobRadarMCP/0.2)", Accept: "text/html,application/json" },
      signal: AbortSignal.timeout(12000),
      cache: "no-store",
    });
    const body = (await res.text()).slice(0, 400_000).toLowerCase();
    const signals = CLOSED.filter((p) => body.includes(p));
    const finalUrl = res.url;
    if (/[?&]error=true/.test(finalUrl)) signals.push("greenhouse redirected to board with error=true");
    const looksOpen = res.ok && signals.length === 0;
    return {
      url, finalUrl, httpStatus: res.status, checkedAt, closedSignals: signals, looksOpen,
      note: looksOpen
        ? "Page loaded with no 'closed' wording. JS-rendered pages (e.g. Workday) can't be fully read this way."
        : "Treat as closed or unreachable unless confirmed in a browser.",
    };
  } catch (e: any) {
    return { url, finalUrl: null, httpStatus: null, checkedAt, closedSignals: [], looksOpen: false, note: `Fetch failed: ${e?.message ?? e}` };
  }
}

export async function discoverFeeds(company: string, slugs?: string[]) {
  const base = company.toLowerCase().replace(/[^a-z0-9]/g, "");
  const guesses = Array.from(new Set([...(slugs ?? []), base, company.toLowerCase().replace(/\s+/g, "-")])).slice(0, 6);
  const fake: Company = { name: company, tier: "named", careersUrl: "", sources: [] };
  const tries: Source[] = guesses.flatMap((g) => [
    { ats: "greenhouse", token: g } as Source,
    { ats: "lever", org: g } as Source,
    { ats: "ashby", org: g } as Source,
    { ats: "smartrecruiters", id: g } as Source,
  ]);
  const found = await mapLimit(tries, 8, async (s) => {
    try {
      const jobs = await fetchFromSource(fake, s, ["frontend"]);
      return { feed: describeSource(s), source: s, jobs: jobs.length };
    } catch {
      return null;
    }
  });
  return {
    company,
    tried: tries.map(describeSource),
    working: found.filter(Boolean),
    note: "SmartRecruiters returns an empty list (not an error) for unknown names, so 0-job SmartRecruiters hits are probably false. Workday/Eightfold hosts can't be guessed - find them on the careers page.",
  };
}
