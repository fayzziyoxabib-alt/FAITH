import { factsText, type Fact } from '@/lib/structured';

/** Structured data for search engines. It is data, not code: browsers never run it. */
export function JsonLd({ data }: { data: Fact }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: factsText(data) }} />;
}
