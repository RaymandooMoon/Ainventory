const LOGO_ROOT = '/assets/logo3d/v1/small-';

interface SliceBrandProps {
  readonly tenant: { readonly brandName: string; readonly taglineKo: string; readonly taglineEn?: string; readonly accentHex: string };
  readonly locale?: 'ko' | 'en';
  /** Another customer's pack: its own colour on the initials. */
  readonly accent: boolean;
  readonly isNoir: boolean;
}

/** Name at the top left: the iNVTRY logo, or a customer's initials and name. */
export function SliceBrand({ tenant, locale = 'ko', accent, isNoir }: SliceBrandProps) {
  // A customer pack that calls itself iNVTRY does not get the official logo.
  const isInvtry = !accent && tenant.brandName === 'iNVTRY';
  const ground = isNoir ? 'dark' : 'light';
  return (
    <>
      {isInvtry ? (
        <img
          data-testid="slice-brand-logo"
          src={`${LOGO_ROOT}${ground}-96.webp`}
          srcSet={`${LOGO_ROOT}${ground}-96.webp 2x, ${LOGO_ROOT}${ground}-144.webp 3x`}
          width={85}
          height={30}
          alt=""
          style={{ flexShrink: 0 }}
        />
      ) : (
        <span
          style={{
            width: 24,
            height: 24,
            borderRadius: 6,
            background: accent ? tenant.accentHex : isNoir ? '#FFFFFF' : '#18181B',
            color: accent ? '#0E0F12' : isNoir ? '#18181B' : '#FFFFFF',
            fontWeight: 800,
            fontSize: 10.5,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
          }}
        >
          {tenant.brandName.slice(0, 2)}
        </span>
      )}
      <strong data-testid="slice-brand-title" style={{ fontSize: 13, letterSpacing: '-0.02em', whiteSpace: 'nowrap' }}>
        <span className={isInvtry ? 'exec-slice-visually-hidden' : undefined}>{tenant.brandName}</span>
        <span className="exec-slice-brand-tagline">
          {isInvtry ? '' : ' · '}
          {locale === 'en' && tenant.taglineEn ? tenant.taglineEn : tenant.taglineKo}
        </span>
      </strong>
    </>
  );
}
