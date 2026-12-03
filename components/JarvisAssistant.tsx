'use client';

import JarvisReviewWriter from '@/components/JarvisReviewWriter';

/**
 * Jarvis page ka sirf ek kaam hai: review likhna.
 * Pehle yahan "Ask about a movie" ka poora Q&A tab tha — woh hata diya gaya hai
 * taaki Jarvis sirf apne rulebook ke hisaab se review banaye.
 */
export default function JarvisAssistant({ signedIn }: { signedIn: boolean }) {
  return (
    <section className="jarvis-shell">
      <div className="panel jarvis-intro">
        <div className="jarvis-mark" aria-hidden="true">✦</div>
        <div>
          <div className="eyebrow">CINE·MOOD INTELLIGENCE</div>
          <h1>Jarvis Review Studio</h1>
          <p className="sub">
            Owner ke published reviews se likhna seekho, apni real thoughts do — Jarvis spoiler-free review Hinglish aur
            English dono mein likhta hai. Ek baar bana to save ho jaata hai, phir sab visitors wahi padhte hain.
          </p>
        </div>
      </div>

      <JarvisReviewWriter signedIn={signedIn} />
    </section>
  );
}
