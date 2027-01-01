import {
  Activity,
  ArrowUp,
  Bell,
  ChartColumn,
  Clock,
  CornerUpLeft,
  CornerUpRight,
  Crosshair,
  Eye,
  Flag,
  FlaskConical,
  Fuel,
  HelpCircle,
  LifeBuoy,
  LogOut,
  Map,
  MapPin,
  MessageSquare,
  Minus,
  Moon,
  Navigation,
  Pause,
  Play,
  Plus,
  RotateCw,
  Search,
  Settings,
  Share2,
  Siren,
  Square,
  Sun,
  SunMoon,
  TriangleAlert,
  Undo2,
  User,
  Users,
  Volume1,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  Wrench,
  X,
  createIcons
} from 'lucide';

// Keys are the PascalCase forms of the data-lucide names used on the page.
const icons = {
  Activity,
  ArrowUp,
  Bell,
  ChartColumn,
  Clock,
  CornerUpLeft,
  CornerUpRight,
  Crosshair,
  Eye,
  Flag,
  FlaskConical,
  Fuel,
  HelpCircle,
  LifeBuoy,
  LogOut,
  Map,
  MapPin,
  MessageSquare,
  Minus,
  Moon,
  Navigation,
  Pause,
  Play,
  Plus,
  RotateCw,
  Search,
  Settings,
  Share2,
  Siren,
  Square,
  Sun,
  SunMoon,
  TriangleAlert,
  Undo2,
  User,
  Users,
  Volume1,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  Wrench,
  X
};

export const drawIcons = () => createIcons({ icons });

/** Swaps the icon inside a host element. */
export function setIcon(host, name) {
  if (!host) return;
  if (host.dataset.icon === name) return;
  host.dataset.icon = name;
  const icon = document.createElement('i');
  icon.dataset.lucide = name;
  icon.setAttribute('aria-hidden', 'true');
  host.replaceChildren(icon);
  drawIcons();
}
