import { redirect } from "next/navigation";
import { HOMEPAGE_URL } from "@/lib/server";

export default function JobRadarPage() {
  redirect(HOMEPAGE_URL);
}
