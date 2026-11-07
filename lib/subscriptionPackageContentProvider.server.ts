import type { DynamicContentValueMap, DynamicContentValueType, DynamicItemContext } from "@/lib/dynamicContent";
import { readActiveSubscriptionPackages } from "@/lib/subscriptions";

const contextValue = <Type extends DynamicContentValueType>(
  type: Type,
  value: DynamicContentValueMap[Type],
) => ({ type, value }) as DynamicItemContext["fields"][string];

const integerQuery = (value: unknown, fallback: number) => {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : fallback;
};

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (character) => ({
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
}[character]!));

/** Active Super Admin-managed packages projected into the shared Builder context contract. */
export async function resolveSubscriptionPackageContexts({ descriptor }: {
  descriptor: { mode: "single" | "collection"; query?: Record<string, unknown> };
}): Promise<DynamicItemContext[]> {
  const packages = await readActiveSubscriptionPackages();
  const query = descriptor.query ?? {};
  const requestedId = typeof query.id === "string" ? query.id : undefined;
  const start = integerQuery(query.start, 0);
  const requestedQuantity = integerQuery(query.quantity, packages.length);
  const quantity = requestedQuantity > 0 ? requestedQuantity : packages.length;
  const matchingPackages = requestedId
    ? packages.filter((item) => item.id === requestedId)
    : packages;

  return (descriptor.mode === "single" ? matchingPackages.slice(0, 1) : matchingPackages.slice(start, start + quantity))
    .map((item) => ({
      id: item.id,
      fields: {
        id: contextValue("identifier", item.id),
        name: contextValue("string", item.name),
        description: contextValue("richText", item.description),
        priceText: contextValue("string", item.priceText),
        type: contextValue("string", item.type),
        features: contextValue("richText", `<ul>${item.features.map((feature) => `<li>${escapeHtml(feature)}</li>`).join("")}</ul>`),
        displayOrder: contextValue("number", item.displayOrder),
        url: contextValue("url", "/register"),
      },
    } satisfies DynamicItemContext));
}
