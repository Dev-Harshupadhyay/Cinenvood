import { redirect } from 'next/navigation';

/** Jarvis review drafting is available only inside each movie's review form. */
export default function JarvisPage() {
  redirect('/movies');
}
