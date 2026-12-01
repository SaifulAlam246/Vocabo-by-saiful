import React from 'react';

interface BrandMarkProps {
  className?: string;
}

export const BrandMark: React.FC<BrandMarkProps> = ({ className = 'w-9 h-9' }) => (
  <svg
    viewBox="0 0 36 36"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    <rect width="36" height="36" rx="9" fill="#1D4ED8" />
    <path
      d="M9.5 11.75C9.5 10.7835 10.2835 10 11.25 10H16.25C17.2165 10 18 10.7835 18 11.75V25.5C17.1 24.75 15.8 24.3 14.3 24.3H11.25C10.2835 24.3 9.5 23.5165 9.5 22.55V11.75Z"
      fill="white"
      fillOpacity="0.95"
    />
    <path
      d="M26.5 11.75C26.5 10.7835 25.7165 10 24.75 10H19.75C18.7835 10 18 10.7835 18 11.75V25.5C18.9 24.75 20.2 24.3 21.7 24.3H24.75C25.7165 24.3 26.5 23.5165 26.5 22.55V11.75Z"
      fill="white"
      fillOpacity="0.78"
    />
    <path
      d="M12 14.25H15.5M12 17.75H15.5M20.5 14.25H24M20.5 17.75H24"
      stroke="#1D4ED8"
      strokeWidth="1.6"
      strokeLinecap="round"
    />
  </svg>
);

interface BrandLogoProps {
  showSubtitle?: boolean;
  size?: 'sm' | 'md';
}

export const BrandLogo: React.FC<BrandLogoProps> = ({
  showSubtitle = false,
  size = 'md',
}) => {
  return (
    <span className="inline-flex items-center gap-2.5 min-w-0">
      <BrandMark className={size === 'sm' ? 'w-8 h-8 shrink-0' : 'w-9 h-9 shrink-0'} />
      <span className="min-w-0 text-left">
        <span
          className={`block font-display font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap truncate ${
            size === 'sm' ? 'text-sm' : 'text-base'
          }`}
        >
          Saiful&apos;s Vocab
        </span>
        {showSubtitle && (
          <span className="block text-xs text-slate-500 dark:text-slate-400 truncate">
            Learn Words. Build Fluency.
          </span>
        )}
      </span>
    </span>
  );
};
