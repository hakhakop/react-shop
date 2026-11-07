import type {
  DynamicContentContextDescriptor,
  DynamicItemContext,
} from "@/lib/dynamicContent";
import { resolveWordPressPostContexts } from "@/lib/wordpressDynamicContentProvider.server";
import {
  composeWooCommerceProductDescriptorWithInheritedContext,
  resolveWooCommerceProductContexts,
} from "@/lib/woocommerceDynamicContentProvider.server";
import { resolveWordPressGenericContentContexts } from "@/lib/wordpressGenericContentProvider.server";
import { projectImportedDynamicContentProvider } from "@/lib/importedDynamicContentProvider";
import { resolveWooCommerceTermContexts } from "@/lib/woocommerceTermContentProvider.server";
import type { SaaSWebsite } from "@/lib/websites";
import { resolveWordPressMenuContexts } from "@/lib/wordpressMenuContentProvider.server";
import { resolveGlobalStarterContexts } from "@/lib/globalStarterContentProvider.server";
import { resolveSubscriptionPackageContexts } from "@/lib/subscriptionPackageContentProvider.server";
import { DYNAMIC_CONTENT_SOURCE_CAPABILITIES } from "@/lib/dynamicContentCapabilities";

export type DynamicContentProviderInput = {
  website?: SaaSWebsite | null;
  descriptor: DynamicContentContextDescriptor;
};

export type DynamicContentProvider = (
  input: DynamicContentProviderInput,
) => Promise<DynamicItemContext[]>;

const providers: Readonly<Record<string, DynamicContentProvider>> = {
  "wordpress/menu-item": resolveWordPressMenuContexts,
  "wordpress/post": resolveWordPressPostContexts,
  "wordpress/content": resolveWordPressGenericContentContexts,
  "woocommerce/product": resolveWooCommerceProductContexts,
  "woocommerce/product-category": resolveWooCommerceTermContexts,
  "woocommerce/product-tag": resolveWooCommerceTermContexts,
  "webpages/global-starter": resolveGlobalStarterContexts,
  "webpages/subscription-package": resolveSubscriptionPackageContexts,
};

/** Provider-owned composition at the shared template inheritance boundary. */
export function composeDynamicContentDescriptorWithInheritedContext(
  descriptor: DynamicContentContextDescriptor,
  inheritedContext: DynamicItemContext | undefined,
) {
  return composeWooCommerceProductDescriptorWithInheritedContext(descriptor, inheritedContext);
}

/** Server/data-layer orchestration. Presentation components must not call providers. */
export async function resolveDynamicContentContexts(
  input: DynamicContentProviderInput,
): Promise<DynamicItemContext[]> {
  const descriptor = projectImportedDynamicContentProvider(input.descriptor);
  const platformOnlyCapability = DYNAMIC_CONTENT_SOURCE_CAPABILITIES.find((capability) =>
    capability.scope === "platform" &&
    capability.provider === descriptor.provider &&
    capability.source === descriptor.source,
  );
  if (platformOnlyCapability && input.website) {
    throw new Error(`${platformOnlyCapability.label} Dynamic Content is available only in the root WebPages Builder.`);
  }
  const providerKey = `${descriptor.provider}/${descriptor.source}`;
  const provider = providers[providerKey];
  if (!provider) {
    const providerExists = Object.keys(providers).some((key) =>
      key.startsWith(`${descriptor.provider}/`),
    );
    throw new Error(
      providerExists
        ? descriptor.provider === "wordpress"
          ? `Unsupported WordPress Dynamic Content source: ${descriptor.source}.`
          : `Unsupported Dynamic Content source: ${providerKey}.`
        : `Unsupported Dynamic Content provider: ${descriptor.provider}.`,
    );
  }
  return provider({ ...input, descriptor });
}
