import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { resolveAdminSession } from '@/modules/admin/application/admin-rbac.service';
import { ADMIN_TEST_MODE_COOKIE_NAME } from '@/modules/admin/config/admin-rbac.config';
import { SESSION_COOKIE_NAME } from '@/modules/identity/session/session-cookie';
import { OperatorApp } from './_components/OperatorApp';
import { reportsEnabled } from '@/modules/moderation/contracts/report.contract';
import { z } from 'zod';

export const metadata: Metadata = { title: 'ASTAP · Пост-проверка', robots: { index: false, follow: false } };

// Anyone who is not an operator sees the ordinary missing page (operator-post-check §2 «Operator access»).
export default async function Page({searchParams}:{searchParams:Promise<{card?:string}>}) {
  await connection();
  const cookieStore = await cookies();
  const admin = await resolveAdminSession(cookieStore.get(SESSION_COOKIE_NAME)?.value).catch(() => null);
  if (!admin) notFound();
  const testModeActive = cookieStore.get(ADMIN_TEST_MODE_COOKIE_NAME)?.value === '1';
  const card=z.uuid().safeParse((await searchParams).card);
  return (
    <OperatorApp
      reporting={reportsEnabled()}
      initialCardId={card.success?card.data:null}
      adminRole={admin.role}
      initialTestModeActive={testModeActive}
    />
  );
}
