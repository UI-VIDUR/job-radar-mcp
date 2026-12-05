import type { Company, Job, Source } from "./types";

const UA = "Mozilla/5.0 (compatible; JobRadarMCP/0.2; +https://github.com/UI-VIDUR/job-radar-mcp)";

export class FeedError extends Error {
  constructor(message: string, public status?: number) {
    super(message);
  }
}

async function getJson(url: string, init: RequestInit = {}, timeoutMs = 12000): Promise<any> {
  const res = await fetch(url, {
    ...init,
    headers: { "User-Agent": UA, Accept: "application/json", ...(init.headers || {}) },
    signal: AbortSignal.timeout(timeoutMs),
    cache: "no-store",
  });
  if (!res.ok) throw new FeedError(`HTTP ${res.status} from ${url}`, res.status);
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new FeedError(`Non-JSON response from ${url}`);
  }
}

const hoursSince = (ms: number) => Math.max(0, Math.round((Date.now() - ms) / 36e5));
const str = (v: unknown) => (v == null ? "" : String(v));

function exactDate(
  company: Company, source: Source["ats"], title: string, ms: number | null,
  evidence: Job["dateEvidence"], extra: Omit<Job, "company" | "title" | "postedAt" | "ageHours" | "dateEvidence" | "source">,
): Job {
  const valid = ms != null && Number.isFinite(ms) && ms > 0;
  return {
    company: company.name,
    title,
    postedAt: valid ? new Date(ms!).toISOString() : null,
    ageHours: valid ? hoursSince(ms!) : null,
    dateEvidence: valid ? evidence : "none",
    source,
    ...extra,
  };
}

async function greenhouse(c: Company, s: Extract<Source, { ats: "greenhouse" }>): Promise<Job[]> {
  const data = await getJson(`https://boards-api.greenhouse.io/v1/boards/${s.token}/jobs`);
  if (!Array.isArray(data?.jobs)) throw new FeedError("Greenhouse: no jobs array");
  return data.jobs.map((j: any) =>
    // updated_at is deliberately ignored: companies bulk-touch every job.
    exactDate(c, "greenhouse", str(j.title), j.first_published ? Date.parse(j.first_published) : null,
      "greenhouse.first_published", {
        reqId: j.requisition_id ? str(j.requisition_id) : str(j.id),
        location: str(j.location?.name),
        workplace: null,
        dateRaw: j.first_published ?? null,
        url: str(j.absolute_url),
      }),
  );
}

async function lever(c: Company, s: Extract<Source, { ats: "lever" }>): Promise<Job[]> {
  const data = await getJson(`https://api.lever.co/v0/postings/${s.org}?mode=json`);
  if (!Array.isArray(data)) throw new FeedError("Lever: not an array");
  return data.map((j: any) =>
    exactDate(c, "lever", str(j.text), typeof j.createdAt === "number" ? j.createdAt : null, "lever.createdAt", {
      reqId: str(j.id),
      location: [j.categories?.location, ...(j.categories?.allLocations ?? [])].filter(Boolean).join("; "),
      workplace: j.workplaceType ?? null,
      dateRaw: j.createdAt ? String(j.createdAt) : null,
      url: str(j.hostedUrl || j.applyUrl),
    }),
  );
}

async function ashby(c: Company, s: Extract<Source, { ats: "ashby" }>): Promise<Job[]> {
  const data = await getJson(`https://api.ashbyhq.com/posting-api/job-board/${s.org}`);
  if (!Array.isArray(data?.jobs)) throw new FeedError("Ashby: no jobs array");
  return data.jobs
    .filter((j: any) => j.isListed !== false)
    .map((j: any) =>
      exactDate(c, "ashby", str(j.title), j.publishedAt ? Date.parse(j.publishedAt) : null, "ashby.publishedAt", {
        reqId: str(j.id),
        location: [j.location, ...(j.secondaryLocations ?? []).map((l: any) => l?.location)].filter(Boolean).join("; "),
        workplace: j.workplaceType ?? (j.isRemote ? "Remote" : null),
        dateRaw: j.publishedAt ?? null,
        url: str(j.jobUrl || j.applyUrl),
      }),
    );
}

async function smartrecruiters(c: Company, s: Extract<Source, { ats: "smartrecruiters" }>, keywords: string[]): Promise<Job[]> {
  const out: Job[] = [];
  for (const kw of searchTerms(keywords)) {
    const data = await getJson(
      `https://api.smartrecruiters.com/v1/companies/${s.id}/postings?q=${encodeURIComponent(kw)}&country=in&limit=100`,
    );
    if (!Array.isArray(data?.content)) throw new FeedError("SmartRecruiters: no content array");
    for (const j of data.content) {
      const loc = j.location ?? {};
      out.push(
        exactDate(c, "smartrecruiters", str(j.name), j.releasedDate ? Date.parse(j.releasedDate) : null,
          "smartrecruiters.releasedDate", {
            reqId: str(j.refNumber || j.id),
            location: str(loc.fullLocation || [loc.city, loc.region, loc.country].filter(Boolean).join(", ")),
            workplace: loc.remote ? "Remote" : loc.hybrid ? "Hybrid" : null,
            dateRaw: j.releasedDate ?? null,
            url: `https://jobs.smartrecruiters.com/${s.id}/${j.id}`,
          }),
      );
    }
  }
  return out;
}

export function workdayDays(postedOn: string): number | null {
  const t = postedOn.toLowerCase();
  if (t.includes("today")) return 0;
  if (t.includes("yesterday")) return 1;
  const m = t.match(/(\d+)\+?\s*day/);
  return m ? Number(m[1]) : null;
}

async function workday(c: Company, s: Extract<Source, { ats: "workday" }>, keywords: string[]): Promise<Job[]> {
  const out: Job[] = [];
  for (const kw of searchTerms(keywords)) {
    const data = await getJson(`https://${s.host}/wday/cxs/${s.tenant}/${s.site}/jobs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ appliedFacets: {}, limit: 20, offset: 0, searchText: kw }),
    });
    if (!Array.isArray(data?.jobPostings)) throw new FeedError("Workday: no jobPostings array");
    for (const j of data.jobPostings) {
      const raw = str(j.postedOn);
      const days = workdayDays(raw);
      out.push({
        company: c.name,
        title: str(j.title),
        reqId: Array.isArray(j.bulletFields) && j.bulletFields.length ? str(j.bulletFields[0]) : null,
        location: str(j.locationsText),
        workplace: j.remoteType ?? null,
        postedAt: days == null ? null : new Date(Date.now() - days * 864e5).toISOString().slice(0, 10),
        ageHours: days == null ? null : days * 24,
        dateEvidence: days == null ? "none" : "workday.postedOn",
        dateRaw: raw || null,
        url: `https://${s.host}/en-US/${s.site}${str(j.externalPath)}`,
        source: "workday",
      });
    }
  }
  return out;
}

async function eightfold(c: Company, s: Extract<Source, { ats: "eightfold" }>, keywords: string[]): Promise<Job[]> {
  const out: Job[] = [];
  for (const kw of searchTerms(keywords)) {
    const data = await getJson(
      `https://${s.host}/api/apply/v2/jobs?domain=${encodeURIComponent(s.domain)}&query=${encodeURIComponent(kw)}` +
        `&location=India&start=0&num=50&sort_by=timestamp`,
    );
    if (!Array.isArray(data?.positions)) throw new FeedError("Eightfold: no positions array");
    for (const j of data.positions) {
      out.push(
        exactDate(c, "eightfold", str(j.name), typeof j.t_create === "number" ? j.t_create * 1000 : null, "eightfold.t_create", {
          reqId: str(j.display_job_id || j.ats_job_id || j.id),
          location: Array.isArray(j.locations) ? j.locations.join("; ") : str(j.location),
          workplace: j.work_location_option ?? null,
          dateRaw: j.t_create ? String(j.t_create) : null,
          url: str(j.canonicalPositionUrl) || `https://${s.host}/careers/job/${j.id}`,
        }),
      );
    }
  }
  return out;
}

async function amazon(c: Company, keywords: string[]): Promise<Job[]> {
  const out: Job[] = [];
  for (const kw of searchTerms(keywords)) {
    const data = await getJson(
      `https://www.amazon.jobs/en/search.json?base_query=${encodeURIComponent(kw)}&loc_query=India&country=IND&sort=recent&result_limit=50`,
    );
    if (!Array.isArray(data?.jobs)) throw new FeedError("Amazon: no jobs array");
    for (const j of data.jobs) {
      if (j.country_code && j.country_code !== "IND") continue;
      const ms = j.posted_date ? Date.parse(`${j.posted_date} 00:00 GMT+0530`) : null;
      out.push(
        exactDate(c, "amazon", str(j.title), ms, "amazon.posted_date", {
          reqId: str(j.id_icims),
          location: str(j.normalized_location || j.location),
          workplace: null,
          dateRaw: j.posted_date ?? null,
          url: `https://www.amazon.jobs${str(j.job_path)}`,
        }),
      );
    }
  }
  return out;
}

function searchTerms(keywords: string[]): string[] {
  const base = keywords.length ? keywords : ["frontend", "react"];
  return Array.from(new Set(base.map((k) => k.trim()).filter(Boolean))).slice(0, 3);
}

export async function fetchFromSource(c: Company, s: Source, keywords: string[]): Promise<Job[]> {
  switch (s.ats) {
    case "greenhouse": return greenhouse(c, s);
    case "lever": return lever(c, s);
    case "ashby": return ashby(c, s);
    case "smartrecruiters": return smartrecruiters(c, s, keywords);
    case "workday": return workday(c, s, keywords);
    case "eightfold": return eightfold(c, s, keywords);
    case "amazon": return amazon(c, keywords);
  }
}

export function describeSource(s: Source): string {
  switch (s.ats) {
    case "greenhouse": return `greenhouse:${s.token}`;
    case "lever": return `lever:${s.org}`;
    case "ashby": return `ashby:${s.org}`;
    case "smartrecruiters": return `smartrecruiters:${s.id}`;
    case "workday": return `workday:${s.host}/${s.site}`;
    case "eightfold": return `eightfold:${s.host}`;
    case "amazon": return "amazon.jobs";
  }
}