import type { ReactNode } from 'react';
import { hubBenefits, type HubPageKey } from '@/lib/foodhub/public-hub';
import type { Lang } from '@/lib/foodhub/pricing';
import { HUB_SHOTS, shotSrc, shotSrcSet, TOUR, type ShotKey, type TourSection } from '@/lib/foodhub/public-hub-tour';
import s from './landing.module.css';

const SERVICE_ALT: Record<Lang, string> = {
  fr: 'Deux personnes se passent une assiette au comptoir d’une cuisine pendant le service.',
  en: 'Two people pass a plate across a restaurant kitchen counter during service.',
};

export function ServicePhoto({ lang }: { lang: Lang }) {
  return (
    <div className={s.servicePhoto}>
      {/* eslint-disable-next-line @next/next/no-img-element -- pre-sized first-paint WebP variants */}
      <img
        src="/hub-media/service-pass-768.webp"
        srcSet="/hub-media/service-pass-768.webp 768w, /hub-media/service-pass-864.webp 864w, /hub-media/service-pass-1440.webp 1440w"
        sizes="(min-width: 1440px) 900px, (min-width: 870px) 63vw, 100vw"
        width={1440}
        height={960}
        alt={SERVICE_ALT[lang]}
        loading="eager"
        fetchPriority="high"
        decoding="async"
      />
    </div>
  );
}

function Shot({ shot, lang, alt, sizes }: { shot: ShotKey; lang: Lang; alt: string; sizes: string }) {
  const meta = HUB_SHOTS[shot];
  return (
    // eslint-disable-next-line @next/next/no-img-element -- pre-sized WebP stills, sized to their layout
    <img
      src={shotSrc(shot, lang, meta.widths[0])}
      srcSet={shotSrcSet(shot, lang)}
      sizes={sizes}
      width={meta.width}
      height={meta.height}
      alt={alt}
      loading="lazy"
      decoding="async"
      className={s.img}
    />
  );
}

const ADDRESS: Record<ShotKey, string> = {
  orders: 'foodhub.on2go.ca/orders', today: 'foodhub.on2go.ca', reports: 'foodhub.on2go.ca/insights',
  kitchen: 'foodhub.on2go.ca/kitchen', newOrder: 'foodhub.on2go.ca/kitchen', phone: 'foodhub.on2go.ca/commander',
};

function Window({ children, shot }: { children: ReactNode; shot: ShotKey }) {
  return (
    <div className={s.window}>
      <div className={s.windowBar} aria-hidden>
        <span className={s.windowDots} /><span className={s.address}>{ADDRESS[shot]}</span>
      </div>
      {children}
    </div>
  );
}

export function FeatureShot({ lang, page }: { lang: Lang; page: HubPageKey }) {
  const words = TOUR[lang];
  const section = words.sections.find((entry) => entry.shot === (page === 'kitchen' ? 'kitchen' : page === 'phone' ? 'phone' : 'orders'));
  if (!section) return null;
  return (
    <figure className={s.featureShot}>
      <TourPicture section={{ ...section, inset: undefined }} lang={lang} />
      <figcaption>{words.demoNote}</figcaption>
    </figure>
  );
}

function TourPicture({ section, lang }: { section: TourSection; lang: Lang }) {
  if (section.shot === 'phone') {
    return (
      <div className={s.phone}>
        <Shot shot="phone" lang={lang} alt={section.alt} sizes="260px" />
      </div>
    );
  }
  return (
    <div className={s.screen}>
      <Window shot={section.shot}>
        <Shot shot={section.shot} lang={lang} alt={section.alt} sizes="(min-width: 1320px) 700px, (min-width: 900px) 55vw, calc(100vw - 40px)" />
      </Window>
      {section.inset && (
        <div className={s.inset}>
          <Shot shot={section.inset} lang={lang} alt={section.insetAlt ?? ''} sizes="(min-width: 900px) 330px, 52vw" />
        </div>
      )}
    </div>
  );
}

export function LandingTour({ lang }: { lang: Lang }) {
  const w = TOUR[lang];
  return (
    <>
      <section aria-labelledby="avantages-title" className={s.benefits}>
        <div className={`${s.container} ${s.benefitsLayout}`}>
          <h2 id="avantages-title" className={s.sectionTitle}>{w.benefitsTitle}</h2>
          <ul className={s.benefitList}>
            {hubBenefits(lang).map((benefit) => <li key={benefit}>{benefit}</li>)}
          </ul>
        </div>
      </section>

      <section id={lang === 'fr' ? 'produit' : 'product'} aria-labelledby="produit-title" className={s.tour}>
        <div className={s.container}>
          <header className={s.tourIntro}>
            <p className={s.eyebrow}>{w.tourEyebrow}</p>
            <h2 id="produit-title" className={s.sectionTitle}>{w.tourTitle}</h2>
            <p className={s.sectionIntro}>{w.tourLead}</p>
          </header>
          <div className={s.tourRows}>
            {w.sections.map((section, index) => (
              <article key={section.id} id={section.id} aria-labelledby={`${section.id}-title`} className={`${s.row} ${index % 2 ? s.rowFlip : ''}`}>
                <div className={s.tourCopy}>
                  <p className={s.eyebrow}>{section.eyebrow}</p>
                  <h3 id={`${section.id}-title`}>{section.title}</h3>
                  <p>{section.text}</p>
                  <ul>{section.points.map((point) => <li key={point}>{point}</li>)}</ul>
                </div>
                <div className={`${s.picture} ${section.shot === 'kitchen' ? s.pictureNight : ''}`}>
                  <TourPicture section={section} lang={lang} />
                </div>
              </article>
            ))}
          </div>
          <p className={s.tourCaption}>{w.demoNote}</p>
        </div>
      </section>
    </>
  );
}
