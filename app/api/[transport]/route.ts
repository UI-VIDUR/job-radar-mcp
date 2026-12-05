// Original endpoint: /api/mcp (kept so existing setups keep working).
import { createRoute } from "@/lib/server";

export const maxDuration = 60;

const route = createRoute("/api");
export { route as GET, route as POST, route as DELETE };
