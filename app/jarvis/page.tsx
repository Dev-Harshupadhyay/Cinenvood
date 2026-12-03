import type { Metadata } from 'next';
import Link from 'next/link';
import JarvisAssistant from '@/components/JarvisAssistant';
import { getSessionUser } from '@/lib/session';

export const metadata: Metadata = {
  title: 'Jarvis Review Studio · Cinevood',
  description: "Jarvis writes a spoiler-free review in Hinglish and English, learning the owner's voice from his published reviews.",
  robots: { index: false, follow: true }
};

export default async function JarvisPage() {
  const session = await getSessionUser();
  return (
    <main className="container page-clip jarvis-page">
      <JarvisAssistant signedIn={Boolean(session?.email)} />
      <div className="jarvis-back"><Link href="/movies" className="btn btn-ghost">Browse the catalogue</Link></div>
    </main>
  );
}
