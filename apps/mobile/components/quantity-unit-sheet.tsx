import { AppBottomSheet } from "@/components/ui/bottom-sheet";
import type { CatalogItemForCart } from "@/lib/cart-store";
import { useTranslation } from "@/lib/i18n";
import { itemDisplayName } from "./item-utils";
import { QuantityUnitPicker } from "./quantity-unit-picker";

type Props = {
  item: CatalogItemForCart;
  visible: boolean;
  onClose: () => void;
  /** Preselect this unit + qty (edit mode); otherwise the item default. */
  initialUnitId?: string;
  initialQty?: number;
  /** Seed the per-item note (edit mode) so it survives a re-open. */
  initialNote?: string;
  /**
   * When provided, called instead of writing to the global cart — lets a
   * caller (e.g. order editing) drive the picker without touching `useCart`.
   */
  onConfirm?: (unitId: string, qty: number, note: string) => void;
  /** When provided, renders a destructive "remove from order" footer action. */
  onRemove?: () => void;
  /** Confirm-button wording — "order" when `onConfirm` targets an order line, not the cart. */
  target?: "cart" | "order";
};

/**
 * Bottom-sheet quantity + unit picker — the single entry point for putting an
 * item in the cart (or, via `onConfirm`, updating an existing order line).
 * Thin `AppBottomSheet` wrapper around `QuantityUnitPicker`, which owns all
 * the field state and the footer.
 */
export function QuantityUnitSheet({
  item,
  visible,
  onClose,
  initialUnitId,
  initialQty,
  initialNote,
  onConfirm,
  onRemove,
  target,
}: Props) {
  const { t, locale } = useTranslation();

  return (
    <AppBottomSheet
      visible={visible}
      onClose={onClose}
      title={itemDisplayName(item, locale)}
      subtitle={t("shop.pickerTitle")}
      footer={null}
    >
      <QuantityUnitPicker
        item={item}
        initialUnitId={initialUnitId}
        initialQty={initialQty}
        initialNote={initialNote}
        onConfirm={onConfirm}
        onRemove={onRemove}
        onClose={onClose}
        target={target}
      />
    </AppBottomSheet>
  );
}
