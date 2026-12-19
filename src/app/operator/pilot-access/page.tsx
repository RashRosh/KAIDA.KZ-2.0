import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { SESSION_COOKIE_NAME } from '@/modules/identity/session/session-cookie';
import { resolveOperator } from '@/modules/moderation/application/resolve-operator';
import { OperatorPilotAccess } from './OperatorPilotAccess';

export const metadata: Metadata = {
  title: 'KAIDA · Пилот · Доступ',
  robots: { index: false, follow: false },
};

// operator-post-check + P2: strict 404 for anyone who is not an operator.
export default async function Page() {
  await connection();
  const operator = await resolveOperator((await cookies()).get(SESSION_COOKIE_NAME)?.value).catch(() => null);
  if (!operator) notFound();
  return <OperatorPilotAccess />;
}
