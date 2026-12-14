"use client";

import type { ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Dialog } from "radix-ui";
import { X } from "lucide-react";

type DrawerContent = { title: ReactNode; description?: ReactNode; children: ReactNode; footer?: ReactNode; wide?: boolean };

/** A detail panel from the right. Radix supplies the focus trap, Escape and focus return. */
export function Drawer({ open, onClose, title, description, children, footer, wide = false }: DrawerContent & { open: boolean; onClose: () => void }) {
  return <Dialog.Root open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="adm-overlay adm-layer" />
      <Dialog.Content className={`adm-drawer adm-layer${wide ? " adm-drawer-wide" : ""}`}>
        <div className="adm-drawer-head">
          <div style={{ minWidth: 0 }}>
            <Dialog.Title asChild><h2>{title}</h2></Dialog.Title>
            {description ? <Dialog.Description asChild><div className="adm-muted" style={{ fontSize: 13, marginTop: 2 }}>{description}</div></Dialog.Description> : <Dialog.Description className="adm-sr">Details</Dialog.Description>}
          </div>
          <Dialog.Close asChild><button type="button" className="adm-btn adm-btn-ghost adm-btn-sm adm-btn-icon" aria-label="Close"><X aria-hidden="true" /></button></Dialog.Close>
        </div>
        <div className="adm-drawer-body">{children}</div>
        {footer && <div className="adm-drawer-foot">{footer}</div>}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

/**
 * A drawer whose open state is in the URL (`?incident=…`), so it can be linked
 * to and the server renders its contents. Closing removes the parameter.
 */
export function UrlDrawer({ param, ...content }: DrawerContent & { param: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  return <Drawer open {...content} onClose={() => {
    const next = new URLSearchParams(params.toString());
    next.delete(param);
    const query = next.toString();
    router.push(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }} />;
}
