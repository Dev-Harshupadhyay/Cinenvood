import { redirect } from 'next/navigation';

export const metadata = {
  title: 'Help & FAQ',
  description: 'CINE·MOOD help centre, FAQs, privacy and legal information.',
  alternates: { canonical: '/about#help' }
};

export default function HelpPage() {
  redirect('/about#help');
}
