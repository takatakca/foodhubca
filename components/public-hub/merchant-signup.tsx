import type { Metadata } from 'next';
import { ArrowLeft, ArrowRight, ArrowUpRight } from 'lucide-react';
import { TakatakMark } from '@/components/brand/takatak-mark';
import { LEGAL_PATHS } from '@/lib/foodhub/legal';
import { EXTRA_BRAND_PLATFORM_CAD, formatCadLabel, STANDARD_MONTHLY_CAD, TRIAL_DAYS, type Lang } from '@/lib/foodhub/pricing';
import { HUB_NAME, HUB_PATHS, LOCALE, OG_IMAGE, hubBase } from '@/lib/foodhub/public-hub';
import { PUBLIC_MERCHANT_SIGNUP_PATHS } from '@/lib/foodhub/public-merchant-signup';
import { LEAD_LIMITS, LEAD_PROVINCES } from '@/lib/foodhub/restaurant-leads';
import { MerchantSignupForm } from './merchant-signup-form';
import styles from './merchant-signup.module.css';


const copy = {
  fr: {
    title: 'Inscrivez votre restaurant',
    description: 'Demandez l’accès à TAKATAK Food Hub. Préparez la connexion de vos plateformes de livraison, de votre caisse Clover et de votre cuisine.',
    intro: 'Indiquez les plateformes que vous souhaitez connecter à Clover. Nous vérifierons la compatibilité de votre configuration avec vous avant la mise en service.',
    back: 'Retour à Food Hub',
    form: 'Votre demande',
    pricing: 'Détail des tarifs',
    perMonth: '/ mois',
    trial: `Après ${TRIAL_DAYS} jours d’essai gratuit lors de l’installation avec Clover.`,
    included: (extra: string) => `Première marque incluse. Chaque marque supplémentaire coûte ${extra} par plateforme connectée, par mois. Taxes en sus. Facturé par Clover.`,
    planLink: 'Tarif Food Hub',
    nextTitle: 'Après votre demande',
    reviewTitle: 'Vérifier vos connexions',
    review: 'Nous vous contacterons pour examiner vos comptes de livraison et vos établissements Clover.',
    checkTitle: 'Faire un essai en cuisine',
    check: 'Avant l’activation, nous vérifierons avec vous que la bonne caisse, le bon écran et la bonne imprimante reçoivent la commande.',
    privacy: 'Confidentialité',
    support: 'Assistance',
  },
  en: {
    title: 'Sign up your restaurant',
    description: 'Request access to TAKATAK Food Hub. Get your delivery platforms, Clover register and kitchen ready to connect.',
    intro: 'Tell us which delivery platforms you want to connect to Clover. We’ll check your setup with you before activation.',
    back: 'Back to Food Hub',
    form: 'Your signup request',
    pricing: 'Full pricing details',
    perMonth: '/ month',
    trial: `After a ${TRIAL_DAYS}-day free trial when you install through Clover.`,
    included: (extra: string) => `First brand included. Each additional brand costs ${extra} per connected platform, per month. Plus applicable taxes. Billed by Clover.`,
    planLink: 'Food Hub pricing',
    nextTitle: 'After you send your request',
    reviewTitle: 'Review your connections',
    review: 'We’ll contact you to review your delivery accounts and Clover locations.',
    checkTitle: 'Test your kitchen setup',
    check: 'Before activation, we’ll check with you that the right register, screen and printer receive the order.',
    privacy: 'Privacy',
    support: 'Support',
  },
};

export function merchantSignupMetadata(lang: Lang): Metadata {
  const base = hubBase();
  const canonical = base + PUBLIC_MERCHANT_SIGNUP_PATHS[lang];
  const { title, description } = copy[lang];
  const pageTitle = `${title} | ${HUB_NAME}`;
  const image = { url: base + OG_IMAGE[lang], width: 1200, height: 630, alt: `${HUB_NAME} — ${title}` };

  return {
    title: { absolute: pageTitle },
    description,
    alternates: {
      canonical,
      languages: {
        'fr-CA': base + PUBLIC_MERCHANT_SIGNUP_PATHS.fr,
        'en-CA': base + PUBLIC_MERCHANT_SIGNUP_PATHS.en,
        'x-default': base + PUBLIC_MERCHANT_SIGNUP_PATHS.fr,
      },
    },
    openGraph: {
      title: pageTitle,
      description,
      url: canonical,
      locale: LOCALE[lang].replace('-', '_'),
      siteName: HUB_NAME,
      type: 'website',
      alternateLocale: [LOCALE[lang === 'fr' ? 'en' : 'fr'].replace('-', '_')],
      images: [image],
    },
    twitter: { card: 'summary_large_image', title: pageTitle, description, images: [image.url] },
  };
}

export function MerchantSignup({ lang }: { lang: Lang }) {
  const ui = copy[lang];
  const legalSection = lang === 'en' ? '#en' : '';
  const other = lang === 'fr' ? 'en' : 'fr';

  return (
    <div className={styles.signup} lang={LOCALE[lang]}>
      <header className={styles.header}>
        <a className={styles.brand} href={HUB_PATHS.landing[lang]}>
          <TakatakMark size="sm" />
          <span>{HUB_NAME}</span>
        </a>
        <a className={styles.language} href={PUBLIC_MERCHANT_SIGNUP_PATHS[other]} hrefLang={LOCALE[other]} lang={LOCALE[other]}>
          {other === 'fr' ? 'Français' : 'English'}
        </a>
      </header>
      <main className={styles.layout}>
        <section className={styles.intro} aria-labelledby="signup-title">
          <a className={styles.back} href={HUB_PATHS.landing[lang]}><ArrowLeft size={16} aria-hidden="true" />{ui.back}</a>
          <h1 id="signup-title">{ui.title}</h1>
          <p>{ui.intro}</p>
          <a className={styles.mobilePlan} href="#signup-pricing">{ui.planLink}<ArrowRight size={16} aria-hidden="true" /></a>
        </section>
        <section className={styles.application} aria-labelledby="signup-form-title">
          <h2 id="signup-form-title">{ui.form}</h2>
          <MerchantSignupForm
            lang={lang}
            backPath={HUB_PATHS.landing[lang]}
            privacyPath={LEGAL_PATHS.privacy + legalSection}
            supportPath={LEGAL_PATHS.support + legalSection}
            limits={LEAD_LIMITS}
            provinces={LEAD_PROVINCES}
          />
        </section>
        <div className={styles.details}>
          <section id="signup-pricing" className={styles.plan} aria-labelledby="signup-pricing-title">
            <h2 id="signup-pricing-title">{HUB_NAME}</h2>
            <p className={styles.price}><strong>{formatCadLabel(STANDARD_MONTHLY_CAD, lang)}</strong> {ui.perMonth}</p>
            <p className={styles.trial}>{ui.trial}</p>
            <p>{ui.included(formatCadLabel(EXTRA_BRAND_PLATFORM_CAD, lang))}</p>
            <a className={styles.priceLink} href={HUB_PATHS.pricing[lang]}>{ui.pricing}<ArrowUpRight size={16} aria-hidden="true" /></a>
          </section>
          <section className={styles.next} aria-labelledby="signup-next-title">
            <h2 id="signup-next-title">{ui.nextTitle}</h2>
            <ol>
              <li><strong>{ui.reviewTitle}</strong><p>{ui.review}</p></li>
              <li><strong>{ui.checkTitle}</strong><p>{ui.check}</p></li>
            </ol>
          </section>
        </div>
      </main>
      <footer className={styles.footer}>
        <span>{HUB_NAME}</span>
        <a href={LEGAL_PATHS.privacy + legalSection}>{ui.privacy}</a>
        <a href={LEGAL_PATHS.support + legalSection}>{ui.support}</a>
      </footer>
    </div>
  );
}
