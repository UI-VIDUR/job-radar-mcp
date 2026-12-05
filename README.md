# Job Radar MCP

**Fresh jobs straight from company hiring systems, not stale job boards.**

Job Radar is an [MCP](https://modelcontextprotocol.io) server that lets Claude, Cursor, VS Code or any MCP client pull openings directly from the hiring systems companies use: **Greenhouse, Lever, Ashby, SmartRecruiters, Workday, Eightfold and Amazon.jobs**. Ask in plain language and get roles posted in the last few hours, each with proof of where its posting date came from.

Try asking:

- *"Find React jobs in Delhi NCR posted in the last 24 hours."*
- *"Any new backend roles in Bengaluru at product companies this week?"*
- *"Is this Razorpay job link still open?"*

## Why

Job boards show a role hours or days after it goes live, and their "posted" dates are often reset by reposts. Job Radar reads each company's own feed, so you see new roles as soon as they are published and can apply before the applicant pile builds up.

- **Real posting dates.** Every job carries `dateEvidence`, the feed field its date came from (for example `greenhouse.first_published`). Greenhouse's `updated_at` is deliberately ignored because companies bulk-touch every job.
- **Honest about gaps.** Companies with no public feed come back in `checkByHand` with their careers page, instead of being silently skipped.
- **About 60 companies built in**, focused on India: product companies, big tech and GCCs, and consulting firms. Add any company in a few lines.

## Quick start (hosted)

Endpoint:

```
https://mcp.vidurtuli.com/job-radar/mcp
```

The hosted server is free to use and rate limited to 60 tool calls per hour per IP.

### Claude Code

```bash
claude mcp add --transport http job-radar https://mcp.vidurtuli.com/job-radar/mcp
```

### Claude (web and desktop)

Add a custom connector and paste the endpoint URL above.

### Cursor

`~/.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "job-radar": { "url": "https://mcp.vidurtuli.com/job-radar/mcp" }
  }
}
```

### VS Code

`.vscode/mcp.json`:

```json
{
  "servers": {
    "job-radar": { "type": "http", "url": "https://mcp.vidurtuli.com/job-radar/mcp" }
  }
}
```

### Clients that only support stdio

```json
{
  "mcpServers": {
    "job-radar": { "command": "npx", "args": ["-y", "mcp-remote", "https://mcp.vidurtuli.com/job-radar/mcp"] }
  }
}
```

## Tools

| Tool | What it does |
|---|---|
| `find_fresh_jobs` | Sweeps company feeds and returns roles posted within the last N hours. Filter by `titleKeywords`, `searchTerms`, `locations`, `tiers` or `companies`. |
| `list_company_jobs` | All current openings at one company, optionally filtered to frontend titles and NCR/remote-India. |
| `check_job_link` | Opens an apply link and reports status, redirects and any "no longer accepting" wording. |
| `list_companies` | The configured companies, their group, careers page and feeds. |
| `discover_feeds` | Probes Greenhouse, Lever, Ashby and SmartRecruiters to find which one a company uses. |

### Defaults and how to change them

Out of the box, `find_fresh_jobs` looks for **frontend / UI / React / React Native** roles in **Delhi NCR or remote-India**. Everything is a parameter, so you can just ask your assistant for something else:

| Parameter | Default | Example |
|---|---|---|
| `hours` | `48` | `24` |
| `titleKeywords` | frontend, react, ui engineer, ... | `["backend", "node", "golang"]` |
| `searchTerms` | frontend, react, react native | `["backend", "node"]` (used by Workday, Amazon, Eightfold, SmartRecruiters) |
| `locations` | gurgaon, gurugram, noida, delhi, ncr, ... | `["bengaluru", "bangalore"]` |
| `tiers` | all | `["ncr", "gcc"]` |
| `includeOtherIndia` | `false` | `true` to include all Indian cities |
| `includeSeniorTitles` | `false` | `true` to keep manager/staff/principal/architect/backend titles |

Remote-India roles are always included. A full sweep of every company takes 30 to 50 seconds when the cache is cold; results are cached for about 30 minutes, so repeat queries are fast.

## Adding a company

1. Ask your assistant to run `discover_feeds` for the company, or find the hiring system on its careers page (look for `greenhouse.io`, `lever.co`, `ashbyhq.com`, `myworkdayjobs.com`, `eightfold.ai` or `smartrecruiters.com` in job links).
2. Add an entry to [`lib/companies.ts`](lib/companies.ts):

```ts
{ name: "Acme", tier: "ncr", careersUrl: "https://acme.com/careers",
  sources: [{ ats: "greenhouse", token: "acme" }] },
```

3. Run `npm run verify -- acme` to check the feed answers.

Pull requests that add companies are welcome.

## Self-hosting

Most people should use the hosted URL above. If you need your own instance, for example with a custom company list:

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FUI-VIDUR%2Fjob-radar-mcp&project-name=job-radar-mcp&repository-name=job-radar-mcp)

Your endpoint will be `https://<your-project>.vercel.app/job-radar/mcp`.

**Locally:**

```bash
git clone https://github.com/UI-VIDUR/job-radar-mcp
cd job-radar-mcp
npm install
npm run dev
# endpoint: http://localhost:3000/job-radar/mcp
```

Optional environment variables (see [`.env.example`](.env.example)):

| Variable | Purpose |
|---|---|
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Shared cache and rate limit across instances (the `KV_REST_API_*` names from Vercel's Upstash integration also work). Without them each instance caches in memory. |
| `RATE_LIMIT_PER_HOUR` | Tool calls per IP per hour. `0` disables. Default `60`. |
| `MCP_KEY` | Makes your deployment private: clients must send `?key=...` or `Authorization: Bearer ...`. |
| `HOMEPAGE_URL` | Where browsers are redirected when they open the endpoint. |

The original `/api/mcp` path also works, for older setups.

## How it works

- Built with Next.js, TypeScript, [`mcp-handler`](https://github.com/vercel/mcp-handler) and the official MCP TypeScript SDK, deployed on Vercel.
- Each hiring system has an adapter in [`lib/ats.ts`](lib/ats.ts) that reads its public job-board API and normalizes jobs into one shape.
- Companies list several possible feeds; the first that answers is remembered for the next call.
- Only public, unauthenticated job-board endpoints are used. Feeds are fetched with an identifying user agent and cached to keep load on company servers low.

## Limitations

- Workday only reports "Posted today / yesterday / N days ago", so its ages are day-level.
- Some companies (for example Google, Swiggy, Uber) have no public feed and appear in `checkByHand`.
- `check_job_link` cannot fully read JavaScript-rendered pages such as Workday; confirm those in a browser.

## License

[AGPL-3.0](LICENSE) © Vidur Tuli. You can use, modify and self-host Job Radar freely. If you run a modified version as a network service, you must publish your source code under the same license and keep the copyright notice.

Built by [Vidur Tuli](https://vidurtuli.com)
