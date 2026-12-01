'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

export default function NewsRedirectPage() {
  const router = useRouter();
  useEffect(() => {
    router.replace('/macro');
  }, [router]);
  return null;
}
