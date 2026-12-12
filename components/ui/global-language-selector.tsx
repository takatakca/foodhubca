'use client';

import { useI18n } from '@/lib/i18n/client';
import { isLang } from '@/lib/i18n';
import { isMerchantSignupPath, PUBLIC_MERCHANT_SIGNUP_PATHS } from '@/lib/foodhub/public-merchant-signup';

export function GlobalLanguageSelector() {
  const { lang, setLang, t } = useI18n();
  return (
    <div className="global-language-selector flex" style={{ position: 'sticky', top: 0, zIndex: 40, justifyContent: 'flex-end', padding: '4px 12px', background: '#060D1F', color: '#fff' }}>
      <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span>{t('Langue', 'Language', 'Idioma')}</span>
        <select value={lang} onChange={e => {
          const next = e.target.value;
          if (!isLang(next)) return;
          setLang(next);
          if (isMerchantSignupPath(window.location.pathname)) window.location.assign(PUBLIC_MERCHANT_SIGNUP_PATHS[next]);
        }} style={{ minHeight: 44, background: '#060D1F', color: '#fff', border: '1px solid #aab5c8', borderRadius: 4, padding: '4px 8px' }}>
          <option value="fr" lang="fr">FR — Français</option>
          <option value="en" lang="en">EN — English</option>
          <option value="es" lang="es">ES — Español</option>
        </select>
      </label>
    </div>
  );
}
