'use client';

import { locale, type Lang } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/client';
import { PUBLIC_MERCHANT_SIGNUP_PATHS } from '@/lib/foodhub/public-merchant-signup';
import styles from './merchant-signup.module.css';

const labels = { fr: 'Français', en: 'English', es: 'Español' };

export function SignupLanguageLinks({ lang }: { lang: Lang }) {
  const { setLang } = useI18n();
  return (
    <div className={styles.languages}>
      {(['fr', 'en', 'es'] as const).filter(other => other !== lang).map(other => (
        <a key={other} className={styles.language} href={PUBLIC_MERCHANT_SIGNUP_PATHS[other]}
          hrefLang={locale(other)} lang={locale(other)} onClick={event => {
            if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) setLang(other);
          }}>{labels[other]}</a>
      ))}
    </div>
  );
}
