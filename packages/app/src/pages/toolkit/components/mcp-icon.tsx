import { Icon } from "@iconify/react";
import { Puzzle } from "lucide-react";

export function McpIcon({ icon, className }: { icon: string | null; className?: string }) {
  if (icon?.startsWith("data:image/png;base64,") || icon?.startsWith("data:image/jpeg;base64,"))
    return <img src={icon} alt="" className={className} />;
  return icon ? <Icon icon={icon} className={className} /> : <Puzzle className={className} />;
}
