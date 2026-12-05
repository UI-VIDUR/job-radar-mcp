// Checks every configured feed and prints which ones answer.
// Usage: npm run verify            (all companies)
//        npm run verify -- razorpay (only names containing "razorpay")
import { describeSource, fetchFromSource } from "../lib/ats";
import { COMPANIES } from "../lib/companies";
import { DEFAULT_SEARCH_TERMS, mapLimit } from "../lib/jobs";

const filter = process.argv[2]?.toLowerCase();
const list = filter ? COMPANIES.filter((c) => c.name.toLowerCase().includes(filter)) : COMPANIES;

async function main() {
  const rows = await mapLimit(list, 8, async (c) => {
    if (!c.sources.length) return { company: c.name, status: "no feed", detail: c.careersUrl };
    const tried: string[] = [];
    for (const s of c.sources) {
      try {
        const jobs = await fetchFromSource(c, s, DEFAULT_SEARCH_TERMS);
        return { company: c.name, status: "ok", detail: `${describeSource(s)} (${jobs.length} jobs)` };
      } catch (e: any) {
        tried.push(`${describeSource(s)}: ${e?.message ?? e}`);
      }
    }
    return { company: c.name, status: "FAILED", detail: tried.join(" | ") };
  });
  console.table(rows);
  const failed = rows.filter((r) => r.status === "FAILED").length;
  console.log(`\n${rows.length} companies, ${rows.filter((r) => r.status === "ok").length} ok, ${failed} failed`);
}

main();
