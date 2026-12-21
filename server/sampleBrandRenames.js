/**
 * Sample, demo and starter clothes use invented brand names. This maps every real label the
 * built-in seeds used before 2026-12-22 to its invented replacement, so rows already seeded into
 * sample and demo closets can be renamed in place. Members' own closets are never touched.
 */
const GROUPS = {
  AUMERRE: [
    'LOUIS VUITTON', 'DIOR', 'CHANEL', 'HERMES', 'GUCCI', 'PRADA', 'SAINT LAURENT', 'CELINE',
    'LOEWE', 'BOTTEGA VENETA', 'BALENCIAGA', 'MAISON MARGIELA', 'THE ROW', 'LORO PIANA',
    'VALEXTRA', 'TOD', "TOD'S", 'BURBERRY', 'MAX MARA', 'MIU MIU', 'MARNI', 'JIL SANDER', 'THOM BROWNE',
    'MONCLER', 'MONCLER GENIUS', 'LARDINI', 'Valextra 무드', 'Polène 무드',
  ],
  'ORVELLE ATELIER': [
    'CARTIER', 'TIFFANY & CO.', 'BOUCHERON', 'FRED', 'TASAKI', 'GEORG JENSEN',
    'SPINNELLI KILCOLLIN', 'CHARLOTTE CHESNAIS', 'ALIGHIERI', 'TOM WOOD', 'BLEUE BURNHAM',
    'ALL BLUES', 'OMEGA', 'IWC', 'TUDOR', 'HAMILTON', 'NOMOS', 'JACQUES MARIE MAGE',
    'OLIVER PEOPLES', 'MYKITA', 'GENTLE MONSTER',
  ],
  VANTEMOOR: [
    'OFF-WHITE', 'PALM ANGELS', 'AMIRI', 'VETEMENTS', 'RICK OWENS', 'FEAR OF GOD', 'STONE ISLAND',
    'STUSSY', 'MAISON MIHARA YASUHIRO', 'KAPITAL', 'NEW BALANCE', 'UGG',
  ],
  CORVASSE: [
    'CHROME HEARTS', 'ACNE STUDIOS', 'JACQUEMUS', 'AMI', 'RRL', 'LEVIS', "LEVI'S", 'POLO',
    'POLO RALPH LAUREN', 'STUDIO NICHOLSON', '폴로 랄프로렌', '리바이스 프리미엄',
  ],
  HALVENNE: [
    'COS', 'ARKET', 'TOTEME', 'LEMAIRE', 'THEORY', 'AURALEE', 'OUR LEGACY', 'A.P.C.', 'SYSTEM',
    'MHL', 'UNIQLO', 'BEAMS', 'SUITSUPPLY', 'JOHN SMEDLEY', 'SUNSPEL', 'DRAKES', 'VALSTAR',
    'ANDERSON', "ANDERSON'S", 'COMMON PROJECTS', 'LAULHERE', 'Johnstons of Elgin 무드', '무신사 스탠다드',
    '유니클로 U', 'TOTEME 무드',
  ],
  QUELLANE: ['FALKE', 'WOLFORD', 'SKIMS', 'AGENT PROVOCATEUR', 'WACOAL', 'SPEEDO', 'CALVIN KLEIN'],
  TOVENHALL: [
    'PATAGONIA', 'DESCENTE', 'SNOW PEAK', 'ARC', "ARC'TERYX", 'BARBOUR', 'MACKINTOSH', 'FILSON', 'BILLINGHAM',
    'PORTER-YOSHIDA', 'BEGG X CO', 'FOX UMBRELLAS', 'HELEN KAMINSKI', 'DENTS',
  ],
  BRISAULT: [
    'ALDEN', 'BERWICK', 'PARABOOT', 'BIRKENSTOCK', 'CAMPER', 'WORKSTATT MUNCHEN',
    '커먼프로젝트 무드', '버윅', 'VEJA',
  ],
};

/** @type {Readonly<Record<string, string>>} */
export const SAMPLE_BRAND_RENAMES = Object.freeze(
  Object.fromEntries(
    Object.entries(GROUPS).flatMap(([invented, reals]) => reals.map((real) => [real, invented]))
  )
);

export const INVENTED_SAMPLE_BRANDS = Object.freeze(Object.keys(GROUPS));

/**
 * Closets that only ever hold built-in samples: the read-only sample closet, the two demo
 * household closets, the shared onboarding demo closet and per-visitor demo closets.
 */
export const SAMPLE_CLOSET_WHERE = `(
  closet_owner IN ('sample', 'husband', 'wife', 'closet_onboarding_demo')
  OR closet_owner IN (SELECT default_closet FROM users WHERE auth_provider = 'onboarding_demo')
)`;
