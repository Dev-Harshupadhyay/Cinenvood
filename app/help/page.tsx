import HelpHub from '@/components/HelpHub';

export const metadata = {
  title: 'Help & Legal',
  description: 'CINE·MOOD help centre — copyright/DMCA, privacy, downloads policy, ratings and how Jarvis reviews work.',
  alternates: { canonical: '/help' }
};

export default function HelpPage() {
  return (
    <main className="container page-clip" style={{ paddingTop: 40, paddingBottom: 70, maxWidth: 900 }}>
      <div className="eyebrow">Help centre</div>
      <h1 style={{ fontSize: 'clamp(28px,4vw,40px)', marginBottom: 10 }}>Help &amp; legal</h1>
      <p className="faint" style={{ marginBottom: 26, fontSize: 14, maxWidth: 640, lineHeight: 1.7 }}>
        Copyright/DMCA, privacy, downloads policy, ratings aur Jarvis — sab kuch ek hi jagah, organised sections mein.
        Search karo ya category chuno.
      </p>
      <HelpHub />
    </main>
  );
}
