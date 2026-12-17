import type { Metadata } from 'next';
import { z } from 'zod';
import { legalInfo, TOKEN_DELETION } from '@/lib/foodhub/legal';
import { Divider, H1, H2, LangBlock, LangSwitch, P, UL } from '../prose';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Politique de confidentialité · Privacy policy · Política de privacidad — TAKATAK Food Hub · TAKATAK Phone AI' };

// Privacy policy (French first — Charter of the French language; Québec Law 25 and PIPEDA topics covered).
// DRAFT until FOODHUB_LEGAL_APPROVED=true: it describes what the code actually does (orders, Clover, phone lines,
// texts, direct orders, couriers), but the owner and a legal adviser must confirm it before the app is submitted to
// the Clover App Market. Company, address, phone, email and officer come from FOODHUB_* env (lib/foodhub/legal.ts).
export default function PrivacyPage() {
  const i = legalInfo();
  const email = z.email().safeParse(i.supportEmail);
  const emailLink = email.success ? <a className="underline" href={`mailto:${email.data}`}>{email.data}</a> : null;
  const phone = i.supportPhone?.trim();
  return (
    <article>
      <H1>Politique de confidentialité · Privacy policy · Política de privacidad</H1>
      <P>{i.appName} · {i.phoneAppName} — {i.company}. Mise à jour · Updated : {i.updated}</P>
      <LangSwitch spanish />

      <LangBlock id="fr">
        <H2>1. Qui sommes-nous</H2>
        <P>{i.appName} (« Food Hub ») est le logiciel de gestion des commandes de {i.company} ({i.address}). Il réunit sur un seul écran les commandes Uber Eats, DoorDash, SkipTheDishes et Too Good To Go, les envoie à la caisse Clover du restaurant, garde les menus et les ruptures de stock à jour sur chaque plateforme et rapproche les paiements des plateformes. Il gère aussi les commandes directes des restaurants (site Web, téléphone et Clover Online Ordering), leurs lignes téléphoniques (assistant téléphonique automatisé et messagerie vocale), les textos envoyés aux clients (confirmation, suivi de livraison, lien de paiement) et la page de nos livreurs. La présente politique s’applique au site Web de Food Hub, à ces lignes téléphoniques et textos, à la page des livreurs, à l’application Clover « {i.appName} » et à l’application Clover « {i.phoneAppName} », l’assistant téléphonique automatisé qui répond aux appels du restaurant, prend les commandes et envoie au client, par texto, un lien de paiement Clover. Les renseignements que traite {i.phoneAppName} sont ceux des appels, de la messagerie vocale et des commandes directes décrits à la section 2.</P>

        <H2>2. Renseignements que nous traitons</H2>
        <UL>
          <li><b>Marchands Clover qui branchent l’application :</b> identifiant, nom, adresse et ville du marchand, inventaire (articles, catégories, modificateurs, prix, stock), commandes et paiements que Food Hub crée dans Clover, commandes Clover Online Ordering (avec le nom du client), paiements et remboursements enregistrés dans Clover, ventes du jour pour le rapprochement, et les jetons d’accès Clover (conservés uniquement sur notre serveur, jamais affichés ni transmis à des tiers). À l’ouverture de l’application, Food Hub fait aussi un relevé en lecture seule de la caisse (nombre d’articles, de catégories, de types de commande, de modes de paiement et d’appareils) et lit l’état de l’abonnement à l’application dans le Clover App Market, pour préremplir la page d’accueil.</li>
          <li><b>Commandes des plateformes de livraison :</b> prénom ou nom du client, numéro de téléphone fourni par la plateforme (souvent un numéro relais), adresse de livraison si la plateforme la transmet, contenu de la commande, instructions spéciales, montants, état de la commande et renseignements sur le livreur.</li>
          <li><b>Appels téléphoniques et messagerie vocale :</b> numéro de l’appelant, transcription de l’appel (la parole est convertie en texte), commande ou demande faite pendant l’appel, durée et issue de l’appel et, lorsque l’appelant laisse un message, l’enregistrement de la messagerie vocale et sa transcription. L’appelant peut faire le 0 pour parler à une personne.</li>
          <li><b>Clients des commandes directes</b> (site Web, téléphone, Clover Online Ordering) : nom, numéro de téléphone, adresse courriel si elle est fournie, adresse de livraison, contenu et montant de la commande, état du paiement et textos envoyés (confirmation, suivi de livraison, lien de paiement). Le paiement se fait sur la page de paiement sécurisée de Clover.</li>
          <li><b>Livreurs :</b> nom, numéro de téléphone, disponibilité (en service ou non), cuisines desservies, livraisons confiées et leur état. Pour une livraison confiée à DoorDash Drive, Uber Direct ou SkipTheDishes, nous recevons du service de livraison les renseignements sur le livreur (nom, numéro de téléphone, véhicule et position pendant la livraison) et l’état de la livraison.</li>
          <li><b>Équipe du restaurant :</b> nom, courriel ou numéro de cellulaire (pour les codes de connexion), rôle, NIP de gérant (conservé sous forme hachée, jamais en clair), journal des actions et des tentatives de connexion, et l’état des tablettes de cuisine.</li>
          <li><b>Nous ne demandons jamais de numéro de carte de paiement</b>, ni en ligne ni au téléphone. Les paiements sont traités par Clover et par les plateformes ; Food Hub n’enregistre dans Clover que le mode de paiement et le montant.</li>
        </UL>

        <H2>3. Pourquoi nous les utilisons</H2>
        <UL>
          <li>Recevoir, accepter, préparer, livrer et suivre les commandes, et les envoyer à la caisse et à l’imprimante de la cuisine.</li>
          <li>Répondre aux appels, prendre les commandes au téléphone, transmettre les messages vocaux au restaurant et envoyer aux clients les textos liés à leur commande.</li>
          <li>Publier les menus, les prix, les heures et les ruptures de stock sur les plateformes que le restaurant a branchées.</li>
          <li>Vérifier les paiements des plateformes, préparer les rapports et le registre interne (sans rien approuver ni comptabiliser automatiquement).</li>
          <li>Assurer la sécurité du service (connexion, journal d’activité, détection d’anomalies).</li>
        </UL>
        <P>Nous ne vendons aucun renseignement personnel et ne les utilisons pas à des fins publicitaires.</P>

        <H2>4. Avec qui nous les partageons</H2>
        <UL>
          <li>Les plateformes que le restaurant a branchées (Uber Eats, DoorDash, SkipTheDishes / Just Eat Takeaway, Too Good To Go) et Clover, uniquement pour traiter les commandes, les paiements et les menus.</li>
          <li>Les services de livraison que le restaurant utilise pour ses commandes directes (DoorDash Drive, Uber Direct, SkipTheDishes) : nom, numéro et courriel du client, adresse de livraison et contenu de la commande, uniquement pour effectuer la livraison.</li>
          <li>Nos fournisseurs techniques, liés par des obligations de confidentialité :
            <UL>
              <li>hébergement du serveur (Contabo) et base de données (Supabase) ;</li>
              <li>Twilio : appels, conversion de la parole en texte, enregistrements de la messagerie vocale et textos (connexion, commandes, liens de paiement) ;</li>
              <li>par l’intermédiaire de Twilio : Amazon (Polly) et Google pour les voix de l’assistant téléphonique ; Google et, lorsqu’il est activé, Deepgram pour la reconnaissance de la parole ;</li>
              <li>Anthropic (Claude) : l’assistant téléphonique, qui comprend la demande de l’appelant et y répond, et, si le propriétaire l’active, l’assistant d’analyse, qui reçoit un résumé des données de l’entreprise. Ni l’un ni l’autre n’approuve de remboursement ou de paiement ;</li>
              <li>envoi des courriels (serveur SMTP de l’entreprise hébergé chez MochaHost) ;</li>
              <li>réception des commandes Too Good To Go : la boîte de courriel de l’entreprise qui reçoit les courriels de commande (lue en lecture seule) ;</li>
              <li>alertes de l’équipe dans sa messagerie d’équipe (par exemple Slack, Microsoft Teams, Google Chat ou Discord), si le restaurant les active.</li>
            </UL>
          </li>
          <li>Les autorités, lorsque la loi l’exige.</li>
        </UL>

        <H2>5. Où sont conservés les renseignements</H2>
        <P>La base de données est hébergée à Montréal (Canada). Le serveur de l’application et les services de Twilio, d’Anthropic, de Google, d’Amazon et de Deepgram traitent les renseignements aux États-Unis. Nos autres fournisseurs nommés à la section 4 (courriel, messagerie d’équipe, réception des commandes) peuvent aussi traiter des renseignements à l’extérieur du Québec, surtout aux États-Unis. Clover, les plateformes et les services de livraison les traitent selon leurs propres politiques.</P>

        <H2>6. Durée de conservation</H2>
        <P>Nous conservons les renseignements le temps nécessaire aux fins ci-dessus. Sur demande, nous supprimons vos renseignements (y compris les transcriptions d’appels et les enregistrements de la messagerie vocale) dans les 30 jours, sauf les données de vente que nos obligations comptables et fiscales nous obligent à garder (en général six ans). Les jetons d’accès Clover d’un marchand {TOKEN_DELETION.fr}.</P>

        <H2>7. Sécurité</H2>
        <P>L’accès est réservé aux membres de l’équipe autorisés (codes de connexion à usage unique, rôles et permissions), les échanges se font en HTTPS, les secrets restent sur le serveur et chaque action importante est journalisée. En cas d’incident de confidentialité présentant un risque de préjudice sérieux, nous avisons la Commission d’accès à l’information et les personnes concernées.</P>

        <H2>8. Vos droits</H2>
        <P>Vous pouvez demander l’accès à vos renseignements, leur rectification, leur suppression, leur portabilité, retirer votre consentement ou demander la fin de leur diffusion, et nous adresser une plainte, en écrivant à notre responsable de la protection des renseignements personnels (<a className="underline" href="#contact-fr">coordonnées à la section 11</a>). Nous répondons par écrit dans les 30 jours. Au téléphone, faites le 0 pour parler à une personne. Si vous n’êtes pas satisfait de notre réponse, vous pouvez vous adresser à la Commission d’accès à l’information du Québec ou au Commissariat à la protection de la vie privée du Canada.</P>

        <H2>9. Témoins (cookies)</H2>
        <P>Food Hub n’utilise que des témoins nécessaires à son fonctionnement : un témoin de session signé (connexion), un témoin de tablette de cuisine et un témoin de langue. Aucun témoin publicitaire ni outil de mesure d’audience de tiers n’est utilisé.</P>

        <H2>10. Marchands et utilisateurs aux États-Unis</H2>
        <P>Pour un marchand situé aux États-Unis, nous agissons comme fournisseur de services de ce marchand : nous traitons les renseignements de ses clients uniquement pour fournir le service, nous ne les vendons pas et ne les partageons pas à des fins de publicité ciblée. Les droits que vous accordent les lois de votre État (accès, correction, suppression) s’exercent en nous écrivant à l’adresse ci-dessous ; nous répondons dans les délais que ces lois prévoient.</P>

        <H2 id="contact-fr">11. Responsable et coordonnées</H2>
        <P>Responsable de la protection des renseignements personnels : {i.privacyOfficer}.{emailLink && <> Courriel : {emailLink}.</>}{phone && ` Téléphone : ${phone}.`} Adresse : {i.company}, {i.address}.</P>

        <H2>12. Modifications</H2>
        <P>Nous publierons toute modification sur cette page, avec sa date de mise à jour.</P>
      </LangBlock>

      <Divider />

      <LangBlock id="en">
        <H2>1. Who we are</H2>
        <P>{i.appName} (“Food Hub”) is the order-management software of {i.company} ({i.address}). It brings Uber Eats, DoorDash, SkipTheDishes and Too Good To Go orders onto one screen, sends them to the restaurant’s Clover POS, keeps menus and sold-out items up to date on each platform and reconciles platform payouts. It also handles the restaurants’ direct orders (website, phone and Clover Online Ordering), their phone lines (automated phone assistant and voicemail), the texts sent to customers (confirmation, delivery tracking, payment link) and our couriers’ page. This policy covers the Food Hub website, these phone lines and texts, the couriers’ page, the “{i.appName}” Clover app and the “{i.phoneAppName}” Clover app, the automated phone assistant that answers the restaurant’s calls, takes orders and texts the customer a Clover payment link. The information {i.phoneAppName} processes is the call, voicemail and direct-order information described in section 2. The French version prevails.</P>

        <H2>2. Information we process</H2>
        <UL>
          <li><b>Clover merchants who connect the app:</b> merchant ID, name, address and city, inventory (items, categories, modifiers, prices, stock), the orders and payments Food Hub creates in Clover, Clover Online Ordering orders (with the customer’s name), payments and refunds recorded in Clover, daily sales for reconciliation, and Clover access tokens (kept only on our server, never displayed or shared with third parties). When the app is opened, Food Hub also takes a read-only snapshot of the register (number of items, categories, order types, tenders and devices) and reads the app’s Clover App Market subscription status, to pre-fill the welcome page.</li>
          <li><b>Delivery platform orders:</b> customer first name or name, the phone number provided by the platform (often a relay number), delivery address when the platform sends it, order contents, special instructions, amounts, order status and courier details.</li>
          <li><b>Phone calls and voicemail:</b> the caller’s number, the call transcript (speech is converted to text), the order or request made during the call, the call’s length and outcome and, when the caller leaves a message, the voicemail recording and its transcript. Callers can press 0 to speak with a person.</li>
          <li><b>Direct-order customers</b> (website, phone, Clover Online Ordering): name, phone number, email address if given, delivery address, order contents and amount, payment status and the texts sent (confirmation, delivery tracking, payment link). Payment happens on Clover’s secure payment page.</li>
          <li><b>Couriers:</b> name, phone number, availability (on shift or not), kitchens served, deliveries assigned and their status. For a delivery handed to DoorDash Drive, Uber Direct or SkipTheDishes, we receive the courier’s details (name, phone number, vehicle and position during the delivery) and the delivery status from that delivery service.</li>
          <li><b>Restaurant team:</b> name, email or mobile number (for sign-in codes), role, manager PIN (stored hashed), activity and sign-in log, and kitchen tablet status.</li>
          <li><b>We never ask for payment card numbers</b>, online or by phone. Payments are processed by Clover and the platforms; Food Hub only records the tender type and amount in Clover.</li>
        </UL>

        <H2>3. Why we use it</H2>
        <UL>
          <li>To receive, accept, prepare, deliver and track orders, and send them to the register and the kitchen printer.</li>
          <li>To answer calls, take phone orders, pass voicemails on to the restaurant and send customers the texts about their order.</li>
          <li>To publish menus, prices, hours and sold-out items on the platforms the restaurant connected.</li>
          <li>To check platform payouts and prepare reports and the internal ledger (nothing is approved or posted automatically).</li>
          <li>To keep the service secure (sign-in, activity log, anomaly detection).</li>
        </UL>
        <P>We do not sell personal information and do not use it for advertising.</P>

        <H2>4. Who we share it with</H2>
        <UL>
          <li>The platforms the restaurant connected (Uber Eats, DoorDash, SkipTheDishes / Just Eat Takeaway, Too Good To Go) and Clover, only to process orders, payments and menus.</li>
          <li>The delivery services the restaurant uses for its direct orders (DoorDash Drive, Uber Direct, SkipTheDishes): the customer’s name, number and email, delivery address and order contents, only to make the delivery.</li>
          <li>Our technical providers, bound by confidentiality:
            <UL>
              <li>server hosting (Contabo) and database (Supabase);</li>
              <li>Twilio: calls, speech-to-text, voicemail recordings and texts (sign-in, orders, payment links);</li>
              <li>through Twilio: Amazon (Polly) and Google for the phone assistant’s voices; Google and, when turned on, Deepgram for speech recognition;</li>
              <li>Anthropic (Claude): the phone assistant, which understands and answers the caller’s request, and, if the owner turns it on, the analysis assistant, which receives a summary of business data. Neither one approves refunds or payments;</li>
              <li>email delivery (the company’s SMTP server hosted by MochaHost);</li>
              <li>receiving Too Good To Go orders: the company mailbox that receives the order emails (read-only);</li>
              <li>team alerts in the team’s chat (for example Slack, Microsoft Teams, Google Chat or Discord), when the restaurant turns them on.</li>
            </UL>
          </li>
          <li>Authorities, when the law requires it.</li>
        </UL>

        <H2>5. Where it is stored</H2>
        <P>The database is hosted in Montréal (Canada). The application server and the Twilio, Anthropic, Google, Amazon and Deepgram services process information in the United States. Our other providers named in section 4 (email, team chat, order intake) may also process information outside Québec, mainly in the United States. Clover, the platforms and the delivery services process it under their own policies.</P>

        <H2>6. How long we keep it</H2>
        <P>We keep information for as long as needed for the purposes above. On request, we delete your information (including call transcripts and voicemail recordings) within 30 days, except the sales data our accounting and tax obligations require us to keep (generally six years). A merchant’s Clover access tokens {TOKEN_DELETION.en}.</P>

        <H2>7. Security</H2>
        <P>Access is limited to authorized team members (one-time sign-in codes, roles and permissions), traffic uses HTTPS, secrets stay on the server and every important action is logged. If a confidentiality incident presents a risk of serious injury, we notify the Commission d’accès à l’information and the people concerned.</P>

        <H2>8. Your rights</H2>
        <P>You may ask to access, correct, delete or port your information, withdraw consent or ask us to stop disseminating it, and make a complaint, by writing to our privacy officer (<a className="underline" href="#contact-en">contact details in section 11</a>). We answer in writing within 30 days. On the phone, press 0 to speak with a person. If you are not satisfied with our answer, you may contact the Commission d’accès à l’information du Québec or the Office of the Privacy Commissioner of Canada.</P>

        <H2>9. Cookies</H2>
        <P>Food Hub only uses cookies it needs to work: a signed session cookie (sign-in), a kitchen-tablet cookie and a language cookie. No advertising cookies and no third-party analytics are used.</P>

        <H2>10. Merchants and users in the United States</H2>
        <P>For a merchant located in the United States, we act as that merchant’s service provider: we process its customers’ information only to provide the service, we do not sell it and we do not share it for targeted advertising. You may exercise the rights your state’s laws give you (access, correction, deletion) by writing to us at the address below; we answer within the time those laws allow.</P>

        <H2 id="contact-en">11. Privacy officer and contact</H2>
        <P>Person in charge of the protection of personal information: {i.privacyOfficer}.{emailLink && <> Email: {emailLink}.</>}{phone && ` Phone: ${phone}.`} Address: {i.company}, {i.address}.</P>

        <H2>12. Changes</H2>
        <P>We will post any change on this page with its update date.</P>
      </LangBlock>
      <Divider />
      <LangBlock id="es">
        <H2>1. Quiénes somos</H2>
        <P>{i.appName} («Food Hub») es el sistema de gestión de pedidos de {i.company} ({i.address}). Reúne los pedidos de Uber Eats, DoorDash, SkipTheDishes y Too Good To Go, los envía a la caja Clover del restaurante, actualiza menús y existencias y concilia los pagos. Esta política cubre el sitio web, los pedidos directos por web, teléfono y Clover Online Ordering, las líneas telefónicas, los mensajes de texto, la página de repartidores y las aplicaciones Clover {i.appName} y {i.phoneAppName}. La segunda responde llamadas, toma pedidos y envía por SMS un enlace de pago de Clover. Los datos que trata se describen a continuación.</P>
        <H2>2. Información que tratamos</H2>
        <UL>
          <li><b>Comercios Clover.</b> Identificador, nombre, dirección y ciudad, inventario (artículos, categorías, opciones, precios y existencias), pedidos y pagos que creamos, pedidos en línea y nombre del cliente, pagos, reembolsos y ventas del día para la conciliación. Los tokens de acceso se conservan en nuestro servidor y nunca se muestran ni se comparten con terceros. Para preparar la página de bienvenida consultamos la suscripción en Clover App Market y leemos cuántos artículos, categorías, tipos de pedido, formas de pago y dispositivos tiene la caja.</li>
          <li><b>Pedidos de plataformas.</b> Nombre del cliente, teléfono facilitado por la plataforma (a menudo un número intermediario), dirección si se facilita, artículos, instrucciones, importes, estado y datos del repartidor.</li>
          <li><b>Llamadas y buzón de voz.</b> Número, transcripción, pedido o consulta, duración y resultado. Si se deja un mensaje, conservamos la grabación y su transcripción. La persona puede marcar 0 para hablar con alguien.</li>
          <li><b>Pedidos directos.</b> Nombre, teléfono, correo electrónico si se facilita, dirección de entrega, artículos, importe, estado del pago y SMS de confirmación, seguimiento o pago. El pago se realiza en la página segura de Clover.</li>
          <li><b>Repartidores.</b> Nombre, teléfono, disponibilidad, cocinas atendidas, entregas y su estado. DoorDash Drive, Uber Direct o SkipTheDishes pueden facilitarnos nombre, teléfono, vehículo, ubicación durante la entrega y estado del envío.</li>
          <li><b>Equipo del restaurante.</b> Nombre, correo o celular para los códigos de acceso, función, PIN de gerente almacenado como valor hash, registro de acciones e intentos de acceso y estado de las tabletas de cocina.</li>
          <li>Nunca pedimos el número de tarjeta, ni en línea ni por teléfono. Clover y las plataformas procesan los pagos. Food Hub solo registra en Clover el medio de pago y el importe.</li>
        </UL>
        <H2>3. Para qué usamos la información</H2>
        <P>Recibimos, aceptamos, preparamos, entregamos y seguimos pedidos, y los enviamos a la caja y a la impresora de cocina. Atendemos llamadas, tomamos pedidos telefónicos, transmitimos mensajes de voz al restaurante y enviamos SMS sobre el pedido. Publicamos menús, precios, horarios y artículos agotados en las plataformas conectadas. Comprobamos pagos, preparamos informes y el registro interno sin aprobar ni contabilizar operaciones automáticamente. Protegemos el acceso y registramos actividad y anomalías. No vendemos información personal ni la usamos para publicidad.</P>
        <H2>4. Con quién compartimos la información</H2>
        <P>Compartimos con Clover y las plataformas conectadas (Uber Eats, DoorDash, SkipTheDishes / Just Eat Takeaway y Too Good To Go) los datos necesarios para pedidos, pagos y menús. Para pedidos directos, DoorDash Drive, Uber Direct o SkipTheDishes reciben nombre, teléfono, correo, dirección y contenido del pedido únicamente para entregarlo. Entregamos información a las autoridades cuando la ley lo exige.</P>
        <UL>
          <li>Nuestros proveedores técnicos tienen obligaciones de confidencialidad. Contabo aloja el servidor y Supabase la base de datos.</li>
          <li>Twilio gestiona llamadas, transcripción, grabaciones del buzón y SMS de acceso, pedidos y pago. A través de Twilio, Amazon (Polly) y Google proporcionan las voces. Google y, cuando se habilita, Deepgram reconocen la voz.</li>
          <li>Anthropic (Claude) procesa la solicitud de quien llama y prepara la respuesta. Si el propietario habilita el asistente de análisis, este recibe un resumen de los datos del negocio. Ninguno aprueba reembolsos ni pagos.</li>
          <li>El servidor SMTP de la empresa alojado en MochaHost envía los correos. El buzón de pedidos de Too Good To Go se consulta en modo de solo lectura.</li>
          <li>Si el restaurante activa las alertas, se envían al chat del equipo (por ejemplo, Slack, Microsoft Teams, Google Chat o Discord).</li>
        </UL>
        <H2>5. Dónde se trata la información</H2>
        <P>La base de datos se aloja en Montreal (Canadá). El servidor de la aplicación y los servicios de Twilio, Anthropic, Google, Amazon y Deepgram tratan información en Estados Unidos. Los demás proveedores de la sección 4 también pueden tratarla fuera de Quebec, principalmente en Estados Unidos. Clover, las plataformas y los servicios de entrega la tratan conforme a sus propias políticas.</P>
        <H2>6. Plazos de conservación</H2>
        <P>Conservamos la información durante el tiempo necesario para estos fines. Si solicitas su eliminación, la borramos en un plazo de 30 días, incluidas las transcripciones y grabaciones del buzón, salvo los datos de ventas que debamos conservar por motivos contables y fiscales (generalmente seis años). Los tokens de acceso Clover de un comercio {TOKEN_DELETION.es}.</P>
        <H2>7. Seguridad</H2>
        <P>Solo el personal autorizado tiene acceso, mediante códigos de un solo uso, funciones y permisos. Las comunicaciones usan HTTPS, los secretos permanecen en el servidor y se registran las acciones importantes. Si un incidente de confidencialidad supone riesgo de perjuicio grave, avisamos a las personas afectadas y a la Commission d’accès à l’information du Québec.</P>
        <H2>8. Tus derechos</H2>
        <P>Puedes solicitar acceso, rectificación, eliminación o portabilidad de tus datos, retirar tu consentimiento, pedir que dejemos de difundirlos o presentar una queja. Escribe a la <a className="underline" href="#contact-es">persona responsable indicada en la sección 11</a>. Respondemos por escrito en un plazo de 30 días. Por teléfono, marca 0 para hablar con una persona. Si la respuesta no te satisface, puedes dirigirte a la Commission d’accès à l’information du Québec o a la Oficina del Comisionado de Privacidad de Canadá.</P>
        <H2>9. Cookies</H2>
        <P>Food Hub usa las cookies necesarias para funcionar: una de sesión firmada para el acceso, una para la tableta de cocina y otra de idioma. No utiliza cookies publicitarias ni herramientas de análisis de terceros.</P>
        <H2>10. Comercios y usuarios en Estados Unidos</H2>
        <P>Tratamos los datos de los clientes de un comercio estadounidense como proveedor de servicios y solo para prestar el servicio. No los vendemos ni los compartimos para publicidad dirigida. Puedes ejercer los derechos reconocidos por tu estado (acceso, rectificación, eliminación) escribiéndonos a la dirección indicada abajo. Respondemos dentro de los plazos previstos por esas leyes.</P>
        <H2 id="contact-es">11. Responsable de privacidad y contacto</H2>
        <P>Responsable de la protección de datos personales: {i.privacyOfficer}.{emailLink && <> Correo electrónico: {emailLink}.</>}{phone && ` Teléfono: ${phone}.`} Dirección: {i.company}, {i.address}.</P>
        <H2>12. Cambios</H2>
        <P>Publicaremos cualquier cambio en esta página con la fecha de actualización.</P>
      </LangBlock>
    </article>
  );
}
