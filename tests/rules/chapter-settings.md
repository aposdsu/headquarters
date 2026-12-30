# Chapter settings

- Chapter settings: the chapter has one Google Workspace domain, name and color, and every spec shares them. A test that needs them to stay put holds `holdChapterSettings(testInfo, "shared")` from `acceptance/chapter-settings-helpers.ts`; one that changes or clears the domain, or saves Settings › Chapter › General, holds it `"exclusive"`, puts them back (`keepGeneralSettings`) and goes in an `.alone.spec.ts` file.
- Logo: the chapter color is behind an uploaded logo wherever it is behind the letter mark, so a test of it uploads a transparent PNG with a painted middle and reads both the clear space (the color) and the middle (the logo); a blank logo would pass with the logo missing.
