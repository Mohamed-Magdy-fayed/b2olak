"use client";

import type { ColumnDef } from "@tanstack/react-table";
import type { Row } from "@tanstack/react-table";
import { CheckIcon, MoreHorizontalIcon, SparklesIcon } from "lucide-react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";

import { Badge } from "@workspace/ui/components/badge";
import { Button } from "@workspace/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@workspace/ui/components/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@workspace/ui/components/dropdown-menu";
import { Field, FieldLabel } from "@workspace/ui/components/field";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@workspace/ui/components/input-group";
import { Label } from "@workspace/ui/components/label";
import { useTranslation } from "@workspace/i18n/react";

import { ImageUpload } from "@/features/admin/image-upload";
import { useAppForm } from "@/components/forms/hooks";
import { FormBase } from "@/components/forms/form-base";
import { useTRPC } from "@/lib/trpc/client";
import {
  DataTableColumnHeader,
  createEntityActionsColumn,
  createSelectColumn,
} from "@/features/core/data-table";

export type UnitOption = {
  id: string;
  code: string;
  nameEn: string;
  nameAr: string;
};

type ItemUnitLink = {
  unitId: string;
  isDefault: boolean;
  sortOrder: number;
  unit: { id: string; code: string; nameEn: string; nameAr: string };
};

export type ItemRow = {
  id: string;
  nameEn: string | null;
  nameAr: string | null;
  categoryId: string;
  itemUnits: ItemUnitLink[];
  status: "approved" | "pending_review" | "merged";
  source: "seed" | "customer" | "admin";
  imageUrl: string | null;
  createdAt: Date;
  category: { id: string; nameEn: string; nameAr: string };
  aiSuggestedCategoryId: string | null;
  aiSuggestedUnitId: string | null;
};

export type ItemFormState = {
  id?: string;
  categoryId: string;
  nameEn: string;
  nameAr: string;
  unitIds: string[];
  defaultUnitId: string;
  imageUrl: string | null;
  aiSuggestedCategoryId?: string | null;
  aiSuggestedUnitId?: string | null;
};

type Translate = ReturnType<typeof useTranslation>["t"];

/** Order an item's links by sortOrder and return the default-first unit names. */
export function itemUnitNames(item: ItemRow, locale: string): string[] {
  return [...item.itemUnits]
    .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.sortOrder - b.sortOrder)
    .map((iu) => (locale === "ar" ? iu.unit.nameAr : iu.unit.nameEn));
}

/**
 * Multi-select of units + a default picker. Toggling a unit adds/removes it;
 * the default is highlighted and always one of the selected units.
 */
export function UnitsPicker({
  units,
  unitIds,
  defaultUnitId,
  onChange,
  locale,
  t,
  aiSuggestedUnitId,
}: {
  units: UnitOption[];
  unitIds: string[];
  defaultUnitId: string;
  onChange: (unitIds: string[], defaultUnitId: string) => void;
  locale: string;
  t: Translate;
  aiSuggestedUnitId?: string | null;
}) {
  const toggle = (id: string) => {
    const has = unitIds.includes(id);
    const next = has ? unitIds.filter((u) => u !== id) : [...unitIds, id];
    let def = defaultUnitId;
    if (has && def === id) def = next[0] ?? "";
    if (!has && !def) def = id;
    onChange(next, def);
  };

  return (
    <div className="flex flex-col gap-2">
      <Label>{String(t("admin.items.units"))}</Label>
      <div className="flex flex-col gap-1">
        {units.map((u) => {
          const selected = unitIds.includes(u.id);
          const isDefault = u.id === defaultUnitId;
          const name = locale === "ar" ? u.nameAr : u.nameEn;
          return (
            <div
              key={u.id}
              className="flex items-center justify-between gap-2 rounded-md border px-2 py-1.5"
            >
              <button
                type="button"
                onClick={() => toggle(u.id)}
                className="flex items-center gap-2 text-sm"
              >
                <span
                  className={
                    selected
                      ? "flex size-4 items-center justify-center rounded border border-primary bg-primary text-primary-foreground"
                      : "flex size-4 items-center justify-center rounded border border-input"
                  }
                >
                  {selected ? <CheckIcon className="size-3" /> : null}
                </span>
                <span className="flex items-center gap-1">
                  {name}
                  {u.id === aiSuggestedUnitId ? (
                    <span title={String(t("admin.common.aiSuggested"))}>
                      <SparklesIcon className="size-3 text-primary" />
                    </span>
                  ) : null}
                </span>
              </button>
              {selected ? (
                isDefault ? (
                  <Badge variant="success">
                    {String(t("admin.items.defaultUnit"))}
                  </Badge>
                ) : (
                  <button
                    type="button"
                    onClick={() => onChange(unitIds, u.id)}
                    className="text-xs text-muted-foreground underline-offset-2 hover:underline"
                  >
                    {String(t("admin.items.setDefault"))}
                  </button>
                )
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export type ItemFormValues = Omit<
  ItemFormState,
  "id" | "aiSuggestedCategoryId" | "aiSuggestedUnitId"
>;

/**
 * Shared add/edit item form, built on the design-system `useAppForm`.
 * Used by both the create dialog (items-table) and the row edit dialog.
 */
export function ItemFormBody({
  title,
  initial,
  categories,
  units,
  locale,
  onClose,
  onSubmit,
  isSubmitting,
  aiSuggestedCategoryId,
  aiSuggestedUnitId,
}: {
  title: string;
  initial: ItemFormValues;
  categories: { id: string; nameEn: string; nameAr: string }[];
  units: UnitOption[];
  locale: string;
  onClose: () => void;
  onSubmit: (values: ItemFormValues) => void;
  isSubmitting: boolean;
  /** AI's category/unit suggestion for this item (dedup pipeline) — null for a
   * not-yet-created item, badged next to the matching option when present. */
  aiSuggestedCategoryId?: string | null;
  aiSuggestedUnitId?: string | null;
}) {
  const { t } = useTranslation();
  const trpc = useTRPC();
  const generateName = useMutation(
    trpc.admin.review.generateName.mutationOptions({
      onError: () => toast.error(String(t("admin.common.generateNameFailed"))),
    }),
  );

  const categoryOptions = categories.map((c) => ({
    value: c.id,
    label:
      c.id === aiSuggestedCategoryId ? (
        <span className="flex items-center gap-1">
          {locale === "ar" ? c.nameAr : c.nameEn}
          <span title={String(t("admin.common.aiSuggested"))}>
            <SparklesIcon className="size-3 text-primary" />
          </span>
        </span>
      ) : (
        locale === "ar" ? c.nameAr : c.nameEn
      ),
  }));

  const form = useAppForm({
    defaultValues: {
      categoryId: initial.categoryId,
      nameEn: initial.nameEn,
      nameAr: initial.nameAr,
      unitIds: initial.unitIds,
      defaultUnitId: initial.defaultUnitId,
      imageUrl: initial.imageUrl,
    },
    onSubmit: ({ value }) => {
      if (!value.categoryId || value.unitIds.length === 0) return;
      onSubmit(value);
    },
  });

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
      </DialogHeader>
      <div className="flex flex-col gap-4 py-2">
        <form.AppField name="nameAr">
          {(field) => (
            <FormBase label={String(t("admin.items.nameAr"))}>
              <InputGroup>
                <InputGroupInput
                  id={field.name}
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={(e) => field.handleChange(e.target.value)}
                />
                <form.Subscribe
                  selector={(s) => ({
                    nameEn: s.values.nameEn,
                    categoryId: s.values.categoryId,
                  })}
                >
                  {({ nameEn, categoryId }) =>
                    !field.state.value && nameEn ? (
                      <InputGroupAddon align="inline-end">
                        <InputGroupButton
                          disabled={generateName.isPending}
                          title={String(t("admin.common.generateName"))}
                          aria-label={String(t("admin.common.generateName"))}
                          onClick={() =>
                            generateName.mutate(
                              {
                                knownName: nameEn,
                                knownLocale: "en",
                                categoryNameEn: categories.find(
                                  (c) => c.id === categoryId,
                                )?.nameEn,
                              },
                              {
                                onSuccess: (data) =>
                                  field.handleChange(data.name),
                              },
                            )
                          }
                        >
                          <SparklesIcon />
                        </InputGroupButton>
                      </InputGroupAddon>
                    ) : null
                  }
                </form.Subscribe>
              </InputGroup>
            </FormBase>
          )}
        </form.AppField>
        <form.AppField name="nameEn">
          {(field) => (
            <FormBase label={String(t("admin.items.nameEn"))}>
              <InputGroup>
                <InputGroupInput
                  id={field.name}
                  className="text-start"
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={(e) => field.handleChange(e.target.value)}
                />
                <form.Subscribe
                  selector={(s) => ({
                    nameAr: s.values.nameAr,
                    categoryId: s.values.categoryId,
                  })}
                >
                  {({ nameAr, categoryId }) =>
                    !field.state.value && nameAr ? (
                      <InputGroupAddon align="inline-end">
                        <InputGroupButton
                          disabled={generateName.isPending}
                          title={String(t("admin.common.generateName"))}
                          aria-label={String(t("admin.common.generateName"))}
                          onClick={() =>
                            generateName.mutate(
                              {
                                knownName: nameAr,
                                knownLocale: "ar",
                                categoryNameEn: categories.find(
                                  (c) => c.id === categoryId,
                                )?.nameEn,
                              },
                              {
                                onSuccess: (data) =>
                                  field.handleChange(data.name),
                              },
                            )
                          }
                        >
                          <SparklesIcon />
                        </InputGroupButton>
                      </InputGroupAddon>
                    ) : null
                  }
                </form.Subscribe>
              </InputGroup>
            </FormBase>
          )}
        </form.AppField>
        <form.AppField name="categoryId">
          {(field) => (
            <field.SelectField
              label={String(t("admin.items.category"))}
              options={categoryOptions}
            />
          )}
        </form.AppField>
        <form.Subscribe
          selector={(s) => ({
            unitIds: s.values.unitIds,
            defaultUnitId: s.values.defaultUnitId,
          })}
        >
          {({ unitIds, defaultUnitId }) => (
            <UnitsPicker
              units={units}
              unitIds={unitIds}
              defaultUnitId={defaultUnitId}
              onChange={(nextUnitIds, nextDefaultUnitId) => {
                form.setFieldValue("unitIds", nextUnitIds);
                form.setFieldValue("defaultUnitId", nextDefaultUnitId);
              }}
              locale={locale}
              t={t}
              aiSuggestedUnitId={aiSuggestedUnitId}
            />
          )}
        </form.Subscribe>
        <form.AppField name="imageUrl">
          {(field) => (
            <Field>
              <FieldLabel>{String(t("admin.common.image"))}</FieldLabel>
              <ImageUpload
                value={field.state.value}
                folder="items"
                onChange={(url) => field.handleChange(url)}
              />
            </Field>
          )}
        </form.AppField>
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          {String(t("common.cancel"))}
        </Button>
        <form.Subscribe selector={(s) => s.values.unitIds.length > 0}>
          {(hasUnits) => (
            <Button type="submit" disabled={isSubmitting || !hasUnits}>
              {String(t("common.save"))}
            </Button>
          )}
        </form.Subscribe>
      </DialogFooter>
    </form>
  );
}

type BuildColumnsArgs = {
  t: Translate;
  locale: string;
  categoryOptions: { label: string; value: string }[];
  categories: { id: string; nameEn: string; nameAr: string }[];
  units: UnitOption[];
  unitOptions: { label: string; value: string }[];
  editForm: ItemFormState | null;
  setEditForm: (form: ItemFormState | null) => void;
  onFormSubmit: (values: ItemFormValues) => void;
  isSubmitting: boolean;
  onDelete: (id: string) => void;
};

function ItemRowActions({
  row,
  t,
  locale,
  categories,
  units,
  editForm,
  setEditForm,
  onFormSubmit,
  isSubmitting,
  onDelete,
}: { row: Row<ItemRow> } & Omit<
  BuildColumnsArgs,
  "categoryOptions" | "unitOptions"
>) {
  const item = row.original;
  const isThisFormOpen = editForm?.id === item.id;

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button variant="ghost" size="icon" className="size-8">
              <MoreHorizontalIcon className="size-4" />
              <span className="sr-only">{String(t("admin.common.actions"))}</span>
            </Button>
          }
        />
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            onClick={() => {
              const links = [...item.itemUnits].sort(
                (a, b) => a.sortOrder - b.sortOrder,
              );
              setEditForm({
                id: item.id,
                categoryId: item.categoryId,
                nameEn: item.nameEn ?? "",
                nameAr: item.nameAr ?? "",
                unitIds: links.map((l) => l.unitId),
                defaultUnitId:
                  links.find((l) => l.isDefault)?.unitId ??
                  links[0]?.unitId ??
                  "",
                imageUrl: item.imageUrl,
                aiSuggestedCategoryId: item.aiSuggestedCategoryId,
                aiSuggestedUnitId: item.aiSuggestedUnitId,
              });
            }}
          >
            {String(t("admin.common.edit"))}
          </DropdownMenuItem>
          <DropdownMenuItem
            className="text-destructive"
            onClick={() => {
              if (window.confirm(String(t("admin.common.confirmDelete")))) {
                onDelete(item.id);
              }
            }}
          >
            {String(t("admin.common.delete"))}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog
        open={isThisFormOpen}
        onOpenChange={(open) => !open && setEditForm(null)}
      >
        <DialogContent>
          {editForm && isThisFormOpen ? (
            <ItemFormBody
              key={editForm.id}
              title={String(t("admin.items.editTitle"))}
              initial={editForm}
              categories={categories}
              units={units}
              locale={locale}
              onClose={() => setEditForm(null)}
              onSubmit={onFormSubmit}
              isSubmitting={isSubmitting}
              aiSuggestedCategoryId={editForm.aiSuggestedCategoryId}
              aiSuggestedUnitId={editForm.aiSuggestedUnitId}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}

export function buildItemColumns(args: BuildColumnsArgs): ColumnDef<ItemRow>[] {
  const {
    t,
    locale,
    categoryOptions,
    categories,
    units,
    unitOptions,
    editForm,
    setEditForm,
    onFormSubmit,
    isSubmitting,
    onDelete,
  } = args;

  const dateFmt = new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en", {
    dateStyle: "medium",
  });

  return [
    createSelectColumn<ItemRow>(),

    {
      id: "image",
      enableSorting: false,
      enableHiding: true,
      size: 56,
      meta: { label: String(t("admin.common.image")) },
      header: () => (
        <span className="text-xs font-medium text-muted-foreground">
          {String(t("admin.common.image"))}
        </span>
      ),
      cell: ({ row }) =>
        row.original.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={row.original.imageUrl}
            alt=""
            className="size-8 rounded object-cover"
          />
        ) : (
          <div className="size-8 rounded bg-muted" />
        ),
    },

    {
      id: "nameAr",
      accessorKey: "nameAr",
      enableSorting: true,
      enableHiding: true,
      meta: { label: String(t("admin.items.nameAr")) },
      header: ({ column }) => (
        <DataTableColumnHeader
          column={column}
          title={String(t("admin.items.nameAr"))}
        />
      ),
      cell: ({ row }) => (
        <span className="font-medium">{row.original.nameAr ?? "—"}</span>
      ),
    },

    {
      id: "nameEn",
      accessorKey: "nameEn",
      enableSorting: true,
      enableHiding: true,
      meta: { label: String(t("admin.items.nameEn")) },
      header: ({ column }) => (
        <DataTableColumnHeader
          column={column}
          title={String(t("admin.items.nameEn"))}
        />
      ),
      cell: ({ row }) => row.original.nameEn ?? "—",
    },

    {
      id: "category",
      enableSorting: false,
      enableHiding: true,
      meta: {
        label: String(t("admin.items.category")),
        filterVariant: "multiSelect" as const,
        options: categoryOptions,
      },
      header: () => (
        <span className="text-xs font-medium text-muted-foreground">
          {String(t("admin.items.category"))}
        </span>
      ),
      cell: ({ row }) => (
        <span className="text-muted-foreground">
          {locale === "ar"
            ? row.original.category.nameAr
            : row.original.category.nameEn}
        </span>
      ),
    },

    {
      id: "unit",
      enableSorting: false,
      enableHiding: true,
      meta: {
        label: String(t("admin.items.unit")),
        filterVariant: "multiSelect" as const,
        options: unitOptions,
      },
      header: () => (
        <span className="text-xs font-medium text-muted-foreground">
          {String(t("admin.items.unit"))}
        </span>
      ),
      cell: ({ row }) => {
        const names = itemUnitNames(row.original, locale);
        if (names.length === 0) return "—";
        return (
          <div className="flex flex-wrap gap-1">
            {names.map((name, i) => (
              <Badge key={name} variant={i === 0 ? "success" : "secondary"}>
                {name}
              </Badge>
            ))}
          </div>
        );
      },
    },

    {
      id: "status",
      accessorKey: "status",
      enableSorting: true,
      enableHiding: true,
      meta: {
        label: String(t("admin.items.status")),
        filterVariant: "multiSelect" as const,
        options: [
          {
            label: String(t("admin.items.statusApproved")),
            value: "approved",
          },
          {
            label: String(t("admin.items.statusPending")),
            value: "pending_review",
          },
          {
            label: String(t("admin.items.statusMerged")),
            value: "merged",
          },
        ],
      },
      header: ({ column }) => (
        <DataTableColumnHeader
          column={column}
          title={String(t("admin.items.status"))}
        />
      ),
      cell: ({ row }) => {
        const s = row.original.status;
        return (
          <Badge
            variant={
              s === "approved"
                ? "success"
                : s === "pending_review"
                  ? "warning"
                  : "secondary"
            }
          >
            {s === "approved"
              ? String(t("admin.items.statusApproved"))
              : s === "pending_review"
                ? String(t("admin.items.statusPending"))
                : String(t("admin.items.statusMerged"))}
          </Badge>
        );
      },
    },

    {
      id: "source",
      accessorKey: "source",
      enableSorting: false,
      enableHiding: true,
      meta: {
        label: String(t("admin.items.source")),
        filterVariant: "multiSelect" as const,
        options: [
          { label: "seed", value: "seed" },
          { label: "customer", value: "customer" },
          { label: "admin", value: "admin" },
        ],
      },
      header: () => (
        <span className="text-xs font-medium text-muted-foreground">
          {String(t("admin.items.source"))}
        </span>
      ),
      cell: ({ row }) => row.original.source,
    },

    {
      id: "createdAt",
      accessorKey: "createdAt",
      enableSorting: true,
      enableHiding: true,
      meta: {
        label: String(t("admin.common.created")),
        filterVariant: "dateRange" as const,
      },
      header: ({ column }) => (
        <DataTableColumnHeader
          column={column}
          title={String(t("admin.common.created"))}
        />
      ),
      cell: ({ row }) => dateFmt.format(new Date(row.original.createdAt)),
    },

    createEntityActionsColumn<ItemRow>({
      t,
      cell: ({ row }) => (
        <ItemRowActions
          row={row}
          t={t}
          locale={locale}
          categories={categories}
          units={units}
          editForm={editForm}
          setEditForm={setEditForm}
          onFormSubmit={onFormSubmit}
          isSubmitting={isSubmitting}
          onDelete={onDelete}
        />
      ),
    }),
  ];
}
