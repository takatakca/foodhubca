'use client';

import { useEffect, useState, type ComponentPropsWithoutRef } from 'react';
import { frameSource } from '@/lib/ui/relay-view';

// The caller keys this component by the assignment so switching restaurants remounts the frame immediately.
export function RelayFrame({ src, ...props }: ComponentPropsWithoutRef<'iframe'> & { src: string; title: string }) {
  const [current, setCurrent] = useState(src);
  useEffect(() => {
    const now = Date.now();
    setCurrent((previous) => frameSource(previous, src, now));
  }, [src]);
  return <iframe {...props} src={current} />;
}
