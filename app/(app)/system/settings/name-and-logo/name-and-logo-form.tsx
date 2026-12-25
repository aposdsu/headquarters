"use client";

import { Mail, PanelLeft, Smartphone, type LucideIcon } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { useAskBeforeLeaving } from "@/components/ask-before-leaving";
import {
  COLOR,
  COLOR_ERROR,
  ColorField,
  LogoField,
  useLogo,
} from "@/components/logo-and-color-fields";
import { LogoMark } from "@/components/logo-mark";
import { startsAfresh } from "@/components/starts-afresh";
import { Field, fieldClass } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";
import { useRefusedField } from "@/components/use-refused-field";
import { appNameError, markLetter } from "@/lib/app-name";
import { markColors, onChapterColor } from "@/lib/chapter-color";
import { focusField } from "@/lib/focus-field";
import { cn, within15s } from "@/lib/utils";
import { FormButtons } from "../../../(shell)/members/form-buttons";
import { saveNameAndLogoSettings, startNameAndLogoUpload } from "../actions";

// Name and logo: the app's name, logo and color, with a preview of how they
// look in the menu, as an app icon and in a browser tab, in light and dark,
// before anything is saved.

type Fields = { appName: string; color: string };
type Errors = Partial<Record<keyof Fields | "logo", string>>;

function check({ appName, color }: Fields): Errors {
  const errors: Errors = {};
  const name = appNameError(appName);
  if (name) errors.appName = name;
  if (!COLOR.test(color.trim())) errors.color = COLOR_ERROR;
  return errors;
}

export const NameAndLogoForm = startsAfresh(OpenNameAndLogoForm);

function OpenNameAndLogoForm({
  saved,
  logoUrl,
}: {
  saved: Fields;
  logoUrl: string | null;
}) {
  const [fields, setFields] = useState(saved);
  const [errors, setErrors] = useState<Errors>({});
  const [checked, setChecked] = useState(false);
  const [saving, setSaving] = useState(false);
  const logo = useLogo(logoUrl, startNameAndLogoUpload);
  const focusRefused = useRefusedField();
  const typed = {
    appName: fields.appName.trim(),
    color: fields.color.trim(),
    logo: logo.saving().logoFileId,
  };
  const leaving = useAskBeforeLeaving({
    typed,
    showsSaved: true,
    saving,
    loss: "Your changes to the name and logo won't be saved.",
  });

  const set = (key: keyof Fields) => (value: string) => {
    const next = { ...fields, [key]: value };
    setFields(next);
    // Fields already shown as wrong are checked again as they change.
    if (checked) setErrors((e) => ({ ...check(next), logo: e.logo }));
  };

  const color = COLOR.test(fields.color.trim())
    ? fields.color.trim()
    : saved.color;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving || logo.uploading) return;
    const found = check(fields);
    setChecked(true);
    setErrors(found);
    const first = (["appName", "color"] as const).find((k) => found[k]);
    if (first) {
      focusField(first);
      return;
    }
    setSaving(true);
    try {
      const result = await within15s(
        saveNameAndLogoSettings({
          appName: typed.appName,
          color: typed.color,
          ...logo.saving(),
        }),
      );
      if (result.ok) {
        leaving.saved({ ...typed, logo: undefined });
        logo.reset();
        setChecked(false);
        toast.success("Saved. The menu and browser tab show it now.");
      } else if (result.error === "invalid-input") {
        const f = result.fieldErrors;
        setErrors({
          appName: f.appName?.[0],
          color: f.color?.[0],
          logo: f.fileId?.[0],
        });
        focusRefused(
          ...[
            f.appName && "appName",
            f.color && "color",
            f.fileId && "logo",
          ].filter((id) => id !== undefined),
        );
      } else {
        throw new Error(result.error);
      }
    } catch {
      toast.error("Couldn't save. Try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="pb-24 lg:pb-0">
      {leaving.question}
      <div className="flex flex-col gap-4">
        <Field
          id="appName"
          label="App name"
          hint="What members call the app. It shows in the menu, on the sign-in page, in every email and in the browser tab."
          error={errors.appName}
        >
          {(props) => (
            <input
              {...props}
              value={fields.appName}
              onChange={(e) => set("appName")(e.target.value)}
              autoComplete="off"
              className={fieldClass(errors.appName)}
            />
          )}
        </Field>

        <LogoField
          logo={logo}
          name={fields.appName}
          color={color}
          hint="A square PNG with a transparent background, at least 512 × 512 pixels. Without one, the app shows the first letter of its name on the color below."
          status={(has) =>
            has ? "Your chapter's logo" : "Using the letter mark"
          }
          error={errors.logo}
          onChoose={() => setErrors((e) => ({ ...e, logo: undefined }))}
        />

        <ColorField
          label="Color"
          hint="Behind the logo or letter, on the app icon and on the installed app's opening screen."
          value={fields.color}
          shown={color}
          error={errors.color}
          onChange={set("color")}
        />

        <section aria-labelledby="name-and-logo-preview">
          <h3 id="name-and-logo-preview" className="font-semibold">
            Preview, before you save
          </h3>
          <div className="mt-2 grid gap-3 md:grid-cols-2">
            {(["light", "dark"] as const).map((theme) => (
              <PreviewTile
                key={theme}
                theme={theme}
                name={fields.appName.trim()}
                color={color}
                logoUrl={logo.previewUrl}
              />
            ))}
          </div>
        </section>
      </div>

      <section
        aria-labelledby="name-and-logo-when"
        className="mt-6 overflow-hidden rounded-md border border-border-default"
      >
        <h3
          id="name-and-logo-when"
          className="border-b border-border-default bg-canvas-subtle px-4 py-3 font-semibold"
        >
          When members see it
        </h3>
        <ul>
          <WhenRow
            icon={PanelLeft}
            title="Menu, sign-in page and browser tab"
            when="At once, the next time a page opens."
          />
          <WhenRow
            icon={Mail}
            title="Emails"
            when="From the next email sent."
          />
          <WhenRow
            icon={Smartphone}
            title="Installed app's icon"
            when="When the phone next checks, usually within a day. Some phones only after the app is added again."
          />
        </ul>
      </section>
      <p className={cn("mt-4 text-fg-muted", TYPE.small)}>
        Admins can change these too, in the chapter&apos;s Settings › General.
        It&apos;s the same name and logo.
      </p>

      <FormButtons
        submit={logo.uploading ? "Uploading…" : "Save changes"}
        busyLabel="Saving…"
        busy={saving}
        disabled={logo.uploading}
        onCancel={() => leaving.go("/system/settings")}
      />
    </form>
  );
}

/** How the name and mark look in one theme: the menu, an app icon and a browser tab. */
function PreviewTile({
  theme,
  name,
  color,
  logoUrl,
}: {
  theme: "light" | "dark";
  name: string;
  color: string;
  logoUrl: string | null;
}) {
  const shown = name || "App";
  return (
    <div
      className={cn(
        "rounded-md border border-border-default bg-canvas p-3 text-fg-default",
        theme === "light" ? "theme-light" : "theme-dark",
      )}
      style={markColors(color)}
    >
      <p className={cn("mb-2 text-fg-muted", TYPE.small)}>
        {theme === "light" ? "Light" : "Dark"}
      </p>
      <div className="flex items-center gap-2 rounded-md bg-canvas-subtle p-2 font-semibold">
        <LogoMark className="size-7" name={name} logoUrl={logoUrl} />
        <span className="min-w-0 truncate">{shown}</span>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <span
          aria-hidden
          className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-[14px] shadow-[inset_0_0_0_1px_var(--logo-outline)]"
          style={{ background: logoUrl ? "#FFFFFF" : color }}
        >
          {logoUrl ? (
            // A preview of a file that isn't saved yet, so not next/image.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logoUrl} alt="" className="size-14 object-contain" />
          ) : (
            <span
              className="text-[2.125rem] leading-none font-semibold"
              style={{ color: onChapterColor(color) }}
            >
              {markLetter(name)}
            </span>
          )}
        </span>
        <span className={TYPE.small}>
          <span className="block">App icon</span>
          <span className="block text-fg-muted">
            {shown.length <= 12 ? shown : "App"}
          </span>
        </span>
        <span className="ml-auto flex max-w-[150px] items-center gap-1.5 overflow-hidden rounded-t-lg border border-border-default px-2.5 py-1 whitespace-nowrap">
          <LogoMark className="size-4" name={name} logoUrl={logoUrl} />
          <span className={cn("truncate", TYPE.small)}>{shown}</span>
        </span>
      </div>
    </div>
  );
}

function WhenRow({
  icon: Icon,
  title,
  when,
}: {
  icon: LucideIcon;
  title: string;
  when: string;
}) {
  return (
    <li className="flex gap-3 border-border-muted px-4 py-3 not-first:border-t">
      <Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-fg-muted" />
      <span className="min-w-0">
        <span className={cn("block", TYPE.itemTitle)}>{title}</span>
        <span className={cn("block text-fg-muted", TYPE.small)}>{when}</span>
      </span>
    </li>
  );
}
