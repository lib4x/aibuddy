import { Fragment } from "react";

import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { useRouter } from "@/context/router-context";

export interface BreadcrumbEntry {
  label: string;
  href?: string;
}

export function PageBreadcrumb({ items }: { items: BreadcrumbEntry[] }) {
  const { Link } = useRouter();

  return (
    <Breadcrumb>
      <BreadcrumbList>
        {items.map((item, index) => (
          <Fragment key={item.label}>
            <BreadcrumbItem className={index === 0 ? "hidden md:block" : undefined}>
              {item.href ? (
                <Link to={item.href} className="text-muted-foreground hover:text-foreground text-sm transition-colors">
                  {item.label}
                </Link>
              ) : (
                <BreadcrumbPage>{item.label}</BreadcrumbPage>
              )}
            </BreadcrumbItem>
            {index < items.length - 1 && <BreadcrumbSeparator className="hidden md:block" />}
          </Fragment>
        ))}
      </BreadcrumbList>
    </Breadcrumb>
  );
}
