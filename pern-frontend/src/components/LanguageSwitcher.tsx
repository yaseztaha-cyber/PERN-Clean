import { useI18n, type Locale } from '../lib/i18n';
import { Globe } from 'lucide-react';

/** Language switch (Tidal Ink shell): compact icon button, same i18n contract. */
export default function LanguageSwitcher() {
  const { locale, setLocale } = useI18n();
  const next: Locale = locale === 'en' ? 'ar' : 'en';

  return (
    <button
      type="button"
      onClick={() => setLocale(next)}
      className="icon-btn"
      title={next === 'ar' ? 'التحدث بالعربية' : 'Switch to English'}
      aria-label={next === 'ar' ? 'التحدث بالعربية' : 'Switch to English'}
    >
      <Globe size={17} />
    </button>
  );
}
