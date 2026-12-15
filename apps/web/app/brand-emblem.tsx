// STEW-157: the app's emblem (house roof over three bars) for the web header, in place of the old "S"
// tile. Same shapes as public/favicon.svg and the phone icon (DIP-STEW-150), drawn from the theme
// variables so the tile, roof and bars follow the colour pair. Decorative: the link around it carries
// the name.
export function BrandEmblem({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 256 256" aria-hidden="true" focusable="false">
      <rect width="256" height="256" rx="58" fill="var(--ohh-dark)" />
      <path
        d="M48 112L128 50L208 112"
        fill="none"
        stroke="var(--ohh-bg)"
        strokeWidth="20"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <rect x="64" y="166" width="32" height="40" rx="10" fill="var(--ohh-accent)" />
      <rect x="112" y="142" width="32" height="64" rx="10" fill="var(--ohh-accent)" />
      <rect x="160" y="118" width="32" height="88" rx="10" fill="var(--ohh-accent)" />
    </svg>
  );
}
