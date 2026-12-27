import { BRAND } from './brand';

export const CONTACT = {
  /** Digits only with country code (India +91). */
  whatsappNumber: '919382770196',
  /** Public demo / sales email shown in the closing CTA and footer. */
  email: 'debankan.dev@gmail.com',
  whatsappMessage: `Hi, I would like to book a demo of ${BRAND.name} for my restaurant.`,
} as const;

export function getWhatsAppHref(): string | null {
  const digits = CONTACT.whatsappNumber.replace(/\D/g, '');
  if (!digits) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(CONTACT.whatsappMessage)}`;
}

export function getMailtoHref(): string {
  const subject = encodeURIComponent(`${BRAND.name} demo request`);
  const body = encodeURIComponent(CONTACT.whatsappMessage);
  return `mailto:${CONTACT.email}?subject=${subject}&body=${body}`;
}
