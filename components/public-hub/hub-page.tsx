import type { ReactNode } from 'react';
import { CloverAppBadges } from '@/components/clover-app-badges';
import { LEGAL_PATHS } from '@/lib/foodhub/legal';
import { EXTRA_BRAND_PLATFORM_CAD, formatCadLabel, PHONE_APP_NAME, PHONE_PRICING_STATEMENT, STANDARD_MONTHLY_CAD, TRIAL_DAYS, type Lang } from '@/lib/foodhub/pricing';
import {
  fillHub, HUB_CONTENT, HUB_PATHS, hubBenefits, hubCertificationNote, hubFaq, hubFeatures, hubIndexable, hubJsonLd,
  hubRequirements, jsonLdScript, pendingPlatforms, platformList, type HubContext, type HubPageKey,
} from '@/lib/foodhub/public-hub';
import { HUB_UI, PLATFORM_NAME, type Block, type Card } from '@/lib/foodhub/public-hub-content';
import { PUBLIC_MERCHANT_SIGNUP_PATHS } from '@/lib/foodhub/public-merchant-signup';
import { FeatureShot, LandingTour, ServicePhoto } from './landing-tour';
import s from './landing.module.css';

const NAME = 'ON2GO Hub';
const MARKETPLACE_LINKS = ['uber', 'doordash', 'skip'] as const;

function Wordmark() {
  return <span className={s.wordmark}>ON2GO <span>Hub</span></span>;
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className={s.section}>
      <h2 id={`${id}-title`} className={s.sectionTitle}>{title}</h2>
      {children}
    </section>
  );
}

function Cards({ cards, lang, ctx }: { cards: Card[]; lang: Lang; ctx: HubContext }) {
  return (
    <ul className={s.editorialList}>
      {cards.map((card) => (
        <li key={card.title} className={s.editorialItem}>
          <h3>{card.title}</h3>
          <p>{fillHub(card.text, lang, ctx)}</p>
        </li>
      ))}
    </ul>
  );
}

function PrimaryAction({ lang, ctx }: { lang: Lang; ctx: HubContext }) {
  const ui = HUB_UI[lang];
  return ctx.appMarketUrl
    ? <a href={ctx.appMarketUrl} rel="noopener" className={s.primaryAction}>{ui.marketCta}<span aria-hidden>↗</span></a>
    : <a href={PUBLIC_MERCHANT_SIGNUP_PATHS[lang]} className={s.primaryAction}>{ui.signupCta}<span aria-hidden>→</span></a>;
}

function Actions({ lang, ctx, page, closing = false }: { lang: Lang; ctx: HubContext; page: HubPageKey; closing?: boolean }) {
  const ui = HUB_UI[lang];
  const showTour = page === 'landing' && !closing;
  return (
    <div className={s.actions}>
      <PrimaryAction lang={lang} ctx={ctx} />
      {showTour
        ? <a className={s.textAction} href={`#${lang === 'fr' ? 'produit' : 'product'}`}>{ui.seeTour} <span aria-hidden>↓</span></a>
        : page !== 'pricing' && !closing
          ? <a className={s.textAction} href={HUB_PATHS.pricing[lang]}>{ui.seePricing} <span aria-hidden>→</span></a>
          : ctx.appMarketUrl && <a className={s.textAction} href={PUBLIC_MERCHANT_SIGNUP_PATHS[lang]}>{ui.signupCta} <span aria-hidden>→</span></a>}
    </div>
  );
}

function MarketStatus({ lang, ctx }: { lang: Lang; ctx: HubContext }) {
  const ui = HUB_UI[lang];
  return (
    <p className={s.marketStatus}>
      {ctx.appMarketUrl ? ui.marketLive : ctx.marketStatus === 'review' ? ui.marketReview : ui.marketSoon}
    </p>
  );
}

function PricingBlock({ lang, ctx, summary = false }: { lang: Lang; ctx: HubContext; summary?: boolean }) {
  const ui = HUB_UI[lang];
  if (summary) {
    return (
      <div className={s.priceSummary}>
        <p>{TRIAL_DAYS} {ui.trial}. {ui.firstBrand} {ui.billedByClover}</p>
        <a className={s.textAction} href={HUB_PATHS.pricing[lang]}>{ui.seePricing} <span aria-hidden>→</span></a>
      </div>
    );
  }
  return (
    <div className={s.plan}>
      <div className={s.planMain}>
        <p className={s.eyebrow}>{NAME}</p>
        <dl className={s.basePrice}>
          <div>
            <dt>{ui.perMonthPerApp}</dt>
            <dd>{formatCadLabel(STANDARD_MONTHLY_CAD, lang)}</dd>
          </div>
        </dl>
        <p className={s.planTrial}>{TRIAL_DAYS} {ui.trial}</p>
        <Actions lang={lang} ctx={ctx} page="pricing" />
        <MarketStatus lang={lang} ctx={ctx} />
      </div>
      <dl className={s.extraPrice}>
        <div>
          <dt>{ui.perExtraBrand}</dt>
          <dd>+{formatCadLabel(EXTRA_BRAND_PLATFORM_CAD, lang)}</dd>
        </div>
      </dl>
      <p className={s.planNote}>{ui.firstBrand} {ui.billedByClover}</p>
    </div>
  );
}

function OnboardingPhoto() {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- responsive static WebP files for the public site
    <img
      alt=""
      className={s.onboardingPhoto}
      decoding="async"
      loading="lazy"
      src="/hub-media/restaurant-onboarding-768.webp"
      srcSet="/hub-media/restaurant-onboarding-768.webp 768w, /hub-media/restaurant-onboarding-1200.webp 1200w"
      sizes="(min-width: 1200px) 540px, (min-width: 800px) 44vw, calc(100vw - 40px)"
      width={1200}
      height={800}
    />
  );
}

function BlockView({ block, lang, ctx, landing }: { block: Block; lang: Lang; ctx: HubContext; landing: boolean }) {
  switch (block.kind) {
    case 'benefits':
      return (
        <Section id={block.id} title={block.title}>
          <ul className={s.benefitList}>{hubBenefits(lang).map((benefit) => <li key={benefit}>{benefit}</li>)}</ul>
        </Section>
      );
    case 'features':
      return (
        <Section id={block.id} title={block.title}>
          {block.intro && <p className={s.sectionIntro}>{block.intro}</p>}
          <Cards cards={[...hubFeatures(lang), ...(block.extra ?? [])]} lang={lang} ctx={ctx} />
        </Section>
      );
    case 'cards':
      return (
        <Section id={block.id} title={block.title}>
          {block.intro && <p className={s.sectionIntro}>{block.intro}</p>}
          <Cards cards={block.cards} lang={lang} ctx={ctx} />
        </Section>
      );
    case 'steps':
      return (
        <Section id={block.id} title={block.title}>
          <div className={landing ? s.onboarding : undefined}>
            {landing && <OnboardingPhoto />}
            <ol className={s.steps}>
              {block.steps.map((step, index) => (
                <li key={step.title}>
                  <span aria-hidden className={s.stepNumber}>{index + 1}</span>
                  <div><h3>{step.title}</h3><p>{fillHub(step.text, lang, ctx)}</p></div>
                </li>
              ))}
            </ol>
          </div>
        </Section>
      );
    case 'requirements':
      return (
        <Section id={block.id} title={block.title}>
          <p className={s.sectionIntro}>{hubRequirements(lang)}</p>
        </Section>
      );
    case 'text':
      return (
        <Section id={block.id} title={block.title}>
          {block.paragraphs.map((paragraph) => <p key={paragraph} className={s.sectionIntro}>{fillHub(paragraph, lang, ctx)}</p>)}
          {block.id === 'montreal' && <a href="https://on2go.ca/" className={s.textAction}>on2go.ca <span aria-hidden>↗</span></a>}
          {(block.id === 'application' || block.id === 'app') && <ContactLine lang={lang} ctx={ctx} />}
        </Section>
      );
    case 'pricing':
      return (
        <Section id={block.id} title={block.title}>
          <PricingBlock lang={lang} ctx={ctx} summary={landing} />
        </Section>
      );
    case 'links':
      return (
        <Section id={block.id} title={block.title}>
          <ul className={s.integrationList}>
            {block.pages.map((key) => {
              const c = HUB_CONTENT[key][lang];
              return (
                <li key={key}>
                  <a href={HUB_PATHS[key][lang]}>
                    <span>
                      <strong>{c.label}</strong>
                      {!hubIndexable(key, ctx) && <small>{HUB_UI[lang].certBadge}</small>}
                      <span className={s.integrationDescription}>{c.description}</span>
                    </span>
                    <span className={s.integrationArrow} aria-hidden>↗</span>
                  </a>
                </li>
              );
            })}
          </ul>
        </Section>
      );
  }
}

// The legal documents share one bilingual URL. French is at the top, English starts at #en.
function legalHref(path: string, lang: Lang) {
  return lang === 'en' ? `${path}#en` : path;
}

function ContactLine({ lang, ctx }: { lang: Lang; ctx: HubContext }) {
  const email = ctx.supportEmail?.trim();
  return (
    <a href={email ? `mailto:${email}` : legalHref(LEGAL_PATHS.support, lang)} className={s.textAction}>
      {HUB_UI[lang].contact} <span aria-hidden>→</span>
    </a>
  );
}

function Header({ page, lang }: { page: HubPageKey; lang: Lang }) {
  const ui = HUB_UI[lang];
  const other = lang === 'fr' ? 'en' : 'fr';
  const otherLocale = other === 'fr' ? 'fr-CA' : 'en-CA';
  const home = HUB_PATHS.landing[lang];
  return (
    <header className={s.publicHeader}>
      <div className={`${s.container} ${s.headerLayout}`}>
        <a href={home} className={s.brandLink}><Wordmark /></a>
        <nav aria-label={ui.nav} className={s.mainNav}>
          <a href={`${home}#${lang === 'fr' ? 'produit' : 'product'}`}>{ui.product}</a>
          <a href={`${home}#integrations`}>{ui.integrations}</a>
          <a href={HUB_PATHS.pricing[lang]} aria-current={page === 'pricing' ? 'page' : undefined}>{ui.pricing}</a>
        </nav>
        <div className={s.headerActions}>
          <a href={HUB_PATHS[page][other]} hrefLang={otherLocale} lang={otherLocale}>{ui.otherLang}</a>
          <a href="/login" rel="nofollow">{ui.signIn}</a>
        </div>
      </div>
    </header>
  );
}

function PlatformLine({ lang, ctx }: { lang: Lang; ctx: HubContext }) {
  const ui = HUB_UI[lang];
  const pending = pendingPlatforms(ctx);
  return (
    <div className={s.platformBand}>
      <div className={`${s.container} ${s.platformLayout}`}>
        <p className={s.platformLabel}>{ui.platformsLabel}</p>
        <div>
          <ul aria-label={ui.platformsLabel} className={s.platforms}>
            <li>Clover</li>
            {MARKETPLACE_LINKS.map((key) => (
              <li key={key}><a href={HUB_PATHS[key][lang]}>{PLATFORM_NAME[key]}</a></li>
            ))}
          </ul>
          <p className={s.platformNote}>{ui.tgtgNote}{pending.length > 0 && ui.pending.replace('{platforms}', platformList(pending, lang))}</p>
        </div>
      </div>
    </div>
  );
}

export function HubPage({ page, lang, ctx }: { page: HubPageKey; lang: Lang; ctx: HubContext }) {
  const c = HUB_CONTENT[page][lang];
  const ui = HUB_UI[lang];
  const home = HUB_PATHS.landing[lang];
  const faq = hubFaq(page, lang, ctx);
  const certification = hubCertificationNote(page, lang, ctx);
  const email = ctx.supportEmail?.trim();
  const isLanding = page === 'landing';
  const isPricing = page === 'pricing';
  const priceBlock = isPricing ? c.blocks.find((block) => block.kind === 'pricing') : undefined;
  return (
    <div lang={lang === 'fr' ? 'fr-CA' : 'en-CA'} className={s.publicPage}>
      <a href="#contenu" className={s.skipLink}>{ui.skip}</a>
      <Header page={page} lang={lang} />

      <main id="contenu" tabIndex={-1}>
        <div className={`${s.hero} ${isLanding ? s.landingHero : ''}`}>
          <div className={`${s.container} ${isLanding ? s.heroLayout : s.innerHero} ${isPricing ? s.pricingHero : ''}`}>
            <div className={s.heroCopy}>
              {!isLanding && (
                <nav aria-label={ui.breadcrumb} className={s.breadcrumb}>
                  <a href={home}>{NAME}</a><span aria-hidden> / </span><span aria-current="page">{c.label}</span>
                </nav>
              )}
              <p className={s.eyebrow}>{c.eyebrow}</p>
              <h1 className={s.heroTitle}>{c.h1}</h1>
              {certification && <p className={s.certification}>{certification}</p>}
              <p className={s.heroLead}>{fillHub(c.lead, lang, ctx)}</p>
              {!isPricing && <Actions lang={lang} ctx={ctx} page={page} />}
              {isLanding && <MarketStatus lang={lang} ctx={ctx} />}
            </div>
            {priceBlock && (
              <section id={priceBlock.id} aria-label={priceBlock.title}>
                <PricingBlock lang={lang} ctx={ctx} />
              </section>
            )}
            {!isLanding && !isPricing && <FeatureShot lang={lang} page={page} />}
          </div>
          {isLanding && <ServicePhoto lang={lang} />}
        </div>

        {isLanding && <><PlatformLine lang={lang} ctx={ctx} /><LandingTour lang={lang} /></>}

        <div className={s.container}>
          {isPricing && (
            <div className={s.phonePricing}>
              <p><b>{PHONE_APP_NAME}</b>{lang === 'fr' ? ' : ' : ': '}{PHONE_PRICING_STATEMENT[lang]}</p>
              {!ctx.appMarketUrl && <p>{ctx.marketStatus === 'review' ? ui.marketReviewNote : ui.marketSoonNote}</p>}
              <CloverAppBadges apps={ctx.cloverApps ?? []} lang={lang} />
            </div>
          )}
          {c.blocks.filter((block) => block !== priceBlock).map((block) => (
            <BlockView key={block.id} block={block} lang={lang} ctx={ctx} landing={isLanding} />
          ))}

          {faq.length > 0 && (
            <Section id="faq" title={ui.faq}>
              <div className={s.faq}>
                {faq.map((item) => (
                  <details key={item.q}>
                    <summary>{item.q}</summary>
                    <p>{item.a}</p>
                  </details>
                ))}
              </div>
            </Section>
          )}

          {(!isPricing || ctx.appMarketUrl) && (
            <section aria-labelledby="cta-title" className={s.closing}>
              <div>
                <h2 id="cta-title">{ui.ctaTitle}</h2>
                <p>{ui.ctaLead}</p>
              </div>
              <Actions lang={lang} ctx={ctx} page={page} closing />
            </section>
          )}
        </div>
      </main>

      <footer className={s.footer}>
        <div className={`${s.container} ${s.footerLayout}`}>
          <div>
            <a href={home} className={s.brandLink}><Wordmark /></a>
            <p>{ui.madeIn} {ui.footerOn2go} <a href="https://on2go.ca/">on2go.ca</a></p>
            <p>© {new Date().getFullYear()} {ctx.company} · {ctx.address}</p>
            {email && <p><a href={`mailto:${email}`}>{email}</a></p>}
            <CloverAppBadges apps={ctx.cloverApps ?? []} lang={lang} variant="compact" className="mt-3" />
          </div>
          <nav aria-label={ui.support}>
            <a href={legalHref(LEGAL_PATHS.support, lang)}>{ui.support}</a>
            <a href={legalHref(LEGAL_PATHS.privacy, lang)}>{ui.privacy}</a>
            <a href={legalHref(LEGAL_PATHS.terms, lang)}>{ui.terms}</a>
          </nav>
        </div>
      </footer>

      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(hubJsonLd(page, lang, ctx)) }} />
    </div>
  );
}
