import { redirect } from "next/navigation";
import { HOMEPAGE_URL } from "@/lib/server";

export default function Home() {
  redirect(HOMEPAGE_URL);
}
