import type { Metadata } from 'next';
import { PrivacyContent } from './privacy-content';

// STEW-154: public, no sign-in. The text lives in privacy-content.tsx so its tests can read it.
export const metadata: Metadata = {
  title: 'Privacy policy · Steward',
  description: 'What the testing version of Steward keeps about your family, and how to delete it.',
};

export default function PrivacyPage() {
  return <PrivacyContent />;
}
