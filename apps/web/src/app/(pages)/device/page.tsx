import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { DEVICE_CODE_COOKIE_NAME } from '@/server/auth/session';
import { getCurrentWebUser } from '@/server/auth/web-page-session';
import { DeviceApprovalPanel } from '../_components/device-approval-panel';

export default async function DevicePage({
  searchParams,
}: {
  readonly searchParams: Promise<{ code?: string }>;
}) {
  const params = await searchParams;
  const cookieStore = await cookies();
  const cookieCode = cookieStore.get(DEVICE_CODE_COOKIE_NAME)?.value ?? '';
  const rawCode = (params.code ?? cookieCode).trim().toUpperCase();
  const user = await getCurrentWebUser();

  if (!user) {
    redirect('/sign-in?next=%2Fdevice');
  }

  return <DeviceApprovalPanel initialCode={rawCode} />;
}
