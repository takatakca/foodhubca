// Words of the public TAKATAK Food Hub pages (/hub in French, /en/hub in English). French first (Québec), English twin.
// Rules: only features that ship today are claimed (the Clover App Market listing in clover-listing.ts is the source,
// reused word for word where it fits); Too Good To Go only "when your account offers an order feed"; the AI phone is
// TAKATAK Phone AI, a separate Clover app (submitted to the Clover App Market with TAKATAK Food Hub on 2026-10-17);
// no hours claims, no competitor or aggregator names, no unproven numbers.
// Prices are built from pricing.ts (never typed here). Two tokens are filled per request by fillHub() in public-hub.ts:
// {company} (the legal name, FOODHUB_LEGAL_COMPANY) and {pending} (« L’intégration avec DoorDash … est en cours de
// certification. » for the platforms not yet in FOODHUB_PUBLIC_LIVE_PLATFORMS, empty once all are live).
// Each shared question lives on one page only.
// tests/public-hub.test.ts checks the lengths, the banned words and the Too Good To Go condition.

import {
  EXTRA_BRAND_PLATFORM_CAD, formatCadLabel, monthlyTotalCad, PHONE_APP_NAME, PHONE_MINUTE_CAD, PHONE_MONTHLY_CAD, PHONE_TRIAL_DAYS,
  STANDARD_MONTHLY_CAD, TRIAL_DAYS, type HubPlatform, type Lang,
} from './pricing';
import { TOKEN_DELETION } from './legal';

const fr$ = (n: number) => formatCadLabel(n, 'fr');
const en$ = (n: number) => formatCadLabel(n, 'en');

/** The hub's own one-line pitch (under the landing H1, SoftwareApplication description, llms.txt). Too Good To Go is
 * left out: it is only ever named with its condition. */
export const HUB_TAGLINE: Record<Lang, string> = {
  fr: 'Uber Eats, DoorDash et SkipTheDishes directement dans votre caisse Clover : un seul écran, des menus et des ruptures synchronisés, des versements vérifiés.',
  en: 'Uber Eats, DoorDash and SkipTheDishes straight into your Clover register: one screen, synced menus and sold-out items, verified payouts.',
};

export type HubPageKey = 'landing' | 'pricing' | 'uber' | 'doordash' | 'skip' | 'kitchen' | 'phone';

export const HUB_PAGE_KEYS: HubPageKey[] = ['landing', 'pricing', 'uber', 'doordash', 'skip', 'kitchen', 'phone'];

export const HUB_PATHS: Record<HubPageKey, Record<Lang, string>> = {
  landing: { fr: '/hub', en: '/en/hub' },
  pricing: { fr: '/hub/tarifs', en: '/en/hub/pricing' },
  uber: { fr: '/hub/integrations/uber-eats-clover', en: '/en/hub/integrations/uber-eats-clover' },
  doordash: { fr: '/hub/integrations/doordash-clover', en: '/en/hub/integrations/doordash-clover' },
  skip: { fr: '/hub/integrations/skipthedishes-clover', en: '/en/hub/integrations/skipthedishes-clover' },
  kitchen: { fr: '/hub/ecran-de-cuisine-clover', en: '/en/hub/clover-kitchen-display' },
  phone: { fr: '/hub/telephone-ia-restaurant', en: '/en/hub/ai-phone-for-restaurants' },
};

export interface Card { title: string; text: string }
export interface Faq { q: string; a: string }

export type Block =
  | { kind: 'benefits'; id: string; title: string }
  | { kind: 'features'; id: string; title: string; intro?: string; extra?: Card[] }
  | { kind: 'cards'; id: string; title: string; intro?: string; cards: Card[] }
  | { kind: 'steps'; id: string; title: string; steps: Card[] }
  | { kind: 'requirements'; id: string; title: string }
  | { kind: 'text'; id: string; title: string; paragraphs: string[] }
  | { kind: 'pricing'; id: string; title: string }
  | { kind: 'links'; id: string; title: string; pages: HubPageKey[] };

export interface HubPageContent {
  /** ≤ 60 characters, the brand at the end. */
  title: string;
  /** ≤ 155 characters, unique. */
  description: string;
  /** Short name in menus, links and breadcrumbs. */
  label: string;
  eyebrow: string;
  h1: string;
  /** Under the H1. */
  lead: string;
  /** The delivery platform an integration page is about: until that platform approved the integration
   * (FOODHUB_PUBLIC_LIVE_PLATFORMS), the page shows « in certification » and stays out of the index. */
  platform?: HubPlatform;
  blocks: Block[];
  faq: Faq[];
}

const STEPS: Record<Lang, Card[]> = {
  fr: [
    { title: 'Présentez votre restaurant', text: 'Indiquez vos coordonnées et les plateformes que vous souhaitez connecter.' },
    { title: 'Validez vos connexions', text: 'Avec notre équipe, confirmez les plateformes disponibles et associez chaque marque et succursale au bon établissement Clover.' },
    { title: 'Vérifiez votre cuisine', text: 'Avant l’activation, vérifiez avec nous la réception à la caisse, l’affichage en cuisine et le billet sur l’imprimante prévue. Gardez votre tablette de plateforme en service pendant cette vérification.' },
  ],
  en: [
    { title: 'Tell us about your restaurant', text: 'Share your contact details and the platforms you want to connect.' },
    { title: 'Confirm your connections', text: 'Work with us to confirm platform availability and match each brand and branch to the right Clover location.' },
    { title: 'Verify your kitchen setup', text: 'Before activation, check with us that the order reaches your register, appears on the kitchen display and prints at the intended printer. Keep your platform tablet in service during this check.' },
  ],
};

const MULTI_BRAND: Record<Lang, Card> = {
  fr: { title: 'Plusieurs marques, une cuisine', text: 'Chaque marque garde son menu et ses magasins sur chaque plateforme, et toutes les commandes arrivent dans la même caisse Clover.' },
  en: { title: 'Several brands, one kitchen', text: 'Each brand keeps its own menu and stores on every platform, and every order lands in the same Clover register.' },
};

const PHONE_CARD: Record<Lang, Card> = {
  fr: { title: `Téléphone IA : ${PHONE_APP_NAME}`, text: 'Une application Clover distincte, avec son propre abonnement : un assistant automatisé répond aux appels de commande, envoie la commande à Clover et texte au client un lien de paiement Clover.' },
  en: { title: `AI phone: ${PHONE_APP_NAME}`, text: 'A separate Clover app with its own subscription: an automated assistant answers ordering calls, sends the order to Clover and texts the customer a Clover payment link.' },
};

/** TAKATAK Phone AI price, with how the AI minutes are counted (same words as the terms, lib/foodhub/legal.ts). */
const PHONE_PRICE_TEXT: Record<Lang, string> = {
  fr: `Essai gratuit de ${PHONE_TRIAL_DAYS} jours, puis ${fr$(PHONE_MONTHLY_CAD)} par mois, plus ${fr$(PHONE_MINUTE_CAD)} par minute d’IA. Seul le temps où l’assistant est en ligne avec l’appelant est compté, arrondi à la minute supérieure pour chaque appel ; le temps passé avec une personne du restaurant après un transfert n’est pas compté, et aucune minute n’est facturée pendant l’essai gratuit. Clover facture l’abonnement et les minutes.`,
  en: `${PHONE_TRIAL_DAYS}-day free trial, then ${en$(PHONE_MONTHLY_CAD)} a month, plus ${en$(PHONE_MINUTE_CAD)} per AI minute. Only the time the assistant is on the line with the caller is counted, rounded up to the next minute for each call; time spent with a person from the restaurant after a transfer is not counted, and no minutes are billed during the free trial. Clover bills the subscription and the minutes.`,
};

const MONTREAL: Record<Lang, string[]> = {
  fr: [
    'TAKATAK Food Hub est conçu à Montréal par {company} pour aider les restaurateurs à gérer leurs tablettes, leurs menus et le suivi de leurs versements.',
    'Food Hub se connecte à On2GO, l’annuaire local de restaurants : chaque restaurant inscrit y a sa page et sa visibilité. Les deux projets sont distincts et se présentent ensemble.',
    'Le service et l’interface sont en français et en anglais.',
  ],
  en: [
    'TAKATAK Food Hub is built in Montréal by {company} to help restaurants manage delivery tablets, menus and payout reconciliation.',
    'Food Hub connects to On2GO, the local restaurant directory: every listed restaurant gets its own page and visibility there. The two projects are separate and are presented together.',
    'Service and interface are in French and English.',
  ],
};

const FAQ_PRICE: Record<Lang, Faq> = {
  fr: { q: 'Combien coûte TAKATAK Food Hub ?', a: `Essai gratuit de ${TRIAL_DAYS} jours, puis ${fr$(STANDARD_MONTHLY_CAD)} par mois par application. Votre première marque est incluse ; chaque marque supplémentaire coûte ${fr$(EXTRA_BRAND_PLATFORM_CAD)} par mois pour chaque plateforme où elle est branchée. Clover facture l’abonnement.` },
  en: { q: 'How much does TAKATAK Food Hub cost?', a: `${TRIAL_DAYS}-day free trial, then ${en$(STANDARD_MONTHLY_CAD)} a month per app. Your first brand is included; each extra brand costs ${en$(EXTRA_BRAND_PLATFORM_CAD)} a month for each platform it is connected to. Clover bills the subscription.` },
};

const FAQ_CARDS: Record<Lang, Faq> = {
  fr: { q: 'TAKATAK Food Hub traite-t-il des paiements par carte ?', a: 'Non. Les clients paient sur la plateforme de livraison. TAKATAK Food Hub enregistre seulement la commande comme payée dans Clover, avec un mode de paiement au nom de la plateforme, pour que la fermeture de caisse soit juste.' },
  en: { q: 'Does TAKATAK Food Hub process card payments?', a: 'No. Customers pay on the delivery platform. TAKATAK Food Hub only records the order as paid in Clover, with a tender named after the platform, so your closeout is right.' },
};

const FAQ_APPROVAL: Record<Lang, Faq> = {
  fr: { q: 'Pourquoi une approbation avant la première commande ?', a: 'Pour éviter qu’une commande parte vers la mauvaise caisse. Notre équipe vérifie que chaque magasin de livraison est relié au bon établissement Clover avant d’ouvrir le flux.' },
  en: { q: 'Why an approval before the first order?', a: 'To route orders to the right register, our team checks that each delivery store is linked to the right Clover location before the flow is opened.' },
};

const VERIFY_KITCHEN: Record<Lang, Card> = {
  fr: { title: 'Vérification en cuisine', text: 'Gardez la tablette de la plateforme en service. Une fois le jumelage approuvé et avant la mise en service, suivez avec notre équipe une commande autorisée de ce restaurant jusqu’à la caisse Clover et à l’écran de cuisine. Vérifiez le billet sur l’imprimante prévue.' },
  en: { title: 'Kitchen check', text: 'Keep the platform tablet in service. Once the store mapping is approved and before going live, follow an authorized order for this restaurant to its Clover register and kitchen display. Check the paper ticket at the intended printer.' },
};

function integration(lang: Lang, p: { name: string; key: HubPlatform }): Pick<HubPageContent, 'eyebrow' | 'h1' | 'label' | 'platform'> {
  return lang === 'fr'
    ? { platform: p.key, label: `${p.name} et Clover`, eyebrow: `Intégration ${p.name} · Clover`, h1: `Les commandes ${p.name} directement dans votre caisse Clover` }
    : { platform: p.key, label: `${p.name} and Clover`, eyebrow: `${p.name} · Clover integration`, h1: `${p.name} orders straight into your Clover register` };
}

export const HUB_CONTENT: Record<HubPageKey, Record<Lang, HubPageContent>> = {
  landing: {
    fr: {
      title: 'Uber Eats et DoorDash dans Clover | TAKATAK Food Hub',
      description: 'Uber Eats, DoorDash et SkipTheDishes dans votre caisse Clover : un seul écran, écran de cuisine, menus et ruptures synchronisés. Conçu à Montréal.',
      label: 'Accueil',
      eyebrow: 'Pour les restaurants qui utilisent Clover, au Canada',
      h1: 'Vos commandes de livraison, réunies dans Clover',
      lead: 'Suivez les commandes de livraison, vos menus et vos versements au même endroit. Vérifiez avec nous les connexions disponibles pour votre restaurant.',
      blocks: [
        { kind: 'steps', id: 'comment', title: 'De la demande à l’activation', steps: STEPS.fr },
        { kind: 'features', id: 'fonctions', title: 'Toutes les fonctions', intro: 'Les mêmes fonctions que dans notre fiche du Clover App Market, sans agrégateur entre vous et les plateformes.', extra: [MULTI_BRAND.fr, PHONE_CARD.fr] },
        { kind: 'links', id: 'integrations', title: 'Intégrations et outils', pages: ['uber', 'doordash', 'skip', 'kitchen', 'phone'] },
        { kind: 'requirements', id: 'prealables', title: 'Ce qu’il vous faut' },
        { kind: 'text', id: 'montreal', title: 'Conçu à Montréal, relié à On2GO', paragraphs: MONTREAL.fr },
        { kind: 'pricing', id: 'tarifs', title: 'Tarifs' },
      ],
      faq: [
        { q: 'Faut-il un agrégateur de livraison ?', a: 'Non. TAKATAK Food Hub se branche directement aux plateformes de livraison et à votre caisse Clover, sans intermédiaire entre les deux.' },
        { q: 'Quelles plateformes sont prises en charge ?', a: 'Uber Eats, DoorDash et SkipTheDishes, ainsi que Too Good To Go lorsque votre compte offre un flux de commandes.{pending}' },
        { q: 'Quel matériel Clover faut-il ?', a: 'Un forfait Clover qui comprend l’inventaire et les commandes, et un appareil Clover avec une imprimante de commandes.' },
        FAQ_CARDS.fr,
        FAQ_APPROVAL.fr,
        { q: 'L’application est-elle en français ?', a: 'Oui. Toute l’interface est en français et en anglais, et chaque membre de l’équipe choisit sa langue.' },
        { q: 'Quel est le lien entre TAKATAK Food Hub et On2GO ?', a: 'Ce sont deux projets distincts. TAKATAK Food Hub relie les plateformes de livraison et votre caisse Clover ; On2GO (on2go.ca) est l’annuaire local de restaurants, où chaque restaurant inscrit a sa page et sa visibilité. Food Hub se connecte à On2GO.' },
      ],
    },
    en: {
      title: 'Uber Eats & DoorDash orders in Clover | TAKATAK Food Hub',
      description: 'Uber Eats, DoorDash and SkipTheDishes orders in your Clover register: one screen, a kitchen display, synced menus and sold-out items. Built in Montréal.',
      label: 'Home',
      eyebrow: 'For restaurants on Clover, in Canada',
      h1: 'Your delivery orders, together in Clover',
      lead: 'Track delivery orders, menus and payouts in one place. Check which connections are available for your restaurant.',
      blocks: [
        { kind: 'steps', id: 'how', title: 'From application to activation', steps: STEPS.en },
        { kind: 'features', id: 'features', title: 'Every feature', intro: 'The same features as our Clover App Market listing, with no aggregator between you and the platforms.', extra: [MULTI_BRAND.en, PHONE_CARD.en] },
        { kind: 'links', id: 'integrations', title: 'Integrations and tools', pages: ['uber', 'doordash', 'skip', 'kitchen', 'phone'] },
        { kind: 'requirements', id: 'requirements', title: 'What you need' },
        { kind: 'text', id: 'montreal', title: 'Built in Montréal, connected to On2GO', paragraphs: MONTREAL.en },
        { kind: 'pricing', id: 'pricing', title: 'Pricing' },
      ],
      faq: [
        { q: 'Do I need a delivery aggregator?', a: 'No. TAKATAK Food Hub connects straight to the delivery platforms and to your Clover register, with nothing in between.' },
        { q: 'Which platforms are supported?', a: 'Uber Eats, DoorDash and SkipTheDishes, plus Too Good To Go when your account offers an order feed.{pending}' },
        { q: 'What Clover hardware do I need?', a: 'A Clover plan that includes Inventory and Orders, and a Clover device with an order printer.' },
        FAQ_CARDS.en,
        FAQ_APPROVAL.en,
        { q: 'Is the app in French?', a: 'Yes. The whole interface is in French and English, and each team member picks their language.' },
        { q: 'How do TAKATAK Food Hub and On2GO relate?', a: 'They are two separate projects. TAKATAK Food Hub connects the delivery platforms to your Clover register; On2GO (on2go.ca) is the local restaurant directory, where every listed restaurant gets its own page and visibility. Food Hub connects to On2GO.' },
      ],
    },
  },

  pricing: {
    fr: {
      title: `Tarifs : essai gratuit de ${TRIAL_DAYS} jours | TAKATAK Food Hub`,
      description: `Essai gratuit de ${TRIAL_DAYS} jours, puis ${fr$(STANDARD_MONTHLY_CAD)}/mois par application et ${fr$(EXTRA_BRAND_PLATFORM_CAD)}/mois par marque supplémentaire par plateforme. Taxes en sus. Facturé par Clover.`,
      label: 'Tarifs',
      eyebrow: 'Tarifs',
      h1: 'Un prix simple, facturé par Clover',
      lead: 'La première marque est incluse dans le forfait. Le tarif de chaque marque supplémentaire dépend des plateformes auxquelles elle est connectée.',
      blocks: [
        { kind: 'pricing', id: 'forfait', title: 'Le forfait' },
        { kind: 'cards', id: 'exemples', title: 'Exemples', cards: [
          { title: 'Une marque', text: `Un restaurant, une marque, branchée sur Uber Eats, DoorDash et SkipTheDishes : ${fr$(monthlyTotalCad(0))} par mois.` },
          { title: 'Deux marques', text: `Une deuxième marque branchée sur les trois plateformes : 3 × ${fr$(EXTRA_BRAND_PLATFORM_CAD)} = ${fr$(3 * EXTRA_BRAND_PLATFORM_CAD)} de plus, soit ${fr$(monthlyTotalCad(3))} par mois.` },
          { title: 'Une marque de plus sur une seule plateforme', text: `Une deuxième marque sur Uber Eats seulement : ${fr$(EXTRA_BRAND_PLATFORM_CAD)} de plus, soit ${fr$(monthlyTotalCad(1))} par mois.` },
        ] },
        { kind: 'text', id: 'facturation', title: 'Comment la facturation fonctionne', paragraphs: [
          'L’abonnement passe par Clover, sur le compte marchand où l’application est installée : Clover gère l’essai gratuit et la facture. Nous ne vous facturons rien directement.',
        ] },
        { kind: 'text', id: 'telephone', title: `${PHONE_APP_NAME}, le téléphone IA`, paragraphs: [
          'Une application Clover distincte, avec son propre essai gratuit et son propre abonnement Clover.',
          PHONE_PRICE_TEXT.fr,
        ] },
      ],
      faq: [
        FAQ_PRICE.fr,
        { q: 'Qu’est-ce qu’une marque supplémentaire ?', a: `Votre première marque est incluse. Chaque autre marque coûte ${fr$(EXTRA_BRAND_PLATFORM_CAD)} par mois pour chaque plateforme de livraison où elle est branchée (Uber Eats, DoorDash, SkipTheDishes).` },
        { q: 'Qui facture l’abonnement ?', a: `Clover, sur le compte marchand où l’application est installée. L’essai gratuit de ${TRIAL_DAYS} jours est géré par Clover.` },
        { q: 'Comment arrêter ?', a: `Désinstallez l’application de votre compte Clover : vos jetons d’accès Clover ${TOKEN_DELETION.fr}.` },
      ],
    },
    en: {
      title: `Pricing: ${TRIAL_DAYS}-day free trial | TAKATAK Food Hub`,
      description: `${TRIAL_DAYS}-day free trial, then ${en$(STANDARD_MONTHLY_CAD)}/month per app and ${en$(EXTRA_BRAND_PLATFORM_CAD)}/month per extra brand per platform, plus taxes, billed by Clover.`,
      label: 'Pricing',
      eyebrow: 'Pricing',
      h1: 'Simple pricing, billed by Clover',
      lead: 'The plan includes your first brand. Pricing for additional brands depends on which platforms each brand connects to.',
      blocks: [
        { kind: 'pricing', id: 'plan', title: 'The plan' },
        { kind: 'cards', id: 'examples', title: 'Examples', cards: [
          { title: 'One brand', text: `One restaurant, one brand, on Uber Eats, DoorDash and SkipTheDishes: ${en$(monthlyTotalCad(0))} a month.` },
          { title: 'Two brands', text: `A second brand on all three platforms: 3 × ${en$(EXTRA_BRAND_PLATFORM_CAD)} = ${en$(3 * EXTRA_BRAND_PLATFORM_CAD)} more, so ${en$(monthlyTotalCad(3))} a month.` },
          { title: 'One more brand on one platform', text: `A second brand on Uber Eats only: ${en$(EXTRA_BRAND_PLATFORM_CAD)} more, so ${en$(monthlyTotalCad(1))} a month.` },
        ] },
        { kind: 'text', id: 'billing', title: 'How billing works', paragraphs: [
          'The subscription runs through Clover, on the merchant account where the app is installed: Clover runs the free trial and the invoice. We never bill you directly.',
        ] },
        { kind: 'text', id: 'phone', title: `${PHONE_APP_NAME}, the AI phone`, paragraphs: [
          'A separate Clover app, with its own free trial and its own Clover subscription.',
          PHONE_PRICE_TEXT.en,
        ] },
      ],
      faq: [
        FAQ_PRICE.en,
        { q: 'What is an extra brand?', a: `Your first brand is included. Each other brand costs ${en$(EXTRA_BRAND_PLATFORM_CAD)} a month for each delivery platform it is connected to (Uber Eats, DoorDash, SkipTheDishes).` },
        { q: 'Who bills the subscription?', a: `Clover, on the merchant account where the app is installed. The ${TRIAL_DAYS}-day free trial is run by Clover.` },
        { q: 'How do I stop?', a: `Uninstall the app from your Clover account: your Clover access tokens ${TOKEN_DELETION.en}.` },
      ],
    },
  },

  uber: {
    fr: {
      ...integration('fr', { name: 'Uber Eats', key: 'uber' }),
      title: 'Intégration Uber Eats et Clover | TAKATAK Food Hub',
      description: 'Reliez votre magasin Uber Eats à sa caisse Clover. Consultez les étapes de branchement et de vérification du billet en cuisine.',
      lead: 'Après activation du magasin, Food Hub transmet les commandes Uber Eats à la caisse Clover associée et lui demande d’imprimer le billet de cuisine.',
      blocks: [
        { kind: 'cards', id: 'fonctions', title: 'Ce que fait l’intégration', cards: [
          { title: 'Commandes', text: 'Alerte sonore, acceptation en un geste, commande créée dans Clover avec ses articles, modificateurs et notes, puis demande d’impression à Clover.' },
          { title: 'Paiement à la sortie', text: 'Au départ du livreur, la commande est enregistrée payée avec le mode de paiement « Uber Eats » : la fermeture de caisse est juste.' },
          { title: 'Menu', text: 'Votre menu maître est publié sur Uber Eats avec les heures, les jours fériés et, si vous le voulez, une majoration en % propre à Uber Eats.' },
          { title: 'Ruptures et pauses', text: 'Un article en rupture dans Clover est retiré d’Uber Eats ; un établissement se met en pause ou rouvre d’un clic, avec mode occupé et temps de préparation.' },
          { title: 'Versements vérifiés', text: 'Chaque versement Uber Eats est comparé aux commandes : frais, remboursements, ajustements et argent manquant sont signalés.' },
        ] },
        { kind: 'steps', id: 'brancher', title: 'Brancher Uber Eats', steps: [
          { title: 'Connexion Uber Eats', text: 'Dans TAKATAK Food Hub, le bouton de connexion Uber Eats ouvre la page de connexion d’Uber : vous autorisez l’accès avec votre compte marchand.' },
          { title: 'Choix des magasins', text: 'Vos magasins Uber Eats s’affichent ; pour chacun, choisissez la marque et l’établissement Clover.' },
          VERIFY_KITCHEN.fr,
        ] },
        { kind: 'links', id: 'autres', title: 'Autres intégrations', pages: ['doordash', 'skip', 'kitchen'] },
      ],
      faq: [
        { q: 'Mes prix Uber Eats peuvent-ils être différents de ceux du comptoir ?', a: 'Oui, si vous le choisissez : une majoration en % par plateforme s’applique au menu publié. Sans majoration, ce sont les prix de votre menu maître.' },
        { q: 'Que se passe-t-il si un article manque ?', a: 'Marquez-le en rupture dans Clover : il est retiré d’Uber Eats en quelques secondes et remis en vente d’un clic.' },
        { q: 'Comment savoir si Uber Eats m’a tout payé ?', a: 'Chaque versement Uber Eats est comparé aux commandes reçues : les frais, les remboursements, les ajustements et l’argent manquant sont signalés dans TAKATAK Food Hub.' },
      ],
    },
    en: {
      ...integration('en', { name: 'Uber Eats', key: 'uber' }),
      title: 'Uber Eats Clover integration | TAKATAK Food Hub',
      description: 'Connect your Uber Eats store to its Clover register. See how to set up the connection and check the ticket in the kitchen.',
      lead: 'After your store is activated, Food Hub sends Uber Eats orders to the linked Clover register and asks Clover to print the kitchen ticket.',
      blocks: [
        { kind: 'cards', id: 'features', title: 'What the integration does', cards: [
          { title: 'Orders', text: 'Sound alert, one-tap accept, order created in Clover with its items, modifiers and notes, then a print request to Clover.' },
          { title: 'Paid at pickup', text: 'When the courier leaves, the order is recorded as paid with the “Uber Eats” tender, so your closeout is right.' },
          { title: 'Menu', text: 'Your master menu is published to Uber Eats with hours, holidays and, if you want, a % markup for Uber Eats only.' },
          { title: 'Sold out and pauses', text: 'An item out of stock in Clover comes off Uber Eats; a location pauses or reopens in one click, with busy mode and prep time.' },
          { title: 'Checked payouts', text: 'Each Uber Eats payout is checked against your orders: fees, refunds, adjustments and missing money are flagged.' },
        ] },
        { kind: 'steps', id: 'connect', title: 'Connect Uber Eats', steps: [
          { title: 'Uber Eats sign-in', text: 'In TAKATAK Food Hub, the Uber Eats connect button opens Uber’s sign-in page: you allow access with your merchant account.' },
          { title: 'Pick your stores', text: 'Your Uber Eats stores are listed; for each one, pick the brand and the Clover location.' },
          VERIFY_KITCHEN.en,
        ] },
        { kind: 'links', id: 'more', title: 'Other integrations', pages: ['doordash', 'skip', 'kitchen'] },
      ],
      faq: [
        { q: 'Can my Uber Eats prices differ from in-store prices?', a: 'Yes, if you choose: a % markup per platform applies to the published menu. Without one, your master menu prices are used.' },
        { q: 'What happens when an item runs out?', a: 'Mark it out of stock in Clover: it comes off Uber Eats within seconds and goes back on sale in one click.' },
        { q: 'How do I know Uber Eats paid me in full?', a: 'Each Uber Eats payout is checked against the orders you received: fees, refunds, adjustments and missing money are flagged in TAKATAK Food Hub.' },
      ],
    },
  },

  doordash: {
    fr: {
      ...integration('fr', { name: 'DoorDash', key: 'doordash' }),
      title: 'Intégration DoorDash et Clover | TAKATAK Food Hub',
      description: 'Reliez un magasin DoorDash à sa caisse Clover et vérifiez la réception en cuisine avant de changer votre façon de suivre les commandes.',
      lead: 'Gardez votre tablette DoorDash en service pendant le branchement. Une fois le magasin activé, Food Hub transmet ses commandes à la caisse Clover associée.',
      blocks: [
        { kind: 'cards', id: 'fonctions', title: 'Ce que fait l’intégration', cards: [
          { title: 'Commandes dans Clover', text: 'Articles, modificateurs, notes et allergies arrivent dans Clover avec le type de commande « DoorDash », et Food Hub demande à Clover d’imprimer le billet.' },
          { title: 'Menu lu par DoorDash', text: 'DoorDash lit votre menu maître dans TAKATAK Food Hub : prix, options, heures et une majoration en % propre à DoorDash si vous la voulez.' },
          { title: 'Ruptures', text: 'Un article en rupture dans Clover est retiré de DoorDash, puis remis en vente partout d’un clic.' },
          { title: 'Paiement et fermeture', text: 'À la sortie, la commande est enregistrée payée avec le mode de paiement « DoorDash » : chaque plateforme a sa ligne dans la fermeture de caisse.' },
          { title: 'Versements vérifiés', text: 'Les versements DoorDash sont comparés aux commandes ; les écarts sont signalés, et rien n’est approuvé à votre place.' },
        ] },
        { kind: 'steps', id: 'brancher', title: 'Brancher DoorDash', steps: [
          { title: 'Votre magasin DoorDash', text: 'Vous gardez votre propre compte marchand DoorDash. L’intégration est activée pour votre magasin avec DoorDash.' },
          { title: 'Jumelage', text: 'Dans TAKATAK Food Hub, le magasin DoorDash est relié à sa marque et à son établissement Clover.' },
          VERIFY_KITCHEN.fr,
        ] },
        { kind: 'links', id: 'autres', title: 'Autres intégrations', pages: ['uber', 'skip', 'kitchen'] },
      ],
      faq: [
        { q: 'Dois-je changer de compte DoorDash ?', a: 'Non. Vous gardez votre compte marchand DoorDash ; TAKATAK Food Hub s’y relie pour recevoir les commandes et fournir le menu.' },
        { q: 'Les allergies sont-elles visibles à la cuisine ?', a: 'Les notes et les allergies figurent dans le contenu du billet et apparaissent en rouge sur l’écran de cuisine.' },
        { q: 'Que devient la tablette DoorDash ?', a: 'Continuez à surveiller la tablette DoorDash jusqu’à ce que votre équipe ait vérifié une commande de ce magasin à la bonne caisse, sur l’écran de cuisine et sur le billet papier. Gardez la tablette disponible si une commande manque.' },
      ],
    },
    en: {
      ...integration('en', { name: 'DoorDash', key: 'doordash' }),
      title: 'DoorDash Clover integration | TAKATAK Food Hub',
      description: 'Connect a DoorDash store to its Clover register and verify kitchen delivery before changing how your team monitors orders.',
      lead: 'Keep your DoorDash tablet in service during setup. Once the store is activated, Food Hub sends its orders to the linked Clover register.',
      blocks: [
        { kind: 'cards', id: 'features', title: 'What the integration does', cards: [
          { title: 'Orders in Clover', text: 'Items, modifiers, notes and allergies reach Clover with the “DoorDash” order type, and Food Hub asks Clover to print the ticket.' },
          { title: 'Menu read by DoorDash', text: 'DoorDash reads your master menu from TAKATAK Food Hub: prices, options, hours and a % markup for DoorDash only if you want one.' },
          { title: 'Sold out', text: 'An item out of stock in Clover comes off DoorDash, then goes back on sale everywhere in one click.' },
          { title: 'Paid and closed out', text: 'When it leaves, the order is recorded as paid with the “DoorDash” tender: each platform has its own line in your closeout.' },
          { title: 'Checked payouts', text: 'DoorDash payouts are checked against your orders; gaps are flagged, and nothing is approved for you.' },
        ] },
        { kind: 'steps', id: 'connect', title: 'Connect DoorDash', steps: [
          { title: 'Your DoorDash store', text: 'You keep your own DoorDash merchant account. The integration is turned on for your store with DoorDash.' },
          { title: 'Matching', text: 'In TAKATAK Food Hub, the DoorDash store is linked to its brand and its Clover location.' },
          VERIFY_KITCHEN.en,
        ] },
        { kind: 'links', id: 'more', title: 'Other integrations', pages: ['uber', 'skip', 'kitchen'] },
      ],
      faq: [
        { q: 'Do I need a new DoorDash account?', a: 'No. You keep your DoorDash merchant account; TAKATAK Food Hub links to it to receive orders and provide the menu.' },
        { q: 'Does the kitchen see allergies?', a: 'Notes and allergies are included in the ticket and appear in red on the kitchen display.' },
        { q: 'What about the DoorDash tablet?', a: 'Keep monitoring the DoorDash tablet until your team has verified an order for this store at the correct register, on the kitchen display and on the paper ticket. Keep the tablet available if an order is missing.' },
      ],
    },
  },

  skip: {
    fr: {
      ...integration('fr', { name: 'SkipTheDishes', key: 'skip' }),
      title: 'Intégration SkipTheDishes et Clover | TAKATAK Food Hub',
      description: 'Reliez votre magasin SkipTheDishes à Clover, choisissez son mode d’acceptation et vérifiez son billet en cuisine.',
      lead: 'Après activation du magasin, Food Hub transmet les commandes SkipTheDishes à sa caisse Clover et lui demande d’imprimer le billet de cuisine.',
      blocks: [
        { kind: 'cards', id: 'fonctions', title: 'Ce que fait l’intégration', cards: [
          { title: 'Acceptation à votre façon', text: 'Pour chaque magasin, choisissez l’acceptation automatique ou un geste du personnel avant que la commande parte à la cuisine.' },
          { title: 'Commandes dans Clover', text: 'Articles, options et notes arrivent dans Clover, montants au cent près, et Food Hub demande à Clover d’imprimer le billet.' },
          { title: 'Menu et heures', text: 'Le même menu maître que sur les autres plateformes, avec ses heures, ses jours fériés et une majoration propre à SkipTheDishes si vous la voulez.' },
          { title: 'Ruptures et pauses', text: 'Rupture dans Clover = article retiré ; pause ou réouverture d’un établissement sur toutes les plateformes en même temps.' },
          { title: 'Argent', text: 'Les versements SkipTheDishes sont comparés aux commandes, et la commande sortie est enregistrée payée avec son propre mode de paiement.' },
        ] },
        { kind: 'steps', id: 'brancher', title: 'Brancher SkipTheDishes', steps: [
          { title: 'Votre compte SkipTheDishes', text: 'Vous gardez votre compte de restaurant SkipTheDishes ; l’intégration est reliée à vos magasins.' },
          { title: 'Jumelage et mode d’acceptation', text: 'Chaque magasin est relié à sa marque et à son établissement Clover, en acceptation automatique ou manuelle.' },
          VERIFY_KITCHEN.fr,
        ] },
        { kind: 'links', id: 'autres', title: 'Autres intégrations', pages: ['uber', 'doordash', 'kitchen'] },
      ],
      faq: [
        { q: 'Puis-je accepter les commandes moi-même ?', a: 'Oui. L’acceptation automatique se règle magasin par magasin ; en mode manuel, la commande attend un geste de votre équipe.' },
        { q: 'Les montants sont-ils exacts dans Clover ?', a: 'Oui. Les montants reçus de SkipTheDishes sont repris au cent près dans la commande Clover.' },
        { q: 'SkipTheDishes utilise-t-il le même menu que les autres plateformes ?', a: 'Oui. Le même menu maître sert à toutes vos plateformes ; seule la majoration en %, si vous en choisissez une pour SkipTheDishes, change les prix publiés.' },
      ],
    },
    en: {
      ...integration('en', { name: 'SkipTheDishes', key: 'skip' }),
      title: 'SkipTheDishes Clover integration | TAKATAK Food Hub',
      description: 'Connect your SkipTheDishes store to Clover, choose how orders are accepted and check its ticket in the kitchen.',
      lead: 'After your store is activated, Food Hub sends SkipTheDishes orders to its Clover register and asks Clover to print the kitchen ticket.',
      blocks: [
        { kind: 'cards', id: 'features', title: 'What the integration does', cards: [
          { title: 'Accept your way', text: 'For each store, pick automatic accept or a tap from your staff before the order goes to the kitchen.' },
          { title: 'Orders in Clover', text: 'Items, options and notes reach Clover, amounts to the cent, and Food Hub asks Clover to print the ticket.' },
          { title: 'Menu and hours', text: 'The same master menu as the other platforms, with its hours, holidays and a markup for SkipTheDishes only if you want one.' },
          { title: 'Sold out and pauses', text: 'Out of stock in Clover = item off; pause or reopen a location on every platform at once.' },
          { title: 'Money', text: 'SkipTheDishes payments are checked against your orders, and the order is recorded as paid with its own tender when it leaves.' },
        ] },
        { kind: 'steps', id: 'connect', title: 'Connect SkipTheDishes', steps: [
          { title: 'Your SkipTheDishes account', text: 'You keep your SkipTheDishes restaurant account; the integration is linked to your stores.' },
          { title: 'Matching and accept mode', text: 'Each store is linked to its brand and its Clover location, with automatic or manual accept.' },
          VERIFY_KITCHEN.en,
        ] },
        { kind: 'links', id: 'more', title: 'Other integrations', pages: ['uber', 'doordash', 'kitchen'] },
      ],
      faq: [
        { q: 'Can I accept orders myself?', a: 'Yes. Automatic accept is set store by store; in manual mode, the order waits for a tap from your team.' },
        { q: 'Are the amounts right in Clover?', a: 'Yes. Amounts from SkipTheDishes are carried to the cent into the Clover order.' },
        { q: 'Does SkipTheDishes use the same menu as the other platforms?', a: 'Yes. One master menu serves all your platforms; only the % markup, if you pick one for SkipTheDishes, changes the published prices.' },
      ],
    },
  },

  kitchen: {
    fr: {
      title: 'Écran de cuisine pour Clover | TAKATAK Food Hub',
      description: 'Un écran de cuisine pour toutes vos commandes de livraison : à préparer, prêtes, livreur en route, allergies en rouge et minuteries.',
      label: 'Écran de cuisine',
      eyebrow: 'Écran de cuisine · Clover',
      h1: 'Un écran de cuisine pour toutes vos commandes de livraison',
      lead: 'Uber Eats, DoorDash et SkipTheDishes sur un seul écran, à côté de votre imprimante Clover : l’équipe voit quoi préparer, quoi remettre et qui arrive.',
      blocks: [
        { kind: 'cards', id: 'ecran', title: 'Ce que voit la cuisine', cards: [
          { title: 'À préparer, prêtes, en route', text: 'Les commandes avancent de colonne en colonne, avec le livreur annoncé quand il arrive.' },
          { title: 'Allergies en rouge', text: 'Les notes et les allergies ressortent en rouge à l’écran et figurent dans le contenu du billet.' },
          { title: 'Minuteries', text: 'Chaque commande affiche son temps écoulé, pour savoir laquelle passer en premier.' },
          { title: 'Alerte sonore', text: 'Chaque nouvelle commande s’annonce par une alerte sonore.' },
          { title: 'Billet Clover', text: 'Food Hub demande à Clover d’imprimer le billet avec les notes du client.' },
          { title: 'Tablette verrouillée', text: 'La tablette de cuisine s’ouvre avec un NIP, sans le mot de passe du propriétaire.' },
        ] },
        { kind: 'text', id: 'materiel', title: 'Le matériel', paragraphs: [
          'L’écran de cuisine fonctionne dans un navigateur, sur une tablette ou un écran déjà présent en cuisine. L’impression passe par l’imprimante de commandes de votre appareil Clover.',
        ] },
        { kind: 'links', id: 'integrations', title: 'Les commandes qui y arrivent', pages: ['uber', 'doordash', 'skip'] },
      ],
      faq: [
        { q: 'Faut-il acheter un écran spécial ?', a: 'Non. L’écran de cuisine s’ouvre dans un navigateur, sur une tablette ou un écran que vous avez déjà.' },
        { q: 'L’écran remplace-t-il l’imprimante ?', a: 'L’écran affiche la commande. Vérifiez séparément le billet papier sur l’imprimante de la cuisine qui prépare la commande.' },
        { q: 'Les commandes de toutes les plateformes sont-elles sur le même écran ?', a: 'Oui. Les commandes Uber Eats, DoorDash et SkipTheDishes s’affichent sur le même écran de cuisine, dans les mêmes colonnes.' },
      ],
    },
    en: {
      title: 'Clover kitchen display for delivery | TAKATAK Food Hub',
      description: 'One kitchen display for all your delivery orders: to cook, ready, courier arriving, allergies in red and timers. Works with Clover.',
      label: 'Kitchen display',
      eyebrow: 'Kitchen display · Clover',
      h1: 'One kitchen display for all your delivery orders',
      lead: 'Uber Eats, DoorDash and SkipTheDishes on one screen, next to your Clover printer: the team sees what to cook, what to hand over and who is coming.',
      blocks: [
        { kind: 'cards', id: 'screen', title: 'What the kitchen sees', cards: [
          { title: 'To cook, ready, on the way', text: 'Orders move from column to column, with the courier shown when they arrive.' },
          { title: 'Allergies in red', text: 'Notes and allergies stand out in red on screen and are included in the ticket.' },
          { title: 'Timers', text: 'Each order shows its elapsed time, so you know which one goes first.' },
          { title: 'Sound alert', text: 'Each new order announces itself with a sound alert.' },
          { title: 'Clover ticket', text: 'Food Hub asks Clover to print the ticket with the customer’s notes.' },
          { title: 'Locked tablet', text: 'The kitchen tablet opens with a PIN, without the owner’s password.' },
        ] },
        { kind: 'text', id: 'hardware', title: 'Hardware', paragraphs: [
          'The kitchen display runs in a web browser, on a tablet or a screen already in your kitchen. Printing goes through the order printer of your Clover device.',
        ] },
        { kind: 'links', id: 'integrations', title: 'Orders that show up there', pages: ['uber', 'doordash', 'skip'] },
      ],
      faq: [
        { q: 'Do I need special hardware?', a: 'No. The kitchen display opens in a web browser, on a tablet or a screen you already have.' },
        { q: 'Does the display replace the printer?', a: 'The display shows the order. Check the paper ticket separately at the printer in the kitchen preparing the order.' },
        { q: 'Are orders from every platform on the same screen?', a: 'Yes. Uber Eats, DoorDash and SkipTheDishes orders show on the same kitchen display, in the same columns.' },
      ],
    },
  },

  phone: {
    fr: {
      title: 'Téléphone IA pour restaurant et Clover | TAKATAK Food Hub',
      description: `${PHONE_APP_NAME} : un assistant automatisé répond aux appels de votre restaurant, prend la commande et l’envoie à Clover.`,
      label: 'Téléphone IA',
      eyebrow: `${PHONE_APP_NAME} · application Clover distincte`,
      h1: 'Un téléphone IA qui prend les commandes de votre restaurant',
      lead: 'Une application Clover distincte : un assistant automatisé répond aux appels de commande du restaurant, prend la commande selon votre menu, l’envoie à votre caisse Clover et texte au client un lien de paiement Clover.',
      blocks: [
        { kind: 'cards', id: 'fonctions', title: 'Ce que fait l’assistant', cards: [
          { title: 'Il se présente', text: 'Au début de l’appel, l’assistant dit qu’il est un assistant automatisé, que l’appel est transcrit et qu’on peut faire le 0 pour parler à une personne.' },
          { title: 'Français et anglais', text: 'L’assistant parle avec chaque client dans sa langue.' },
          { title: 'Commande dans Clover', text: 'La commande suit votre menu, ses options et vos heures, puis arrive dans Clover et à la cuisine comme les autres.' },
          { title: 'Lien de paiement', text: 'Le client reçoit un lien de paiement Clover par texto pour payer avant de venir chercher sa commande.' },
        ] },
        { kind: 'text', id: 'application', title: 'Une application à part', paragraphs: [
          `${PHONE_APP_NAME} est une application distincte sur le Clover App Market, avec son propre essai gratuit et son propre abonnement. Offerte au Canada seulement.`,
          PHONE_PRICE_TEXT.fr,
        ] },
        { kind: 'links', id: 'disponible', title: 'Aussi sur TAKATAK Food Hub', pages: ['landing', 'kitchen', 'pricing'] },
      ],
      faq: [
        { q: 'Le téléphone IA est-il inclus dans TAKATAK Food Hub ?', a: `Non. ${PHONE_APP_NAME} est une application distincte, avec son propre essai gratuit et son propre abonnement Clover.` },
        { q: 'Comment les minutes d’IA sont-elles comptées ?', a: 'Seul le temps où l’assistant est en ligne avec l’appelant est compté, arrondi à la minute supérieure pour chaque appel. Le temps passé avec une personne du restaurant après un transfert n’est pas compté, et aucune minute n’est facturée pendant l’essai gratuit.' },
        { q: 'Les clients savent-ils qu’ils parlent à un assistant automatisé ?', a: 'Oui. L’assistant le dit au début de chaque appel, et le client peut faire le 0 pour parler à une personne.' },
      ],
    },
    en: {
      title: 'AI phone ordering for Clover restaurants | TAKATAK Food Hub',
      description: `${PHONE_APP_NAME}: an automated assistant answers your restaurant’s calls, takes the order and sends it to Clover. A separate Clover app.`,
      label: 'AI phone',
      eyebrow: `${PHONE_APP_NAME} · a separate Clover app`,
      h1: 'An AI phone that takes your restaurant’s orders',
      lead: 'A separate Clover app: an automated assistant answers the restaurant’s ordering calls, takes the order from your menu, sends it to your Clover register and texts the customer a Clover payment link.',
      blocks: [
        { kind: 'cards', id: 'features', title: 'What the assistant does', cards: [
          { title: 'It says what it is', text: 'At the start of the call, the assistant says it is an automated assistant, that the call is transcribed and that callers can press 0 to speak with a person.' },
          { title: 'French and English', text: 'The assistant speaks with each caller in their language.' },
          { title: 'Order in Clover', text: 'The order follows your menu, options and hours, then reaches Clover and the kitchen like the others.' },
          { title: 'Payment link', text: 'Callers get a Clover payment link by text message to pay before they pick up.' },
        ] },
        { kind: 'text', id: 'app', title: 'An app of its own', paragraphs: [
          `${PHONE_APP_NAME} is a separate app on the Clover App Market, with its own free trial and its own subscription. Offered in Canada only.`,
          PHONE_PRICE_TEXT.en,
        ] },
        { kind: 'links', id: 'available', title: 'Also on TAKATAK Food Hub', pages: ['landing', 'kitchen', 'pricing'] },
      ],
      faq: [
        { q: 'Is the AI phone part of TAKATAK Food Hub?', a: `No. ${PHONE_APP_NAME} is a separate app, with its own free trial and its own Clover subscription.` },
        { q: 'How are AI minutes counted?', a: 'Only the time the assistant is on the line with the caller is counted, rounded up to the next minute for each call. Time spent with a person from the restaurant after a transfer is not counted, and no minutes are billed during the free trial.' },
        { q: 'Do callers know they are talking to an automated assistant?', a: 'Yes. The assistant says so at the start of each call, and callers can press 0 to speak with a person.' },
      ],
    },
  },
};

/** UI words of the page frame. */
export const HUB_UI: Record<Lang, Record<string, string>> = {
  fr: {
    skip: 'Aller au contenu',
    signIn: 'Se connecter',
    otherLang: 'English',
    pricing: 'Tarifs',
    integrations: 'Intégrations',
    product: 'Le produit',
    home: 'Accueil',
    marketSoon: 'Bientôt sur le Clover App Market',
    marketReview: 'Soumise au Clover App Market : en révision',
    marketSoonNote: 'Les applications seront bientôt offertes sur le Clover App Market.',
    marketReviewNote: 'Les deux applications sont soumises au Clover App Market et en révision chez Clover.',
    pricingBadge: 'Le forfait TAKATAK Food Hub',
    marketCta: 'Voir sur le Clover App Market',
    marketLive: 'Disponible sur le Clover App Market',
    seePricing: 'Voir les tarifs',
    trial: 'jours d’essai gratuit',
    perMonthPerApp: 'par mois, par application',
    perExtraBrand: 'par mois, par marque supplémentaire, par plateforme',
    firstBrand: 'Votre première marque est incluse.',
    billedByClover: 'Facturé par Clover. Montants en dollars canadiens. Taxes en sus.',
    faq: 'Questions fréquentes',
    platformsLabel: 'Plateformes',
    tgtgNote: 'Too Good To Go : lorsque votre compte offre un flux de commandes.',
    certification: 'Intégration en cours de certification avec {platform}.',
    certBadge: 'En certification',
    pending: ' L’intégration avec {platforms} est en cours de certification.',
    and: ' et ',
    contact: 'Écrivez-nous',
    support: 'Soutien',
    privacy: 'Confidentialité',
    terms: 'Conditions',
    madeIn: 'Conçu à Montréal.',
    footerOn2go: 'Relié à On2GO, l’annuaire local de restaurants :',
    breadcrumb: 'Fil d’Ariane',
    nav: 'Navigation principale',
    ctaTitle: 'Toutes vos plateformes de livraison, une seule caisse Clover',
    ctaLead: 'Indiquez vos marques et succursales pour que notre équipe puisse vérifier votre configuration.',
    signupNav: 'Inscription',
    signupCta: 'Commencer l’inscription',
    onboardingTitle: 'Reliez vos plateformes à votre cuisine',
    onboardingLead: 'Envoyez une demande. Notre équipe vérifie quels comptes de livraison et établissements Clover peuvent être associés, puis organise la vérification en cuisine.',
  },
  en: {
    skip: 'Skip to content',
    signIn: 'Sign in',
    otherLang: 'Français',
    pricing: 'Pricing',
    integrations: 'Integrations',
    product: 'Product',
    home: 'Home',
    marketSoon: 'Coming soon to the Clover App Market',
    marketReview: 'Submitted to the Clover App Market: under review',
    marketSoonNote: 'The apps are coming soon to the Clover App Market.',
    marketReviewNote: 'Both apps are submitted to the Clover App Market and under review by Clover.',
    pricingBadge: 'The TAKATAK Food Hub plan',
    marketCta: 'View on the Clover App Market',
    marketLive: 'Available on the Clover App Market',
    seePricing: 'See pricing',
    trial: 'days of free trial',
    perMonthPerApp: 'per month, per app',
    perExtraBrand: 'per month, per extra brand, per platform',
    firstBrand: 'Your first brand is included.',
    billedByClover: 'Billed by Clover. Amounts in Canadian dollars. Plus applicable taxes.',
    faq: 'Frequently asked questions',
    platformsLabel: 'Platforms',
    tgtgNote: 'Too Good To Go: when your account offers an order feed.',
    certification: '{platform} integration in certification.',
    certBadge: 'In certification',
    pending: ' The {platforms} integration is in certification.',
    and: ' and ',
    contact: 'Write to us',
    support: 'Support',
    privacy: 'Privacy',
    terms: 'Terms',
    madeIn: 'Built in Montréal.',
    footerOn2go: 'Connected to On2GO, the local restaurant directory:',
    breadcrumb: 'Breadcrumb',
    nav: 'Main navigation',
    ctaTitle: 'All your delivery platforms, one Clover register',
    ctaLead: 'Share your brands and locations so our team can review your setup.',
    signupNav: 'Sign up',
    signupCta: 'Start signup',
    onboardingTitle: 'Connect your delivery platforms to your kitchen',
    onboardingLead: 'Send an application. Our team checks which delivery accounts and Clover locations can be connected, then coordinates your kitchen verification.',
  },
};

/** Public names of the delivery platforms with an integration page. */
export const PLATFORM_NAME: Record<HubPlatform, string> = { uber: 'Uber Eats', doordash: 'DoorDash', skip: 'SkipTheDishes' };
