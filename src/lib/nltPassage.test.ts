import { describe, expect, it, vi } from "vitest";

vi.mock("@/db", () => ({ db: {} }));

import { parsePassageRef } from "@/lib/nltPassage";

describe("parsePassageRef", () => {
  it("whole chapter", () => {
    expect(parsePassageRef("John 6")).toEqual({ book: "John", startCh: 6, startV: null, endCh: 6, endV: null });
  });
  it("chapter range, numbered book", () => {
    expect(parsePassageRef("2 Samuel 3-4")).toEqual({ book: "2 Samuel", startCh: 3, startV: null, endCh: 4, endV: null });
  });
  it("verse range within a chapter, Psalm alias", () => {
    expect(parsePassageRef("Psalm 119:73-108")).toEqual({ book: "Psalms", startCh: 119, startV: 73, endCh: 119, endV: 108 });
  });
  it("cross-chapter verse range", () => {
    expect(parsePassageRef("Genesis 1:1-2:3")).toEqual({ book: "Genesis", startCh: 1, startV: 1, endCh: 2, endV: 3 });
  });
  it("Song alias", () => {
    expect(parsePassageRef("Song 2")?.book).toBe("Song of Solomon");
  });
});
