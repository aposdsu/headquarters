import { describe, expect, it } from "vitest";
import { fitColumns } from "@/lib/events-columns";

const both = { filters: 296, summary: 296 };

describe("fitColumns", () => {
  it("gives the wanted widths where they fit, or before the row is measured", () => {
    expect(fitColumns({ room: 1400, ...both })).toMatchObject({
      filters: 296,
      summary: 296,
    });
    expect(fitColumns({ room: null, ...both })).toMatchObject({
      filters: 296,
      summary: 296,
    });
  });

  it("shrinks both evenly, never under 240", () => {
    const fit = fitColumns({ room: 1200, filters: 360, summary: 360 });
    expect(fit.filters).toBe(296);
    expect(fit.summary).toBe(296);
    const tight = fitColumns({ room: 1088, filters: 360, summary: 240 });
    expect(tight.filters).toBe(240);
    expect(tight.summary).toBe(240);
  });

  it("drops the right column first, then the filters", () => {
    const fit = fitColumns({ room: 1050, ...both });
    expect(fit.summary).toBeNull();
    expect(fit.summaryGaveWay).toBe(true);
    expect(fit.filters).toBe(296);
    const small = fitColumns({ room: 800, ...both });
    expect(small.filters).toBeNull();
    expect(small.filtersGaveWay).toBe(true);
  });

  it("leaves a hidden column alone", () => {
    const fit = fitColumns({ room: 1050, filters: null, summary: 296 });
    expect(fit.filtersGaveWay).toBe(false);
    expect(fit.summary).toBe(296);
  });

  it("limits what a column may be dragged to", () => {
    expect(fitColumns({ room: 1700, ...both }).filtersMax).toBe(360);
    expect(fitColumns({ room: 1088, ...both }).summaryMax).toBe(240);
  });
});
