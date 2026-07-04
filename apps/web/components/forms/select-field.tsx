"use client";

import { useCallback, type ReactNode } from "react";

import { SimpleSelect } from "@workspace/ui/components/select";
import { FormBase, type FormFieldProps } from "./form-base";
import { useFieldContext } from "./hooks";

type SelectOption = {
  value: string;
  label: ReactNode;
};

type FormSelectFieldProps = FormFieldProps & {
  options: SelectOption[];
  placeholder?: string;
};

export function FormSelectField({
  options,
  placeholder,
  ...props
}: FormSelectFieldProps) {
  const field = useFieldContext();
  const isInvalid = field.state.meta.isTouched && !field.state.meta.isValid;

  const setSingleValue = useCallback(
    (val: string) => field.handleChange(val),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [field.handleChange],
  );

  return (
    <FormBase {...props}>
      <SimpleSelect
        id={field.name}
        aria-invalid={isInvalid}
        className="w-full"
        value={(field.state.value as string) || null}
        onValueChange={setSingleValue}
        options={options}
        placeholder={placeholder}
      />
    </FormBase>
  );
}
