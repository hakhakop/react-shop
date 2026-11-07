"use client";

import type { CSSProperties } from "react";
import { useTranslation } from "@/components/i18n/LanguageProvider";
import { isLocale, localeLabels } from "@/lib/i18n";

export default function LanguageSwitcher({
  label,
  className = "saas-language-switcher",
  style,
  showHeaderIcon = false,
}: {
  label?: string;
  className?: string;
  style?: CSSProperties;
  showHeaderIcon?: boolean;
} = {}) {
  const { locale, setLocale, t } = useTranslation();
  const accessibleLabel = label ?? t("language.label");
  return (
    <label className={className} style={style}>
      {showHeaderIcon && <span aria-hidden="true">文</span>}
      <span className="sr-only">{accessibleLabel}</span>
      <select
        aria-label={accessibleLabel}
        onChange={(event) => {
          const nextLocale = event.target.value;
          if (isLocale(nextLocale)) setLocale(nextLocale);
        }}
        value={locale}
      >
        <option value="en">{localeLabels.en}</option>
        <option value="hy">{localeLabels.hy}</option>
        <option value="ru">{localeLabels.ru}</option>
      </select>
    </label>
  );
}
