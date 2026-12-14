import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { jobKeyOf, jobRunSchema, runJob } from "@/lib/admin/jobs-service";
import { pathId } from "@/lib/admin/route-params";

type Context = { params: Promise<{ job: string }> };

/** Runs one scheduled job now. It claims only what is due, like the scheduler. */
export async function POST(request: Request, context: Context) {
  return withAdminApi(request, { permission: "ops.jobs", action: "ops.job.run", category: "ops", kind: "write" }, async ({ actor, meta }) => {
    const job = jobKeyOf(await pathId(context.params, "job"));
    const body = jobRunSchema.parse(await readAdminJson(request));
    return privateJson(await runJob(actor, job, body.reason, meta));
  });
}
