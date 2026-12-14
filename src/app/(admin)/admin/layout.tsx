import type { Metadata } from "next";
import "@/app/styles/admin.css";
import { noindexMetadata } from "@/lib/page-metadata";

// Not listed in robots.ts on purpose: that file is public, and the console's
// address is not advertised. Every page is noindex and answers 404 to non-admins.
export const metadata: Metadata = { ...noindexMetadata, title: { default: "Admin", template: "%s · MichaelOS Admin" } };

export default function AdminRootLayout({ children }: LayoutProps<"/admin">) {
  return <div className="adm-root">{children}</div>;
}
