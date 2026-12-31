import { redirect } from 'next/navigation';

// Legacy `/welcome` route redirects directly to Search Home (`/`) with zero animation.
export default function Welcome() {
  redirect('/');
}
