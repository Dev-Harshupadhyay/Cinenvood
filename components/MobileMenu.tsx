'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';

type Item = { href: string; label: string };

/** Mobile-only side sheet. Search stays in the header; navigation lives here. */
export default function MobileMenu({ items }: { items: Item[] }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname() || '/';

  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpen(false);
    }
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = previous;
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const active = (href: string) => (href === '/' ? pathname === '/' : pathname.startsWith(href));

  return (
    <>
      <button
        type="button"
        className="header-menu-toggle"
        aria-label="Open menu"
        aria-expanded={open}
        aria-controls="mobile-menu"
        onClick={() => setOpen(true)}
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <path d="M4 7h16M4 12h16M4 17h16" />
        </svg>
      </button>

      {open ? (
        <div className="mobile-sheet" id="mobile-menu" role="dialog" aria-modal="true" aria-label="Site navigation">
          <button type="button" className="mobile-sheet-backdrop" aria-label="Close menu" onClick={() => setOpen(false)} />
          <div className="mobile-sheet-panel">
            <div className="mobile-sheet-head">
              <span className="brand" style={{ fontSize: 17 }}>
                CINE<span className="dot">·</span>MOOD
              </span>
              <button type="button" className="mobile-sheet-close" aria-label="Close menu" onClick={() => setOpen(false)}>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </div>

            <nav className="mobile-sheet-links" aria-label="Main">
              {items.map((item) => (
                <Link key={item.href} href={item.href} data-active={active(item.href)} onClick={() => setOpen(false)}>
                  {item.label}
                </Link>
              ))}
            </nav>

            <div className="mobile-sheet-links" style={{ marginTop: 4 }}>
              <Link href="/help" onClick={() => setOpen(false)}>Help &amp; legal</Link>
              <Link href="/about" onClick={() => setOpen(false)}>About</Link>
              <Link href="/dashboard" onClick={() => setOpen(false)}>My dashboard</Link>
              <Link href="/support" onClick={() => setOpen(false)}>Support the dev</Link>
            </div>

            <div className="mobile-sheet-row">
              <span className="faint" style={{ fontSize: 11 }}>Edition</span>
              <span className="faint mono" style={{ fontSize: 10, letterSpacing: '0.1em' }}>EN / HINGLISH</span>
            </div>
            <p className="faint" style={{ fontSize: 11, lineHeight: 1.6, marginTop: 'auto' }}>
              © {new Date().getFullYear()} CINEVOOD · All rights reserved —{' '}
              <a href="https://nmct-studio.vercel.app" target="_blank" rel="noreferrer" style={{ color: 'var(--accent)' }}>
                NMCT Studio
              </a>
            </p>
          </div>
        </div>
      ) : null}
    </>
  );
}
