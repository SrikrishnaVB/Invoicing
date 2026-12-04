interface BrandLogoProps {
  compact?: boolean;
  subtitle?: string;
}

export function BrandLogo({ compact = false, subtitle }: BrandLogoProps) {
  return (
    <div className={`brand-mark${compact ? ' brand-mark-compact' : ''}`}>
      <svg
        className="brand-svg-icon"
        viewBox="0 0 36 36"
        fill="none"
        aria-hidden="true"
      >
        <rect width="36" height="36" rx="9" fill="#111111" />
        <path
          d="M11 8.5h9.5L25 13v14.5a1.5 1.5 0 0 1-1.5 1.5h-12.5A1.5 1.5 0 0 1 9.5 27.5v-17.5A1.5 1.5 0 0 1 11 8.5Z"
          fill="#FFFFFF"
          fillOpacity="0.96"
        />
        <path d="M20.5 8.5V13H25" fill="#D4D4D4" />
        <rect x="12.5" y="16" width="8.5" height="1.8" rx="0.9" fill="#111111" />
        <rect
          x="12.5"
          y="19.8"
          width="6.2"
          height="1.8"
          rx="0.9"
          fill="#111111"
          fillOpacity="0.65"
        />
        <path
          d="M21.5 25.5c3.2 0 5.5-2.1 5.5-5.3-3.2 0-5.5 2.1-5.5 5.3Z"
          fill="#737373"
        />
      </svg>

      {!compact && (
        <div className="brand-text-group">
          <span className="brand-wordmark">
            Bill<span className="brand-wordmark-mint">Mint</span>
          </span>
          {subtitle && <span className="brand-company">{subtitle}</span>}
        </div>
      )}
    </div>
  );
}
