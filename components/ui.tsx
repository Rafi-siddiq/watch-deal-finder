/** Shared button and link styles, so every control on the site matches. */
const base = "inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg px-3.5 text-[14px] font-medium transition-colors duration-150 disabled:opacity-45";

export const btn = {
  primary: `${base} bg-brand text-on-brand hover:bg-brand-hover`,
  secondary: `${base} border border-border bg-card text-foreground hover:bg-card-hover`,
  quiet: `${base} text-muted hover:bg-card-hover hover:text-foreground`,
};

/** One of a row of choices (filters, places). The picked one is solid. */
export const pill = (active: boolean) =>
  `h-9 shrink-0 rounded-full px-3.5 text-[14px] font-medium transition-colors duration-150 ${active ? "bg-foreground text-background" : "bg-surface text-foreground hover:bg-card-hover"}`;

export const field = "w-full rounded-lg border border-transparent bg-surface px-3 text-[15px] outline-none placeholder:text-muted focus:border-brand";

/** Link that opens in a new tab. */
export function LinkOut({ href, kind = "secondary", className = "", onClick, children }: { href: string; kind?: keyof typeof btn; className?: string; onClick?: () => void; children: React.ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" onClick={onClick} className={`${btn[kind]} ${className}`}>
      {children}
      <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M7 17L17 7M9 7h8v8" />
      </svg>
    </a>
  );
}
