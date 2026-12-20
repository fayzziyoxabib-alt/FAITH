import { notFound } from 'next/navigation';

/** Any address FAITH does not have: shows the localized not-found page instead of the bare default. */
export default function MissingPage() {
  notFound();
}
