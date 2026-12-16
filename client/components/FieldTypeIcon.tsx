import type { FieldType } from '@shared/types';

export function FieldTypeIcon({ type, size = 16 }: { type: FieldType; size?: number }) {
  const common = {
    width: size,
    height: size,
    viewBox: '0 0 20 20',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.6,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
  };
  switch (type) {
    case 'signature':
      return (
        <svg {...common}>
          <path d="M3 14c2.5 0 3-6 5-6s1.5 5 3.5 5 2-3 4.5-3" />
          <path d="M4 17h12" />
        </svg>
      );
    case 'initials':
      return (
        <svg {...common}>
          <path d="M4 15 7.5 5 11 15" />
          <path d="M5.2 12h4.6" />
          <path d="M13 15V6h2.2a2.2 2.2 0 0 1 0 4.4H13" />
        </svg>
      );
    case 'text':
      return (
        <svg {...common}>
          <path d="M4 6h12M4 10h12M4 14h8" />
        </svg>
      );
    case 'date':
      return (
        <svg {...common}>
          <rect x="3.5" y="5" width="13" height="11" rx="2" />
          <path d="M3.5 9h13M7 3.5V6M13 3.5V6" />
        </svg>
      );
    case 'checkbox':
      return (
        <svg {...common}>
          <rect x="4" y="4" width="12" height="12" rx="2.5" />
          <path d="m7 10.2 2.1 2.1L13.2 8" />
        </svg>
      );
  }
}
