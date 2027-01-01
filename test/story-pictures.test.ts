import { describe, expect, it } from "vitest";
import { PICTURED_CHAPTERS, chapterPictures, scenePicture } from "../app/lib/storyPictures";

const page = (slug: string) => `https://library.hwmnbn.me/whobshade/lib/books/book-one/${slug}`;

describe("the book's pictures in Story Mode", () => {
  it("has the pictures of every chapter of Shadow & Light, from the book's own library", () => {
    expect(PICTURED_CHAPTERS).toHaveLength(37);
    for (const slug of PICTURED_CHAPTERS) {
      const pics = chapterPictures(page(slug));
      expect(pics.length, slug).toBeGreaterThan(0);
      for (const p of pics) {
        expect(p.src).toMatch(/^https:\/\/library\.hwmnbn\.me\/whobshade\/lib\/media\/pictures\/[0-9]+-[a-z0-9]+\.jpg$/);
        expect(p.alt.length).toBeGreaterThan(10);
      }
    }
  });

  it("keeps Story Mode to the book: nothing for a chapter the library doesn't have", () => {
    expect(chapterPictures(null)).toEqual([]);
    expect(chapterPictures("https://example.com/books/book-one/mercy-2")).toEqual([]);
    expect(chapterPictures(page("caspian"))).toEqual([]);
    const all = PICTURED_CHAPTERS.flatMap((s) => chapterPictures(page(s)).map((p) => p.alt.toLowerCase()));
    expect(all.some((a) => a.includes("caspian"))).toBe(false);
  });

  it("shares a chapter's pictures out over its scenes in order", () => {
    const pics = chapterPictures(page("mercy"));
    expect(pics).toHaveLength(3);
    const shown = Array.from({ length: 6 }, (_, i) => scenePicture(pics, i, 6)!.src);
    expect(shown).toEqual([pics[0], pics[0], pics[1], pics[1], pics[2], pics[2]].map((p) => p.src));
    expect(scenePicture(pics, 0, 1)).toBe(pics[0]);
    expect(scenePicture(pics, 9, 2)).toBe(pics[2]);
    expect(scenePicture([], 0, 3)).toBeNull();
  });
});
