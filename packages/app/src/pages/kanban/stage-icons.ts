import {
  AlertTriangle,
  Archive,
  Ban,
  Briefcase,
  Check,
  CheckCircle,
  ChevronsRight,
  Circle,
  ClipboardCheck,
  Clock,
  Eye,
  FileSearch,
  FileText,
  Flag,
  Handshake,
  Hash,
  Heart,
  Hourglass,
  ListChecks,
  Mail,
  Megaphone,
  MessageCircle,
  MessageSquare,
  Package,
  PartyPopper,
  Pause,
  Phone,
  PhoneCall,
  Play,
  ScanEye,
  Search,
  Send,
  Sparkles,
  Star,
  Target,
  ThumbsDown,
  ThumbsUp,
  Trophy,
  User,
  UserCheck,
  UserPlus,
  Users,
  UserX,
  X,
  XCircle,
  type LucideIcon,
} from "lucide-react";

/**
 * Curated lucide icons usable as stage / column markers. Keys are stable
 * kebab-case identifiers persisted to `SelectOption.icon`; resolution
 * happens at render time via `resolveStageIcon`. Unknown / missing keys
 * fall back to `DEFAULT_STAGE_ICON`.
 *
 * The picker UI surfaces these in the order listed below — categories
 * grouped by purpose. To add an icon: import it, add a kebab entry, push
 * to STAGE_ICON_KEYS in the right group.
 */
export const STAGE_ICONS: Record<string, LucideIcon> = {
  "list-checks": ListChecks,
  circle: Circle,
  hash: Hash,

  search: Search,
  target: Target,
  flag: Flag,
  send: Send,
  "chevrons-right": ChevronsRight,
  sparkles: Sparkles,

  user: User,
  users: Users,
  "user-check": UserCheck,
  "user-plus": UserPlus,
  "user-x": UserX,

  phone: Phone,
  "phone-call": PhoneCall,
  mail: Mail,
  "message-circle": MessageCircle,
  "message-square": MessageSquare,
  megaphone: Megaphone,

  "clipboard-check": ClipboardCheck,
  "file-search": FileSearch,
  "file-text": FileText,
  eye: Eye,
  "scan-eye": ScanEye,

  check: Check,
  "check-circle": CheckCircle,
  clock: Clock,
  hourglass: Hourglass,
  play: Play,
  pause: Pause,

  x: X,
  "x-circle": XCircle,
  ban: Ban,
  "alert-triangle": AlertTriangle,

  trophy: Trophy,
  "party-popper": PartyPopper,
  handshake: Handshake,
  star: Star,
  heart: Heart,
  "thumbs-up": ThumbsUp,
  "thumbs-down": ThumbsDown,

  briefcase: Briefcase,
  package: Package,
  archive: Archive,
};

export const STAGE_ICON_KEYS = Object.keys(STAGE_ICONS);
export const DEFAULT_STAGE_ICON = "list-checks";

export function resolveStageIcon(name: string | undefined | null): LucideIcon {
  if (!name) return STAGE_ICONS[DEFAULT_STAGE_ICON]!;
  return STAGE_ICONS[name] ?? STAGE_ICONS[DEFAULT_STAGE_ICON]!;
}
