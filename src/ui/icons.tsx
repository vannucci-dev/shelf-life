import type { ReactNode, SVGProps } from 'react';

/** Line icons from the design canvas, drawn on a 24 px grid. Decorative: give the control a label. */
function Icon({
  size = 22,
  strokeWidth = 2,
  children,
  ...rest
}: { size?: number; strokeWidth?: number; children: ReactNode } & SVGProps<SVGSVGElement>) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {children}
    </svg>
  );
}

type P = { size?: number };

export const HomeIcon = (p: P) => (
  <Icon {...p}>
    <path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z" />
  </Icon>
);

export const InventoryIcon = (p: P) => (
  <Icon {...p}>
    <rect x="3" y="3" width="7" height="7" rx="2" />
    <rect x="14" y="3" width="7" height="7" rx="2" />
    <rect x="3" y="14" width="7" height="7" rx="2" />
    <rect x="14" y="14" width="7" height="7" rx="2" />
  </Icon>
);

export const PlusIcon = (p: P) => (
  <Icon size={26} strokeWidth={2.6} {...p}>
    <path d="M12 5v14" />
    <path d="M5 12h14" />
  </Icon>
);

export const RecipesIcon = (p: P) => (
  <Icon {...p}>
    <path d="M6 13.87A4 4 0 0 1 7.41 6a5.11 5.11 0 0 1 1.05-1.54 5 5 0 0 1 7.08 0A5.11 5.11 0 0 1 16.59 6 4 4 0 0 1 18 13.87V21H6Z" />
    <path d="M6 17h12" />
  </Icon>
);

export const PeopleIcon = (p: P) => (
  <Icon {...p}>
    <circle cx="9" cy="8" r="4" />
    <path d="M2 21a7 7 0 0 1 14 0" />
    <path d="M16 4a4 4 0 0 1 0 8" />
    <path d="M22 21a7 7 0 0 0-4-6.3" />
  </Icon>
);

export const CloseIcon = (p: P) => (
  <Icon size={20} strokeWidth={2.2} {...p}>
    <path d="M18 6 6 18M6 6l12 12" />
  </Icon>
);

export const SearchIcon = (p: P) => (
  <Icon size={20} strokeWidth={2.2} {...p}>
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-3.5-3.5" />
  </Icon>
);

export const BarcodeIcon = (p: P) => (
  <Icon size={30} {...p}>
    <path d="M3 7V5a2 2 0 0 1 2-2h2" />
    <path d="M17 3h2a2 2 0 0 1 2 2v2" />
    <path d="M21 17v2a2 2 0 0 1-2 2h-2" />
    <path d="M7 21H5a2 2 0 0 1-2-2v-2" />
    <path d="M7 8v8" />
    <path d="M11 8v8" />
    <path d="M14 8v8" />
    <path d="M17 8v8" />
  </Icon>
);

export const PencilIcon = (p: P) => (
  <Icon size={26} {...p}>
    <path d="M12 20h9" />
    <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
  </Icon>
);

export const CameraIcon = (p: P) => (
  <Icon size={26} {...p}>
    <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z" />
    <circle cx="12" cy="13" r="3.5" />
  </Icon>
);

export const CheckIcon = (p: P) => (
  <Icon size={26} strokeWidth={2.4} {...p}>
    <path d="M20 6 9 17l-5-5" />
  </Icon>
);

export const ChevronRightIcon = (p: P) => (
  <Icon size={18} strokeWidth={2.2} {...p}>
    <path d="m9 18 6-6-6-6" />
  </Icon>
);

export const WifiOffIcon = (p: P) => (
  <Icon size={15} strokeWidth={2.2} {...p}>
    <path d="M2 2l20 20" />
    <path d="M8.5 16.5a5 5 0 0 1 7 0" />
    <path d="M5 13a10 10 0 0 1 5.2-2.7" />
    <path d="M19 13a10 10 0 0 0-2.3-1.7" />
    <path d="M2 8.8a15 15 0 0 1 4.2-2.6" />
    <path d="M22 8.8A15 15 0 0 0 10.7 5" />
    <path d="M12 20h.01" />
  </Icon>
);

/** The app's mark: a lime with a quarter missing and three clock ticks in the gap. */
export const LimeLogo = ({ size = 112 }: P) => (
  <svg width={size} height={size} viewBox="18 18 164 164" aria-hidden="true" focusable="false">
    <defs>
      <clipPath id="lime-logo-clip">
        <path d="M100 100 L200 100 L200 200 L0 200 L0 0 L100 0 Z" />
      </clipPath>
    </defs>
    <g clipPath="url(#lime-logo-clip)">
      <circle cx="100" cy="100" r="76" fill="#2f6b4f" />
      <circle cx="100" cy="100" r="66" fill="#7fb596" />
      <g stroke="#f7f5ef" strokeWidth="5" strokeLinecap="round">
        <line x1="100" y1="100" x2="141" y2="141" />
        <line x1="100" y1="100" x2="100" y2="158" />
        <line x1="100" y1="100" x2="59" y2="141" />
        <line x1="100" y1="100" x2="42" y2="100" />
        <line x1="100" y1="100" x2="59" y2="59" />
      </g>
    </g>
    <g stroke="#2f6b4f" strokeWidth="6" strokeLinecap="round">
      <line x1="119.9" y1="52" x2="126" y2="37.2" />
      <line x1="136.8" y1="63.2" x2="148.1" y2="51.9" />
      <line x1="148" y1="80.1" x2="162.8" y2="74" />
    </g>
  </svg>
);
