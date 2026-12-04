'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';

type Section = {
  id: string;
  group: 'Legal' | 'Content' | 'Account' | 'Platform';
  kicker: string;
  title: string;
  body: string[];
  links?: { label: string; href: string }[];
};

/**
 * Help & legal hub.
 *
 * Pehle FAQ, DMCA, copyright, anti-piracy, privacy aur metadata attribution
 * chhote-chhote pages mein bikhre hue the. Ab sab yahan ek hi jagah, searchable
 * aur collapsible sections mein rehta hai — footer ka "Help & legal" button
 * yahin aata hai.
 */
const SECTIONS: Section[] = [
  {
    id: 'what-is-this',
    group: 'Platform',
    kicker: 'Start here',
    title: 'CINE·MOOD kya hai?',
    body: [
      'Ek film discovery aur review platform. Films aur webseries dhoondho, 10-point scale par rating do, apna verdict likho, aur doosron ke reviews par like ya reply karo.',
      'Metadata (poster, cast, synopsis, ratings) TMDB aur IMDb jaise providers se aata hai. Verdict logon ka hota hai — site ka kaam sirf unhe ek saaf jagah par rakhna hai.'
    ],
    links: [
      { label: 'Browse catalogue', href: '/movies' },
      { label: 'Community', href: '/community' }
    ]
  },
  {
    id: 'no-files',
    group: 'Content',
    kicker: 'Anti-piracy',
    title: 'Yahan movies download nahi hoti — kabhi nahi',
    body: [
      'Na torrent, na mirror, na file links, na streaming embeds. Sirf reviews, ratings aur discussion.',
      'Trailer playback official YouTube IFrame player ke zariye hota hai. Piracy ka koi bhi link site par aa sakta nahi — mile to turant report karo.',
      'Yeh rule hi site ko legal aur long-run mein chalne layak banata hai.'
    ]
  },
  {
    id: 'dmca',
    group: 'Legal',
    kicker: 'Copyright',
    title: 'DMCA / copyright takedown',
    body: [
      'Agar aapko lagta hai ki koi user-generated review, comment ya artwork aapke copyrighted kaam ka infringement hai, to ek notice bhejo jisme ho: (a) copyrighted work ka description, (b) infringing URL, (c) aapka contact, aur (d) good-faith statement.',
      'Valid notice milne par content 72 hours ke andar remove kar diya jata hai. Counter-notice bhi welcome hai — dono parties ko suna jaata hai.',
      'Copyrighted stills, full-length clips aur song lyrics allowed nahi hain. Poster aur metadata sirf identification/commentary ke liye use hote hain.'
    ],
    links: [{ label: 'Send a notice', href: '/support#contact' }]
  },
  {
    id: 'metadata-credit',
    group: 'Legal',
    kicker: 'Attribution',
    title: 'Metadata aur artwork ka credit',
    body: [
      'This product uses the TMDB API but is not endorsed or certified by TMDB.',
      'IMDb metadata third-party IMDbio service ke through aata hai; CINE·MOOD IMDb se endorsed nahi hai.',
      'Posters, backdrops, titles, synopsis aur cast jaankari unke respective owners ki property hai aur identification/commentary ke purpose se dikhayi jaati hai. Takedown request par image turant hataayi ja sakti hai.'
    ]
  },
  {
    id: 'user-content',
    group: 'Legal',
    kicker: 'Community code',
    title: 'User content aur moderation',
    body: [
      'Reviews aur comments likhne wale users apne content ke responsible hain. Hate speech, doxxing, spam, piracy links ya copyrighted material ke links turant remove hote hain.',
      'Har review admin panel se moderate hota hai (publish / hide / delete). Repeated violations par account suspend ho sakta hai.'
    ]
  },
  {
    id: 'privacy',
    group: 'Account',
    kicker: 'Privacy',
    title: 'Privacy — aapka data kahan jaata hai',
    body: [
      'Hum sirf wahi store karte hain jo account ke liye chahiye: naam, email, avatar URL, reviews, comments aur watchlist. Passwords store nahi hote — Google OAuth use hota hai.',
      'Account delete karne ke liye support se request karo; 7 din ke andar data hata diya jaata hai.',
      'Movie page ke review form mein Jarvis use karne par selected title ka metadata, aapke notes, aur style matching ke liye aapke apne published reviews aapki consent ke baad configured Google Gemini API ko bheje jaate hain. Kisi doosre user ke reviews ya private account data nahi bheje jaate. Draft apne aap publish nahi hota.'
    ]
  },
  {
    id: 'jarvis',
    group: 'Platform',
    kicker: 'AI reviews',
    title: 'Jarvis reviews kaise kaam karte hain',
    body: [
      'Jarvis sirf movie ke review form ke andar hai. Sign-in ke baad apne review notes likho aur “Ask Jarvis to review this movie” button dabao.',
      'Jarvis aapke apne pichhle published reviews se language, rhythm aur writing style analyze karta hai. Current notes hi movie ke baare mein aapki opinion ka source rahenge.',
      'Title details, notes aur aapke selected past reviews Gemini ko bhejne se pehle consent maanga jaata hai. Draft editable hai; publish karne se pehle khud check karo.'
    ]
  },
  {
    id: 'ratings',
    group: 'Platform',
    kicker: 'How ratings work',
    title: 'Rating aur verdict scale',
    body: [
      '10-point scale. Score ke saath verdict band lagta hai: ≥9 MASTERPIECE · ≥8 MUST WATCH · ≥7 GO FOR IT · ≥5.5 TIME-PASS · else SKIP.',
      'Community score sirf published non-editorial reviews ka average hai. IMDb aur TMDB ke score alag dikhaye jaate hain — unhe community score samajh kar mat padho.'
    ]
  },
  {
    id: 'freshr',
    group: 'Platform',
    kicker: 'Catalogue',
    title: 'Naye movies aur webseries kaise aate hain',
    body: [
      'Catalogue TMDB se sync hota hai — trending, now playing, upcoming films aur on-air webseries. Sync roz raat chalta hai, aur admin panel se "Sync now" se turant bhi chala sakte ho.',
      'Naya imported title turant "Recently added" rail mein aata hai. Har title par aap tab tak review likh sakte ho jab tak uski metadata load ho — koi wait nahi.'
    ],
    links: [{ label: 'See what is new', href: '/movies?sort=newest' }]
  },
  {
    id: 'support',
    group: 'Account',
    kicker: 'Contact',
    title: 'Bugs, requests aur support',
    body: [
      'Koi bug mila, galat metadata dikha, ya feature chahiye? Support page se message bhejo — har report padhi jaati hai.',
      'Site free hai aur free rahegi. Agar pasand aayi ho to support page se developer ka kaam support kar sakte ho.'
    ],
    links: [
      { label: 'Support page', href: '/support' },
      { label: 'About the developer', href: '/about#dev' }
    ]
  }
];

const GROUPS = ['All', 'Legal', 'Content', 'Account', 'Platform'] as const;

export default function HelpHub() {
  const [group, setGroup] = useState<(typeof GROUPS)[number]>('All');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<string | null>('what-is-this');

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    return SECTIONS.filter((section) => {
      if (group !== 'All' && section.group !== group) return false;
      if (!term) return true;
      return `${section.title} ${section.kicker} ${section.body.join(' ')}`.toLowerCase().includes(term);
    });
  }, [group, query]);

  return (
    <div className="help-hub">
      <div className="help-toolbar">
        <label className="help-search">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.4-3.4" />
          </svg>
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search help — DMCA, privacy, downloads, ratings…"
            aria-label="Search help topics"
          />
        </label>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {GROUPS.map((item) => (
            <button key={item} type="button" className="help-pill" data-on={group === item} onClick={() => setGroup(item)}>
              {item}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="help-card">
          <div className="help-empty">
            <b>Koi match nahi mila.</b>
            <div style={{ marginTop: 6 }}>Doosre words try karo ya support page se poochho.</div>
          </div>
        </div>
      ) : (
        filtered.map((section) => {
          const isOpen = open === section.id;
          return (
            <section key={section.id} className="help-card" data-open={isOpen}>
              <button type="button" className="help-head" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : section.id)}>
                <div style={{ minWidth: 0 }}>
                  <div className="help-kicker">{section.group} · {section.kicker}</div>
                  <b>{section.title}</b>
                </div>
                <svg className="help-chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                  <path d="m6 9 6 6 6-6" />
                </svg>
              </button>
              {isOpen ? (
                <div className="help-body">
                  {section.body.map((paragraph, index) => (
                    <p key={index}>{paragraph}</p>
                  ))}
                  {section.links?.length ? (
                    <div className="help-links">
                      {section.links.map((link) => (
                        <Link key={link.href} href={link.href} className="btn btn-sm btn-ghost">
                          {link.label}
                        </Link>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </section>
          );
        })
      )}

      <p className="help-foot-note">
        Ye page CINE·MOOD ka single source of truth hai legal, copyright, privacy aur community ke liye. Last updated {new Date().getFullYear()}.
      </p>
    </div>
  );
}
