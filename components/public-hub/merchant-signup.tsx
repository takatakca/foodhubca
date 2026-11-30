import type { Metadata } from 'next';
import Image from 'next/image';
import { ArrowLeft, ArrowUpRight } from 'lucide-react';
import { TakatakMark } from '@/components/brand/takatak-mark';
import { LEGAL_PATHS } from '@/lib/foodhub/legal';
import { formatCadLabel, STANDARD_MONTHLY_CAD, TRIAL_DAYS, type Lang } from '@/lib/foodhub/pricing';
import { HUB_NAME, HUB_PATHS, LOCALE, OG_IMAGE, hubBase } from '@/lib/foodhub/public-hub';
import { shotSrc } from '@/lib/foodhub/public-hub-tour';
import { PUBLIC_MERCHANT_SIGNUP_PATHS } from '@/lib/foodhub/public-merchant-signup';
import { LEAD_LIMITS, LEAD_PROVINCES } from '@/lib/foodhub/restaurant-leads';
import { MerchantSignupForm } from './merchant-signup-form';
import styles from './merchant-signup.module.css';

const copy = {
  fr: {
    title: 'Inscrire votre restaurant',
    description: 'Envoyez votre demande à TAKATAK Food Hub. Notre équipe vous aidera à préparer la connexion de votre caisse Clover et de vos plateformes de livraison.',
    intro: 'Parlez-nous de votre restaurant. Notre équipe vérifiera la compatibilité de votre caisse Clover et de vos plateformes de livraison, puis vous guidera pour la suite.',
    back: 'Retour à Food Hub',
    form: 'Votre demande',
    image: 'L’écran des commandes Food Hub, avec des commandes regroupées par étape de préparation.',
    demo: 'Vraie console avec des données de démonstration.',
    trial: (price: string) => `Lors de l’installation avec Clover, profitez de ${TRIAL_DAYS} jours d’essai, puis de ${price} par mois pour Food Hub.`,
    pricing: 'Voir les tarifs',
    privacy: 'Confidentialité',
    support: 'Assistance',
  },
  en: {
    title: 'Sign up your restaurant',
    description: 'Send a signup request to TAKATAK Food Hub. Our team will help you get your Clover POS and delivery platforms ready to connect.',
    intro: 'Tell us about your restaurant. Our team will check your Clover POS and delivery platform eligibility, then walk you through the next steps.',
    back: 'Back to Food Hub',
    form: 'Your signup request',
    image: 'The Food Hub order board with orders grouped by preparation stage.',
    demo: 'Food Hub console shown with demo data.',
    trial: (price: string) => `When you install through Clover, start with a ${TRIAL_DAYS}-day free trial, then pay ${price} per month for Food Hub.`,
    pricing: 'See pricing',
    privacy: 'Privacy',
    support: 'Support',
  },
};

export function merchantSignupMetadata(lang: Lang): Metadata {
  const base = hubBase();
  const canonical = base + PUBLIC_MERCHANT_SIGNUP_PATHS[lang];
  const { title, description } = copy[lang];

  return {
    title: `${title} | ${HUB_NAME}`,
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
      title: `${title} | ${HUB_NAME}`,
      description,
      url: canonical,
      locale: LOCALE[lang].replace('-', '_'),
      siteName: HUB_NAME,
      type: 'website',
      images: [base + OG_IMAGE[lang]],
    },
  };
}

export function MerchantSignup({ lang }: { lang: Lang }) {
  const ui = copy[lang];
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
          <figure className={styles.product}>
            <Image src={shotSrc('orders', lang, 768)} width={768} height={480} alt={ui.image} unoptimized />
            <figcaption>{ui.demo}</figcaption>
          </figure>
          <p className={styles.trial}>{ui.trial(formatCadLabel(STANDARD_MONTHLY_CAD, lang))}</p>
          <a className={styles.priceLink} href={HUB_PATHS.pricing[lang]}>{ui.pricing}<ArrowUpRight size={16} aria-hidden="true" /></a>
        </section>
        <section className={styles.card} aria-labelledby="signup-form-title">
          <h2 id="signup-form-title">{ui.form}</h2>
          <MerchantSignupForm
            lang={lang}
            backPath={HUB_PATHS.landing[lang]}
            privacyPath={LEGAL_PATHS.privacy}
            supportPath={LEGAL_PATHS.support}
            limits={LEAD_LIMITS}
            provinces={LEAD_PROVINCES}
          />
        </section>
      </main>
      <footer className={styles.footer}>
        <span>{HUB_NAME}</span>
        <a href={LEGAL_PATHS.privacy}>{ui.privacy}</a>
        <a href={LEGAL_PATHS.support}>{ui.support}</a>
      </footer>
    </div>
  );
}
