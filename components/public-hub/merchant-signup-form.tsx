'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowRight, CircleCheck } from 'lucide-react';
import { FOOD_HUB_SIGNUP_SOURCE } from '@/lib/foodhub/public-merchant-signup';
import type { Lang } from '@/lib/foodhub/pricing';
import type { LEAD_LIMITS, LeadProvince } from '@/lib/foodhub/restaurant-leads';
import styles from './merchant-signup.module.css';

const copy = {
  fr: {
    requiredFields: 'Les champs marqués d’un astérisque sont obligatoires.',
    restaurant: 'Nom du restaurant', contact: 'Votre nom', email: 'Courriel professionnel', phone: 'Téléphone',
    city: 'Ville', province: 'Province ou territoire', provincePrompt: 'Sélectionner', optional: 'facultatif',
    platforms: 'Quelles plateformes de livraison utilisez-vous?',
    message: 'Détails sur votre configuration',
    messageHint: 'Vous pouvez préciser le nombre de succursales ou le modèle de votre caisse Clover.',
    privacy: 'Nous utilisons vos renseignements pour donner suite à votre demande.',
    privacyLink: 'Politique de confidentialité',
    submit: 'Envoyer ma demande', pending: 'Envoi en cours…',
    accepted: 'Demande reçue',
    next: 'Notre équipe vous contactera pour examiner votre configuration et les prochaines étapes.',
    done: 'De retour à Food Hub',
    invalidForm: 'Vérifiez les champs indiqués, puis renvoyez votre demande.',
    required: 'Remplissez ce champ.', tooLong: 'Raccourcissez ce champ.', invalid: 'Vérifiez cette valeur.',
    invalidEmail: 'Saisissez une adresse courriel valide.', invalidPhone: 'Saisissez un numéro de téléphone valide.',
    rate: 'Trop de tentatives. Attendez quelques minutes avant de réessayer.',
    failed: 'Votre demande n’a pas pu être confirmée. Réessayez dans quelques instants.',
    help: 'Joindre l’assistance',
    enableScripts: 'Activez JavaScript dans votre navigateur pour envoyer ce formulaire.',
  },
  en: {
    requiredFields: 'Fields marked with an asterisk are required.',
    restaurant: 'Restaurant name', contact: 'Your name', email: 'Business email', phone: 'Phone number',
    city: 'City', province: 'Province or territory', provincePrompt: 'Select one', optional: 'optional',
    platforms: 'Which delivery platforms do you use?',
    message: 'Details about your setup',
    messageHint: 'You can include the number of locations or your Clover POS model.',
    privacy: 'We use your information to follow up on your request.',
    privacyLink: 'Privacy policy',
    submit: 'Send signup request', pending: 'Sending…',
    accepted: 'Request received',
    next: 'Our team will contact you to review your setup and walk you through the next steps.',
    done: 'Back to Food Hub',
    invalidForm: 'Review the highlighted fields and send your request again.',
    required: 'Complete this field.', tooLong: 'Shorten this field.', invalid: 'Check this value.',
    invalidEmail: 'Enter a valid email address.', invalidPhone: 'Enter a valid phone number.',
    rate: 'Too many attempts. Wait a few minutes and try again.',
    failed: 'Your request could not be confirmed. Try again in a moment.',
    help: 'Contact support',
    enableScripts: 'Enable JavaScript in your browser to send this form.',
  },
};

const LEAD_ENDPOINT = '/api/public/restaurant-leads';
const FIELDS = ['restaurant', 'contact', 'email', 'phone', 'city'] as const;
const INPUTS = {
  restaurant: { type: 'text', autoComplete: 'organization', minLength: 2 },
  contact: { type: 'text', autoComplete: 'name', minLength: 2 },
  email: { type: 'email', autoComplete: 'email', minLength: undefined },
  phone: { type: 'tel', autoComplete: 'tel', minLength: undefined },
  city: { type: 'text', autoComplete: 'address-level2', minLength: 2 },
} as const;

const PLATFORMS = { uber: 'Uber Eats', doordash: 'DoorDash', skip: 'SkipTheDishes' } as const;
const PROVINCE_NAMES: Record<LeadProvince, [en: string, fr: string]> = {
  AB: ['Alberta', 'Alberta'],
  BC: ['British Columbia', 'Colombie-Britannique'],
  MB: ['Manitoba', 'Manitoba'],
  NB: ['New Brunswick', 'Nouveau-Brunswick'],
  NL: ['Newfoundland and Labrador', 'Terre-Neuve-et-Labrador'],
  NT: ['Northwest Territories', 'Territoires du Nord-Ouest'],
  NS: ['Nova Scotia', 'Nouvelle-Écosse'],
  NU: ['Nunavut', 'Nunavut'],
  ON: ['Ontario', 'Ontario'],
  PE: ['Prince Edward Island', 'Île-du-Prince-Édouard'],
  QC: ['Quebec', 'Québec'],
  SK: ['Saskatchewan', 'Saskatchewan'],
  YT: ['Yukon', 'Yukon'],
};

type Field = (typeof FIELDS)[number] | 'province' | 'platforms' | 'message';
type FieldErrors = Partial<Record<Field, string>>;
const VALIDATED_FIELDS: readonly Field[] = [...FIELDS, 'province', 'platforms', 'message'];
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
  if (error === 'required') return ui.required;
  if (error === 'too_long') return ui.tooLong;
  if (field === 'email') return ui.invalidEmail;
  if (field === 'phone') return ui.invalidPhone;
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
  const [pending, setPending] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [problem, setProblem] = useState<{ kind: Problem }>();
  const [errors, setErrors] = useState<FieldErrors>({});
  const provinceLabels = provinces
    .map((province) => ({ province, name: PROVINCE_NAMES[province][lang === 'fr' ? 1 : 0] }))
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
    if (submitting.current) return;
    const form = event.currentTarget;
    if (!form.checkValidity()) {
      const fieldErrors: FieldErrors = {};
      for (const name of FIELDS) {
        const input = form.elements.namedItem(name) as HTMLInputElement;
        if (!input.validity.valid) {
          fieldErrors[name] = input.validity.valueMissing || input.validity.tooShort ? 'required' : 'invalid';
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
    try {
      const payload = {
        ...Object.fromEntries(formData),
        platforms: formData.getAll('platforms'),
        lang,
        source: FOOD_HUB_SIGNUP_SOURCE,
      };
      const application = JSON.stringify(payload);
      if (attempt.current?.application !== application) {
        attempt.current = { application, requestId: newRequestId() };
      }
      const response = await fetch(LEAD_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, requestId: attempt.current.requestId }),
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

  if (accepted) {
    return (
      <div role="status" tabIndex={-1} ref={successRef} className={styles.success}>
        <CircleCheck size={32} aria-hidden="true" />
        <h3>{ui.accepted}</h3>
        <p>{ui.next}</p>
        <a href={backPath}>{ui.done}</a>
      </div>
    );
  }

  return (
    <form className={styles.form} aria-labelledby="signup-form-title" aria-busy={pending} method="post" action={LEAD_ENDPOINT} noValidate onSubmit={submit} onChange={clearError}>
      <noscript><p className={styles.problem}>{ui.enableScripts} <a href={supportPath}>{ui.help}</a></p></noscript>
      <p className={styles.requiredNote}>{ui.requiredFields}</p>
      {problem ? (
        <div role="alert" tabIndex={-1} ref={errorRef} className={styles.problem}>
          {ui[problem.kind]} {problem.kind === 'failed' ? <a href={supportPath}>{ui.help}</a> : null}
        </div>
      ) : null}
      <fieldset disabled={pending} className={styles.fields}>
        {FIELDS.map((field) => (
          <label key={field} className={styles.field}>
            <span>{ui[field]} <span aria-hidden="true">*</span></span>
            <input name={field} {...INPUTS[field]} maxLength={limits[field]} required {...accessibility(field)} />
            {fieldError(field)}
          </label>
        ))}
        <label className={styles.field}>
          <span>{ui.province} <span className={styles.optional}>({ui.optional})</span></span>
          <select name="province" autoComplete="address-level1" defaultValue="" {...accessibility('province')}>
            <option value="">{ui.provincePrompt}</option>
            {provinceLabels.map(({ province, name }) => <option key={province} value={province}>{name}</option>)}
          </select>
          {fieldError('province')}
        </label>
        <fieldset className={styles.platforms} {...accessibility('platforms')}>
          <legend>{ui.platforms} <span className={styles.optional}>({ui.optional})</span></legend>
          <div className={styles.checkboxes}>
            {Object.entries(PLATFORMS).map(([platform, name]) => (
              <label key={platform}><input type="checkbox" name="platforms" value={platform} />{name}</label>
            ))}
          </div>
          {fieldError('platforms')}
        </fieldset>
        <label className={`${styles.field} ${styles.wide}`}>
          <span>{ui.message} <span className={styles.optional}>({ui.optional})</span></span>
          <span className={styles.hint} id="signup-message-hint">{ui.messageHint}</span>
          <textarea name="message" rows={3} maxLength={limits.message} {...accessibility('message')} />
          {fieldError('message')}
        </label>
        <div className={styles.honeypot} aria-hidden="true">
          <label>Company<input name="company" tabIndex={-1} autoComplete="off" /></label>
        </div>
      </fieldset>
      <p className={styles.privacy}>{ui.privacy} <a href={privacyPath}>{ui.privacyLink}</a></p>
      <button className={styles.submit} type="submit" disabled={pending}>
        {pending ? ui.pending : ui.submit}
        <ArrowRight size={19} aria-hidden="true" />
      </button>
    </form>
  );
}
