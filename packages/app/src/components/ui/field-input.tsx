import { useId } from "react";

import { Field, FieldDescription, FieldLabel } from "./field";
import { Input } from "./input";
import { Textarea } from "./textarea";

interface FieldInputProps extends React.ComponentProps<"input"> {
  label: React.ReactNode;
  description?: React.ReactNode;
  labelClassName?: string;
  fieldClassName?: string;
}

function FieldInput({ label, description, labelClassName, fieldClassName, ...inputProps }: FieldInputProps) {
  const labelId = useId();

  return (
    <Field className={fieldClassName}>
      <FieldLabel id={labelId} className={labelClassName}>
        {label}
      </FieldLabel>
      <Input aria-labelledby={labelId} {...inputProps} />
      {description && <FieldDescription>{description}</FieldDescription>}
    </Field>
  );
}

interface FieldTextareaProps extends React.ComponentProps<"textarea"> {
  label: React.ReactNode;
  description?: React.ReactNode;
  labelClassName?: string;
  fieldClassName?: string;
}

function FieldTextarea({ label, description, labelClassName, fieldClassName, ...textareaProps }: FieldTextareaProps) {
  const labelId = useId();

  return (
    <Field className={fieldClassName}>
      <FieldLabel id={labelId} className={labelClassName}>
        {label}
      </FieldLabel>
      <Textarea aria-labelledby={labelId} {...textareaProps} />
      {description && <FieldDescription>{description}</FieldDescription>}
    </Field>
  );
}

export { FieldInput, FieldTextarea };
