import type { Metadata } from 'next';
import { ArrowLeft, ArrowRight, ArrowUpRight } from 'lucide-react';
import { TakatakMark } from '@/components/brand/takatak-mark';
import { LEGAL_PATHS } from '@/lib/foodhub/legal';
import { EXTRA_BRAND_PLATFORM_CAD, formatCadLabel, STANDARD_MONTHLY_CAD, TRIAL_DAYS } from '@/lib/foodhub/pricing';
import { HUB_NAME, HUB_PATHS, OG_IMAGE, hubBase } from '@/lib/foodhub/public-hub';
import { locale, type Lang } from '@/lib/i18n';
import { PUBLIC_MERCHANT_SIGNUP_PATHS, signupLanguageUrls } from '@/lib/foodhub/public-merchant-signup';
import { LEAD_LIMITS, LEAD_PROVINCES } from '@/lib/foodhub/restaurant-leads';
import { SignupLanguageLinks } from './signup-language-links';
import { MerchantSignupForm } from './merchant-signup-form';
import styles from './merchant-signup.module.css';

const SOCIAL_LOCALES: Record<Lang, string> = { fr: 'fr_CA', en: 'en_CA', es: 'es_CA' };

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
  es: {
    title: 'Registra tu restaurante',
    description: 'Solicita acceso a TAKATAK Food Hub para conectar tus plataformas de reparto con tu punto de venta Clover y tu cocina.',
    intro: 'Indica qué plataformas de reparto quieres conectar a Clover. Antes de activar el servicio, comprobaremos contigo que tu equipo sea compatible.',
    back: 'Volver a Food Hub (en francés)',
    form: 'Tu solicitud de registro',
    pricing: 'Ver las tarifas completas (en francés)',
    perMonth: '/ mes',
    trial: `Después de una prueba gratuita de ${TRIAL_DAYS} días al instalar la aplicación a través de Clover.`,
    included: (extra: string) => `La primera marca está incluida. Cada marca adicional cuesta ${extra} al mes por plataforma conectada. Se aplican impuestos. Clover se encarga de la facturación.`,
    planLink: 'Tarifas de Food Hub',
    nextTitle: 'Después de enviar tu solicitud',
    reviewTitle: 'Revisaremos tus conexiones',
    review: 'Nos pondremos en contacto contigo para revisar tus cuentas de reparto y tus establecimientos registrados en Clover.',
    checkTitle: 'Probaremos el equipo de tu cocina',
    check: 'Antes de activar el servicio, comprobaremos contigo que el pedido llegue a la caja, la pantalla y la impresora correctas.',
    privacy: 'Privacidad',
    support: 'Asistencia (en francés)',
  },
};

export function merchantSignupMetadata(lang: Lang): Metadata {
  const base = hubBase();
  const canonical = base + PUBLIC_MERCHANT_SIGNUP_PATHS[lang];
  const { title, description } = copy[lang];
  const pageTitle = `${title} | ${HUB_NAME}`;
  const image = lang === 'es'
    ? { url: base + '/icons/icon-512.png', width: 512, height: 512 }
    : { url: base + OG_IMAGE[lang], width: 1200, height: 630 };

  return {
    title: { absolute: pageTitle },
    description,
    alternates: {
      canonical,
      languages: signupLanguageUrls(base),
    },
    openGraph: {
      title: pageTitle,
      description,
      url: canonical,
      locale: SOCIAL_LOCALES[lang],
      alternateLocale: Object.values(SOCIAL_LOCALES).filter(value => value !== SOCIAL_LOCALES[lang]),
      siteName: HUB_NAME,
      type: 'website',
      images: [{ ...image, alt: `${HUB_NAME} — ${title}` }],
    },
    twitter: { card: lang === 'es' ? 'summary' : 'summary_large_image', title: pageTitle, description, images: [image.url] },
  };
}

export function MerchantSignup({ lang }: { lang: Lang }) {
  const ui = copy[lang];
  const hubLang = lang === 'es' ? 'fr' : lang;
  const privacyPath = LEGAL_PATHS.privacy + (lang === 'fr' ? '' : '#' + lang);
  const supportPath = LEGAL_PATHS.support + (lang === 'en' ? '#en' : '');

  return (
    <div className={styles.signup} lang={locale(lang)}>
      <header className={styles.header}>
        <a className={styles.brand} href={HUB_PATHS.landing[hubLang]}>
          <TakatakMark size="sm" />
          <span>{HUB_NAME}</span>
        </a>
        <SignupLanguageLinks lang={lang} />
      </header>
      <main className={styles.layout}>
        <section className={styles.intro} aria-labelledby="signup-title">
          <a className={styles.back} href={HUB_PATHS.landing[hubLang]}><ArrowLeft size={16} aria-hidden="true" />{ui.back}</a>
          <h1 id="signup-title">{ui.title}</h1>
          <p>{ui.intro}</p>
          <a className={styles.mobilePlan} href="#signup-pricing">{ui.planLink}<ArrowRight size={16} aria-hidden="true" /></a>
        </section>
        <section className={styles.application} aria-labelledby="signup-form-title">
          <h2 id="signup-form-title">{ui.form}</h2>
          <MerchantSignupForm
            lang={lang}
            backPath={HUB_PATHS.landing[hubLang]}
            privacyPath={privacyPath}
            supportPath={supportPath}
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
            <a className={styles.priceLink} href={HUB_PATHS.pricing[hubLang]}>{ui.pricing}<ArrowUpRight size={16} aria-hidden="true" /></a>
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
        <a href={privacyPath}>{ui.privacy}</a>
        <a href={supportPath}>{ui.support}</a>
      </footer>
    </div>
  );
}
