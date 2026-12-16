export function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="#4f46e5" />
      <path d="M10 7.5h8l4.5 4.5V24a1 1 0 0 1-1 1H10a1 1 0 0 1-1-1V8.5a1 1 0 0 1 1-1Z" fill="#fff" />
      <path d="M18 7.5V12h4.5" fill="#c7d2fe" />
      <path d="M11.5 15h8M11.5 18h5" stroke="#94a3b8" strokeWidth="1.4" strokeLinecap="round" />
      <path d="m12.2 21.3 2 2 4-4.2" stroke="#4f46e5" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
