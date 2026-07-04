"use client";

import { useState } from "react";
import { SparklesIcon } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { useTranslation } from "@workspace/i18n/react";
import { Button } from "@workspace/ui/components/button";
import { H1 } from "@workspace/ui/components/typography";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card";
import { SimpleSelect } from "@workspace/ui/components/select";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@workspace/ui/components/input-group";

import { useTRPC } from "@/lib/trpc/client";

export default function AdminReviewPage() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const { t, locale } = useTranslation();

  const queueOptions = trpc.admin.review.queue.queryOptions();
  const { data: queue } = useQuery(queueOptions);

  const { data: categoriesData } = useQuery(
    trpc.admin.catalog.categories.list.queryOptions(),
  );
  const categories = categoriesData ?? [];

  const { data: unitsData } = useQuery(trpc.admin.units.list.queryOptions());
  const units = unitsData ?? [];

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: queueOptions.queryKey });

  const merge = useMutation(
    trpc.admin.review.merge.mutationOptions({ onSuccess: () => void invalidate() }),
  );
  const approve = useMutation(
    trpc.admin.review.approve.mutationOptions({
      onSuccess: () => void invalidate(),
    }),
  );
  const generateName = useMutation(
    trpc.admin.review.generateName.mutationOptions({
      onError: () => toast.error(String(t("admin.common.generateNameFailed"))),
    }),
  );

  // Per-item category/unit override, keyed by item id — lets the admin
  // correct a customer's wrong category or UOM pick before approving as new.
  const [categoryOverrides, setCategoryOverrides] = useState<
    Record<string, string>
  >({});
  const [unitOverrides, setUnitOverrides] = useState<Record<string, string>>(
    {},
  );
  const [nameEnOverrides, setNameEnOverrides] = useState<
    Record<string, string>
  >({});
  const [nameArOverrides, setNameArOverrides] = useState<
    Record<string, string>
  >({});

  return (
    <div className="flex flex-col gap-4">
      <H1>{t("admin.review.title")}</H1>

      {queue?.length === 0 ? (
        <p className="text-muted-foreground py-12 text-center">
          {t("admin.review.empty")}
        </p>
      ) : null}

      {(queue ?? []).map((item) => {
        const selectedCategoryId = categoryOverrides[item.id] ?? item.categoryId;
        const defaultUnitId =
          item.itemUnits.find((u) => u.isDefault)?.unitId ??
          item.itemUnits[0]?.unitId ??
          "";
        const selectedUnitId = unitOverrides[item.id] ?? defaultUnitId;
        const nameEn = nameEnOverrides[item.id] ?? item.nameEn ?? "";
        const nameAr = nameArOverrides[item.id] ?? item.nameAr ?? "";
        const categoryLabel = (c: { id: string; nameAr: string; nameEn: string }) => (
          <span className="flex items-center gap-1">
            {locale === "ar" ? c.nameAr : c.nameEn}
            {c.id === item.aiSuggestedCategoryId ? (
              <SparklesIcon className="size-3 text-primary" />
            ) : null}
          </span>
        );
        const unitLabel = (u: { id: string; nameAr: string; nameEn: string }) => (
          <span className="flex items-center gap-1">
            {locale === "ar" ? u.nameAr : u.nameEn}
            {u.id === item.aiSuggestedUnitId ? (
              <SparklesIcon className="size-3 text-primary" />
            ) : null}
          </span>
        );
        return (
        <Card key={item.id}>
          <CardHeader className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <InputGroup className="h-8 w-48">
                <InputGroupInput
                  value={nameAr}
                  placeholder={t("admin.review.nameArPlaceholder")}
                  onChange={(e) =>
                    setNameArOverrides((prev) => ({
                      ...prev,
                      [item.id]: e.target.value,
                    }))
                  }
                />
                {!nameAr && nameEn ? (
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
                            categoryNameEn: item.category?.nameEn,
                          },
                          {
                            onSuccess: (data) =>
                              setNameArOverrides((prev) => ({
                                ...prev,
                                [item.id]: data.name,
                              })),
                          },
                        )
                      }
                    >
                      <SparklesIcon />
                    </InputGroupButton>
                  </InputGroupAddon>
                ) : null}
              </InputGroup>
              <InputGroup className="h-8 w-48">
                <InputGroupInput
                  value={nameEn}
                  placeholder={t("admin.review.nameEnPlaceholder")}
                  onChange={(e) =>
                    setNameEnOverrides((prev) => ({
                      ...prev,
                      [item.id]: e.target.value,
                    }))
                  }
                />
                {!nameEn && nameAr ? (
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
                            categoryNameEn: item.category?.nameEn,
                          },
                          {
                            onSuccess: (data) =>
                              setNameEnOverrides((prev) => ({
                                ...prev,
                                [item.id]: data.name,
                              })),
                          },
                        )
                      }
                    >
                      <SparklesIcon />
                    </InputGroupButton>
                  </InputGroupAddon>
                ) : null}
              </InputGroup>
            </div>
            <CardTitle className="flex flex-wrap items-center gap-3">
              <span className="flex items-center gap-1">
                <SimpleSelect
                  className="h-7 w-auto gap-1 px-2 py-0 text-xs"
                  value={selectedCategoryId}
                  onValueChange={(v) =>
                    setCategoryOverrides((prev) => ({ ...prev, [item.id]: v }))
                  }
                  options={categories.map((c) => ({
                    value: c.id,
                    label: categoryLabel(c),
                  }))}
                />
                {item.aiSuggestedCategoryId &&
                item.aiSuggestedCategoryId !== selectedCategoryId ? (
                  <span
                    className="ms-1"
                    title={String(t("admin.common.aiSuggested"))}
                  >
                    <SparklesIcon className="size-3.5 text-primary" />
                  </span>
                ) : null}
              </span>
              <span className="flex items-center gap-1">
                <SimpleSelect
                  className="h-7 w-auto gap-1 px-2 py-0 text-xs"
                  value={selectedUnitId || null}
                  onValueChange={(v) =>
                    setUnitOverrides((prev) => ({ ...prev, [item.id]: v }))
                  }
                  options={units.map((u) => ({
                    value: u.id,
                    label: unitLabel(u),
                  }))}
                />
                {item.aiSuggestedUnitId &&
                item.aiSuggestedUnitId !== selectedUnitId ? (
                  <span
                    className="ms-1"
                    title={String(t("admin.common.aiSuggested"))}
                  >
                    <SparklesIcon className="size-3.5 text-primary" />
                  </span>
                ) : null}
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {item.suggestions.length > 0 ? (
              <div className="flex flex-col gap-2">
                {item.suggestions.map((suggestion) => (
                  <Card
                    key={suggestion.id}
                    className="flex-row items-center justify-between gap-3 rounded-md p-3"
                  >
                    <div className="flex flex-col">
                      <span className="font-medium">
                        {suggestion.candidate.nameAr ?? "—"} /{" "}
                        {suggestion.candidate.nameEn ?? "—"}
                      </span>
                      <span className="text-muted-foreground text-xs">
                        {t("admin.review.similarity", {
                          score: suggestion.similarityScore,
                        })}
                        {suggestion.aiVerdict
                          ? ` • ${t("admin.review.aiVerdict", { verdict: suggestion.aiVerdict })}`
                          : ""}
                      </span>
                      {suggestion.aiCanonicalEn || suggestion.aiCanonicalAr ? (
                        <span className="text-muted-foreground text-xs">
                          {t("admin.review.aiNames", {
                            en: suggestion.aiCanonicalEn ?? "—",
                            ar: suggestion.aiCanonicalAr ?? "—",
                          })}
                        </span>
                      ) : null}
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={merge.isPending}
                      onClick={() =>
                        merge.mutate({
                          itemId: item.id,
                          intoItemId: suggestion.candidateItemId,
                        })
                      }
                    >
                      {t("admin.review.mergeInto")}
                    </Button>
                  </Card>
                ))}
              </div>
            ) : null}
            <div>
              <Button
                size="sm"
                disabled={approve.isPending}
                onClick={() =>
                  approve.mutate({
                    itemId: item.id,
                    categoryId:
                      selectedCategoryId !== item.categoryId
                        ? selectedCategoryId
                        : undefined,
                    unitId:
                      selectedUnitId && selectedUnitId !== defaultUnitId
                        ? selectedUnitId
                        : undefined,
                    nameEn: nameEn !== (item.nameEn ?? "") ? nameEn : undefined,
                    nameAr: nameAr !== (item.nameAr ?? "") ? nameAr : undefined,
                  })
                }
              >
                {t("admin.review.approveAsNew")}
              </Button>
            </div>
          </CardContent>
        </Card>
        );
      })}
    </div>
  );
}
