export interface DonationPartner {
  readonly id: 'beautiful_store' | 'goodwill_store_korea';
  readonly name_ko: string;
  readonly name_en: string;
  readonly url: string;
  readonly description_ko: string;
  readonly description_en: string;
}

export const DONATION_PARTNERS: readonly DonationPartner[];
