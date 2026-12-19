/**
 * Review author normalisation.
 *
 * Legacy/editorial reviews have no `userId` — they were written by the site
 * itself. Instead of inventing a fake account we expose a stable, honest
 * author shape so every card can render without null-checks.
 */
import { resolveMediaSrc } from './media';
export type ReviewAuthor = {
  id: string;
  name: string | null;
  email: string;
  image: string | null;
  role: 'USER' | 'ADMIN';
  bio?: string | null;
};

type AuthorFields = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  user?: any;
  authorName?: string | null;
  editorial?: boolean | null;
};

export type Authored<T> = Omit<T, 'user' | 'editorial'> & { user: ReviewAuthor; editorial: boolean };

export function withAuthor<T extends { id: string }>(review: T & AuthorFields): Authored<T> {
  const editorial = Boolean(review.editorial);
  // Review cards apne title poster ko seedha render karte hain — raw TMDB path
  // ("/abc.jpg") yahin normalize ho jaata hai to har feed/detail page theek rahega.
  const withResolvedTitle: T & AuthorFields = (() => {
    const title = (review as { title?: { poster?: string | null } }).title;
    if (!title || typeof title !== 'object' || typeof title.poster !== 'string') return review;
    return { ...review, title: { ...title, poster: resolveMediaSrc(title.poster) } } as unknown as T & AuthorFields;
  })();
  const existing = withResolvedTitle.user;
  if (existing) {
    return {
      ...withResolvedTitle,
      editorial,
      user: { ...existing, role: (existing.role ?? 'USER') as ReviewAuthor['role'] }
    } as Authored<T>;
  }
  const name = withResolvedTitle.authorName?.trim() || null;
  return {
    ...withResolvedTitle,
    editorial,
    user: {
      id: `editorial:${review.id}`,
      name,
      // deterministic seed — never surfaced, only used for avatar gradients
      email: 'editorial@cinemood.app',
      image: null,
      role: (editorial ? 'ADMIN' : 'USER') as ReviewAuthor['role']
    }
  } as Authored<T>;
}

export const withAuthors = <T extends { id: string }>(rows: (T & AuthorFields)[]): Authored<T>[] => rows.map(withAuthor);
