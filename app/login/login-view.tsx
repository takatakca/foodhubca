'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Globe, KeyRound, Mail, Smartphone, Tablet, UserPlus } from 'lucide-react';
import { TakatakMark } from '@/components/brand/takatak-mark';
import { CloverAppBadges } from '@/components/clover-app-badges';
import { Button, buttonClass } from '@/components/ui/button';
import { Banner } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/form';
import type { CloverAppListing } from '@/lib/foodhub/clover-apps';
import { PUBLIC_MERCHANT_SIGNUP_PATHS } from '@/lib/foodhub/public-merchant-signup';
import { HUB_HOME } from '@/lib/foodhub/public-site';
import { api, ApiError } from '@/lib/ui/api';
import { locale } from '@/lib/i18n';
import { useI18n, useProduct } from '@/lib/i18n/client';
import { cn } from '@/lib/ui/cn';
import styles from './login.module.css';
import { forgetChallenge, readChallenge, rememberChallenge, type PendingChallenge } from './pending-challenge';

type Step = 'start' | 'code' | 'recovery' | 'setup';
type Sent = PendingChallenge & { sentTo?: string; devCode?: string };
/** Why the Google round trip came back to /login (app/api/auth/google/callback). */
export type GoogleNotice = 'not_on_team' | 'unverified' | 'off' | 'state' | 'google' | 'locked' | 'disabled';

// The API also serves older clients. Translate their existing error messages at display time.
const spanishSignInErrors: Record<string, string> = {
  'Enter a valid email or cell number.': 'Introduce un correo electrónico o un celular válido.',
  'Too many requests — wait 15 minutes.': 'Demasiadas solicitudes. Espera 15 minutos.',
  'Access removed.': 'Se ha desactivado el acceso.',
  'Wrong or expired code.': 'El código es incorrecto o ha caducado.',
  'This code expired — ask for a new one.': 'El código ha caducado. Solicita otro.',
  'This code expired. Request a new one.': 'El código ha caducado. Solicita otro.',
  'Too many tries — ask for a new code.': 'Demasiados intentos. Solicita otro código.',
  'Invalid link.': 'El enlace no es válido.',
  'This link expired or was already used.': 'El enlace ha caducado o ya se usó.',
  'The owner account already exists.': 'La cuenta del propietario ya existe.',
  'Email or cell number required.': 'Introduce un correo o un número de celular.',
  'Name required.': 'Introduce tu nombre.',
  'Setup key required.': 'Introduce la clave de configuración.',
  'Wrong username or password.': 'El usuario o la contraseña son incorrectos.',
  'Too many attempts. Wait a minute and try again.': 'Demasiados intentos. Espera un minuto y vuelve a intentarlo.',
};

export function LoginView({ next, error, firstRun, recovery, needsKey, legalLinks, googleEnabled = false, google = null, cloverApps = [] }: {
  next: string; error: string | null; firstRun: boolean; recovery: boolean; needsKey: boolean; googleEnabled?: boolean; google?: GoogleNotice | null; cloverApps?: readonly CloverAppListing[];
  legalLinks?: { support: string; privacy: string };
}) {
  const { t, lang, setLang } = useI18n();
  const product = useProduct();
  const [step, setStep] = useState<Step>(firstRun ? 'setup' : 'start');
  const [contact, setContact] = useState('');
  const [sent, setSent] = useState<Sent | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(error);
  const [resendIn, setResendIn] = useState(0);
  const [setup, setSetup] = useState({ name: '', contact: '', setupKey: '' });
  const [password, setPassword] = useState('');

  useEffect(() => { if (resendIn <= 0) return; const i = setTimeout(() => setResendIn((s) => s - 1), 1000); return () => clearTimeout(i); }, [resendIn]);

  useEffect(() => {
    const navigation = performance.getEntriesByType?.('navigation')?.[0] as PerformanceNavigationTiming | undefined;
    if (firstRun || google || error || (navigation?.type !== 'reload' && navigation?.type !== 'back_forward')
      || navigation.name.split('#')[0] !== window.location.href.split('#')[0]) {
      forgetChallenge();
      return;
    }
    const pending = readChallenge();
    if (pending) { setSent(pending); setStep('code'); }
  }, [firstRun, google, error]);

  useEffect(() => {
    // A page restored from the back/forward cache retains its original React state.
    const returning = (event: PageTransitionEvent) => {
      if (event.persisted && sent && readChallenge()?.challengeId !== sent.challengeId) {
        setSent(null); setContact(''); setErr(null); setStep('start');
      }
    };
    window.addEventListener('pageshow', returning);
    return () => window.removeEventListener('pageshow', returning);
  }, [sent]);

  function requestNewCode(message: string | null = null) {
    forgetChallenge();
    setSent(null); setStep('start'); setErr(message); setResendIn(0);
  }

  useEffect(() => {
    if (!sent?.expiresAt) return;
    const expires = Date.parse(sent.expiresAt);
    if (!Number.isFinite(expires)) return;
    const expire = () => {
      if (Date.now() >= expires) requestNewCode('Ce code a expiré. Demandez-en un nouveau. / This code expired. Request a new one.');
    };
    const timer = setTimeout(expire, Math.max(0, expires - Date.now()));
    window.addEventListener('focus', expire);
    return () => { clearTimeout(timer); window.removeEventListener('focus', expire); };
  }, [sent]);

  const start = useCallback(async (c = contact) => {
    setBusy(true); setErr(null);
    try {
      const r = await api<Sent>('/api/foodhub/auth/start', { method: 'POST', json: { contact: c, next, lang } });
      rememberChallenge(r); setSent(r); setStep('code'); setResendIn(30);
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }, [contact, next, lang]);

  const verify = useCallback(async (code: string) => {
    if (!sent) return;
    setBusy(true); setErr(null);
    try {
      const r = await api<{ next: string }>('/api/foodhub/auth/verify', { method: 'POST', json: { challengeId: sent.challengeId, code } });
      forgetChallenge();
      window.location.href = r.next || next;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (e instanceof ApiError && (e.status === 410 || e.status === 429)) requestNewCode(message);
      else setErr(message);
      setBusy(false);
    }
  }, [sent, next]);

  async function createOwner() {
    setBusy(true); setErr(null);
    const isEmail = setup.contact.includes('@');
    try {
      const r = await api<Sent>('/api/foodhub/auth/setup', { method: 'POST', json: { name: setup.name, email: isEmail ? setup.contact : undefined, phone: isEmail ? undefined : setup.contact, setupKey: setup.setupKey, next, lang } });
      rememberChallenge(r); setSent(r); setContact(setup.contact); setSetup({ name: '', contact: '', setupKey: '' }); setStep('code'); setResendIn(30);
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }

  async function recover() {
    setBusy(true); setErr(null);
    try { await api('/api/foodhub/auth/login', { method: 'POST', json: { username: 'owner', password } }); window.location.href = next; }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)); setBusy(false); }
  }

  const isPhone = /^[\d\s()+.-]{7,}$/.test(contact.trim());
  const errorParts = err?.split(' / ') ?? [];
  const message = errorParts.length === 2 ? errorParts[1] : (err ?? '');
  const spanishError = message.startsWith('Could not send the code')
    ? 'No se pudo enviar el código. Usa el acceso de recuperación del propietario.'
    : Object.hasOwn(spanishSignInErrors, message) ? spanishSignInErrors[message] : undefined;
  const errorText = lang === 'es' && spanishError ? spanishError : errorParts.length === 2 ? t(errorParts[0], message) : err;
  const googleHref = `/api/auth/google/start?next=${encodeURIComponent(next)}&lang=${lang}`;
  const legalSection = lang === 'en' ? '#en' : '';
  const publicHome = lang === 'en' ? `/en${HUB_HOME}` : HUB_HOME;
  const back = (to: Step) => (
    <button type="button" disabled={busy} onClick={() => { forgetChallenge(); setSent(null); setStep(to); setErr(null); }} className={styles.back}>
      <ArrowLeft size={17} aria-hidden />{t('Retour', 'Back', 'Volver')}
    </button>
  );

  return (
    <div className={styles.shell}>
      <header className={styles.header}>
        <a href={publicHome} className={styles.brand}>
          <TakatakMark size="sm" />
          <span>{product.fullName}</span>
        </a>
        <label className={styles.language}><Globe size={17} aria-hidden /><select data-testid="login-language" aria-label={t('Langue', 'Language', 'Idioma')} value={lang} onChange={e => { const v = e.target.value; if (v === 'fr' || v === 'en' || v === 'es') setLang(v); }}><option value="fr" lang="fr">Français</option><option value="en" lang="en">English</option><option value="es" lang="es">Español</option></select></label>
      </header>

      <div className={styles.layout}>
        <div className={styles.photo} aria-hidden />
        <div className={styles.panel}>
          <main className={styles.main}>
            {step === 'start' && (
              <div>
                <h1 className={styles.title}>{t('Connexion', 'Sign in', 'Iniciar sesión')}</h1>
                <p className={styles.intro}>{t('Utilisez le courriel ou le cellulaire associé à votre compte pour accéder à la console de votre restaurant.', 'Use the email or cell number on your account to access your restaurant dashboard.', 'Usa el correo electrónico o el número de celular de tu cuenta para acceder al panel de tu restaurante.')}</p>

                {google === 'not_on_team' && (
                  <div className="mt-6 rounded-lg border border-line-2 bg-surface p-4" role="status">
                    <div className="flex items-start gap-3">
                      <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-brand-soft text-brand"><UserPlus className="size-5" /></span>
                      <div>
                        <div className="font-bold">{t('Ce compte Google n’est pas encore dans une équipe Food Hub.', 'This Google account is not on a Food Hub team yet.', 'Esta cuenta de Google aún no pertenece a un equipo de Food Hub.')}</div>
                        <p className="mt-1 text-[13px] text-ink-3">{t('Demandez à votre gérant de vous inviter avec cette adresse (Réglages → Équipe), puis réessayez. Vous pouvez aussi entrer avec le courriel ou le cellulaire déjà inscrit.', 'Ask your manager to invite you with this address (Settings → Team), then try again. You can also sign in with the email or cell number already on file.', 'Pide a tu gerente que te invite con esta dirección en Configuración → Equipo. También puedes acceder con el correo o el celular que ya registraste.')}</p>
                      </div>
                    </div>
                  </div>
                )}
                {google && google !== 'not_on_team' && !err && (
                  <Banner tone={google === 'locked' ? 'stop' : 'info'} className="mt-6">
                    {google === 'off' || google === 'disabled' ? t('La connexion Google n’est pas activée ici. Entrez avec votre courriel ou votre cellulaire.', 'Google sign-in is not enabled here. Sign in with your email or cell number.', 'El acceso con Google no está habilitado. Usa tu correo o tu celular.')
                      : google === 'unverified' ? t('Ce compte Google n’a pas de courriel vérifié. Entrez avec votre courriel ou votre cellulaire.', 'This Google account has no verified email. Sign in with your email or cell number.', 'Esta cuenta de Google no tiene un correo verificado. Usa tu correo o tu celular.')
                      : google === 'locked' ? t('Trop d’essais. Attendez une minute, puis réessayez.', 'Too many tries. Wait a minute, then try again.', 'Demasiados intentos. Espera un minuto y vuelve a intentarlo.')
                      : t('La connexion Google n’a pas abouti. Réessayez ou entrez avec votre courriel.', 'The Google sign-in did not go through. Try again or sign in with your email.', 'No se pudo iniciar sesión con Google. Inténtalo otra vez o usa tu correo.')}
                  </Banner>
                )}
                {errorText && <Banner tone="stop" className="mt-6">{errorText}</Banner>}

                {/* Always visible: the owner's rule is Google sign-in everywhere. Until GOOGLE_OAUTH_CLIENT_ID is set on the server the button says so instead of vanishing. */}
                <a href={googleHref} className={buttonClass('outline', 'lg', styles.google)} data-testid="google-signin" data-configured={googleEnabled ? 'yes' : 'no'}>
                  <GoogleMark />{t('Continuer avec Google', 'Continue with Google', 'Continuar con Google')}
                </a>
                {!googleEnabled && (
                  <p className="mt-2 text-center text-xs text-ink-3" data-testid="google-signin-pending">{t('La connexion Google est désactivée. Demandez un code par courriel ou par texto.', 'Google sign-in is disabled. Request a code by email or text message.', 'El acceso con Google está desactivado. Solicita un código por correo electrónico o SMS.')}</p>
                )}
                <div className="my-6 flex items-center gap-3 text-xs font-semibold tracking-wide text-ink-3 uppercase" aria-hidden><span className="h-px flex-1 bg-line" />{t('ou par code', 'or with a code', 'o con un código')}<span className="h-px flex-1 bg-line" /></div>

                <form onSubmit={(e) => { e.preventDefault(); start(); }} className="">
                  <Field label={t('Courriel ou cellulaire', 'Email or cell number', 'Correo electrónico o celular')} hint={t('On vous envoie un code à 6 chiffres.', 'We send you a 6-digit code.', 'Te enviamos un código de 6 dígitos.')}>
                    <div className="relative">
                      <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-3" aria-hidden>{isPhone ? <Smartphone size={19} /> : <Mail size={19} />}</span>
                      <Input inputSize="lg" className={cn(styles.input, 'pl-11')} autoComplete="username" inputMode={isPhone ? 'tel' : 'email'} value={contact} onChange={(e) => setContact(e.target.value)} required />
                    </div>
                  </Field>
                  <Button type="submit" variant="brand" size="lg" className={styles.submit} loading={busy} disabled={contact.trim().length < 5}>{t('Recevoir mon code', 'Send me a code', 'Recibir mi código')}<ArrowRight size={17} aria-hidden /></Button>
                </form>
                {recovery && <button type="button" onClick={() => { setErr(null); setStep('recovery'); }} className={styles.recovery}><KeyRound size={16} aria-hidden />{t('Connexion de secours du propriétaire', 'Owner recovery sign-in', 'Acceso de recuperación del propietario')}</button>}
                <div className={styles.enrol}>
                  <a href={PUBLIC_MERCHANT_SIGNUP_PATHS[lang === 'es' ? 'fr' : lang]}>{t('Inscrire un restaurant', 'Register a restaurant', 'Registrar un restaurante')}<ArrowRight size={17} aria-hidden /></a>
                </div>
              </div>
            )}

            {step === 'code' && sent && (
              <div>
                {back('start')}
                <h1 className={styles.title}>{t('Entrez le code', 'Enter the code', 'Introduce el código')}</h1>
                <p className={styles.intro} id="login-code-instructions">
                  {sent.sentTo ? <>{sent.channel === 'sms' ? t('Envoyé par texto à', 'Texted to', 'SMS enviado a') : t('Envoyé par courriel à', 'Emailed to', 'Correo enviado a')}{' '}<strong>{sent.sentTo}</strong>.</>
                    : sent.channel === 'sms' ? t('Entrez les six chiffres reçus par texto.', 'Enter the six digits from your text message.', 'Introduce los seis dígitos del mensaje de texto.')
                      : t('Entrez les six chiffres reçus par courriel.', 'Enter the six digits from your email.', 'Introduce los seis dígitos del correo.')} {t('Vous pouvez aussi utiliser le lien reçu.', 'You can also use the link in the message.', 'También puedes usar el enlace del mensaje.')}
                </p>
                <CodeInput onDone={verify} busy={busy} error={Boolean(err)} />
                {errorText && <Banner tone="stop" className="mt-3">{errorText}</Banner>}
                {sent.devCode && (
                  <Banner tone="info" className="mt-3" action={<Button size="xs" variant="outline" onClick={() => verify(sent.devCode!)}>{t('Utiliser', 'Use', 'Usar')}</Button>}>
                    {t('Mode développement — courriel/texto non configuré. Code :', 'Development mode — email/SMS not set up. Code:', 'Modo de desarrollo: correo y SMS sin configurar. Código:')} <strong className="num">{sent.devCode}</strong>
                  </Banner>
                )}
                <div className={styles.codeActions}>
                  {contact
                    ? <button type="button" disabled={resendIn > 0 || busy} onClick={() => start(contact)}>{resendIn > 0 ? t(`Renvoyer dans ${resendIn} s`, `Resend in ${resendIn}s`, `Reenviar en ${resendIn} s`) : t('Renvoyer le code', 'Resend the code', 'Reenviar el código')}</button>
                    : <button type="button" disabled={busy} onClick={() => requestNewCode()}>{t('Demander un nouveau code', 'Request a new code', 'Solicitar otro código')}</button>}
                  {sent.expiresAt && <span>{t('Valide jusqu’à', 'Valid until', 'Válido hasta')} {new Date(sent.expiresAt).toLocaleTimeString(locale(lang), { hour: '2-digit', minute: '2-digit' })}</span>}
                </div>
              </div>
            )}

            {step === 'recovery' && (
              <form onSubmit={(e) => { e.preventDefault(); recover(); }}>
                {back('start')}
                <h1 className={styles.title}>{t('Connexion de secours', 'Recovery sign-in', 'Acceso de recuperación')}</h1>
                <p className={styles.intro}>{t('Utilisez le mot de passe du propriétaire si le code de connexion ou Google ne fonctionne pas.', 'Use the owner password if the sign-in code or Google isn’t working.', 'Usa la contraseña del propietario si el código o el acceso con Google fallan.')}</p>
                <Field label={t('Mot de passe', 'Password', 'Contraseña')} className={styles.form}><Input inputSize="lg" className={styles.input} type="password" autoFocus autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
                {errorText && <Banner tone="stop" className="mt-3">{errorText}</Banner>}
                <Button type="submit" variant="brand" size="lg" className={styles.submit} loading={busy} disabled={!password}>{t('Entrer', 'Sign in', 'Iniciar sesión')}</Button>
              </form>
            )}

            {step === 'setup' && (
              <form onSubmit={(e) => { e.preventDefault(); createOwner(); }}>
                <h1 className={styles.title}>{t('Créer le compte propriétaire', 'Create the owner account', 'Crear la cuenta del propietario')}</h1>
                <p className={styles.intro}>{t('Vous pourrez inviter vos gérants et employés depuis les réglages de l’équipe.', 'You can invite managers and staff from your team settings.', 'Podrás invitar a gerentes y empleados desde la configuración de tu equipo.')}</p>
                <div className={cn(styles.form, 'space-y-4')}>
                  <Field label={t('Votre nom', 'Your name', 'Tu nombre')}><Input inputSize="lg" className={styles.input} autoFocus autoComplete="name" value={setup.name} onChange={(e) => setSetup({ ...setup, name: e.target.value })} /></Field>
                  <Field label={t('Courriel ou cellulaire', 'Email or cell number', 'Correo electrónico o celular')} hint={t('Pour recevoir vos codes de connexion et les alertes.', 'For your sign-in codes and alerts.', 'Para recibir los códigos de acceso y las alertas.')}><Input inputSize="lg" className={styles.input} autoComplete="email" value={setup.contact} onChange={(e) => setSetup({ ...setup, contact: e.target.value })} /></Field>
                  {needsKey && <Field label={t('Clé de configuration', 'Setup key', 'Clave de configuración')} hint={t('La valeur de DASHBOARD_PASSWORD sur le serveur.', 'The DASHBOARD_PASSWORD value on the server.', 'El valor de DASHBOARD_PASSWORD en el servidor.')}><Input inputSize="lg" className={styles.input} type="password" value={setup.setupKey} onChange={(e) => setSetup({ ...setup, setupKey: e.target.value })} /></Field>}
                </div>
                {errorText && <Banner tone="stop" className="mt-3">{errorText}</Banner>}
                <Button type="submit" variant="brand" size="lg" className={styles.submit} loading={busy} disabled={!setup.name.trim() || setup.contact.trim().length < 5}>{t('Créer et recevoir mon code', 'Create and send my code', 'Crear cuenta y recibir mi código')}<ArrowRight size={17} aria-hidden /></Button>
                {recovery && <button type="button" onClick={() => setStep('recovery')} className={styles.recovery}><KeyRound size={16} aria-hidden />{t('Connexion de secours du propriétaire', 'Owner recovery sign-in', 'Acceso de recuperación del propietario')}</button>}
              </form>
            )}
          </main>

          <footer className={styles.footer}>
            <p className={styles.tablet}>
              <Tablet size={20} aria-hidden />
              <span>{t('Tablette de cuisine ? Un gérant l’enregistre dans Réglages → Tablettes, puis l’équipe y accède avec son NIP.', 'Kitchen tablet? A manager enrols it in Settings → Tablets, then staff use their PIN.', '¿Usas una tableta de cocina? Un gerente la registra en Configuración → Tabletas. Luego el personal accede con su PIN.')}</span>
            </p>
            {legalLinks && (
              <div className={styles.footerLinks}>
                <a href={legalLinks.support.split('#')[0] + legalSection}>{t('Assistance', 'Support', 'Asistencia')}</a>
                <a href={legalLinks.privacy.split('#')[0] + (lang === 'es' ? '#es' : legalSection)}>{t('Confidentialité', 'Privacy', 'Privacidad')}</a>
              </div>
            )}
            <CloverAppBadges apps={cloverApps} lang={lang === 'es' ? 'fr' : lang} variant="compact" />
          </footer>
        </div>
      </div>
    </div>
  );
}

/** Google's "G", as the sign-in branding guidelines draw it. */
function GoogleMark() {
  return (
    <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-white" aria-hidden>
      <svg viewBox="0 0 18 18" className="size-[18px]">
        <path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62z" />
        <path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.33A9 9 0 0 0 9 18z" />
        <path fill="#FBBC05" d="M3.97 10.72A5.41 5.41 0 0 1 3.68 9c0-.6.1-1.18.29-1.72V4.95H.96A9 9 0 0 0 0 9c0 1.45.35 2.83.96 4.05l3.01-2.33z" />
        <path fill="#EA4335" d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58C13.46.9 11.43 0 9 0A9 9 0 0 0 .96 4.95l3.01 2.33C4.68 5.16 6.66 3.58 9 3.58z" />
      </svg>
    </span>
  );
}

/** Six boxes; paste / SMS autofill friendly; submits by itself on the 6th digit. */
function CodeInput({ onDone, busy, error }: { onDone: (code: string) => void; busy: boolean; error: boolean }) {
  const { t } = useI18n();
  const [digits, setDigits] = useState<string[]>(Array(6).fill(''));
  const refs = useRef<Array<HTMLInputElement | null>>([]);
  useEffect(() => { refs.current[0]?.focus(); }, []);
  useEffect(() => { if (error) { setDigits(Array(6).fill('')); refs.current[0]?.focus(); } }, [error]);
  // WebOTP: Android Chrome reads the code from the SMS by itself.
  useEffect(() => {
    const ac = new AbortController();
    const otp = (navigator as unknown as { credentials?: { get: (o: unknown) => Promise<{ code?: string } | null> } }).credentials;
    if ('OTPCredential' in window && otp) otp.get({ otp: { transport: ['sms'] }, signal: ac.signal }).then((c) => { if (c?.code && /^\d{6}$/.test(c.code)) { setDigits(c.code.split('')); onDone(c.code); } }).catch(() => undefined);
    return () => ac.abort();
  }, [onDone]);
  const set = (i: number, v: string) => {
    const clean = v.replace(/\D/g, '');
    if (clean.length > 1) {
      const next = [...digits];
      clean.slice(0, 6 - i).split('').forEach((d, k) => { next[i + k] = d; });
      setDigits(next);
      const code = next.join('');
      if (code.length === 6) onDone(code); else refs.current[Math.min(5, i + clean.length)]?.focus();
      return;
    }
    const next = [...digits];
    next[i] = clean;
    setDigits(next);
    if (clean && i < 5) refs.current[i + 1]?.focus();
    if (next.join('').length === 6) onDone(next.join(''));
  };
  return (
    <div role="group" aria-label={t('Code de vérification', 'Verification code', 'Código de verificación')} aria-describedby="login-code-instructions" aria-busy={busy || undefined} className={styles.code}
      onPaste={(e) => { const s = e.clipboardData.getData('text').replace(/\D/g, ''); if (s.length >= 6) { e.preventDefault(); set(0, s.slice(0, 6)); } }}>
      {digits.map((d, i) => (
        <input key={i} ref={(el) => { refs.current[i] = el; }} value={d} disabled={busy} inputMode="numeric" autoComplete={i === 0 ? 'one-time-code' : 'off'} maxLength={i === 0 ? 6 : 1} aria-label={t(`Chiffre ${i + 1}`, `Digit ${i + 1}`, `Dígito ${i + 1}`)} aria-invalid={error || undefined}
          onChange={(e) => set(i, e.target.value)} onKeyDown={(e) => { if (e.key === 'Backspace' && !digits[i] && i > 0) refs.current[i - 1]?.focus(); }}
          className={cn('num', styles.digit)} data-filled={Boolean(d) || undefined} />
      ))}
    </div>
  );
}
