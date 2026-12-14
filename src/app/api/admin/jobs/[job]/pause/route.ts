import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { jobKeyOf, jobPauseSchema, setJobPaused } from "@/lib/admin/jobs-service";
import { pathId } from "@/lib/admin/route-params";

type Context = { params: Promise<{ job: string }> };

/** Pauses or resumes a scheduled job. Critical jobs are refused. */
export async function POST(request: Request, context: Context) {
  return withAdminApi(request, { permission: "ops.jobs", action: "ops.job.pause", category: "ops", kind: "write" }, async ({ actor, meta }) => {
    const job = jobKeyOf(await pathId(context.params, "job"));
    return privateJson(await setJobPaused(actor, job, jobPauseSchema.parse(await readAdminJson(request)), meta));
  });
}
