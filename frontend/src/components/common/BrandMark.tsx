interface BrandMarkProps {
  variant?: 'dark' | 'light';
}

/**
 * Geometric Swiss scanner reticle icon shared across header, auth, and workspace shell.
 */
export function BrandMark({ variant = 'dark' }: BrandMarkProps) {
  const boxClass =
    variant === 'dark'
      ? 'w-8 h-8 rounded-sm bg-primary text-on-primary'
      : 'w-8 h-8 rounded-sm bg-on-primary text-primary';

  return (
    <span
      className={`${boxClass} flex items-center justify-center shrink-0`}
      aria-hidden="true"
    >
      <svg
        className="w-4 h-4"
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="2.2"
        viewBox="0 0 24 24"
      >
        <path d="M3 7V5a2 2 0 0 1 2-2h2" />
        <path d="M17 3h2a2 2 0 0 1 2 2v2" />
        <path d="M21 17v2a2 2 0 0 1-2 2h-2" />
        <path d="M7 21H5a2 2 0 0 1-2-2v-2" />
        <line x1="7" x2="17" y1="12" y2="12" />
      </svg>
    </span>
  );
}
