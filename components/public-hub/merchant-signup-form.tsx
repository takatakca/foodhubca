'use client';

import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import { ArrowRight, CircleCheck } from 'lucide-react';
import { FOOD_HUB_SIGNUP_ENDPOINT } from '@/lib/foodhub/public-merchant-signup';
import type { Lang } from '@/lib/i18n';
import type { LEAD_LIMITS, LeadProvince } from '@/lib/foodhub/restaurant-leads';
import styles from './merchant-signup.module.css';

const copy = {
  fr: {
    requiredFields: 'Les champs marqués d’un astérisque sont obligatoires.',
    setupSection: 'Le restaurant', contactSection: 'Vos coordonnées', needsSection: 'Vos besoins',
    restaurant: 'Nom du restaurant', contact: 'Votre nom', email: 'Courriel professionnel', phone: 'Téléphone',
    city: 'Ville', province: 'Province ou territoire', provincePrompt: 'Sélectionner', optional: 'facultatif',
    platforms: 'Plateformes à connecter', brands: 'Nombre de marques',
    message: 'Autres renseignements',
    messageHint: 'Indiquez, par exemple, le nombre de succursales ou le modèle de votre caisse Clover.',
    privacy: 'Nous utilisons vos renseignements pour donner suite à votre demande.',
    privacyLink: 'Politique de confidentialité',
    submit: 'Envoyer ma demande', pending: 'Envoi en cours…',
    accepted: 'Demande reçue',
    next: 'Notre équipe utilisera les coordonnées fournies pour vérifier les connexions de votre restaurant.',
    prepare: 'Gardez à portée de main la liste de vos comptes de livraison et les noms de vos établissements Clover.',
    done: 'Retour à Food Hub',
    invalidForm: 'Vérifiez les champs indiqués, puis renvoyez votre demande.',
    required: 'Remplissez ce champ.', tooShort: 'Saisissez au moins deux caractères.', tooLong: 'Raccourcissez ce champ.', invalid: 'Vérifiez cette valeur.',
    invalidEmail: 'Saisissez une adresse courriel valide.', invalidPhone: 'Saisissez un numéro de téléphone valide.',
    invalidBrands: 'Saisissez un nombre entier de 1 à 50.',
    rate: 'Trop de tentatives. Attendez quelques minutes avant de réessayer.',
    failed: 'Votre demande n’a pas pu être confirmée. Réessayez dans quelques instants.',
    help: 'Joindre l’assistance',
    enableScripts: 'Activez JavaScript dans votre navigateur pour envoyer ce formulaire.',
  },
  en: {
    requiredFields: 'Fields marked with an asterisk are required.',
    setupSection: 'Restaurant details', contactSection: 'Your contact details', needsSection: 'Your setup needs',
    restaurant: 'Restaurant name', contact: 'Your name', email: 'Business email', phone: 'Phone number',
    city: 'City', province: 'Province or territory', provincePrompt: 'Select one', optional: 'optional',
    platforms: 'Platforms to connect', brands: 'Number of brands',
    message: 'Anything else we should know?',
    messageHint: 'For example, tell us how many locations you have or which Clover register you use.',
    privacy: 'We use your information to follow up on your request.',
    privacyLink: 'Privacy policy',
    submit: 'Send signup request', pending: 'Sending…',
    accepted: 'Request received',
    next: 'Our team will use the contact details you provided to review your restaurant’s connections.',
    prepare: 'Have your delivery account list and Clover location names handy for the review.',
    done: 'Back to Food Hub',
    invalidForm: 'Review the highlighted fields and send your request again.',
    required: 'Complete this field.', tooShort: 'Enter at least two characters.', tooLong: 'Shorten this field.', invalid: 'Check this value.',
    invalidEmail: 'Enter a valid email address.', invalidPhone: 'Enter a valid phone number.',
    invalidBrands: 'Enter a whole number from 1 to 50.',
    rate: 'Too many attempts. Wait a few minutes and try again.',
    failed: 'Your request could not be confirmed. Try again in a moment.',
    help: 'Contact support',
    enableScripts: 'Enable JavaScript in your browser to send this form.',
  },
  es: {
    requiredFields: 'Los campos con asterisco son obligatorios.',
    setupSection: 'Datos del restaurante', contactSection: 'Tus datos de contacto', needsSection: 'Tus necesidades',
    restaurant: 'Nombre del restaurante', contact: 'Tu nombre', email: 'Correo electrónico de trabajo', phone: 'Teléfono',
    city: 'Ciudad', province: 'Provincia o territorio', provincePrompt: 'Selecciona una opción', optional: 'opcional',
    platforms: 'Plataformas que quieres conectar', brands: 'Número de marcas',
    message: 'Información adicional',
    messageHint: 'Por ejemplo, indica cuántos locales tienes o qué modelo de caja Clover utilizas.',
    privacy: 'Usamos tus datos para responder a tu solicitud.',
    privacyLink: 'Política de privacidad',
    submit: 'Enviar mi solicitud', pending: 'Enviando…',
    accepted: 'Solicitud recibida',
    next: 'Nuestro equipo se pondrá en contacto contigo para revisar las conexiones de tu restaurante.',
    prepare: 'Ten a mano la lista de tus cuentas de reparto y los nombres de tus establecimientos en Clover.',
    done: 'Volver a Food Hub (en francés)',
    invalidForm: 'Revisa los campos indicados y vuelve a enviar tu solicitud.',
    required: 'Completa este campo.', tooShort: 'Introduce al menos dos caracteres.', tooLong: 'Acorta este texto.', invalid: 'Revisa este valor.',
    invalidEmail: 'Introduce una dirección de correo electrónico válida.', invalidPhone: 'Introduce un número de teléfono válido.',
    invalidBrands: 'Introduce un número entero del 1 al 50.',
    rate: 'Has hecho demasiados intentos. Espera unos minutos y vuelve a intentarlo.',
    failed: 'No pudimos confirmar tu solicitud. Vuelve a intentarlo en unos instantes.',
    help: 'Contactar con asistencia (en francés)',
    enableScripts: 'Activa JavaScript en tu navegador para enviar este formulario.',
  },
};

const subscribeToHydration = () => () => {};
const clientSnapshot = () => true;
const serverSnapshot = () => false;
const FIELDS = ['restaurant', 'contact', 'email', 'phone', 'city'] as const;
const INPUT_FIELDS = [...FIELDS, 'brands'] as const;
const INPUTS = {
  restaurant: { type: 'text', autoComplete: 'organization', minLength: 2 },
  contact: { type: 'text', autoComplete: 'name', minLength: 2 },
  email: { type: 'email', autoComplete: 'email', minLength: undefined },
  phone: { type: 'tel', autoComplete: 'tel', minLength: undefined },
  city: { type: 'text', autoComplete: 'address-level2', minLength: 2 },
} as const;

const PLATFORMS = { uber: 'Uber Eats', doordash: 'DoorDash', skip: 'SkipTheDishes' } as const;
const PROVINCE_NAMES: Record<LeadProvince, Record<Lang, string>> = {
  AB: { en: 'Alberta', fr: 'Alberta', es: 'Alberta' },
  BC: { en: 'British Columbia', fr: 'Colombie-Britannique', es: 'Columbia Británica' },
  MB: { en: 'Manitoba', fr: 'Manitoba', es: 'Manitoba' },
  NB: { en: 'New Brunswick', fr: 'Nouveau-Brunswick', es: 'Nuevo Brunswick' },
  NL: { en: 'Newfoundland and Labrador', fr: 'Terre-Neuve-et-Labrador', es: 'Terranova y Labrador' },
  NT: { en: 'Northwest Territories', fr: 'Territoires du Nord-Ouest', es: 'Territorios del Noroeste' },
  NS: { en: 'Nova Scotia', fr: 'Nouvelle-Écosse', es: 'Nueva Escocia' },
  NU: { en: 'Nunavut', fr: 'Nunavut', es: 'Nunavut' },
  ON: { en: 'Ontario', fr: 'Ontario', es: 'Ontario' },
  PE: { en: 'Prince Edward Island', fr: 'Île-du-Prince-Édouard', es: 'Isla del Príncipe Eduardo' },
  QC: { en: 'Quebec', fr: 'Québec', es: 'Quebec' },
  SK: { en: 'Saskatchewan', fr: 'Saskatchewan', es: 'Saskatchewan' },
  YT: { en: 'Yukon', fr: 'Yukon', es: 'Yukón' },
};

type Field = (typeof INPUT_FIELDS)[number] | 'province' | 'platforms' | 'message';
type FieldErrors = Partial<Record<Field, string>>;
const VALIDATED_FIELDS: readonly Field[] = [...INPUT_FIELDS, 'province', 'platforms', 'message'];
type Problem = 'invalidForm' | 'failed' | 'rate';

interface Props {
  lang: Lang;
  backPath: string;
  privacyPath: string;
  supportPath: string;
  limits: Pick<typeof LEAD_LIMITS, (typeof FIELDS)[number] | 'message'>;
  provinces: readonly LeadProvince[];
}

function errorMessage(ui: (typeof copy)[Lang], field: Field, error: string) {
  if (error === 'too_short' || (error === 'required' && (field === 'restaurant' || field === 'contact' || field === 'city'))) return ui.tooShort;
  if (error === 'required' || error === 'missing') return ui.required;
  if (error === 'too_long') return ui.tooLong;
  if (field === 'email') return ui.invalidEmail;
  if (field === 'phone') return ui.invalidPhone;
  if (field === 'brands') return ui.invalidBrands;
  return ui.invalid;
}

function newRequestId() {
  if (globalThis.crypto.randomUUID) return globalThis.crypto.randomUUID();
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function MerchantSignupForm({ lang, backPath, privacyPath, supportPath, limits, provinces }: Props) {
  const ui = copy[lang];
  const errorRef = useRef<HTMLDivElement>(null);
  const successRef = useRef<HTMLDivElement>(null);
  const submitting = useRef(false);
  const attempt = useRef<{ application: string; requestId: string } | null>(null);
  const hydrated = useSyncExternalStore(subscribeToHydration, clientSnapshot, serverSnapshot);
  const [pending, setPending] = useState(false);
  const disabled = !hydrated || pending;
  const [accepted, setAccepted] = useState(false);
  const [problem, setProblem] = useState<{ kind: Problem }>();
  const [errors, setErrors] = useState<FieldErrors>({});
  const provinceLabels = provinces
    .map((province) => ({ province, name: PROVINCE_NAMES[province][lang] }))
    .sort((a, b) => a.name.localeCompare(b.name, lang));

  useEffect(() => {
    // The feedback target must be mounted before moving focus.
    if (accepted) {
      attempt.current = null;
      successRef.current?.focus();
    } else if (problem) {
      errorRef.current?.focus();
    }
  }, [accepted, problem]);

  function showProblem(kind: Problem, fieldErrors: FieldErrors = {}) {
    setProblem({ kind });
    setErrors(fieldErrors);
  }

  function clearError(event: FormEvent<HTMLFormElement>) {
    const { target } = event;
    if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement)) return;
    const field = target.name as Field;
    if (errors[field]) setErrors((current) => ({ ...current, [field]: undefined }));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!hydrated || submitting.current) return;
    const form = event.currentTarget;
    if (!form.checkValidity()) {
      const fieldErrors: FieldErrors = {};
      for (const name of INPUT_FIELDS) {
        const input = form.elements.namedItem(name) as HTMLInputElement;
        if (!input.validity.valid) {
          fieldErrors[name] = input.validity.valueMissing ? 'missing' : input.validity.tooShort ? 'too_short' : 'invalid';
        }
      }
      showProblem('invalidForm', fieldErrors);
      return;
    }

    const formData = new FormData(form);
    submitting.current = true;
    setPending(true);
    setProblem(undefined);
    setErrors({});
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 25_000);
    try {
      const payload = {
        ...Object.fromEntries(formData),
        platforms: formData.getAll('platforms'),
        lang,
      };
      const application = JSON.stringify(payload);
      if (attempt.current?.application !== application) {
        attempt.current = { application, requestId: newRequestId() };
      }
      const response = await fetch(FOOD_HUB_SIGNUP_ENDPOINT, {
        method: 'POST',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, requestId: attempt.current.requestId }),
        signal: controller.signal,
      });
      if (response.status === 429) {
        showProblem('rate');
        return;
      }
      const result = await response.json();
      if (response.status === 202 && result?.ok === true) {
        setAccepted(true);
      } else if (response.status === 400 && result?.errors && typeof result.errors === 'object') {
        const fieldErrors: FieldErrors = {};
        for (const name of VALIDATED_FIELDS) {
          if (typeof result.errors[name] === 'string') fieldErrors[name] = result.errors[name];
        }
        showProblem(Object.keys(fieldErrors).length ? 'invalidForm' : 'failed', fieldErrors);
      } else {
        showProblem('failed');
      }
    } catch {
      showProblem('failed');
    } finally {
      window.clearTimeout(timeout);
      submitting.current = false;
      setPending(false);
    }
  }

  function fieldError(field: Field) {
    const error = errors[field];
    return error ? <span id={`signup-${field}-error`} className={styles.fieldError}>{errorMessage(ui, field, error)}</span> : null;
  }

  function accessibility(field: Field) {
    return {
      'aria-invalid': errors[field] ? true : undefined,
      'aria-describedby': [
        field === 'message' ? 'signup-message-hint' : undefined,
        errors[field] ? `signup-${field}-error` : undefined,
      ].filter(Boolean).join(' ') || undefined,
    };
  }

  function input(field: (typeof FIELDS)[number], wide = false) {
    return (
      <label key={field} className={`${styles.field}${wide ? ` ${styles.wide}` : ''}`}>
        <span>{ui[field]} <span aria-hidden="true">*</span></span>
        <input name={field} {...INPUTS[field]} maxLength={limits[field]} required {...accessibility(field)} />
        {fieldError(field)}
      </label>
    );
  }

  if (accepted) {
    return (
      <div role="status" tabIndex={-1} ref={successRef} className={styles.success}>
        <CircleCheck size={38} aria-hidden="true" />
        <h3>{ui.accepted}</h3>
        <p>{ui.next}</p>
        <p>{ui.prepare}</p>
        <a className={styles.submit} href={backPath}>{ui.done}<ArrowRight size={18} aria-hidden="true" /></a>
      </div>
    );
  }

  return (
    // The endpoint accepts JSON only. Keep the server-rendered controls inert until React can submit it.
    <form className={styles.form} aria-labelledby="signup-form-title" aria-busy={pending} method="post" noValidate onSubmit={submit} onChange={clearError}>
      <noscript><p className={styles.problem}>{ui.enableScripts} <a href={supportPath}>{ui.help}</a></p></noscript>
      <p className={styles.requiredNote}>{ui.requiredFields}</p>
      {problem ? (
        <div role="alert" tabIndex={-1} ref={errorRef} className={styles.problem}>
          {ui[problem.kind]} {problem.kind === 'failed' ? <a href={supportPath}>{ui.help}</a> : null}
        </div>
      ) : null}
      <fieldset disabled={disabled} className={styles.group}>
        <legend>{ui.setupSection}</legend>
        <div className={styles.fields}>
          {input('restaurant', true)}
          {input('city')}
          <label className={styles.field}>
            <span>{ui.province} <span className={styles.optional}>({ui.optional})</span></span>
            <select name="province" autoComplete="address-level1" defaultValue="" {...accessibility('province')}>
              <option value="">{ui.provincePrompt}</option>
              {provinceLabels.map(({ province, name }) => <option key={province} value={province}>{name}</option>)}
            </select>
            {fieldError('province')}
          </label>
        </div>
      </fieldset>
      <fieldset disabled={disabled} className={styles.group}>
        <legend>{ui.contactSection}</legend>
        <div className={styles.fields}>
          {input('contact', true)}
          {input('email')}
          {input('phone')}
        </div>
      </fieldset>
      <fieldset disabled={disabled} className={styles.group}>
        <legend>{ui.needsSection} <span className={styles.optional}>({ui.optional})</span></legend>
        <div className={styles.fields}>
          <fieldset className={styles.platforms} {...accessibility('platforms')}>
            <legend>{ui.platforms}</legend>
            <div className={styles.checkboxes}>
              {Object.entries(PLATFORMS).map(([platform, name]) => (
                <label key={platform}><input type="checkbox" name="platforms" value={platform} />{name}</label>
              ))}
            </div>
            {fieldError('platforms')}
          </fieldset>
          <label className={styles.field}>
            <span>{ui.brands}</span>
            <input type="number" name="brands" min="1" max="50" inputMode="numeric" {...accessibility('brands')} />
            {fieldError('brands')}
          </label>
          <label className={`${styles.field} ${styles.wide}`}>
            <span>{ui.message}</span>
            <span className={styles.hint} id="signup-message-hint">{ui.messageHint}</span>
            <textarea name="message" rows={3} maxLength={limits.message} {...accessibility('message')} />
            {fieldError('message')}
          </label>
        </div>
      </fieldset>
      <div className={styles.honeypot} aria-hidden="true">
        <label>Company<input name="company" tabIndex={-1} autoComplete="off" disabled={!hydrated} /></label>
      </div>
      <div className={styles.formEnd}>
        <p className={styles.privacy}>{ui.privacy} <a href={privacyPath}>{ui.privacyLink}</a></p>
        <button className={styles.submit} type="submit" disabled={disabled}>
          {pending ? ui.pending : ui.submit}
          <ArrowRight size={19} aria-hidden="true" />
        </button>
      </div>
    </form>
  );
}
