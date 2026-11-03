import { createContext, useContext, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

import { NavPanelHeader } from "@aibuddy/app/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@aibuddy/app/components/layout/page-breadcrumb";
import { useRouter } from "@aibuddy/app/context/router-context";

const HeaderActionsContext = createContext<HTMLDivElement | null>(null);

export function RbacHeaderActions({ children }: { children: ReactNode }) {
  const host = useContext(HeaderActionsContext);
  return host ? createPortal(children, host) : null;
}

export function RbacLayout({ children }: { children: ReactNode }) {
  const [actionsHost, setActionsHost] = useState<HTMLDivElement | null>(null);
  const { t } = useTranslation("rbac");
  const { pathname } = useRouter();
  const key = pathname.split("/").pop() ?? "people";
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        className="max-md:pl-14"
        right={<div ref={setActionsHost} className="flex items-center gap-2" />}
        left={
          <PageBreadcrumb
            items={[{ label: t("nav.title"), href: "/admin/access/people" }, { label: t(`nav.${key}`) }]}
          />
        }
      />
      <main className="mx-auto flex min-h-0 w-full max-w-screen-2xl flex-1 flex-col overflow-hidden px-3 py-2">
        <HeaderActionsContext.Provider value={actionsHost}>{children}</HeaderActionsContext.Provider>
      </main>
    </div>
  );
}
