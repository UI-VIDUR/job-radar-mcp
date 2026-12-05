// Public endpoint: https://mcp.vidurtuli.com/job-radar/mcp
import { createRoute } from "@/lib/server";

export const maxDuration = 60;

const route = createRoute("/job-radar");
export { route as GET, route as POST, route as DELETE };
