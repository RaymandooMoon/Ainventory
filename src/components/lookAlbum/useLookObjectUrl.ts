import { useEffect, useState } from 'react';

/**
 * Turns a Blob into an object URL and revokes it whenever the Blob changes or unmounts.
 */
export function useLookObjectUrl(blob: Blob | null | undefined): string {
  const [objectUrl, setObjectUrl] = useState('');

  useEffect(() => {
    if (
      !blob ||
      typeof URL === 'undefined' ||
      typeof URL.createObjectURL !== 'function'
    ) {
      setObjectUrl('');
      return undefined;
    }
    let nextUrl = '';
    try {
      nextUrl = URL.createObjectURL(blob);
    } catch {
      setObjectUrl('');
      return undefined;
    }
    setObjectUrl(nextUrl);
    return () => {
      if (typeof URL.revokeObjectURL === 'function') {
        try {
          URL.revokeObjectURL(nextUrl);
        } catch {
          // Ignore revoke errors on detached environments.
        }
      }
    };
  }, [blob]);

  return objectUrl;
}
