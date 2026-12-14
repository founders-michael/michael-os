import { notFound } from "next/navigation";
import { requireAdminPage } from "@/lib/admin/admin-context";
import { TEMPLATE_PERMISSIONS } from "@/lib/admin/admin-nav";
import { can } from "@/lib/admin/permissions";
import { getTemplate, testRecipients } from "@/lib/admin/templates-service";
import { EMAIL_TEMPLATE_KEYS } from "@/emails/template-copy";
import { PageHeader } from "@/components/admin/ui/page-header";
import { Badge, Card } from "@/components/admin/ui/primitives";
import { LockedScreen } from "@/components/admin/ui/locked";
import { TemplateEditor, TemplateHistory } from "@/components/admin/screens/template-editor";

export const instant = false;
export const metadata = { title: "Edit email" };

const crumbs = [{ href: "/admin/templates", label: "Email Templates" }];

export default async function AdminTemplatePage({ params }: { params: Promise<{ key: string }> }) {
  const { actor, allowed } = await requireAdminPage({ permission: TEMPLATE_PERMISSIONS, screen: "templates.edit" });
  if (!allowed) return <><PageHeader title="Email Templates" /><LockedScreen title="Email Templates" permissions={TEMPLATE_PERMISSIONS} roleName={actor.roleName} /></>;
  const { key: raw } = await params;
  const key = EMAIL_TEMPLATE_KEYS.find((item) => item === raw);
  if (!key) notFound();
  const [template, admins] = await Promise.all([getTemplate(key), testRecipients()]);
  const canPublish = can(actor, "templates.publish");
  return <>
    <PageHeader title={template.spec.name} crumbs={crumbs} description={template.spec.trigger} actions={<>{template.spec.live ? <Badge tone="ok" dot>In use</Badge> : <Badge>Not sent yet</Badge>}<Badge>{template.version ? `Version ${template.version}` : "Built-in words"}</Badge></>} />
    {/* A new version starts the editor again from what is now published. */}
    <TemplateEditor key={template.version} template={template} admins={admins} selfId={actor.userId} canPublish={canPublish} />
    <Card title="Versions" description="Every published change, who made it and why."><TemplateHistory template={template} canPublish={canPublish} /></Card>
  </>;
}
