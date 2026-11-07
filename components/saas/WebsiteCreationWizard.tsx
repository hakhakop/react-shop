"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Check,
  CircleAlert,
  Clock3,
  Image as ImageIcon,
  RotateCcw,
  Sparkles,
} from "lucide-react";
import { useTranslation } from "@/components/i18n/LanguageProvider";

type WebsiteCreationResult =
  | { ok: true; websiteId: string; websiteSlug: string; redirectTo: string }
  | { ok: false; error: string };

type Starter = {
  id: string;
  name: string;
  description: string;
  preview: { tone: string; rows: readonly number[] };
};

type GenerationPhase = "form" | "creating" | "created" | "error";

const initialResult: WebsiteCreationResult | null = null;

export default function WebsiteCreationWizard({
  action,
  creationRequestId,
  selectedStarter,
  blankTypeChoice,
  error,
}: {
  action: (data: FormData) => Promise<WebsiteCreationResult>;
  creationRequestId: string;
  selectedStarter: Starter;
  blankTypeChoice: boolean;
  error?: string;
}) {
  const router = useRouter();
  const { t } = useTranslation();
  const formRef = useRef<HTMLFormElement>(null);
  const submittedRef = useRef(false);
  const redirectTimerRef = useRef<number | null>(null);
  const [phase, setPhase] = useState<GenerationPhase>("form");
  const [hasSubmitted, setHasSubmitted] = useState(false);
  const [result, formAction, isPending] = useActionState(
    async (_previous: WebsiteCreationResult | null, formData: FormData) =>
      action(formData),
    initialResult,
  );

  useEffect(() => {
    if (!result) return;
    if (!result.ok) {
      submittedRef.current = false;
      setHasSubmitted(false);
      setPhase("error");
      return;
    }

    setPhase("created");
    redirectTimerRef.current = window.setTimeout(() => {
      router.replace(result.redirectTo);
    }, 1100);

    return () => {
      if (redirectTimerRef.current !== null) {
        window.clearTimeout(redirectTimerRef.current);
        redirectTimerRef.current = null;
      }
    };
  }, [result, router]);

  useEffect(
    () => () => {
      if (redirectTimerRef.current !== null) {
        window.clearTimeout(redirectTimerRef.current);
      }
    },
    [],
  );

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    if (submittedRef.current || isPending) {
      event.preventDefault();
      return;
    }
    submittedRef.current = true;
    setHasSubmitted(true);
    setPhase("creating");
  }

  function retryCreation() {
    if (submittedRef.current || isPending) return;
    formRef.current?.requestSubmit();
  }

  const showGeneration = phase !== "form";

  return (
    <div className="saas-create-wizard-stage">
      <form
        ref={formRef}
        action={formAction}
        className="saas-create-wizard"
        onSubmit={handleSubmit}
        hidden={showGeneration}
        aria-hidden={showGeneration}
      >
        <input type="hidden" name="creationRequestId" value={creationRequestId} />
        <input type="hidden" name="starterId" value={selectedStarter.id} />
        <header className="saas-create-wizard-head">
          <div>
            <span>{t("wizard.newWebsite")}</span>
            <h1>{t("wizard.heading")}</h1>
            <p>{t("wizard.description")}</p>
          </div>
        </header>

        {error && <p className="saas-auth-error">{error}</p>}

        <section className="saas-wizard-panel">
          <div className="saas-wizard-title">
            <span>{t("wizard.basics")}</span>
            <h2>{selectedStarter.name}</h2>
            <p>{selectedStarter.description}</p>
          </div>

          <div className="saas-wizard-fields">
            <label className="saas-auth-field">
              <span>{t("wizard.websiteName")}</span>
              <input name="name" autoFocus required maxLength={100} placeholder="Acme Studio" />
            </label>
            <label className="saas-auth-field">
              <span>{t("wizard.companyName")}</span>
              <input name="companyName" maxLength={120} autoComplete="organization" />
            </label>

            {blankTypeChoice && (
              <label className="saas-auth-field saas-field-wide">
                <span>{t("wizard.blankType")}</span>
                <select name="websiteType" defaultValue="business">
                  <option value="business">{t("wizard.businessType")}</option>
                  <option value="e-commerce">{t("wizard.ecommerceType")}</option>
                </select>
                <small>{t("wizard.blankTypeDescription")}</small>
              </label>
            )}
          </div>

          <details className="saas-create-more-details">
            <summary>{t("wizard.moreDetails")}</summary>
            <div className="saas-wizard-fields">
              <label className="saas-auth-field">
                <span>{t("wizard.contactPerson")}</span>
                <input name="personName" maxLength={80} autoComplete="name" />
              </label>
              <label className="saas-auth-field">
                <span><ImageIcon size={13} /> {t("wizard.logo")}</span>
                <input type="file" name="logo" accept="image/*" />
              </label>
              <label className="saas-auth-field saas-field-wide">
                <span>{t("wizard.shortDescription")}</span>
                <textarea name="description" rows={3} maxLength={240} placeholder={t("wizard.shortDescriptionPlaceholder")} />
              </label>
              <label className="saas-auth-field">
                <span>{t("wizard.optionalPhone")}</span>
                <input name="phone" autoComplete="tel" />
              </label>
              <label className="saas-auth-field">
                <span>{t("wizard.optionalEmail")}</span>
                <input name="contactEmail" type="email" autoComplete="email" />
              </label>
              <label className="saas-auth-field saas-field-wide">
                <span>{t("wizard.optionalSocialLinks")}</span>
                <input name="socialLinks" placeholder={t("wizard.socialPlaceholder")} />
              </label>
            </div>
          </details>
        </section>

        <footer className="saas-wizard-actions">
          <span>{t("wizard.brandDescription")}</span>
          <button type="submit" className="saas-auth-submit" disabled={isPending || hasSubmitted}>
            {t("wizard.createWebsite")} <Sparkles size={16} />
          </button>
        </footer>
      </form>

      {showGeneration && (
        <section className={`saas-generation-screen is-${phase}`} aria-live="polite" aria-busy={phase === "creating"}>
          <span className="saas-generation-orbit">
            {phase === "error" ? <CircleAlert size={30} /> : phase === "created" ? <Check size={32} /> : <Clock3 size={30} />}
          </span>
          <p>{t("wizard.aiSetup")}</p>
          <h1>
            {phase === "created"
              ? t("wizard.preparingTitle")
              : phase === "error"
                ? t("wizard.errorTitle")
                : t("wizard.creatingTitle")}
          </h1>
          <p>
            {phase === "error" && result && !result.ok
              ? result.error
              : phase === "created"
                ? t("wizard.preparingDescription")
                : t("wizard.creatingDescription")}
          </p>
          <div className="saas-generation-progress" role="progressbar" aria-label={t("wizard.creatingTitle")} />
          {phase === "error" ? (
            <button type="button" className="saas-auth-submit saas-generation-retry" onClick={retryCreation} disabled={isPending}>
              <RotateCcw size={16} /> {t("wizard.retry")}
            </button>
          ) : (
            <ul>
              <li><Check size={15} /> {t("wizard.brandFoundation")}</li>
              <li><Check size={15} /> {t("wizard.responsiveLayouts")}</li>
              <li><Clock3 size={15} /> {t("wizard.preparingTitle")}</li>
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
