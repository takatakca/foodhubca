import type { Metadata } from 'next';
import Link from 'next/link';
import { feesText, legalInfo, LEGAL_PATHS, phoneFeesText, TOKEN_DELETION } from '@/lib/foodhub/legal';
import { Divider, Faq, H1, H2, LangBlock, LangSwitch, P, UL } from '../prose';
import { CloverAppBadges } from '@/components/clover-app-badges';
import { liveCloverApps } from '@/lib/foodhub/clover-apps';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Soutien · Support — TAKATAK Food Hub · TAKATAK Phone AI' };

// Support page: the "Support website" of the Clover App Market listing (Clover asks for a support site with FAQs,
// the privacy policy, the terms, an email and a phone number).
export default function SupportPage() {
  const i = legalInfo();
  const fees = feesText(i.pricing);
  const phoneFees = phoneFeesText(i.phonePricing);
  const email = i.supportEmail?.trim();
  const phone = i.supportPhone?.trim();
  const digits = phone?.replace(/[^\d+]/g, '');
  const tel = digits && /^\+?\d+$/.test(digits) ? `tel:${digits}` : null;
  return (
    <article>
      <H1>Soutien · Support</H1>
      <P>{i.appName} · {i.phoneAppName} — {i.company}</P>
      <LangSwitch />

      <LangBlock id="fr">
        <CloverAppBadges apps={liveCloverApps()} lang="fr" />
        <H2>Nous joindre</H2>
        <UL>
          {email && <li>Courriel : <a className="underline" href={`mailto:${email}`}>{email}</a></li>}
          {phone && tel && <li>Téléphone : <a className="underline" href={tel}>{phone}</a></li>}
          {!email && <li>Adresse postale : {i.company}, {i.address}</li>}
          {(email || tel) && <li>Heures : {i.supportHours.fr}. Réponse en français ou en anglais, en général le jour ouvrable même.</li>}
          <li>En cas de problème avec une commande en cours, suivez-la sur la tablette de la plateforme concernée en attendant notre réponse.</li>
        </UL>
        <H2>Ce qu’il faut nous dire</H2>
        <UL>
          <li>Le nom du restaurant et l’identifiant marchand Clover (Clover → Paramètres → Compte, ou la page d’accueil de l’application).</li>
          <li>La plateforme et le numéro de commande concernés, l’heure, et ce que vous avez vu à l’écran.</li>
        </UL>

        <H2>Questions fréquentes</H2>
        <Faq q="Comment brancher ma caisse Clover ?">
          Installez « TAKATAK Food Hub » depuis le Clover App Market, puis ouvrez-la depuis votre tableau de bord Clover. Food Hub lit le profil de votre caisse (en lecture seule) et affiche sa page d’accueil. Un nouveau restaurant reste « en attente » jusqu’à ce que notre équipe l’approuve — aucune commande n’est envoyée à votre caisse avant.
        </Faq>
        <Faq q="De quel forfait et de quel matériel Clover ai-je besoin ?">
          Un forfait Clover qui comprend l’inventaire et les commandes, et un appareil Clover relié à une imprimante de commandes pour les billets de cuisine. Vous gardez vos propres comptes marchands Uber Eats, DoorDash ou SkipTheDishes.
        </Faq>
        <Faq q="Comment vérifier ma caisse et mon imprimante Clover ?">
          Après l’approbation de votre caisse, appuyez sur « Envoyer une commande test » sur la page d’accueil de l’application. Consultez le résultat de chaque étape dans Food Hub. Le résultat d’impression reflète la réponse de Clover à la demande. Vérifiez que le ticket papier sort de l’imprimante de cuisine de la succursale et que la commande TEST est marquée « Payée » dans Clover. Food Hub lance cet essai sur votre caisse Clover, indépendamment de vos comptes de livraison.
        </Faq>
        <Faq q="Qu’est-ce que Food Hub écrit dans ma caisse ?">
          Pour les commandes qu’il envoie à Clover, Food Hub utilise un type de commande par plateforme, demande l’impression du billet de cuisine et enregistre le paiement sous le mode de paiement de la plateforme. Sur votre demande seulement, Food Hub ajoute une étiquette d’imprimante de cuisine aux articles concernés. Food Hub ne traite aucun paiement par carte.
        </Faq>
        <Faq q="Où vérifier les paiements des plateformes ?">
          Dans la fermeture de caisse Clover, repérez le mode de paiement au nom de la plateforme pour retrouver les paiements de livraison enregistrés. Pour vérifier le versement, consultez votre portail marchand sur cette plateforme.
        </Faq>
        <Faq q="Combien ça coûte ?">
          <b>{i.appName}.</b> {fees.fr} <b>{i.phoneAppName}.</b> {phoneFees.fr}
        </Faq>
        <Faq q="Comment me débrancher et supprimer mes données ?">
          Désinstallez l’application dans Clover : plus rien n’est envoyé à votre caisse, et vos jetons d’accès Clover {TOKEN_DELETION.fr}. Pour obtenir ou supprimer vos autres données, écrivez-nous (voir la <Link className="underline" href={LEGAL_PATHS.privacy}>politique de confidentialité</Link>).
        </Faq>
        <P>Voir aussi notre <Link className="underline" href={LEGAL_PATHS.privacy}>politique de confidentialité</Link> et nos <Link className="underline" href={LEGAL_PATHS.terms}>conditions d’utilisation</Link>.</P>
      </LangBlock>

      <Divider />

      <LangBlock id="en">
        <CloverAppBadges apps={liveCloverApps()} lang="en" />
        <H2>Contact us</H2>
        <UL>
          {email && <li>Email: <a className="underline" href={`mailto:${email}`}>{email}</a></li>}
          {phone && tel && <li>Phone: <a className="underline" href={tel}>{phone}</a></li>}
          {!email && <li>Mailing address: {i.company}, {i.address}</li>}
          {(email || tel) && <li>Hours: {i.supportHours.en}. We answer in French or English, usually the same business day.</li>}
          <li>If you have trouble with an order in progress, follow the order on the platform’s tablet while you wait for our answer.</li>
        </UL>
        <H2>What to tell us</H2>
        <UL>
          <li>The restaurant name and the Clover merchant ID (Clover → Settings → Account, or the app’s welcome page).</li>
          <li>The platform and order number concerned, the time, and what you saw on screen.</li>
        </UL>

        <H2>Frequently asked questions</H2>
        <Faq q="How do I connect my Clover register?">
          Install “TAKATAK Food Hub” from the Clover App Market, then open it from your Clover dashboard. Food Hub reads your register’s profile (read-only) and shows its welcome page. A new restaurant stays “pending” until our team approves it — no order is sent to your register before that.
        </Faq>
        <Faq q="Which Clover plan and hardware do I need?">
          A Clover plan that includes Inventory and Orders, and a Clover device connected to an order printer for kitchen tickets. You keep your own Uber Eats, DoorDash or SkipTheDishes merchant accounts.
        </Faq>
        <Faq q="How do I check my Clover register and printer?">
          Once your register is approved, press “Send a test order” on the app’s welcome page. Review the result of each step in Food Hub. The print result reflects Clover’s response to the request. Check that the paper ticket comes out of that location’s kitchen printer and that the TEST order shows as paid in Clover. Food Hub runs this test on your Clover register independently of your delivery platform accounts.
        </Faq>
        <Faq q="What does Food Hub write to my register?">
          For orders it sends to Clover, Food Hub uses an order type per platform, requests a kitchen ticket print and records payment under the platform’s tender. Food Hub adds a kitchen printer label to the relevant items when you ask. Food Hub never processes card payments.
        </Faq>
        <Faq q="Where can I check platform payments?">
          In the Clover closeout, look for the tender named after the platform to find the recorded delivery payments. To check the payout, use your merchant portal on that platform.
        </Faq>
        <Faq q="How much does it cost?">
          <b>{i.appName}.</b> {fees.en} <b>{i.phoneAppName}.</b> {phoneFees.en}
        </Faq>
        <Faq q="How do I disconnect and delete my data?">
          Uninstall the app in Clover: nothing more is sent to your register, and your Clover access tokens {TOKEN_DELETION.en}. To get or delete your other data, write to us (see the <Link className="underline" href={`${LEGAL_PATHS.privacy}#en`}>privacy policy</Link>).
        </Faq>
        <P>See also our <Link className="underline" href={`${LEGAL_PATHS.privacy}#en`}>privacy policy</Link> and <Link className="underline" href={`${LEGAL_PATHS.terms}#en`}>terms of use</Link>.</P>
      </LangBlock>
    </article>
  );
}
