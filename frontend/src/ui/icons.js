import {
  Activity,
  ArrowUp,
  Building2,
  Car,
  ChevronDown,
  CircleCheck,
  Clock,
  CornerUpLeft,
  CornerUpRight,
  Flag,
  Map,
  MapPin,
  Minus,
  Navigation,
  Pause,
  Phone,
  Play,
  Plus,
  Radio,
  RefreshCw,
  RotateCw,
  Search,
  ShieldCheck,
  TriangleAlert,
  Undo2,
  User,
  UserCheck,
  UserPlus,
  Wifi,
  WifiOff,
  X,
  createIcons
} from 'lucide';

// Keys are the PascalCase forms of the data-lucide names used in the pages.
const icons = {
  Activity,
  ArrowUp,
  Building2,
  Car,
  ChevronDown,
  CircleCheck,
  Clock,
  CornerUpLeft,
  CornerUpRight,
  Flag,
  Map,
  MapPin,
  Minus,
  Navigation,
  Pause,
  Phone,
  Play,
  Plus,
  Radio,
  RefreshCw,
  RotateCw,
  Search,
  ShieldCheck,
  TriangleAlert,
  Undo2,
  User,
  UserCheck,
  UserPlus,
  Wifi,
  WifiOff,
  X
};

export const drawIcons = () => createIcons({ icons });

/** Swaps the icon inside a host element. */
export function setIcon(host, name) {
  if (host.dataset.icon === name) return;
  host.dataset.icon = name;
  const icon = document.createElement('i');
  icon.dataset.lucide = name;
  icon.setAttribute('aria-hidden', 'true');
  host.replaceChildren(icon);
  drawIcons();
}
