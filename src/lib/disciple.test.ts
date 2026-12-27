import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  findJuboPost,
  juboImages,
  koreanPassageToRefs,
  parseOcrOutput,
  parseOrdinarySermonTitle,
  parseSermonBoard,
  sermonFromBulletin,
  sundayOf,
  upcomingSunday,
} from "./disciple";

const ROW = (date: string, wr: number, title: string, bible: string, who: string) => `
				<tr>
									<td class='rs_md date'>${date}</td>
			<td class='title'><a href='../bbs/board.php?bo_table=m2_1&wr_id=${wr}' class='castSubject' EN-DATA="">${title}</a> <span class='castIcons'></span>				<ul>
					<li class='rs_h rs_s_sm'>${bible}</li>
				</ul>
			</td>
			<td class='rs_sm bible' EN-DATA=''>${bible}</td>
			<td class='rs_xsm preacher' EN-DATA=''>${who}</td>
						<td class='links'>    </td>
			</tr>`;

describe("parseSermonBoard", () => {
  it("reads date, title, passage and preacher from the board table", () => {
    const html =
      `<table><thead><tr><th class='rs_md date'>날짜</th></tr></thead><tbody>` +
      ROW("2026-12-20", 444350, "빛으로 오신 예수 그리스도", "요한복음 8:12절", "고현종 목사") +
      ROW("2026-09-20", 161921, "참된 예우로 바로 서는 &#039;하나님의 집&#039;", "디모데전서 5장 1-25절", "이병준 목사") +
      `</tbody></table>`;
    expect(parseSermonBoard(html)).toEqual([
      { wrId: 444350, date: "2026-12-20", title: "빛으로 오신 예수 그리스도", passage: "요한복음 8:12절", preacher: "고현종 목사" },
      { wrId: 161921, date: "2026-09-20", title: "참된 예우로 바로 서는 '하나님의 집'", passage: "디모데전서 5장 1-25절", preacher: "이병준 목사" },
    ]);
  });
});

describe("koreanPassageToRefs", () => {
  it.each([
    ["요한복음 8:12절", ["John 8:12"]],
    ["로마서 5장 1-6절", ["Romans 5:1-6"]],
    ["시편 136편 1절", ["Psalm 136:1"]],
    ["시편 107편 10-16절", ["Psalm 107:10-16"]],
    ["창세기25장27-34절", ["Genesis 25:27-34"]],
    ["사도행전 4장 23-31절", ["Acts 4:23-31"]],
    ["욥기 23장 10절, 마태복음 16장 18절", ["Job 23:10", "Matthew 16:18"]],
    ["창세기 32장 1-2절, 9-12절, 24-28절", ["Genesis 32:1-28"]],
    ["누가복음 2장 1절-3장 5절", ["Luke 2:1-3:5"]],
    ["요한복음 3장", ["John 3"]],
    ["마태복음 5:1-12", ["Matthew 5:1-12"]],
  ])("%s", (label, refs) => {
    expect(koreanPassageToRefs(label)).toEqual(refs);
  });

  it("refuses what it can't read", () => {
    expect(() => koreanPassageToRefs("성탄 특별 예배")).toThrow();
  });
});

describe("parseOrdinarySermonTitle", () => {
  it.each([
    ["Ordinary Sunday Sermon | Matthew 1:18-25 | Pastor Joseph Lee", ["Matthew 1:18-25"], "Pastor Joseph Lee"],
    ["Ordinary Sunday Sermon | 1 John 2:1 | Pastor Joseph Lee", ["1 John 2:1"], "Pastor Joseph Lee"],
    ["Ordinary Sunday Sermon | Luke 7:36-50 | Director David Cho", ["Luke 7:36-50"], "Director David Cho"],
    ["Ordinary Sunday Sermon | Colossians 1:9-14 | Pastor Joseph Lee", ["Colossians 1:9-14"], "Pastor Joseph Lee"],
    ["Ordinary Sunday Sermon | Psalms 23 | Pastor David Yoon", ["Psalm 23"], "Pastor David Yoon"],
    ["Show Me Your Glory | Ordinary Sermon | Pastor David Yoon", null, null],
  ])("%s", (title, refs, preacher) => {
    const got = parseOrdinarySermonTitle(title);
    expect(got?.refs ?? null).toEqual(refs);
    if (got) expect(got.preacher).toBe(preacher);
  });
});

describe("sundayOf", () => {
  it("puts a Monday-morning upload on the Sunday before", () => {
    expect(sundayOf("2026-12-21T18:00:19Z")).toBe("2026-12-20");
    expect(sundayOf("2026-12-20T18:00:00Z")).toBe("2026-12-20");
  });
});

describe("주보 board", () => {
  it("finds the Sunday's post and reads the sermon off the cover's OCR", () => {
    const list = `<a href='../bbs/board.php?bo_table=m6_8&wr_id=444526'>2026년 12월 27일</a>
      <a href='../bbs/board.php?bo_table=m6_8&wr_id=444324'>2026년 12월 20일</a>`;
    expect(findJuboPost(list, "2026-12-27")).toBe(444526);
    expect(findJuboPost(list, "2027-01-03")).toBeNull();

    const ocr = fs.readFileSync(path.join(__dirname, "__fixtures__/jubo-2026-12-27.ocr.txt"), "utf8");
    expect(sermonFromBulletin(parseOcrOutput(ocr))).toEqual({
      title: "안아주심",
      passage: "신명기 1장 31절",
      preacher: "고현종 목사",
    });
  });

  it("lists the bulletin images", () => {
    const html = `<img src="https://www.disciplecc.org/_data/disciplecc/file/m6_8/a_1.jpg" width='600'>
      <img src="https://www.disciplecc.org/_data/disciplecc/file/m6_8/b_2.jpg">
      <img src="https://disciplecc.org/_data/disciplecc/froala/m1_1/x.png">`;
    expect(juboImages(html)).toEqual([
      "https://www.disciplecc.org/_data/disciplecc/file/m6_8/a_1.jpg",
      "https://www.disciplecc.org/_data/disciplecc/file/m6_8/b_2.jpg",
    ]);
  });
});

describe("upcomingSunday", () => {
  it("is today on a Sunday and the next Sunday otherwise", () => {
    expect(upcomingSunday("2026-12-27")).toBe("2026-12-27");
    expect(upcomingSunday("2026-12-26")).toBe("2026-12-27");
    expect(upcomingSunday("2026-12-21")).toBe("2026-12-27");
  });
});
