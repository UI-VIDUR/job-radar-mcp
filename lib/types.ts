export type Source =
  | { ats: "greenhouse"; token: string }
  | { ats: "lever"; org: string }
  | { ats: "ashby"; org: string }
  | { ats: "smartrecruiters"; id: string }
  | { ats: "workday"; host: string; tenant: string; site: string }
  | { ats: "eightfold"; host: string; domain: string }
  | { ats: "amazon" };

export type Tier = "named" | "ncr" | "gcc" | "services";

export interface Company {
  name: string;
  tier: Tier;
  careersUrl: string;
  sources: Source[];
}

export type DateEvidence =
  | "lever.createdAt"
  | "ashby.publishedAt"
  | "greenhouse.first_published"
  | "smartrecruiters.releasedDate"
  | "eightfold.t_create"
  | "amazon.posted_date"
  | "workday.postedOn"
  | "none";

export interface Job {
  company: string;
  title: string;
  reqId: string | null;
  location: string;
  workplace: string | null;
  postedAt: string | null;
  ageHours: number | null;
  dateEvidence: DateEvidence;
  dateRaw: string | null;
  url: string;
  source: Source["ats"];
}
