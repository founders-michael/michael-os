import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { memoryPurgeSchema, purgeMemories } from "@/lib/admin/ai-memory-service";

/** Erases everything one person asked Michael to remember. Needs its typed phrase and the request it came with. */
export async function POST(request: Request) {
  return withAdminApi(request, { permission: "privacy.requests", action: "ai.memory.purge", category: "privacy", kind: "write" }, async ({ actor, meta }) =>
    privateJson(await purgeMemories(actor, memoryPurgeSchema.parse(await readAdminJson(request)), meta)));
}
