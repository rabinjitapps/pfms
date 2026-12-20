import { PageLoader } from '@/components/Spinner';

// Shown instantly while a page's server work (session check, rendering) finishes,
// so a click on the sidebar never looks frozen.
export default function Loading() {
  return <PageLoader fullscreen label="Loading…" />;
}
