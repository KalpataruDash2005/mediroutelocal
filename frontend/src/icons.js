import {
  Activity,
  ArrowUp,
  ChartColumn,
  Clock,
  CornerUpLeft,
  CornerUpRight,
  Crosshair,
  Eye,
  Flag,
  LifeBuoy,
  Map,
  MapPin,
  Minus,
  Moon,
  Navigation,
  Pause,
  Play,
  Plus,
  RotateCw,
  Search,
  Share2,
  Siren,
  Square,
  Sun,
  SunMoon,
  TriangleAlert,
  Undo2,
  User,
  Volume1,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  X,
  createIcons
} from 'lucide';

// Keys are the PascalCase forms of the data-lucide names used on the page.
const icons = {
  Activity,
  ArrowUp,
  ChartColumn,
  Clock,
  CornerUpLeft,
  CornerUpRight,
  Crosshair,
  Eye,
  Flag,
  LifeBuoy,
  Map,
  MapPin,
  Minus,
  Moon,
  Navigation,
  Pause,
  Play,
  Plus,
  RotateCw,
  Search,
  Share2,
  Siren,
  Square,
  Sun,
  SunMoon,
  TriangleAlert,
  Undo2,
  User,
  Volume1,
  Volume2,
  VolumeX,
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
