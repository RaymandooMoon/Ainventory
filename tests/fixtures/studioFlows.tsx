import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import PickupRequestSheet from '../../src/components/PickupRequestSheet.tsx';
import { useStudioStageEconomy } from '../../src/components/studio/useStudioStageEconomy.ts';
import { setCurrentDeviceMemberId } from '../../src/services/deviceOwner.ts';

const mode = location.search.slice(1);
const showToast = (text: string) => { document.title = text; };

// The app names this device's member at sign-in and at every switch.
if (mode === 'economy') setCurrentDeviceMemberId(1);

export function Economy() {
  const [id, setId] = useState(1);
  const economy = useStudioStageEconomy({
    user: { id }, lang: 'en', hasGarments: true, isDemoShowcaseAccount: false, showToast,
  });
  return <>
    <button onClick={() => economy.handlePerformStoreDraw()}>Draw</button>
    <button onClick={() => { setCurrentDeviceMemberId(2); setId(2); }}>Switch account</button>
    <output>{id}-{economy.freeDailyDrawAvailable ? 'free' : 'used'}</output>
  </>;
}

const root = createRoot(document.body);
root.render(mode === 'economy' ? <Economy /> : (
  <PickupRequestSheet open lang="en" user={{ id: 1 }}
    config={{ enabled: true, preview: mode === 'preview' }}
    initialGarment={{ id: 5, name: 'Coat', owner_user_id: 1 }}
    onClose={() => root.unmount()} showToast={showToast} />
));
