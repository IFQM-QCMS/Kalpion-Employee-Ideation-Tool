/*
 * The Kalpion mark, drawn as vector from the brand artwork (stem, leaf, dot) so it is
 * sharp at every size and needs no white "sticker" behind it. The wordmark is live text
 * in Sora (subset-loaded in index.html), so it stays crisp and selectable.
 *
 * `ink` colours the stem and dot. The default is the brand's deep green; pass
 * "currentColor" where the mark must follow the theme (dark mode would otherwise draw
 * dark green on near-black).
 */
export function KalpionMark({ size = 34, title = 'Kalpion', ink = '#063A27' }) {
  return (
    <svg width={size} height={size} viewBox="80 56 356 400" role={title ? 'img' : undefined}
      aria-label={title || undefined} aria-hidden={title ? undefined : true}>
      <rect x="93" y="67" width="74" height="378" rx="37" fill={ink} />
      <path d="M199 298C199 160 280 77 418 77C418 215 337 298 199 298Z" fill="#EE8A0B" />
      <circle cx="336" cy="386" r="52" fill={ink} />
    </svg>
  );
}

/* Mark + wordmark lockup. */
export function KalpionLogo({ size = 34, ink, className = '' }) {
  return (
    <span className={`kalpion-logo ${className}`.trim()} style={{ '--klogo': `${size}px` }}>
      <KalpionMark size={size} title="" ink={ink} />
      <span className="kalpion-word">kalpion</span>
    </span>
  );
}
