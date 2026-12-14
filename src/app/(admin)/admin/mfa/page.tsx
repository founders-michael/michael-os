import { notFound, redirect } from "next/navigation";
import { currentRequestMeta, recordDenied, resolveAdmin } from "@/lib/admin/admin-context";
import { enrolmentFor } from "@/lib/admin/mfa-service";
import { MfaForm } from "@/components/admin/screens/mfa-form";

export const instant = false;
export const metadata = { title: "Verify it's you" };

/**
 * The console's second step. An admin without a confirmed authenticator sees
 * its secret once here and confirms it with a code; everyone else enters a
 * code. Non-admins get the same 404 as every console page.
 */
export default async function AdminMfaPage() {
  const resolution = await resolveAdmin();
  if (resolution.state === "unauthenticated") redirect("/lifestyle/login");
  if (resolution.state === "not_admin") {
    await recordDenied(resolution, "admin.console.open", "access", await currentRequestMeta());
    notFound();
  }
  if (resolution.state === "ready") redirect("/admin");
  const enrolment = resolution.enrolled ? null : await enrolmentFor(resolution.actor);
  return <div className="adm-auth">
    <MfaForm name={resolution.actor.name} email={resolution.actor.email} roleName={resolution.actor.roleName} enrolment={enrolment} />
  </div>;
}
