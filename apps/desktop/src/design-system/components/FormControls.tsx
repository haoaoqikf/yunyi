// Native Select and Input shape follows shadcn; keep browser validation and fieldset behavior.
import type { ComponentPropsWithRef, ReactNode } from "react";
import "./form-controls.css";

type Tone = "surface" | "soft" | "canvas";
type SelectProps = ComponentPropsWithRef<"select"> & { tone?: Tone; compact?: boolean };
type NumberProps = Omit<ComponentPropsWithRef<"input">, "type"> & { tone?: Tone };
type CheckProps = Omit<ComponentPropsWithRef<"input">, "type" | "className" | "children"> & {
  children: ReactNode;
};

/** Keep native form validation, fieldset disabling, selection and keyboard interaction. */
export function Select({ className, tone = "surface", compact = false, ...props }: SelectProps) {
  return <select data-slot="native-select" {...props} className={["ds-native-field", className].filter(Boolean).join(" ")}
    data-tone={tone} data-compact={compact || undefined} />;
}

export function NumberInput({ className, tone = "surface", ...props }: NumberProps) {
  return <input data-slot="input" {...props} type="number" className={["ds-native-field", className].filter(Boolean).join(" ")}
    data-tone={tone} />;
}

/** The whole named row is a click target; no custom checkbox accessibility state. */
export function CheckField({ children, ...props }: CheckProps) {
  return <label className="ds-check-field">
    <input data-slot="native-checkbox" {...props} className="ds-checkbox" type="checkbox" />
    <span>{children}</span>
  </label>;
}

export function TextInput({className,tone="surface",...props}: ComponentPropsWithRef<"input"> & {tone?: Tone}) {
  return <input data-slot="input" {...props} className={["ds-native-field",className].filter(Boolean).join(" ")} data-tone={tone}/>;
}
export function TextArea({className,...props}: ComponentPropsWithRef<"textarea">) {
  return <textarea data-slot="textarea" {...props} className={["ds-native-field",className].filter(Boolean).join(" ")} />;
}
