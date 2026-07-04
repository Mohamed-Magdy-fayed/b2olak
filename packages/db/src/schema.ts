/**
 * Barrel export of all Drizzle schemas.
 * Domains land with their phases (docs/08-file-structure.md):
 * - catalog/, system/ → Phase 4
 * - orders/          → Phase 6
 */

export * from "./schemas/auth/users";
export * from "./schemas/auth/user-credentials";
export * from "./schemas/auth/user-tokens";
export * from "./schemas/auth/user-oauth-accounts";
export * from "./schemas/auth/user-passkeys";
export * from "./schemas/auth/user-devices";
export * from "./schemas/geo/cities";
export * from "./schemas/geo/districts";
export * from "./schemas/geo/areas";
export * from "./schemas/marketing/waitlist-signups";
export * from "./schemas/drivers/driver-profiles";
export * from "./schemas/drivers/driver-ledger-entries";
export * from "./schemas/catalog/categories";
export * from "./schemas/catalog/units";
export * from "./schemas/catalog/items";
export * from "./schemas/catalog/item-units";
export * from "./schemas/catalog/item-aliases";
export * from "./schemas/catalog/item-merge-suggestions";
export * from "./schemas/catalog/item-price-stats";
export * from "./schemas/system/system-settings";
export * from "./schemas/system/provider-config";
export * from "./schemas/system/price-sync-runs";
export * from "./schemas/orders/enums";
export * from "./schemas/orders/addresses";
export * from "./schemas/orders/orders";
export * from "./schemas/orders/order-items";
export * from "./schemas/orders/order-status-events";
export * from "./schemas/orders/order-messages";
export * from "./schemas/wallet/customer-wallet-entries";
export * from "./schemas/recipes/recipes";
export * from "./schemas/recipes/recipe-ingredients";
export * from "./schemas/recipes/recipe-messages";
export * from "./schemas/billing/enums";
export * from "./schemas/billing/user-subscriptions";
export * from "./schemas/billing/recipe-credit-entries";
export * from "./schemas/billing/payment-transactions";
