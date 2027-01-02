/**
 * server/mailBrand.js
 * The iNVTRY logo at the top of a mail. Every mail card is dark, so there is one picture. It is a PNG, because some
 * mail programs don't show WebP. A program that shows no pictures writes the name in its place.
 */
export const MAIL_LOGO_URL = 'https://ainvtry.com/assets/brand/mail/invtry-logo-dark-v2.png';

export function mailLogoHtml() {
  return `<img src="${MAIL_LOGO_URL}" width="142" height="50" alt="iNVTRY" style="display:block;width:142px;height:50px;margin:0 0 16px -2px;border:0;color:#f5f5f7;font-size:18px;font-weight:700;">`;
}
