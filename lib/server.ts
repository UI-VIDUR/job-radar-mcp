import { createMcpHandler } from "mcp-handler";
import { z } from "zod";
import { incrementWindow } from "./cache";
import { COMPANIES, findCompany } from "./companies";
import {
  DEFAULT_LOCATIONS, DEFAULT_SEARCH_TERMS, DEFAULT_TITLE_KEYWORDS, checkJobLink, discoverFeeds, fetchCompany,
  findFreshJobs, locationFit, titleMatches,
} from "./jobs";

export const VERSION = "0.2.0";
export const HOMEPAGE_URL = process.env.HOMEPAGE_URL || "https://www.vidurtuli.com/products/job-radar";

// Tool calls allowed per IP per hour. Protocol messages (initialize, tools/list) are not counted.
const RATE_LIMIT_PER_HOUR = Number(process.env.RATE_LIMIT_PER_HOUR || 60);

const json = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data, null, 1) }] });

function registerTools(server: Parameters<Parameters<typeof createMcpHandler>[0]>[0]) {
  server.registerTool(
    "find_fresh_jobs",
    {
      title: "Find fresh jobs",
      description:
        "Pull jobs straight from company hiring systems (Greenhouse, Lever, Ashby, SmartRecruiters, Workday, Eightfold, Amazon) " +
        "and return roles posted within the last N hours. Defaults: frontend/UI/React/React Native titles in Delhi NCR or remote-India; " +
        "change titleKeywords, searchTerms and locations for other roles or cities. Every job carries dateEvidence (which feed field " +
        "the date came from). Companies without a usable feed are returned in checkByHand with their careers page. Results are cached " +
        "for ~30 minutes. A full sweep of ~60 companies can take 30-50s when the cache is cold; pass `tiers` or `companies` to split it.",
      inputSchema: {
        hours: z.number().int().min(1).max(720).default(48).describe("Posting-age window in hours"),
        tiers: z.array(z.enum(["named", "ncr", "gcc", "services"])).optional()
          .describe("Company groups: named = curated target list, ncr = Indian product/consumer companies, gcc = big tech/GCCs, services = consulting"),
        companies: z.array(z.string()).optional().describe("Only these companies (partial names ok). Overrides tiers."),
        titleKeywords: z.array(z.string()).optional()
          .describe("Job title must contain one of these, e.g. ['backend', 'node', 'golang']. Defaults to a frontend/UI/mobile list."),
        searchTerms: z.array(z.string()).max(3).optional()
          .describe("Queries for search-based feeds (Workday, Amazon, Eightfold, SmartRecruiters). Default: frontend, react, react native"),
        locations: z.array(z.string()).optional()
          .describe(`Preferred cities or regions, e.g. ['bengaluru', 'bangalore']. Default: ${DEFAULT_LOCATIONS.join(", ")}. Remote-India roles are always included.`),
        includeOtherIndia: z.boolean().default(false).describe("Also return India jobs outside the preferred locations"),
        includeUndated: z.boolean().default(true).describe("Return matching jobs whose feed has no posting date, in a separate list"),
        includeSeniorTitles: z.boolean().default(false)
          .describe("By default titles with backend/QA/manager/staff/principal/architect are excluded. Set true to keep them (interns still excluded)."),
      },
    },
    async (a) =>
      json(
        await findFreshJobs({
          hours: a.hours,
          tiers: a.tiers,
          companies: a.companies,
          titleKeywords: a.titleKeywords?.length ? a.titleKeywords : DEFAULT_TITLE_KEYWORDS,
          searchTerms: a.searchTerms?.length ? a.searchTerms : DEFAULT_SEARCH_TERMS,
          locations: a.locations,
          includeOtherIndia: a.includeOtherIndia,
          includeUndated: a.includeUndated,
          includeSeniorTitles: a.includeSeniorTitles,
        }),
      ),
  );

  server.registerTool(
    "list_company_jobs",
    {
      title: "List one company's jobs",
      description: "All current openings for one company from its hiring-system feed, optionally filtered to frontend titles and NCR/remote-India locations. No date window.",
      inputSchema: {
        company: z.string().describe("Company name (partial ok), e.g. 'MongoDB'"),
        frontendOnly: z.boolean().default(true),
        ncrOrRemoteOnly: z.boolean().default(true),
      },
    },
    async ({ company, frontendOnly, ncrOrRemoteOnly }) => {
      const c = findCompany(company);
      if (!c) return json({ error: `Unknown company '${company}'. Use list_companies or discover_feeds.` });
      const { jobs, result } = await fetchCompany(c, DEFAULT_SEARCH_TERMS);
      const filtered = jobs
        .filter((j) => !frontendOnly || titleMatches(j.title, DEFAULT_TITLE_KEYWORDS))
        .map((j) => ({ ...j, locationFit: locationFit(j) }))
        .filter((j) => !ncrOrRemoteOnly || (j.locationFit && j.locationFit !== "other-india"));
      return json({ result, count: filtered.length, jobs: filtered });
    },
  );

  server.registerTool(
    "check_job_link",
    {
      title: "Check a job link",
      description: "Open an apply/job URL and report HTTP status, final URL after redirects, and any 'closed / no longer accepting' wording found.",
      inputSchema: { url: z.string().url() },
    },
    async ({ url }) => json(await checkJobLink(url)),
  );

  server.registerTool(
    "list_companies",
    {
      title: "List configured companies",
      description: "The companies this server knows, their group, careers page and the feeds it will try.",
      inputSchema: {},
    },
    async () =>
      json(COMPANIES.map((c) => ({ name: c.name, tier: c.tier, careersUrl: c.careersUrl, feeds: c.sources.map((s) => s.ats) }))),
  );

  server.registerTool(
    "discover_feeds",
    {
      title: "Discover a company's job feed",
      description: "Probe Greenhouse, Lever, Ashby and SmartRecruiters for a company using its name and any slug guesses, and report which answer.",
      inputSchema: { company: z.string(), slugs: z.array(z.string()).max(4).optional() },
    },
    async ({ company, slugs }) => json(await discoverFeeds(company, slugs)),
  );
}

function clientIp(req: Request): string {
  return (
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip") ||
    "unknown"
  );
}

async function countToolCalls(req: Request): Promise<number> {
  if (req.method !== "POST") return 0;
  try {
    const body = await req.clone().json();
    const msgs = Array.isArray(body) ? body : [body];
    return msgs.filter((m) => m?.method === "tools/call").length;
  } catch {
    return 0;
  }
}

/** Builds the route handler for an MCP endpoint at `${basePath}/mcp`. */
export function createRoute(basePath: string) {
  const handler = createMcpHandler(
    registerTools,
    { serverInfo: { name: "job-radar", version: VERSION } },
    { basePath, maxDuration: 60, verboseLogs: false },
  );

  return async function route(req: Request): Promise<Response> {
    // Someone opened the endpoint in a browser: send them to the docs instead of a protocol error.
    const accept = req.headers.get("accept") || "";
    if (req.method === "GET" && accept.includes("text/html") && !accept.includes("text/event-stream")) {
      return Response.redirect(HOMEPAGE_URL, 302);
    }

    // Optional private mode: set MCP_KEY to require ?key=... or a Bearer token.
    const key = process.env.MCP_KEY;
    if (key) {
      const u = new URL(req.url);
      const bearer = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
      if (u.searchParams.get("key") !== key && bearer !== key) {
        return new Response("Unauthorized", { status: 401 });
      }
    }

    const calls = await countToolCalls(req);
    if (calls > 0 && RATE_LIMIT_PER_HOUR > 0) {
      const hour = Math.floor(Date.now() / 3_600_000);
      const used = await incrementWindow(`jr:rl:${clientIp(req)}:${hour}`, 3600);
      if (used > RATE_LIMIT_PER_HOUR) {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: null,
            error: {
              code: -32029,
              message: `Rate limit reached (${RATE_LIMIT_PER_HOUR} tool calls per hour on the shared server). Try again next hour, or self-host: ${HOMEPAGE_URL}`,
            },
          }),
          { status: 429, headers: { "Content-Type": "application/json", "Retry-After": "3600" } },
        );
      }
    }

    return handler(req);
  };
}
