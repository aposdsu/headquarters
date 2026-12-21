# Chapter settings

- Chapter settings: the chapter has one Google Workspace domain, name and color, and every spec shares them. A test that needs them to stay put holds `holdChapterSettings(testInfo, "shared")` from `acceptance/chapter-settings-helpers.ts`; one that changes or clears the domain, or saves Settings › Chapter › General, holds it `"exclusive"`, puts them back (`keepGeneralSettings`) and goes in an `.alone.spec.ts` file.
