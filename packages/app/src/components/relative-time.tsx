import { useTranslation } from "react-i18next";

import { formatRelativeTime } from "@/lib/relative-time";
import { useNow } from "@/hooks/use-now";

interface RelativeTimeProps {
  /** ISO timestamp to render relative to now. */
  iso: string;
  className?: string;
}

/**
 * Live "5 minutes ago" / "5分钟前" label. Re-renders itself every minute via
 * the shared `useNow` ticker, so it stays fresh independently of a memoized
 * parent (e.g. MessageRow). The exact timestamp is available on hover via the
 * native `title`.
 */
export function RelativeTime({ iso, className }: RelativeTimeProps) {
  const { i18n } = useTranslation();
  useNow();
  const date = new Date(iso);
  return (
    <time dateTime={iso} title={date.toLocaleString()} className={className}>
      {formatRelativeTime(date.getTime(), i18n.language)}
    </time>
  );
}
